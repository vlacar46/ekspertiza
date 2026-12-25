package com.ekspertizacamera.poc.ui

import android.Manifest
import android.content.pm.PackageManager
import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ekspertizacamera.poc.ui.components.EkspertizaIcons
import com.ekspertizacamera.poc.ui.components.PrimaryButton
import com.ekspertizacamera.poc.ui.components.SpacerHeight
import com.ekspertizacamera.poc.ui.components.SpacerWidth
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

private val QrAccent = Color(0xFF8AB4FF)

/**
 * Pairing scanner. It only parses ekspertiza-cam://pair QR codes and hands them to the
 * ViewModel, which validates fields and pins the certificate before any pairing secret is sent.
 */
@Composable
fun QrScannerScreen(vm: AppViewModel, onBack: () -> Unit, onPaired: () -> Unit) {
    BackHandler(onBack = onBack)
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val pairingState by vm.pairingState.collectAsStateWithLifecycle()

    var hasPermission by remember {
        mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
    }
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        hasPermission = granted
    }
    LaunchedEffect(Unit) {
        if (!hasPermission) permissionLauncher.launch(Manifest.permission.CAMERA)
    }

    val previewView = remember {
        PreviewView(context).apply {
            scaleType = PreviewView.ScaleType.FILL_CENTER
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
        }
    }
    val scanEnabled = remember { mutableStateOf(true) }
    var bindError by remember { mutableStateOf<String?>(null) }
    var provider by remember { mutableStateOf<ProcessCameraProvider?>(null) }
    var executor by remember { mutableStateOf<ExecutorService?>(null) }

    val currentVm by rememberUpdatedState(vm)
    LaunchedEffect(hasPermission) {
        if (!hasPermission) return@LaunchedEffect
        try {
            val exec = Executors.newSingleThreadExecutor()
            executor = exec
            val mainExecutor = ContextCompat.getMainExecutor(context)
            val reader = QRCodeReader()
            var lastDecodeAttempt = 0L
            val analyzer = object : ImageAnalysis.Analyzer {
                override fun analyze(image: ImageProxy) {
                    try {
                        val now = SystemClock.elapsedRealtime()
                        if (scanEnabled.value && now - lastDecodeAttempt > 250) {
                            lastDecodeAttempt = now
                            val plane = image.planes[0]
                            val buffer = plane.buffer
                            // Copy only the active rows/width, dropping row-stride padding.
                            val luminance = ByteArray(image.width * image.height)
                            val row = ByteArray(plane.rowStride)
                            var out = 0
                            for (r in 0 until image.height) {
                                val remaining = buffer.remaining()
                                if (remaining <= 0) break
                                val toRead = minOf(plane.rowStride, remaining)
                                buffer.get(row, 0, toRead)
                                val copy = minOf(image.width, toRead)
                                System.arraycopy(row, 0, luminance, out, copy)
                                out += copy
                                if (copy < image.width) break
                            }
                            if (out != luminance.size) return
                            val source = PlanarYUVLuminanceSource(
                                luminance, image.width, image.height, 0, 0, image.width, image.height, false
                            )
                            val bitmap = BinaryBitmap(HybridBinarizer(source))
                            val result = try {
                                reader.decode(bitmap)
                            } catch (_: Exception) {
                                null
                            } finally {
                                reader.reset()
                            }
                            if (result != null && result.text.startsWith("ekspertiza-cam://")) {
                                scanEnabled.value = false
                                mainExecutor.execute { currentVm.pairAndConnect(result.text) }
                            }
                        }
                    } catch (_: Exception) {
                    } finally {
                        image.close()
                    }
                }
            }
            val (bound, _) = bindQrCamera(context, lifecycleOwner, previewView, analyzer, exec)
            provider = bound
            bindError = null
        } catch (e: Exception) {
            bindError = "Kamera nije dostupna: ${e.message ?: e.javaClass.simpleName}"
        }
    }
    DisposableEffect(Unit) {
        onDispose {
            try {
                provider?.unbindAll()
            } catch (_: Exception) {
            }
            try {
                executor?.shutdown()
            } catch (_: Exception) {
            }
        }
    }
    LaunchedEffect(pairingState) {
        if (pairingState is PairingUiState.Success) onPaired()
    }

    Box(modifier = Modifier.fillMaxSize().background(Color.Black)) {
        if (hasPermission) {
            AndroidView(factory = { previewView }, modifier = Modifier.fillMaxSize())
        }
        ScanOverlay(active = pairingState !is PairingUiState.Busy && hasPermission)

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            QrGlassIconButton(
                icon = EkspertizaIcons.Back,
                contentDescription = "Nazad",
                onClick = onBack,
            )
            SpacerWidth(10.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    "Uparivanje računara",
                    color = Color.White,
                    fontSize = 19.sp,
                    lineHeight = 24.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    "Skenirajte QR kod prikazan na računaru",
                    color = Color(0xFFD6DBE4),
                    fontSize = 12.5.sp,
                    lineHeight = 17.sp,
                )
            }
        }

        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            when {
                !hasPermission -> QrInfoCard(
                    icon = EkspertizaIcons.Camera,
                    iconTint = QrAccent,
                    title = "Potrebna je dozvola za kameru",
                    text = "Kamera se koristi samo za skeniranje QR koda pri uparivanju.",
                ) {
                    PrimaryButton(
                        text = "Dozvoli kameru",
                        onClick = { permissionLauncher.launch(Manifest.permission.CAMERA) },
                        icon = EkspertizaIcons.Camera,
                    )
                }
                bindError != null -> QrInfoCard(
                    icon = EkspertizaIcons.CircleAlert,
                    iconTint = Color(0xFFFF9A9A),
                    title = "Kamera nije dostupna",
                    text = bindError.orEmpty(),
                )
                pairingState is PairingUiState.Busy -> QrBusyCard()
                pairingState is PairingUiState.Error -> QrErrorCard(
                    message = (pairingState as PairingUiState.Error).message,
                    onRetry = {
                        vm.clearPairingMessage()
                        scanEnabled.value = true
                    },
                )
                else -> QrInfoCard(
                    icon = EkspertizaIcons.QrCode,
                    iconTint = QrAccent,
                    title = "Usmerite kameru ka QR kodu",
                    text = "Na računaru pokrenite Bridge i prikažite QR kod za uparivanje. IP adresa se ne unosi ručno, a veza se proverava pinovanjem sertifikata.",
                )
            }
        }
    }
}

@Composable
private fun ScanOverlay(active: Boolean) {
    val transition = rememberInfiniteTransition(label = "scanLine")
    val scanPosition by transition.animateFloat(
        initialValue = 0.08f,
        targetValue = 0.92f,
        animationSpec = infiniteRepeatable(
            animation = tween(2200, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "scanLinePosition",
    )
    Canvas(modifier = Modifier.fillMaxSize()) {
        val side = 252.dp.toPx()
        val offsetY = 48.dp.toPx()
        val left = (size.width - side) / 2f
        val top = ((size.height - side) / 2f - offsetY).coerceAtLeast(120.dp.toPx())
        val rect = Rect(left, top, left + side, top + side)
        val scrim = Color.Black.copy(alpha = 0.54f)

        drawRect(scrim, Offset(0f, 0f), Size(size.width, rect.top))
        drawRect(scrim, Offset(0f, rect.bottom), Size(size.width, size.height - rect.bottom))
        drawRect(scrim, Offset(0f, rect.top), Size(rect.left, side))
        drawRect(scrim, Offset(rect.right, rect.top), Size(size.width - rect.right, side))

        val corner = 30.dp.toPx()
        val stroke = 3.5.dp.toPx()
        val color = if (active) QrAccent else Color.White.copy(alpha = 0.55f)
        // Four rounded corner brackets.
        drawLine(color, Offset(rect.left, rect.top + corner), Offset(rect.left, rect.top), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(color, Offset(rect.left, rect.top), Offset(rect.left + corner, rect.top), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(color, Offset(rect.right - corner, rect.top), Offset(rect.right, rect.top), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(color, Offset(rect.right, rect.top), Offset(rect.right, rect.top + corner), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(color, Offset(rect.left, rect.bottom - corner), Offset(rect.left, rect.bottom), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(color, Offset(rect.left, rect.bottom), Offset(rect.left + corner, rect.bottom), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(color, Offset(rect.right - corner, rect.bottom), Offset(rect.right, rect.bottom), strokeWidth = stroke, cap = StrokeCap.Round)
        drawLine(color, Offset(rect.right, rect.bottom), Offset(rect.right, rect.bottom - corner), strokeWidth = stroke, cap = StrokeCap.Round)

        if (active) {
            val y = rect.top + 16.dp.toPx() + (side - 32.dp.toPx()) * scanPosition
            drawRoundRect(
                brush = Brush.horizontalGradient(
                    colors = listOf(Color.Transparent, QrAccent.copy(alpha = 0.95f), Color.Transparent),
                    startX = rect.left + 18.dp.toPx(),
                    endX = rect.right - 18.dp.toPx(),
                ),
                topLeft = Offset(rect.left + 18.dp.toPx(), y),
                size = Size(side - 36.dp.toPx(), 2.5.dp.toPx()),
                cornerRadius = CornerRadius(1.5.dp.toPx()),
            )
        }
    }
}

@Composable
private fun QrGlassIconButton(icon: ImageVector, contentDescription: String, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = Modifier
            .size(42.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(Color.Black.copy(alpha = 0.46f))
            .border(1.dp, Color.White.copy(alpha = 0.13f), RoundedCornerShape(12.dp))
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = contentDescription, tint = Color.White, modifier = Modifier.size(20.dp))
    }
}

@Composable
private fun QrInfoCard(
    icon: ImageVector,
    iconTint: Color,
    title: String,
    text: String,
    action: (@Composable () -> Unit)? = null,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Color(0xE6151820))
            .border(1.dp, Color.White.copy(alpha = 0.13f), RoundedCornerShape(16.dp))
            .padding(horizontal = 16.dp, vertical = 15.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .clip(CircleShape)
                    .background(iconTint.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(icon, contentDescription = null, tint = iconTint, modifier = Modifier.size(19.dp))
            }
            SpacerWidth(12.dp)
            Text(title, color = Color.White, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold)
        }
        SpacerHeight(9.dp)
        Text(text, color = Color(0xFFD3D8E2), fontSize = 12.5.sp, lineHeight = 18.sp)
        if (action != null) {
            SpacerHeight(13.dp)
            action()
        }
    }
}

@Composable
private fun QrBusyCard() {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Color(0xE6151820))
            .border(1.dp, Color.White.copy(alpha = 0.13f), RoundedCornerShape(16.dp))
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CircularProgressIndicator(color = QrAccent, strokeWidth = 2.5.dp, modifier = Modifier.size(28.dp))
        SpacerWidth(14.dp)
        Column {
            Text("Uparivanje u toku…", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            SpacerHeight(2.dp)
            Text(
                "Proveravam sertifikat računara i uspostavljam šifrovanu vezu.",
                color = Color(0xFFD3D8E2),
                fontSize = 12.5.sp,
                lineHeight = 17.sp,
            )
        }
    }
}

@Composable
private fun QrErrorCard(message: String, onRetry: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Color(0xF037171C))
            .border(1.dp, Color(0xFFFF8A98).copy(alpha = 0.40f), RoundedCornerShape(16.dp))
            .padding(horizontal = 16.dp, vertical = 15.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(EkspertizaIcons.CircleAlert, contentDescription = null, tint = Color(0xFFFF9A9A), modifier = Modifier.size(21.dp))
            SpacerWidth(9.dp)
            Text("Uparivanje nije uspelo", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        }
        SpacerHeight(7.dp)
        Text(message, color = Color(0xFFFFD7DB), fontSize = 12.5.sp, lineHeight = 18.sp)
        SpacerHeight(13.dp)
        PrimaryButton(
            text = "Skeniraj ponovo",
            onClick = onRetry,
            modifier = Modifier.fillMaxWidth(),
            icon = EkspertizaIcons.RefreshCw,
        )
    }
}
