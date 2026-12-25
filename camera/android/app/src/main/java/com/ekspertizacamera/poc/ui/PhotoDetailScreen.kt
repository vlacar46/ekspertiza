package com.ekspertizacamera.poc.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ekspertizacamera.poc.data.LocalStates
import com.ekspertizacamera.poc.data.PhotoRecord
import com.ekspertizacamera.poc.ui.components.CardHairline
import com.ekspertizacamera.poc.ui.components.ConfirmDialog
import com.ekspertizacamera.poc.ui.components.EkspertizaIcons
import com.ekspertizacamera.poc.ui.components.FluentCard
import com.ekspertizacamera.poc.ui.components.FluentIconButton
import com.ekspertizacamera.poc.ui.components.FluentProgressBar
import com.ekspertizacamera.poc.ui.components.IconBadge
import com.ekspertizacamera.poc.ui.components.MicaBackground
import com.ekspertizacamera.poc.ui.components.PhotoThumbnail
import com.ekspertizacamera.poc.ui.components.PrimaryButton
import com.ekspertizacamera.poc.ui.components.SecondaryButton
import com.ekspertizacamera.poc.ui.components.SectionLabel
import com.ekspertizacamera.poc.ui.components.SpacerHeight
import com.ekspertizacamera.poc.ui.components.SpacerWidth
import com.ekspertizacamera.poc.ui.theme.EkText
import com.ekspertizacamera.poc.ui.theme.EkTheme
import java.io.File

@Composable
fun PhotoDetailScreen(
    vm: AppViewModel,
    photoId: String,
    onBack: () -> Unit,
    onDeleted: () -> Unit,
) {
    BackHandler(onBack = onBack)
    val photos by vm.photos.collectAsStateWithLifecycle()
    val photo = photos.firstOrNull { it.id == photoId }
    val colors = EkTheme.colors
    val context = LocalContext.current
    var confirmDelete by remember { mutableStateOf(false) }

    LaunchedEffect(photo) {
        if (photo == null) onBack()
    }
    if (photo == null) return

    val status = photoStatusUi(photo)
    val file = remember(photo.fileName) { File(File(context.filesDir, "photos"), photo.fileName) }

    MicaBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding(),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 8.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                FluentIconButton(
                    icon = EkspertizaIcons.Back,
                    contentDescription = "Nazad",
                    onClick = onBack,
                    filled = false,
                )
                SpacerWidth(4.dp)
                Column(modifier = Modifier.weight(1f)) {
                    Text("Detalji fotografije", style = MaterialTheme.typography.titleLarge, color = colors.text)
                    Text(groupTitle(photo.orderNo), style = EkText.tiny, color = colors.textMuted)
                }
                FluentIconButton(
                    icon = EkspertizaIcons.Trash,
                    contentDescription = "Obriši sa telefona",
                    onClick = { confirmDelete = true },
                    filled = false,
                    tint = colors.error,
                )
            }

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 18.dp),
            ) {
                SpacerHeight(8.dp)
                FluentCard(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    contentPadding = PaddingValues(0.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(photo.width.toFloat() / photo.height.toFloat().coerceAtLeast(1f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        PhotoThumbnail(
                            file = file,
                            modifier = Modifier.fillMaxSize(),
                            maxDimension = 1400,
                            contentDescription = "Fotografija — ${groupTitle(photo.orderNo)}",
                            contentScale = ContentScale.Fit,
                            placeholderIconSize = 44.dp,
                        )
                    }
                }

                SpacerHeight(12.dp)
                StatusCard(photo = photo, onRetry = { vm.retryPhoto(photo) })

                SpacerHeight(12.dp)
                MetadataCard(photo = photo)

                SpacerHeight(14.dp)
                SecondaryButton(
                    text = "Obriši sa telefona",
                    onClick = { confirmDelete = true },
                    modifier = Modifier.fillMaxWidth(),
                    icon = EkspertizaIcons.Trash,
                    tint = colors.error,
                )
                SpacerHeight(8.dp)
                Text(
                    "Brisanje uklanja samo kopiju sa ovog telefona. Fotografija na računaru ostaje sačuvana.",
                    style = EkText.tiny,
                    color = colors.textMuted,
                    modifier = Modifier.padding(horizontal = 2.dp),
                )
                SpacerHeight(26.dp)
            }
        }
    }

    if (confirmDelete) {
        ConfirmDialog(
            title = "Obrisati fotografiju sa telefona?",
            text = "Original na telefonu biće trajno uklonjen. Kopija na računaru i u Ekspertizi (ako je pridružena) ostaje nepromenjena.",
            confirmText = "Obriši sa telefona",
            dismissText = "Otkaži",
            destructive = true,
            onConfirm = {
                confirmDelete = false
                vm.deleteLocalPhoto(photo)
                onDeleted()
            },
            onDismiss = { confirmDelete = false },
        )
    }
}

@Composable
private fun StatusCard(photo: PhotoRecord, onRetry: () -> Unit) {
    val colors = EkTheme.colors
    val status = photoStatusUi(photo)
    val progress = if (photo.size > 0) (photo.offset.toFloat() / photo.size.toFloat()).coerceIn(0f, 1f) else 0f

    FluentCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconBadge(status.icon, status.color, size = 44.dp, iconSize = 22.dp, shape = RoundedCornerShape(12.dp))
            SpacerWidth(12.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(status.label, style = EkText.title, color = colors.text)
                SpacerHeight(2.dp)
                Text(status.detail, style = EkText.small, color = colors.textMuted)
            }
        }
        if (photo.state == LocalStates.UPLOADING) {
            SpacerHeight(14.dp)
            FluentProgressBar(
                progress = progress,
                color = if (photo.lastError != null) colors.warning else colors.accent,
            )
            SpacerHeight(6.dp)
            Text(
                "${formatBytes(photo.offset)} / ${formatBytes(photo.size)}",
                style = EkText.tiny,
                color = colors.textMuted,
            )
        }
        if (status.retryable) {
            SpacerHeight(14.dp)
            PrimaryButton(
                text = "Pokušaj ponovo",
                onClick = onRetry,
                modifier = Modifier.fillMaxWidth(),
                icon = EkspertizaIcons.RefreshCw,
            )
        }
    }
}

@Composable
private fun MetadataCard(photo: PhotoRecord) {
    val colors = EkTheme.colors
    FluentCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp)) {
        SectionLabel("Informacije o fotografiji")
        SpacerHeight(10.dp)
        InfoRow(
            label = "Nalog",
            value = if (photo.orderNo == null) "Nedodeljene" else "Nalog ${photo.orderNo}",
            valueColor = if (photo.orderNo == null) colors.warning else colors.text,
        )
        CardHairline(Modifier.padding(vertical = 10.dp))
        InfoRow(label = "Datum i vreme", value = formatDateTimeSeconds(photo.capturedAt))
        CardHairline(Modifier.padding(vertical = 10.dp))
        InfoRow(
            label = "Rezolucija",
            value = "${photo.width} × ${photo.height} px · ${formatMegapixels(photo.width, photo.height)}",
        )
        CardHairline(Modifier.padding(vertical = 10.dp))
        InfoRow(label = "Veličina", value = formatBytes(photo.size))
        CardHairline(Modifier.padding(vertical = 10.dp))
        InfoRow(label = "Na telefonu", value = "Originalni JPEG")
        SpacerHeight(12.dp)
        Text("SHA-256 originala", style = EkText.tiny, color = colors.textMuted)
        SpacerHeight(5.dp)
        Text(
            photo.sha256,
            fontFamily = FontFamily.Monospace,
            fontSize = 11.sp,
            lineHeight = 16.sp,
            color = colors.textMuted,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(8.dp))
                .background(colors.cardHover)
                .padding(horizontal = 10.dp, vertical = 8.dp),
        )
    }
}

@Composable
private fun InfoRow(label: String, value: String, valueColor: Color = EkTheme.colors.text) {
    val colors = EkTheme.colors
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, style = EkText.small, color = colors.textMuted)
        SpacerWidth(16.dp)
        Text(
            value,
            style = EkText.small.copy(fontWeight = FontWeight.Medium),
            color = valueColor,
            modifier = Modifier.weight(1f, fill = false),
            textAlign = androidx.compose.ui.text.style.TextAlign.End,
        )
    }
}
