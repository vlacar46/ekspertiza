package com.ekspertizacamera.poc.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ekspertizacamera.poc.data.LocalStates
import com.ekspertizacamera.poc.data.PhotoRecord
import com.ekspertizacamera.poc.ui.components.EkspertizaIcons
import com.ekspertizacamera.poc.ui.components.EmptyState
import com.ekspertizacamera.poc.ui.components.FluentCard
import com.ekspertizacamera.poc.ui.components.FluentIconButton
import com.ekspertizacamera.poc.ui.components.FluentProgressBar
import com.ekspertizacamera.poc.ui.components.IconBadge
import com.ekspertizacamera.poc.ui.components.MicaBackground
import com.ekspertizacamera.poc.ui.components.PhotoThumbnail
import com.ekspertizacamera.poc.ui.components.SpacerHeight
import com.ekspertizacamera.poc.ui.components.SpacerWidth
import com.ekspertizacamera.poc.ui.theme.EkText
import com.ekspertizacamera.poc.ui.theme.EkTheme
import java.io.File

enum class GalleryFilter { ALL, UNASSIGNED }

private data class GalleryGroup(
    val key: String,
    val orderNo: String?,
    val title: String,
    val photos: List<PhotoRecord>,
)

@Composable
fun GalleryScreen(
    vm: AppViewModel,
    filter: GalleryFilter,
    onFilterChange: (GalleryFilter) -> Unit,
    onBack: () -> Unit,
    onOpenPhoto: (PhotoRecord) -> Unit,
    onOpenCamera: () -> Unit,
) {
    BackHandler(onBack = onBack)
    val photos by vm.photos.collectAsStateWithLifecycle()
    val colors = EkTheme.colors
    val context = androidx.compose.ui.platform.LocalContext.current
    val photoDir = remember { File(context.filesDir, "photos") }

    val unassigned = remember(photos) { photos.filter { it.orderNo == null } }
    val groups: List<GalleryGroup> = remember(photos, filter) {
        val named = photos.filter { it.orderNo != null }
            .groupBy { it.orderNo!! }
            .toSortedMap()
            .map { (orderNo, list) ->
                GalleryGroup("order-$orderNo", orderNo, "Nalog $orderNo", list.sortedByDescending { it.capturedAt })
            }
        val loose = GalleryGroup("unassigned", null, "Nedodeljene", unassigned.sortedByDescending { it.capturedAt })
        when (filter) {
            GalleryFilter.ALL -> if (loose.photos.isEmpty()) named else named + loose
            GalleryFilter.UNASSIGNED -> if (loose.photos.isEmpty()) emptyList() else listOf(loose)
        }
    }

    MicaBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding(),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = 10.dp, end = 12.dp, top = 8.dp),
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
                    Text(
                        "Galerija",
                        style = MaterialTheme.typography.titleLarge,
                        color = colors.text,
                    )
                    Text(photoCountText(photos.size), style = EkText.tiny, color = colors.textMuted)
                }
                FluentIconButton(
                    icon = EkspertizaIcons.Camera,
                    contentDescription = "Otvori kameru",
                    onClick = onOpenCamera,
                    filled = false,
                    tint = colors.accent,
                )
            }
            SpacerHeight(12.dp)
            FilterTabs(
                selected = filter,
                totalCount = photos.size,
                unassignedCount = unassigned.size,
                onSelect = onFilterChange,
            )
            SpacerHeight(8.dp)

            if (groups.isEmpty()) {
                EmptyState(
                    icon = if (filter == GalleryFilter.UNASSIGNED) EkspertizaIcons.Inbox else EkspertizaIcons.Photo,
                    title = if (filter == GalleryFilter.UNASSIGNED) "Nema nedodeljenih fotografija" else "Još nema fotografija",
                    subtitle = "Snimite fotografiju kamerom. Ona ostaje sačuvana na telefonu.",
                    modifier = Modifier.fillMaxWidth().padding(top = 28.dp),
                )
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(2),
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 4.dp, bottom = 28.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    groups.forEach { group ->
                        item(
                            key = "header-${group.key}",
                            span = { GridItemSpan(maxLineSpan) },
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 2.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                IconBadge(
                                    icon = if (group.orderNo == null) EkspertizaIcons.Inbox else EkspertizaIcons.Monitor,
                                    tint = if (group.orderNo == null) colors.warning else colors.accent,
                                    size = 30.dp,
                                    iconSize = 15.dp,
                                    shape = RoundedCornerShape(8.dp),
                                )
                                SpacerWidth(9.dp)
                                Text(
                                    group.title,
                                    style = EkText.title,
                                    color = colors.text,
                                    modifier = Modifier.weight(1f),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    group.photos.size.toString(),
                                    style = EkText.label,
                                    color = colors.textMuted,
                                )
                            }
                        }
                        items(group.photos, key = { it.id }) { photo ->
                            GalleryPhotoCard(
                                photo = photo,
                                file = File(photoDir, photo.fileName),
                                onClick = { onOpenPhoto(photo) },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FilterTabs(
    selected: GalleryFilter,
    totalCount: Int,
    unassignedCount: Int,
    onSelect: (GalleryFilter) -> Unit,
) {
    val colors = EkTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 18.dp)
            .clip(RoundedCornerShape(11.dp))
            .background(colors.card)
            .border(1.dp, colors.border, RoundedCornerShape(11.dp))
            .padding(3.dp),
    ) {
        FilterTab(
            label = "Sve",
            count = totalCount,
            selected = selected == GalleryFilter.ALL,
            modifier = Modifier.weight(1f),
            onClick = { onSelect(GalleryFilter.ALL) },
        )
        FilterTab(
            label = "Nedodeljene",
            count = unassignedCount,
            selected = selected == GalleryFilter.UNASSIGNED,
            modifier = Modifier.weight(1f),
            onClick = { onSelect(GalleryFilter.UNASSIGNED) },
        )
    }
}

@Composable
private fun FilterTab(
    label: String,
    count: Int,
    selected: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val colors = EkTheme.colors
    val shape = RoundedCornerShape(8.dp)
    Row(
        modifier = modifier
            .height(38.dp)
            .clip(shape)
            .background(if (selected) colors.accent.copy(alpha = 0.13f) else Color.Transparent)
            .then(if (selected) Modifier.border(1.dp, colors.accent.copy(alpha = 0.22f), shape) else Modifier)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                role = Role.Tab,
                onClick = onClick,
            ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        Text(
            label,
            style = EkText.label,
            color = if (selected) colors.accent else colors.textMuted,
        )
        SpacerWidth(6.dp)
        Box(
            modifier = Modifier
                .clip(CircleShape)
                .background(if (selected) colors.accent.copy(alpha = 0.16f) else colors.cardHover)
                .padding(horizontal = 7.dp, vertical = 1.dp),
        ) {
            Text(
                count.toString(),
                fontSize = 11.sp,
                lineHeight = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (selected) colors.accent else colors.textMuted,
            )
        }
    }
}

@Composable
private fun GalleryPhotoCard(photo: PhotoRecord, file: File, onClick: () -> Unit) {
    val colors = EkTheme.colors
    val status = photoStatusUi(photo)
    val title = if (photo.orderNo == null) "Nedodeljene" else "Nalog ${photo.orderNo}"
    val progress = if (photo.size > 0) (photo.offset.toFloat() / photo.size.toFloat()).coerceIn(0f, 1f) else 0f

    FluentCard(
        modifier = Modifier.fillMaxWidth(),
        onClick = onClick,
        shape = RoundedCornerShape(13.dp),
        contentPadding = PaddingValues(0.dp),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(4f / 5f)
                .background(colors.cardHover),
        ) {
            PhotoThumbnail(
                file = file,
                modifier = Modifier.fillMaxSize(),
                maxDimension = 560,
                contentDescription = "Fotografija — $title",
            )
            Box(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(8.dp)
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(colors.card.copy(alpha = 0.94f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    status.icon,
                    contentDescription = null,
                    tint = status.color,
                    modifier = Modifier.size(15.dp),
                )
            }
            if (photo.state == LocalStates.UPLOADING) {
                FluentProgressBar(
                    progress = progress,
                    modifier = Modifier.align(Alignment.BottomCenter).padding(horizontal = 10.dp, vertical = 10.dp),
                    color = colors.accent,
                    trackColor = Color.White.copy(alpha = 0.45f),
                    height = 3.dp,
                )
            }
        }
        Column(modifier = Modifier.padding(start = 11.dp, end = 11.dp, top = 10.dp, bottom = 11.dp)) {
            Text(
                title,
                style = EkText.label.copy(fontSize = 12.5.sp, lineHeight = 17.sp),
                color = if (photo.orderNo == null) colors.warning else colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            SpacerHeight(2.dp)
            Text(
                formatDateTime(photo.capturedAt),
                style = EkText.tiny,
                color = colors.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            SpacerHeight(7.dp)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(status.icon, contentDescription = null, tint = status.color, modifier = Modifier.size(13.dp))
                SpacerWidth(5.dp)
                Text(
                    status.label,
                    style = EkText.tiny.copy(fontWeight = FontWeight.SemiBold),
                    color = status.color,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

private fun photoCountText(count: Int): String = when {
    count % 10 == 1 && count % 100 != 11 -> "$count fotografija"
    count % 10 in 2..4 && count % 100 !in 12..14 -> "$count fotografije"
    else -> "$count fotografija"
}
