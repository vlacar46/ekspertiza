package com.ekspertizacamera.poc.ui

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ekspertizacamera.poc.data.CaptureTarget
import com.ekspertizacamera.poc.ui.components.EkspertizaIcons
import com.ekspertizacamera.poc.ui.components.PrimaryButton
import com.ekspertizacamera.poc.ui.components.SpacerHeight
import com.ekspertizacamera.poc.ui.components.SpacerWidth
import kotlinx.coroutines.delay
import java.io.File

private val CameraText = Color.White
private val CameraMuted = Color(0xFFD6DBE4)
private val CameraAccent = Color(0xFF8AB4FF)
private val CameraSuccess = Color(0xFF7BD88F)
private val CameraWarning = Color(0xFFFFC857)

private data class CameraTargetUi(
    val overline: String,
    val title: String,
    val icon: ImageVector,
    val tint: Color,
)

@Composable
fun CameraScreen(vm: AppViewModel, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val connection by vm.connection.collectAsStateWithLifecycle()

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
    var bound by remember { mutableStateOf<BoundCaptureCamera?>(null) }
    var flashOn by remember { mutableStateOf(false) }
    var capturing by remember { mutableStateOf(false) }
    var errorText by remember { mutableStateOf<String?>(null) }
    var savedHint by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(hasPermission) {
        if (!hasPermission) return@LaunchedEffect
        try {
            errorText = null
            bound = bindCaptureCamera(context, lifecycleOwner, previewView)
        } catch (e: Exception) {
            errorText = "Kamera nije dostupna: ${e.message ?: e.javaClass.simpleName}"
        }
    }
    LaunchedEffect(flashOn, bound) {
        bound?.imageCapture?.flashMode = if (flashOn) ImageCapture.FLASH_MODE_ON else ImageCapture.FLASH_MODE_OFF
    }
    LaunchedEffect(savedHint) {
        if (savedHint != null) {
            delay(2600)
            savedHint = null
        }
    }
    DisposableEffect(Unit) {
        onDispose {
            bound?.provider?.unbindAll()
            try {
                ProcessCameraProvider.getInstance(context).get().unbindAll()
            } catch (_: Exception) {
            }
        }
    }

    val target = connection.target
    val targetUi = when {
        connection.connected && target != null -> CameraTargetUi("AKTIVAN NALOG", target.orderNo, EkspertizaIcons.Monitor, CameraAccent)
        connection.connected -> CameraTargetUi("NEDODELJENE", "Čeka nalog", EkspertizaIcons.Inbox, CameraWarning)
        else -> CameraTargetUi("NEDODELJENE", "Bez veze sa računarom", EkspertizaIcons.Inbox, CameraWarning)
    }
    val destinationText = if (target != null && connection.connected) "Nalog ${target.orderNo}" else "Nedodeljene"

    Box(modifier = Modifier.fillMaxSize().background(Color.Black)) {
        if (hasPermission) {
            AndroidView(factory = { previewView }, modifier = Modifier.fillMaxSize())
        } else {
            Column(
                modifier = Modifier.align(Alignment.Center).padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Icon(EkspertizaIcons.Camera, contentDescription = null, tint = CameraText, modifier = Modifier.size(42.dp))
                SpacerHeight(12.dp)
                Text("Potrebna je dozvola za kameru", color = CameraText, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                SpacerHeight(4.dp)
                Text(
                    "Kamera se koristi isključivo za snimanje fotografija servisnog naloga.",
                    color = CameraMuted,
                    fontSize = 13.sp,
                    textAlign = TextAlign.Center,
                )
                SpacerHeight(16.dp)
                PrimaryButton(
                    text = "Dozvoli kameru",
                    onClick = { permissionLauncher.launch(Manifest.permission.CAMERA) },
                    icon = EkspertizaIcons.Camera,
                )
            }
        }

        // Cinematic top/bottom scrims keep controls readable without hiding the viewfinder.
        Box(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .height(190.dp)
                .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.70f), Color.Transparent)))
        )
        Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .height(260.dp)
                .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.78f))))
        )

        Row(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            GlassIconButton(
                icon = EkspertizaIcons.Back,
                contentDescription = "Nazad",
                onClick = onBack,
            )
            SpacerWidth(8.dp)
            Row(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color.Black.copy(alpha = 0.46f))
                    .border(1.dp, Color.White.copy(alpha = 0.13f), RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(targetUi.icon, contentDescription = null, tint = targetUi.tint, modifier = Modifier.size(19.dp))
                SpacerWidth(9.dp)
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        targetUi.overline,
                        color = targetUi.tint,
                        fontSize = 9.5.sp,
                        lineHeight = 12.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 0.8.sp,
                    )
                    Text(
                        targetUi.title,
                        color = CameraText,
                        fontSize = 14.sp,
                        lineHeight = 18.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            SpacerWidth(8.dp)
            GlassIconButton(
                icon = if (flashOn) EkspertizaIcons.Zap else EkspertizaIcons.ZapOff,
                contentDescription = if (flashOn) "Isključi blic" else "Uključi blic",
                onClick = { flashOn = !flashOn },
                tint = if (flashOn) CameraWarning else CameraText,
            )
        }

        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 20.dp, vertical = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            AnimatedVisibility(
                visible = savedHint != null,
                enter = fadeIn(tween(180)) + slideInVertically(tween(200)) { it / 3 },
                exit = fadeOut(tween(160)) + slideOutVertically(tween(160)) { it / 3 },
            ) {
                CameraHint(
                    text = savedHint.orEmpty(),
                    icon = EkspertizaIcons.CircleCheck,
                    tint = CameraSuccess,
                )
            }
            if (savedHint != null && errorText != null) SpacerHeight(8.dp)
            if (errorText != null) {
                CameraHint(
                    text = errorText.orEmpty(),
                    icon = EkspertizaIcons.CircleAlert,
                    tint = Color(0xFFFF9A9A),
                )
                SpacerHeight(10.dp)
            }

            ShutterButton(
                enabled = hasPermission && bound != null && !capturing,
                capturing = capturing,
                onClick = capture@{
                    val imageCapture = bound?.imageCapture ?: return@capture
                    val targetAtShutter = vm.captureTarget() // sampled exactly when the shutter is pressed
                    val file = vm.newPhotoFile()
                    capturing = true
                    savedHint = null
                    errorText = null
                    val options = ImageCapture.OutputFileOptions.Builder(file).build()
                    imageCapture.takePicture(
                        options,
                        ContextCompat.getMainExecutor(context),
                        object : ImageCapture.OnImageSavedCallback {
                            override fun onImageSaved(outputFileResults: ImageCapture.OutputFileResults) {
                                capturing = false
                                val (w, h) = jpegDimensions(file)
                                if (w <= 0 || h <= 0) {
                                    file.delete()
                                    errorText = "Snimljeni fajl nije ispravan JPEG."
                                    return
                                }
                                if (w.toLong() * h.toLong() > MAX_PIXELS) {
                                    // Never silently shrink or recompress: reject and let the user retry.
                                    file.delete()
                                    errorText = "Kamera je izabrala $w×$h, iznad limita od 12 MP. Fotografija nije sačuvana."
                                    return
                                }
                                vm.onPhotoCaptured(file, w, h, targetAtShutter)
                                val destination = if (targetAtShutter != null) "Nalog ${targetAtShutter.orderNo}" else "Nedodeljene"
                                savedHint = "Sačuvano · ${w}×${h} · $destination"
                            }

                            override fun onError(exception: ImageCaptureException) {
                                capturing = false
                                file.delete()
                                errorText = "Snimanje nije uspelo: ${exception.message ?: "greška kamere"}"
                            }
                        }
                    )
                },
            )
            SpacerHeight(10.dp)
            Text(
                destinationText,
                color = CameraMuted,
                fontSize = 12.sp,
                lineHeight = 16.sp,
                fontWeight = FontWeight.Medium,
            )
        }
    }
}

@Composable
private fun GlassIconButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    tint: Color = CameraText,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    Box(
        modifier = Modifier
            .size(42.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(Color.Black.copy(alpha = if (pressed) 0.68f else 0.46f))
            .border(1.dp, Color.White.copy(alpha = 0.13f), RoundedCornerShape(12.dp))
            .clickable(
                interactionSource = interaction,
                indication = null,
                role = Role.Button,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = contentDescription, tint = tint, modifier = Modifier.size(20.dp))
    }
}

@Composable
private fun CameraHint(text: String, icon: ImageVector, tint: Color) {
    Row(
        modifier = Modifier
            .widthIn(max = 340.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(Color.Black.copy(alpha = 0.66f))
            .border(1.dp, Color.White.copy(alpha = 0.12f), RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(17.dp))
        SpacerWidth(8.dp)
        Text(text, color = CameraText, fontSize = 12.5.sp, lineHeight = 17.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun ShutterButton(enabled: Boolean, capturing: Boolean, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed && enabled) 0.94f else 1f, tween(100), label = "shutterPress")
    Box(
        modifier = Modifier
            .size(96.dp)
            .alpha(if (enabled) 1f else 0.55f),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .size(86.dp)
                .graphicsLayer {
                    scaleX = scale
                    scaleY = scale
                }
                .border(3.dp, Color.White.copy(alpha = 0.94f), CircleShape)
                .padding(6.dp)
                .clip(CircleShape)
                .background(Color.White)
                .clickable(
                    enabled = enabled,
                    interactionSource = interaction,
                    indication = null,
                    role = Role.Button,
                    onClick = onClick,
                )
                .semantics { contentDescription = "Snimi fotografiju" },
            contentAlignment = Alignment.Center,
        ) {
            if (capturing) {
                CircularProgressIndicator(
                    color = Color.Black,
                    strokeWidth = 2.5.dp,
                    modifier = Modifier.size(28.dp),
                )
            }
        }
    }
}

private fun jpegDimensions(file: File): Pair<Int, Int> {
    val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, opts)
    return opts.outWidth to opts.outHeight
}
