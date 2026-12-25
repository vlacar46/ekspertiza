package com.ekspertizacamera.poc.ui

import android.content.Context
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.params.StreamConfigurationMap
import android.util.Size
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.util.concurrent.Executor
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

data class BoundCaptureCamera(
    val provider: ProcessCameraProvider,
    val imageCapture: ImageCapture,
    val selectedSize: Size,
)

suspend fun awaitCameraProvider(context: Context): ProcessCameraProvider =
    suspendCancellableCoroutine { cont ->
        val future = ProcessCameraProvider.getInstance(context)
        future.addListener({
            try {
                cont.resume(future.get())
            } catch (e: Exception) {
                cont.resumeWithException(e)
            }
        }, ContextCompat.getMainExecutor(context))
    }

/**
 * CameraX does not expose a "max megapixels" option directly. The camera is first
 * opened with preview only to read the Camera2 stream configuration map, then the
 * largest supported JPEG size <= 12,000,000 pixels (preferring 4:3) is requested
 * explicitly for ImageCapture. No post-capture resizing or recompression is done.
 */
suspend fun bindCaptureCamera(
    context: Context,
    lifecycleOwner: LifecycleOwner,
    previewView: PreviewView,
    selector: CameraSelector = CameraSelector.DEFAULT_BACK_CAMERA,
): BoundCaptureCamera = withContext(Dispatchers.Main.immediate) {
    val provider = awaitCameraProvider(context)
    val preview = Preview.Builder().build().also { it.setSurfaceProvider(previewView.surfaceProvider) }

    provider.unbindAll()
    val probeCamera = provider.bindToLifecycle(lifecycleOwner, selector, preview)
    val targetSize = chooseJpegSize(probeCamera.cameraInfo)

    provider.unbindAll()
    val imageCapture = ImageCapture.Builder()
        .setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
        .setJpegQuality(100)
        .setResolutionSelector(
            ResolutionSelector.Builder()
                .setResolutionStrategy(
                    ResolutionStrategy(targetSize, ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)
                )
                .build()
        )
        .build()
    provider.bindToLifecycle(lifecycleOwner, selector, preview, imageCapture)
    BoundCaptureCamera(provider, imageCapture, targetSize)
}

@androidx.annotation.OptIn(ExperimentalCamera2Interop::class)
private fun chooseJpegSize(cameraInfo: androidx.camera.core.CameraInfo): Size {
    val map = try {
        Camera2CameraInfo.from(cameraInfo)
            .getCameraCharacteristic(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) as? StreamConfigurationMap
    } catch (_: Exception) {
        null
    }
    val candidates = map?.getOutputSizes(ImageFormat.JPEG)
        ?.filter { it.width > 0 && it.height > 0 && it.width.toLong() * it.height <= MAX_PIXELS }
        ?.sortedByDescending { it.width.toLong() * it.height }
        .orEmpty()
    if (candidates.isEmpty()) return Size(4000, 3000)
    val fourThree = candidates.filter { size ->
        val ratio = size.width.toDouble() / size.height.toDouble()
        kotlin.math.abs(ratio - 4.0 / 3.0) < 0.03
    }
    return fourThree.firstOrNull() ?: candidates.first()
}

suspend fun bindQrCamera(
    context: Context,
    lifecycleOwner: LifecycleOwner,
    previewView: PreviewView,
    analyzer: ImageAnalysis.Analyzer,
    analyzerExecutor: Executor,
    selector: CameraSelector = CameraSelector.DEFAULT_BACK_CAMERA,
): Pair<ProcessCameraProvider, ImageAnalysis> = withContext(Dispatchers.Main.immediate) {
    val provider = awaitCameraProvider(context)
    val preview = Preview.Builder().build().also { it.setSurfaceProvider(previewView.surfaceProvider) }
    val analysis = ImageAnalysis.Builder()
        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
        .setResolutionSelector(
            ResolutionSelector.Builder()
                .setResolutionStrategy(
                    ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)
                )
                .build()
        )
        .build()
        .also { it.setAnalyzer(analyzerExecutor, analyzer) }
    provider.unbindAll()
    provider.bindToLifecycle(lifecycleOwner, selector, preview, analysis)
    provider to analysis
}

const val MAX_PIXELS: Long = 12_000_000L
