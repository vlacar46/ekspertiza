package com.ekspertizacamera.poc.discovery

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/**
 * Finds a previously paired bridge using Android NSD (mDNS). Discovery is only a
 * locator: the returned host/port is still authenticated by the pinned TLS session.
 */
class MdnsDiscovery(context: Context) {
    private val app = context.applicationContext

    suspend fun find(bridgeId: String, timeoutMs: Long = 5000): Pair<String, Int>? =
        withTimeoutOrNull(timeoutMs) {
            suspendCancellableCoroutine { cont ->
                val nsd = app.getSystemService(Context.NSD_SERVICE) as NsdManager
                val multicastLock = try {
                    val wifi = app.getSystemService(Context.WIFI_SERVICE) as WifiManager
                    wifi.createMulticastLock("ekspertiza-camera-mdns").apply {
                        setReferenceCounted(false)
                        acquire()
                    }
                } catch (_: Exception) {
                    null
                }

                val expectedName = "Ekspertiza-$bridgeId"
                var listener: NsdManager.DiscoveryListener? = null
                var finished = false

                fun finish(result: Pair<String, Int>?) {
                    if (finished) return
                    finished = true
                    try {
                        listener?.let { nsd.stopServiceDiscovery(it) }
                    } catch (_: Exception) {
                    }
                    try {
                        if (multicastLock?.isHeld == true) multicastLock.release()
                    } catch (_: Exception) {
                    }
                    if (cont.isActive) cont.resume(result)
                }

                val discovery = object : NsdManager.DiscoveryListener {
                    override fun onDiscoveryStarted(regType: String?) {}
                    override fun onServiceFound(serviceInfo: NsdServiceInfo?) {
                        if (serviceInfo == null || finished) return
                        val matches = serviceInfo.serviceName == expectedName
                        if (!matches) return
                        try {
                            @Suppress("DEPRECATION")
                            nsd.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                                override fun onServiceResolved(resolved: NsdServiceInfo?) {
                                    val host = resolved?.host?.hostAddress ?: return
                                    val port = resolved.port
                                    if (port !in 1..65535) return
                                    // The PoC bridge listens on IPv4 only.
                                    if (host.contains(':')) return
                                    finish(host to port)
                                }

                                override fun onResolveFailed(info: NsdServiceInfo?, errorCode: Int) {
                                    // Wait for another advertisement or timeout.
                                }
                            })
                        } catch (_: Exception) {
                        }
                    }

                    override fun onServiceLost(serviceInfo: NsdServiceInfo?) {}
                    override fun onDiscoveryStopped(serviceType: String?) {
                        finish(null)
                    }

                    override fun onStartDiscoveryFailed(serviceType: String?, errorCode: Int) {
                        finish(null)
                    }

                    override fun onStopDiscoveryFailed(serviceType: String?, errorCode: Int) {}
                }
                listener = discovery
                cont.invokeOnCancellation { finish(null) }
                try {
                    nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, discovery)
                } catch (_: Exception) {
                    finish(null)
                }
            }
        }

    companion object {
        const val SERVICE_TYPE = "_ekspertiza-cam._tcp."
    }
}
