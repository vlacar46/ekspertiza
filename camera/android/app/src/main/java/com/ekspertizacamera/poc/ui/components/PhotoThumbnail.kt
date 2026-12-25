package com.ekspertizacamera.poc.ui.components

import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.ekspertizacamera.poc.ui.theme.EkTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.max

object PhotoBitmapLoader {
    private val cache = object : LruCache<String, ImageBitmap>(16) {}

    fun key(file: File, maxDimension: Int): String =
        "${file.absolutePath}:${file.lastModified()}:${file.length()}:$maxDimension"

    fun peek(file: File?, maxDimension: Int): ImageBitmap? {
        if (file == null) return null
        return cache.get(key(file, maxDimension))
    }

    /**
     * Decodes a sampled preview for the UI. The file on disk is never modified; this is
     * only a downsampled view bitmap for thumbnails/large previews, not the stored original.
     */
    suspend fun load(file: File?, maxDimension: Int): ImageBitmap? = withContext(Dispatchers.IO) {
        if (file == null || !file.exists()) return@withContext null
        val cacheKey = key(file, maxDimension)
        cache.get(cacheKey)?.let { return@withContext it }
        try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@withContext null
            var sample = 1
            var largest = max(bounds.outWidth, bounds.outHeight)
            while (largest / (sample * 2) >= maxDimension) sample *= 2
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            val bitmap = BitmapFactory.decodeFile(file.absolutePath, opts) ?: return@withContext null
            val image = bitmap.asImageBitmap()
            if (maxDimension <= 512) cache.put(cacheKey, image)
            image
        } catch (_: Exception) {
            null
        }
    }
}

@Composable
fun PhotoThumbnail(
    file: File?,
    modifier: Modifier = Modifier,
    maxDimension: Int = 360,
    contentDescription: String? = null,
    contentScale: ContentScale = ContentScale.Crop,
    placeholderIconSize: Dp = 28.dp,
) {
    val colors = EkTheme.colors
    val stateKey = file?.let { PhotoBitmapLoader.key(it, maxDimension) }
    var bitmap by remember(stateKey) { mutableStateOf(PhotoBitmapLoader.peek(file, maxDimension)) }
    LaunchedEffect(stateKey) {
        if (stateKey != null) bitmap = PhotoBitmapLoader.load(file, maxDimension)
    }
    Box(
        modifier = modifier.background(if (colors.isDark) colors.cardHover else colors.cardPressed),
        contentAlignment = Alignment.Center,
    ) {
        val image = bitmap
        if (image != null) {
            Image(
                bitmap = image,
                contentDescription = contentDescription,
                contentScale = contentScale,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            Icon(
                EkspertizaIcons.Photo,
                contentDescription = null,
                tint = colors.textFaint,
                modifier = Modifier.size(placeholderIconSize),
            )
        }
    }
}
