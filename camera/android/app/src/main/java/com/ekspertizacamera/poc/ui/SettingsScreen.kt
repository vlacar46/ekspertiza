package com.ekspertizacamera.poc.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ekspertizacamera.poc.ui.components.EkspertizaBrandMark
import com.ekspertizacamera.poc.ui.components.EkspertizaIcons
import com.ekspertizacamera.poc.ui.components.FluentCard
import com.ekspertizacamera.poc.ui.components.FluentIconButton
import com.ekspertizacamera.poc.ui.components.IconBadge
import com.ekspertizacamera.poc.ui.components.MicaBackground
import com.ekspertizacamera.poc.ui.components.SecondaryButton
import com.ekspertizacamera.poc.ui.components.SectionLabel
import com.ekspertizacamera.poc.ui.components.SpacerHeight
import com.ekspertizacamera.poc.ui.components.SpacerWidth
import com.ekspertizacamera.poc.ui.theme.EkText
import com.ekspertizacamera.poc.ui.theme.EkTheme

@Composable
fun SettingsScreen(
    vm: AppViewModel,
    onBack: () -> Unit,
    onOpenPairing: () -> Unit,
) {
    BackHandler(onBack = onBack)
    val colors = EkTheme.colors
    val pairing by vm.pairing.collectAsStateWithLifecycle()
    val connection by vm.connection.collectAsStateWithLifecycle()
    val themeMode by vm.themeMode.collectAsStateWithLifecycle()

    val connectionSummary = when {
        pairing == null -> "Telefon nije uparen"
        connection.connected -> "Povezano sa računarom"
        connection.connecting -> "Tražim računar…"
        else -> "Računar trenutno nije dostupan"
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
                SpacerWidth(6.dp)
                Text("Podešavanja", style = MaterialTheme.typography.titleLarge, color = colors.text)
            }
            SpacerHeight(8.dp)

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                FluentCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp)) {
                    SectionLabel("Povezivanje")
                    SpacerHeight(12.dp)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconBadge(
                            icon = EkspertizaIcons.Monitor,
                            tint = when {
                                pairing == null -> colors.textMuted
                                connection.connected -> colors.success
                                connection.connecting -> colors.accent
                                else -> colors.warning
                            },
                            size = 44.dp,
                            iconSize = 21.dp,
                            shape = RoundedCornerShape(12.dp),
                        )
                        SpacerWidth(12.dp)
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                pairing?.bridgeName ?: "Nije uparen računar",
                                style = EkText.title,
                                color = colors.text,
                            )
                            SpacerHeight(2.dp)
                            Text(connectionSummary, style = EkText.small, color = colors.textMuted)
                        }
                    }
                    SpacerHeight(14.dp)
                    SecondaryButton(
                        text = if (pairing == null) "Upari telefon (QR)" else "Upari telefon ponovo (QR)",
                        onClick = onOpenPairing,
                        modifier = Modifier.fillMaxWidth(),
                        icon = EkspertizaIcons.QrCode,
                    )
                    SpacerHeight(10.dp)
                    Row(verticalAlignment = Alignment.Top) {
                        Icon(
                            EkspertizaIcons.Lock,
                            contentDescription = null,
                            tint = colors.textFaint,
                            modifier = Modifier.size(14.dp).padding(top = 1.dp),
                        )
                        SpacerWidth(6.dp)
                        Text(
                            "Računar se pronalazi automatski na privatnoj mreži. IP adresa se ne unosi ručno; veza koristi TLS pinovanje i mTLS.",
                            style = EkText.tiny,
                            color = colors.textMuted,
                        )
                    }
                }

                FluentCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconBadge(EkspertizaIcons.Sun, colors.accent, size = 36.dp, iconSize = 18.dp, shape = RoundedCornerShape(10.dp))
                        SpacerWidth(10.dp)
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Izgled", style = EkText.title, color = colors.text)
                            Text("Tema aplikacije", style = EkText.tiny, color = colors.textMuted)
                        }
                    }
                    SpacerHeight(14.dp)
                    ThemeSelector(selected = themeMode, onSelect = { vm.setThemeMode(it) })
                }

                FluentCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp)) {
                    SectionLabel("O aplikaciji")
                    SpacerHeight(12.dp)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        EkspertizaBrandMark(size = 40.dp)
                        SpacerWidth(12.dp)
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Ekspertiza Camera", style = EkText.title, color = colors.text)
                            Text("Verzija 1.0.0", style = EkText.tiny, color = colors.textMuted)
                        }
                    }
                    SpacerHeight(12.dp)
                    Text(
                        "Mobilni dodatak za fotografisanje servisnih naloga. Originalne fotografije ostaju sačuvane na telefonu dok ih sami ne obrišete.",
                        style = EkText.small,
                        color = colors.textMuted,
                    )
                }

                Text(
                    "Sve fotografije, podešavanja i evidencija čuvaju se lokalno na telefonu. Nema cloud servisa niti korisničkih naloga.",
                    style = EkText.tiny,
                    color = colors.textFaint,
                    modifier = Modifier.padding(horizontal = 4.dp, vertical = 4.dp),
                )
                SpacerHeight(16.dp)
            }
        }
    }
}

@Composable
private fun ThemeSelector(selected: ThemeMode, onSelect: (ThemeMode) -> Unit) {
    val colors = EkTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(11.dp))
            .background(colors.cardHover)
            .border(1.dp, colors.border, RoundedCornerShape(11.dp))
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        ThemeChoice(
            label = "Sistem",
            icon = EkspertizaIcons.Monitor,
            selected = selected == ThemeMode.SYSTEM,
            modifier = Modifier.weight(1f),
            onClick = { onSelect(ThemeMode.SYSTEM) },
        )
        ThemeChoice(
            label = "Svetla",
            icon = EkspertizaIcons.Sun,
            selected = selected == ThemeMode.LIGHT,
            modifier = Modifier.weight(1f),
            onClick = { onSelect(ThemeMode.LIGHT) },
        )
        ThemeChoice(
            label = "Tamna",
            icon = EkspertizaIcons.Moon,
            selected = selected == ThemeMode.DARK,
            modifier = Modifier.weight(1f),
            onClick = { onSelect(ThemeMode.DARK) },
        )
    }
}

@Composable
private fun ThemeChoice(
    label: String,
    icon: ImageVector,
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
            .background(if (selected) colors.card else Color.Transparent)
            .then(if (selected) Modifier.border(1.dp, colors.borderStrong, shape) else Modifier)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                role = Role.RadioButton,
                onClick = onClick,
            ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        Icon(
            icon,
            contentDescription = null,
            tint = if (selected) colors.accent else colors.textMuted,
            modifier = Modifier.size(15.dp),
        )
        SpacerWidth(5.dp)
        Text(
            label,
            style = EkText.tiny.copy(fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium, fontSize = 12.sp),
            color = if (selected) colors.text else colors.textMuted,
        )
    }
}
