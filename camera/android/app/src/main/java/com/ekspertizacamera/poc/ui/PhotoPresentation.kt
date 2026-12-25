package com.ekspertizacamera.poc.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import com.ekspertizacamera.poc.data.LocalStates
import com.ekspertizacamera.poc.data.PhotoRecord
import com.ekspertizacamera.poc.ui.components.EkspertizaIcons
import com.ekspertizacamera.poc.ui.theme.EkTheme
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

data class PhotoStatusUi(
    val label: String,
    val detail: String,
    val color: Color,
    val icon: ImageVector,
    val retryable: Boolean,
)

@Composable
fun photoStatusUi(photo: PhotoRecord): PhotoStatusUi {
    val colors = EkTheme.colors
    val pct = if (photo.size > 0) ((photo.offset * 100) / photo.size).toInt().coerceIn(0, 100) else 0
    return when (photo.state) {
        LocalStates.PENDING -> PhotoStatusUi(
            label = "Čeka slanje",
            detail = if (photo.lastError != null) "Prekid — čeka automatski nastavak" else "U redu za slanje na računar",
            color = if (photo.lastError != null) colors.warning else colors.textMuted,
            icon = EkspertizaIcons.Wait,
            retryable = photo.lastError != null,
        )
        LocalStates.UPLOADING -> PhotoStatusUi(
            label = "Šalje se",
            detail = if (photo.lastError != null) "Prekinuto na $pct% — čeka nastavak"
            else "$pct% · ${formatBytes(photo.offset)} / ${formatBytes(photo.size)}",
            color = if (photo.lastError != null) colors.warning else colors.accent,
            icon = EkspertizaIcons.Upload,
            retryable = photo.lastError != null,
        )
        LocalStates.WAITING -> PhotoStatusUi(
            label = "Uspešno preneto",
            detail = "Na računaru · čeka izričito pridruživanje nalogu",
            color = colors.success,
            icon = EkspertizaIcons.CircleCheck,
            retryable = false,
        )
        LocalStates.ASSIGNED -> PhotoStatusUi(
            label = "Uspešno preneto",
            detail = if (photo.orderNo != null) "Dodato u nalog ${photo.orderNo}" else "Dodato u nalog",
            color = colors.success,
            icon = EkspertizaIcons.CircleCheck,
            retryable = false,
        )
        LocalStates.FAILED -> PhotoStatusUi(
            label = "Greška",
            detail = photo.lastError ?: "Slanje nije uspelo",
            color = colors.error,
            icon = EkspertizaIcons.CircleAlert,
            retryable = true,
        )
        else -> PhotoStatusUi(
            label = photo.state,
            detail = photo.lastError ?: "",
            color = colors.textMuted,
            icon = EkspertizaIcons.Wait,
            retryable = photo.lastError != null,
        )
    }
}

fun PhotoRecord.isDelivered(): Boolean =
    state == LocalStates.ASSIGNED || state == LocalStates.WAITING

fun PhotoRecord.isPending(): Boolean =
    state == LocalStates.PENDING || state == LocalStates.UPLOADING || state == LocalStates.FAILED

fun formatDateTime(millis: Long): String =
    SimpleDateFormat("dd.MM.yyyy. HH:mm", Locale.getDefault()).format(Date(millis))

fun formatDateTimeSeconds(millis: Long): String =
    SimpleDateFormat("dd.MM.yyyy. HH:mm:ss", Locale.getDefault()).format(Date(millis))

fun formatBytes(bytes: Long): String {
    val mb = bytes / (1024.0 * 1024.0)
    return if (mb >= 1.0) String.format(Locale.getDefault(), "%.1f MB", mb) else "${(bytes / 1024.0).roundToInt()} KB"
}

fun formatMegapixels(width: Int, height: Int): String {
    val mp = width.toLong() * height.toLong() / 1_000_000.0
    return if (mp == mp.toLong().toDouble()) "${mp.toLong()} MP"
    else String.format(Locale.getDefault(), "%.1f MP", mp)
}

fun groupTitle(orderNo: String?): String = if (orderNo == null) "Nedodeljene" else "Nalog $orderNo"
