package com.ekspertizacamera.poc.ui

import android.app.Application
import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ekspertizacamera.poc.App
import com.ekspertizacamera.poc.data.BridgeStatus
import com.ekspertizacamera.poc.data.CaptureTarget
import com.ekspertizacamera.poc.data.LocalStates
import com.ekspertizacamera.poc.data.PairingConfig
import com.ekspertizacamera.poc.data.PhotoRecord
import com.ekspertizacamera.poc.data.PhotoRepository
import com.ekspertizacamera.poc.data.TargetInfo
import com.ekspertizacamera.poc.net.BridgeApiException
import com.ekspertizacamera.poc.net.BridgeSession
import com.ekspertizacamera.poc.net.PairingPayload
import com.ekspertizacamera.poc.security.DeviceIdentity
import com.ekspertizacamera.poc.security.PinMismatchException
import com.ekspertizacamera.poc.upload.UploadScheduler
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.net.ConnectException
import java.net.SocketTimeoutException
import javax.net.ssl.SSLHandshakeException

data class ConnectionState(
    val paired: Boolean = false,
    val connected: Boolean = false,
    val connecting: Boolean = false,
    val target: TargetInfo? = null,
    val message: String = "Nije uparen nijedan računar",
    val lastSuccessElapsed: Long = 0,
)

sealed interface PairingUiState {
    data object Idle : PairingUiState
    data object Busy : PairingUiState
    data object Success : PairingUiState
    data class Error(val message: String) : PairingUiState
}

class AppViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as App
    private val repo = app.container.photos
    private val store = app.container.pairingStore
    private val discovery = app.container.discovery
    private var loopJob: Job? = null

    private var session: BridgeSession? = null
    private var sessionKey: String = ""
    @Volatile
    private var lastSuccessElapsed: Long = 0

    private val uiPrefs = app.getSharedPreferences("ui_preferences", Context.MODE_PRIVATE)

    val photos = MutableStateFlow<List<PhotoRecord>>(emptyList())
    val pairing = MutableStateFlow<PairingConfig?>(store.load())
    val connection = MutableStateFlow(ConnectionState())
    val pairingState = MutableStateFlow<PairingUiState>(PairingUiState.Idle)
    val themeMode = MutableStateFlow(ThemeMode.fromStorage(uiPrefs.getString(KEY_THEME, null)))

    init {
        // Any repository mutation (capture, WorkManager progress/error, server sync, delete)
        // refreshes the in-memory list immediately, even while the bridge is unreachable.
        viewModelScope.launch {
            PhotoRepository.changes.collect { photos.value = repo.listAll() }
        }
        if (pairing.value != null) startLoop()
    }

    fun refresh() {
        viewModelScope.launch { photos.value = repo.listAll() }
    }

    fun clearPairingMessage() {
        if (pairingState.value !is PairingUiState.Busy) pairingState.value = PairingUiState.Idle
    }

    /** Called when the scanner screen is opened so a previous error/success does not leak into it. */
    fun resetPairingState() {
        if (pairingState.value !is PairingUiState.Busy) pairingState.value = PairingUiState.Idle
    }

    /** Consume the success event after navigating away from the scanner. */
    fun acknowledgePairingSuccess() {
        if (pairingState.value is PairingUiState.Success) pairingState.value = PairingUiState.Idle
    }

    fun setThemeMode(mode: ThemeMode) {
        uiPrefs.edit().putString(KEY_THEME, mode.storageValue).apply()
        themeMode.value = mode
    }

    fun pairAndConnect(qrPayload: String) {
        if (pairingState.value is PairingUiState.Busy) return
        pairingState.value = PairingUiState.Busy
        viewModelScope.launch {
            try {
                val offer = PairingPayload.parse(qrPayload)
                val identity = withContext(Dispatchers.IO) { DeviceIdentity.ensureIdentity(app) }
                val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().take(60).ifBlank { "Android telefon" }
                val responseDeviceId = BridgeSession.pairing(offer).pair(offer, deviceName, identity.certPem)
                val config = PairingConfig(
                    bridgeId = offer.bridgeId,
                    bridgeName = offer.bridgeName,
                    host = offer.host,
                    port = offer.port,
                    serverPin = offer.serverPin,
                    deviceId = responseDeviceId,
                    deviceName = deviceName,
                    clientCertPem = identity.certPem,
                )
                store.save(config)
                invalidateSession()
                pairing.value = config
                pairingState.value = PairingUiState.Success
                startLoop()
            } catch (e: Exception) {
                Log.w(TAG, "Pairing failed: ${e.javaClass.simpleName}")
                pairingState.value = PairingUiState.Error(pairingErrorMessage(e))
            }
        }
    }

    private fun pairingErrorMessage(e: Exception): String {
        val root = generateSequence(e as Throwable?) { it.cause }.lastOrNull()
        return when {
            e is PinMismatchException || root is PinMismatchException || e is SSLHandshakeException ||
                generateSequence(e as Throwable?) { it.cause }.any { it is javax.net.ssl.SSLException } ->
                "Sertifikat računara se ne poklapa sa QR kodom. Veza je odbijena."
            e is BridgeApiException && e.code == "invalid_pairing_token" ->
                "QR kod je istekao ili je već iskorišćen. Prikažite novi QR na računaru."
            e is BridgeApiException -> e.message ?: "Računar je odbio uparivanje."
            e is IllegalArgumentException -> e.message ?: "QR kod nije ispravan."
            e is ConnectException || e is SocketTimeoutException ->
                "Računar nije dostupan. Proverite da su telefon i računar na istoj privatnoj mreži."
            else -> "Uparivanje nije uspelo: ${e.message ?: e.javaClass.simpleName}"
        }
    }

    private fun startLoop() {
        loopJob?.cancel()
        loopJob = viewModelScope.launch { connectionLoop() }
    }

    private suspend fun connectionLoop() {
        while (kotlinx.coroutines.currentCoroutineContext().isActive) {
            val cfg = store.load()
            if (cfg == null) {
                connection.value = ConnectionState(paired = false, message = "Nije uparen nijedan računar")
                return
            }
            if (pairing.value != cfg) pairing.value = cfg
            if (!connection.value.connected) {
                connection.value = ConnectionState(paired = true, connecting = true, message = "Tražim računar…")
            }

            var status: BridgeStatus? = null
            try {
                status = sessionFor(cfg).status()
            } catch (e: Exception) {
                Log.d(TAG, "Direct status failed: ${e.javaClass.simpleName}")
            }

            if (status == null) {
                connection.value = ConnectionState(paired = true, connecting = true, message = "Tražim računar…")
                val found = discovery.find(cfg.bridgeId, 4000)
                if (found != null) {
                    val updated = cfg.copy(host = found.first, port = found.second)
                    if (updated.host != cfg.host || updated.port != cfg.port) {
                        store.updateEndpoint(found.first, found.second)
                        pairing.value = updated
                        invalidateSession()
                    }
                    try {
                        status = sessionFor(updated).status()
                    } catch (e: Exception) {
                        Log.d(TAG, "Resolved status failed: ${e.javaClass.simpleName}")
                    }
                }
            }

            if (status != null) {
                val wasConnected = connection.value.connected
                lastSuccessElapsed = SystemClock.elapsedRealtime()
                connection.value = ConnectionState(
                    paired = true,
                    connected = true,
                    connecting = false,
                    target = status.activeTarget,
                    message = targetMessage(status.activeTarget),
                    lastSuccessElapsed = lastSuccessElapsed,
                )
                val activeCfg = store.load() ?: cfg
                try {
                    val serverPhotos = sessionFor(activeCfg).listPhotos()
                    repo.applyServerList(serverPhotos)
                    photos.value = repo.listAll()
                } catch (e: Exception) {
                    Log.d(TAG, "Photo status sync failed: ${e.javaClass.simpleName}")
                }
                if (!wasConnected && repo.pendingCount() > 0) {
                    // First successful connection after an outage: cancel any WorkManager
                    // backoff and resume immediately from the durable offset.
                    UploadScheduler.enqueue(app, replace = true)
                }
                delay(2000)
            } else {
                lastSuccessElapsed = 0
                connection.value = ConnectionState(
                    paired = true,
                    connected = false,
                    connecting = false,
                    target = null,
                    message = "Računar nije dostupan — fotografije ostaju na telefonu",
                    lastSuccessElapsed = 0,
                )
                delay(1500)
            }
        }
    }

    private fun targetMessage(target: TargetInfo?): String =
        if (target == null) "Povezano — nema otvorenog naloga. Fotografije idu u „Nedodeljene“."
        else "Povezano — otvoren nalog ${target.orderNo}"

    private fun sessionFor(cfg: PairingConfig): BridgeSession {
        val key = "${cfg.host}:${cfg.port}:${cfg.serverPin}:${cfg.clientCertPem.hashCode()}"
        if (key != sessionKey || session == null) {
            session = BridgeSession.create(cfg, timeoutSeconds = 5)
            sessionKey = key
        }
        return session!!
    }

    private fun invalidateSession() {
        session = null
        sessionKey = ""
    }

    /**
     * Called once at the moment the shutter is pressed. The target is used only if
     * a status poll succeeded very recently and the computer still reports an order.
     * Otherwise the photo is born unassigned and can only be attached explicitly on the PC.
     */
    fun captureTarget(): CaptureTarget? {
        val c = connection.value
        val t = c.target
        val age = SystemClock.elapsedRealtime() - lastSuccessElapsed
        if (!c.connected || t == null || lastSuccessElapsed == 0L || age > 5000) return null
        return CaptureTarget(t.id, t.orderNo)
    }

    fun newPhotoFile(): File = repo.newPhotoFile()

    fun onPhotoCaptured(file: File, width: Int, height: Int, target: CaptureTarget?) {
        viewModelScope.launch {
            try {
                repo.addCaptured(file, width, height, target)
                photos.value = repo.listAll()
                if (store.load() != null) UploadScheduler.enqueue(app)
            } catch (e: Exception) {
                Log.e(TAG, "Could not persist capture", e)
                try { file.delete() } catch (_: Exception) {}
            }
        }
    }

    fun deleteLocalPhoto(record: PhotoRecord) {
        viewModelScope.launch {
            // Phone-side deletion is local only; it never sends a delete request to the bridge.
            if (record.state == LocalStates.PENDING || record.state == LocalStates.UPLOADING) {
                // Pending work notices the missing row and stops uploading it.
            }
            repo.deleteLocal(record.id)
            photos.value = repo.listAll()
        }
    }

    fun retryPhoto(record: PhotoRecord) {
        viewModelScope.launch {
            repo.retry(record.id)
            photos.value = repo.listAll()
            if (store.load() != null) UploadScheduler.enqueue(app, replace = true)
        }
    }

    override fun onCleared() {
        loopJob?.cancel()
        super.onCleared()
    }

    companion object {
        private const val TAG = "EkspertizaCamera"
        private const val KEY_THEME = "theme_mode"
    }
}
