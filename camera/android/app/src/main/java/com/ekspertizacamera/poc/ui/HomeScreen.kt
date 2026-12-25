package com.ekspertizacamera.poc.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ekspertizacamera.poc.data.PhotoRecord
import com.ekspertizacamera.poc.data.TargetInfo
import com.ekspertizacamera.poc.ui.components.EkspertizaBrandMark
import com.ekspertizacamera.poc.ui.components.EkspertizaIcons
import com.ekspertizacamera.poc.ui.components.FluentCard
import com.ekspertizacamera.poc.ui.components.FluentIconButton
import com.ekspertizacamera.poc.ui.components.IconBadge
import com.ekspertizacamera.poc.ui.components.MicaBackground
import com.ekspertizacamera.poc.ui.components.SectionLabel
import com.ekspertizacamera.poc.ui.components.SpacerHeight
import com.ekspertizacamera.poc.ui.components.SpacerWidth
import com.ekspertizacamera.poc.ui.components.StatusPill
import com.ekspertizacamera.poc.ui.theme.EkText
import com.ekspertizacamera.poc.ui.theme.EkTheme

@Composable
fun HomeScreen(
    vm: AppViewModel,
    onOpenCamera: () -> Unit,
    onOpenGallery: () -> Unit,
    onOpenUnassigned: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenPairing: () -> Unit,
) {
    val photos by vm.photos.collectAsStateWithLifecycle()
    val connection by vm.connection.collectAsStateWithLifecycle()
    val pairing by vm.pairing.collectAsStateWithLifecycle()
    val colors = EkTheme.colors

    val pendingCount = remember(photos) { photos.count { it.isPending() } }
    val deliveredCount = remember(photos) { photos.count { it.isDelivered() } }
    val unassignedCount = remember(photos) { photos.count { it.orderNo == null } }

    MicaBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 18.dp),
        ) {
            SpacerHeight(10.dp)
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                EkspertizaBrandMark(size = 38.dp)
                SpacerWidth(10.dp)
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        "Ekspertiza Camera",
                        style = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp, lineHeight = 24.sp),
                        color = colors.text,
                    )
                    Text("Servisna kamera", style = EkText.tiny, color = colors.textMuted)
                }
                FluentIconButton(
                    icon = EkspertizaIcons.QrCode,
                    contentDescription = "Uparivanje računara",
                    onClick = onOpenPairing,
                    filled = false,
                    tint = colors.textMuted,
                )
                FluentIconButton(
                    icon = EkspertizaIcons.Gear,
                    contentDescription = "Podešavanja",
                    onClick = onOpenSettings,
                    filled = false,
                    tint = colors.textMuted,
                )
            }

            SpacerHeight(16.dp)
            ConnectionCard(connection = connection, paired = pairing != null, onOpenPairing = onOpenPairing)
            SpacerHeight(12.dp)
            ActiveOrderCard(connection = connection, paired = pairing != null)
            SpacerHeight(20.dp)
            CaptureButton(onClick = onOpenCamera)
            SpacerHeight(18.dp)
            StatsRow(pendingCount = pendingCount, deliveredCount = deliveredCount)
            SpacerHeight(12.dp)
            QuickAccessRow(
                totalCount = photos.size,
                unassignedCount = unassignedCount,
                onOpenGallery = onOpenGallery,
                onOpenUnassigned = onOpenUnassigned,
            )
            SpacerHeight(16.dp)
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(EkspertizaIcons.Lock, contentDescription = null, tint = colors.textFaint, modifier = Modifier.size(13.dp))
                SpacerWidth(6.dp)
                Text(
                    "Originali ostaju sačuvani na telefonu. Prenos je zaštićen (TLS + mTLS).",
                    style = EkText.tiny,
                    color = colors.textFaint,
                )
            }
            SpacerHeight(16.dp)
        }
    }
}

@Composable
private fun ConnectionCard(connection: ConnectionState, paired: Boolean, onOpenPairing: () -> Unit) {
    val colors = EkTheme.colors
    val icon: ImageVector
    val tint: Color
    val title: String
    val subtitle: String
    val pill: String
    val pillIcon: ImageVector?

    when {
        !paired -> {
            icon = EkspertizaIcons.QrCode
            tint = colors.accent
            title = "Telefon nije uparen"
            subtitle = "Skenirajte QR kod na računaru da povežete telefon."
            pill = "Upari"
            pillIcon = EkspertizaIcons.QrCode
        }
        connection.connected -> {
            icon = EkspertizaIcons.Wifi
            tint = colors.success
            title = "Povezano sa računarom"
            subtitle = if (connection.target != null) "Otvoren nalog ${connection.target.orderNo}" else "Nema otvorenog naloga — fotografije idu u „Nedodeljene“."
            pill = "Aktivno"
            pillIcon = null
        }
        connection.connecting -> {
            icon = EkspertizaIcons.Wifi
            tint = colors.accent
            title = "Tražim računar…"
            subtitle = "Automatski pronalazim upareni računar na mreži."
            pill = "Traži"
            pillIcon = null
        }
        else -> {
            icon = EkspertizaIcons.WifiOff
            tint = colors.warning
            title = "Računar nije dostupan"
            subtitle = "Fotografije ostaju na telefonu i čekaju vezu."
            pill = "Prekinuto"
            pillIcon = null
        }
    }

    FluentCard(
        modifier = Modifier.fillMaxWidth(),
        onClick = if (!paired) onOpenPairing else null,
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 13.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconBadge(icon, tint, size = 40.dp, iconSize = 19.dp)
            SpacerWidth(12.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(title, style = EkText.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                SpacerHeight(2.dp)
                Text(subtitle, style = EkText.small, color = colors.textMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            SpacerWidth(8.dp)
            StatusPill(pill, tint, icon = pillIcon)
        }
    }
}

@Composable
private fun ActiveOrderCard(connection: ConnectionState, paired: Boolean) {
    val colors = EkTheme.colors
    val target: TargetInfo? = if (connection.connected) connection.target else null
    val hasOrder = target != null
    val subtitle = when {
        !paired -> "Uparite telefon da biste preuzeli nalog sa računara."
        hasOrder -> "Fotografije se automatski dodaju u ovaj nalog."
        connection.connected -> "Fotografije idu u „Nedodeljene“ dok se nalog ne otvori na računaru."
        else -> "Kada se veza uspostavi, nalog se preuzima sa računara."
    }

    FluentCard(
        modifier = Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 18.dp, vertical = 16.dp),
    ) {
        SectionLabel("Aktivan nalog")
        SpacerHeight(7.dp)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                if (target != null) {
                    Text(
                        target.orderNo,
                        style = EkText.hero,
                        color = colors.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                } else {
                    Text(
                        "Nema otvorenog naloga",
                        style = EkText.title.copy(fontSize = 21.sp, lineHeight = 27.sp),
                        color = colors.text,
                    )
                }
                SpacerHeight(4.dp)
                Text(subtitle, style = EkText.small, color = colors.textMuted)
            }
            SpacerWidth(12.dp)
            IconBadge(
                icon = if (hasOrder) EkspertizaIcons.Monitor else EkspertizaIcons.Inbox,
                tint = if (hasOrder) colors.accent else colors.textMuted,
                size = 46.dp,
                iconSize = 22.dp,
                shape = androidx.compose.foundation.shape.RoundedCornerShape(13.dp),
            )
        }
    }
}

@Composable
private fun CaptureButton(onClick: () -> Unit) {
    val colors = EkTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.965f else 1f, tween(120), label = "capturePress")

    Box(
        modifier = Modifier.fillMaxWidth(),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .size(154.dp)
                .border(1.dp, colors.accent.copy(alpha = 0.18f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier
                    .size(138.dp)
                    .graphicsLayer {
                        scaleX = scale
                        scaleY = scale
                    }
                    .shadow(
                        elevation = 16.dp,
                        shape = CircleShape,
                        ambientColor = colors.accent.copy(alpha = 0.35f),
                        spotColor = colors.accent.copy(alpha = 0.35f),
                    )
                    .clip(CircleShape)
                    .background(Brush.linearGradient(listOf(colors.accent, colors.accentSecondary)))
                    .clickable(
                        interactionSource = interaction,
                        indication = null,
                        role = Role.Button,
                        onClick = onClick,
                    )
                    .semantics { contentDescription = "Otvori kameru i fotografiši" },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier = Modifier
                        .size(122.dp)
                        .border(1.dp, Color.White.copy(alpha = 0.22f), CircleShape),
                )
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(
                        EkspertizaIcons.Camera,
                        contentDescription = null,
                        tint = colors.onAccent,
                        modifier = Modifier.size(44.dp),
                    )
                    SpacerHeight(3.dp)
                    Text(
                        "Fotografiši",
                        color = colors.onAccent,
                        fontSize = 14.sp,
                        lineHeight = 18.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

@Composable
private fun StatsRow(pendingCount: Int, deliveredCount: Int) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        MetricCard(
            modifier = Modifier.weight(1f),
            label = "Na čekanju",
            value = pendingCount,
            hint = "čeka slanje ili obradu",
            icon = EkspertizaIcons.Wait,
            tint = if (pendingCount > 0) EkTheme.colors.warning else EkTheme.colors.textFaint,
        )
        MetricCard(
            modifier = Modifier.weight(1f),
            label = "Preneto",
            value = deliveredCount,
            hint = "uspešno poslato na računar",
            icon = EkspertizaIcons.CircleCheck,
            tint = if (deliveredCount > 0) EkTheme.colors.success else EkTheme.colors.textFaint,
        )
    }
}

@Composable
private fun MetricCard(
    modifier: Modifier,
    label: String,
    value: Int,
    hint: String,
    icon: ImageVector,
    tint: Color,
) {
    val colors = EkTheme.colors
    FluentCard(modifier = modifier, contentPadding = PaddingValues(14.dp), elevation = 1.dp) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(17.dp))
            SpacerWidth(7.dp)
            Text(label, style = EkText.label, color = colors.textMuted)
        }
        SpacerHeight(8.dp)
        Text(value.toString(), style = EkText.metric, color = colors.text)
        SpacerHeight(1.dp)
        Text(hint, style = EkText.tiny, color = colors.textFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun QuickAccessRow(
    totalCount: Int,
    unassignedCount: Int,
    onOpenGallery: () -> Unit,
    onOpenUnassigned: () -> Unit,
) {
    val colors = EkTheme.colors
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        QuickTile(
            modifier = Modifier.weight(1f),
            icon = EkspertizaIcons.Photo,
            tint = colors.accent,
            title = "Galerija",
            subtitle = if (totalCount == 0) "Nema fotografija" else "$totalCount ${photoWord(totalCount)}",
            onClick = onOpenGallery,
        )
        QuickTile(
            modifier = Modifier.weight(1f),
            icon = EkspertizaIcons.Inbox,
            tint = if (unassignedCount > 0) colors.warning else colors.textMuted,
            title = "Nedodeljene",
            subtitle = if (unassignedCount == 0) "Sve imaju nalog" else "$unassignedCount čeka nalog",
            onClick = onOpenUnassigned,
        )
    }
}

@Composable
private fun QuickTile(
    modifier: Modifier,
    icon: ImageVector,
    tint: Color,
    title: String,
    subtitle: String,
    onClick: () -> Unit,
) {
    val colors = EkTheme.colors
    FluentCard(
        modifier = modifier,
        onClick = onClick,
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 13.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconBadge(icon, tint, size = 36.dp, iconSize = 18.dp, shape = androidx.compose.foundation.shape.RoundedCornerShape(10.dp))
            SpacerWidth(9.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(title, style = EkText.label, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                SpacerHeight(2.dp)
                Text(subtitle, style = EkText.tiny, color = colors.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

private fun photoWord(count: Int): String = when {
    count % 10 == 1 && count % 100 != 11 -> "fotografija"
    count % 10 in 2..4 && count % 100 !in 12..14 -> "fotografije"
    else -> "fotografija"
}
