package com.ekspertizacamera.poc.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.ekspertizacamera.poc.ui.theme.EkColors
import com.ekspertizacamera.poc.ui.theme.EkText
import com.ekspertizacamera.poc.ui.theme.EkTheme
import androidx.compose.ui.graphics.Shape

/** Subtle Mica-like surface: flat WinUI background with restrained accent glows at the top. */
@Composable
fun MicaBackground(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val colors = EkTheme.colors
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(colors.background)
            .drawBehind {
                drawRect(colors.background)
                val topGlow = if (colors.isDark) 0.20f else 0.075f
                val secondGlow = if (colors.isDark) 0.12f else 0.04f
                drawRect(
                    brush = Brush.radialGradient(
                        colors = listOf(colors.accent.copy(alpha = topGlow), Color.Transparent),
                        center = Offset(size.width * 0.04f, -size.height * 0.02f),
                        radius = size.width * 1.05f,
                    )
                )
                drawRect(
                    brush = Brush.radialGradient(
                        colors = listOf(colors.accentSecondary.copy(alpha = secondGlow), Color.Transparent),
                        center = Offset(size.width * 0.98f, size.height * 0.05f),
                        radius = size.width * 0.85f,
                    )
                )
            },
        content = content,
    )
}

@Composable
fun FluentCard(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    shape: Shape = RoundedCornerShape(12.dp),
    contentPadding: PaddingValues = PaddingValues(16.dp),
    elevation: Dp = 1.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = EkTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (onClick != null && pressed) 0.985f else 1f,
        animationSpec = tween(110),
        label = "fluentCardPress",
    )
    val background = when {
        onClick != null && pressed -> colors.cardPressed
        else -> colors.card
    }
    var base = modifier
        .shadow(elevation, shape, clip = false, ambientColor = colors.shadow, spotColor = colors.shadow)
        .clip(shape)
        .background(background, shape)
        .border(1.dp, colors.border, shape)
    if (onClick != null) {
        base = base
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clickable(
                interactionSource = interaction,
                indication = null,
                role = Role.Button,
                onClick = onClick,
            )
    }
    Column(modifier = base.padding(contentPadding), content = content)
}

@Composable
fun FluentIconButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = EkTheme.colors.text,
    filled: Boolean = true,
) {
    val colors = EkTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val shape = RoundedCornerShape(9.dp)
    Box(
        modifier = modifier
            .size(42.dp)
            .clip(shape)
            .background(
                when {
                    filled && pressed -> colors.cardPressed
                    filled -> colors.card
                    pressed -> colors.cardPressed.copy(alpha = 0.7f)
                    else -> Color.Transparent
                },
                shape,
            )
            .then(if (filled) Modifier.border(1.dp, colors.border, shape) else Modifier)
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
fun PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    height: Dp = 46.dp,
) {
    val colors = EkTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed && enabled) 0.98f else 1f, tween(100), label = "primaryPress")
    val brush = if (enabled) {
        Brush.linearGradient(listOf(colors.accent, colors.accentSecondary))
    } else {
        Brush.linearGradient(listOf(colors.borderStrong, colors.borderStrong))
    }
    Row(
        modifier = modifier
            .height(height)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                alpha = if (enabled) 1f else 0.55f
            }
            .shadow(if (enabled) 5.dp else 0.dp, RoundedCornerShape(10.dp), ambientColor = colors.accent.copy(alpha = 0.35f), spotColor = colors.accent.copy(alpha = 0.35f))
            .clip(RoundedCornerShape(10.dp))
            .background(brush)
            .clickable(
                enabled = enabled,
                interactionSource = interaction,
                indication = null,
                role = Role.Button,
                onClick = onClick,
            )
            .padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = colors.onAccent, modifier = Modifier.size(18.dp))
            SpacerWidth(8.dp)
        }
        Text(text, color = colors.onAccent, style = EkText.label, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun SecondaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    tint: Color = EkTheme.colors.text,
    height: Dp = 44.dp,
) {
    val colors = EkTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val shape = RoundedCornerShape(9.dp)
    Row(
        modifier = modifier
            .height(height)
            .clip(shape)
            .background(if (pressed) colors.cardPressed else colors.cardHover, shape)
            .border(1.dp, colors.borderStrong, shape)
            .clickable(
                enabled = enabled,
                interactionSource = interaction,
                indication = null,
                role = Role.Button,
                onClick = onClick,
            )
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(17.dp))
            SpacerWidth(8.dp)
        }
        Text(text, color = tint, style = EkText.label, fontWeight = FontWeight.Medium)
    }
}

@Composable
fun StatusPill(
    text: String,
    color: Color,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
) {
    Row(
        modifier = modifier
            .clip(CircleShape)
            .background(color.copy(alpha = 0.13f))
            .padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(13.dp))
            SpacerWidth(5.dp)
        } else {
            Box(Modifier.size(6.dp).clip(CircleShape).background(color))
            SpacerWidth(6.dp)
        }
        Text(text, color = color, fontSize = 11.5.sp, lineHeight = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun SectionLabel(text: String, modifier: Modifier = Modifier, color: Color = EkTheme.colors.textMuted) {
    Text(
        text = text.uppercase(),
        style = EkText.section,
        color = color,
        modifier = modifier,
    )
}

@Composable
fun FluentProgressBar(
    progress: Float,
    modifier: Modifier = Modifier,
    color: Color = EkTheme.colors.accent,
    trackColor: Color = EkTheme.colors.divider,
    height: Dp = 4.dp,
) {
    val fraction = progress.coerceIn(0f, 1f)
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(height)
            .clip(CircleShape)
            .background(trackColor)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(fraction)
                .height(height)
                .clip(CircleShape)
                .background(color)
        )
    }
}

@Composable
fun IconBadge(
    icon: ImageVector,
    tint: Color,
    modifier: Modifier = Modifier,
    size: Dp = 40.dp,
    iconSize: Dp = 20.dp,
    shape: Shape = RoundedCornerShape(10.dp),
) {
    Box(
        modifier = modifier
            .size(size)
            .clip(shape)
            .background(tint.copy(alpha = 0.12f)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(iconSize))
    }
}

@Composable
fun EmptyState(
    icon: ImageVector,
    title: String,
    subtitle: String,
    modifier: Modifier = Modifier,
) {
    val colors = EkTheme.colors
    Column(
        modifier = modifier.fillMaxWidth().padding(horizontal = 28.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        IconBadge(icon, colors.textMuted, size = 64.dp, iconSize = 28.dp, shape = RoundedCornerShape(18.dp))
        SpacerHeight(14.dp)
        Text(title, style = EkText.title, color = colors.text, textAlign = TextAlign.Center)
        SpacerHeight(5.dp)
        Text(subtitle, style = EkText.small, color = colors.textMuted, textAlign = TextAlign.Center)
    }
}

@Composable
fun ConfirmDialog(
    title: String,
    text: String,
    confirmText: String,
    dismissText: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    destructive: Boolean = false,
) {
    val colors = EkTheme.colors
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.42f))
                .padding(horizontal = 26.dp),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 380.dp)
                    .fillMaxWidth()
                    .shadow(18.dp, RoundedCornerShape(16.dp), ambientColor = colors.shadow, spotColor = colors.shadow)
                    .clip(RoundedCornerShape(16.dp))
                    .background(colors.card)
                    .border(1.dp, colors.border, RoundedCornerShape(16.dp))
                    .padding(20.dp),
            ) {
                Text(title, style = EkText.title, color = colors.text)
                SpacerHeight(8.dp)
                Text(text, style = EkText.body, color = colors.textMuted)
                SpacerHeight(20.dp)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
                ) {
                    DialogButton(dismissText, onClick = onDismiss, primary = false, destructive = false)
                    DialogButton(
                        confirmText,
                        onClick = onConfirm,
                        primary = true,
                        destructive = destructive,
                    )
                }
            }
        }
    }
}

@Composable
private fun DialogButton(
    text: String,
    onClick: () -> Unit,
    primary: Boolean,
    destructive: Boolean,
) {
    val colors = EkTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val shape = RoundedCornerShape(9.dp)
    val bg = when {
        primary && destructive -> colors.error
        primary -> colors.accent
        pressed -> colors.cardPressed
        else -> colors.cardHover
    }
    val fg = when {
        primary -> if (destructive) Color.White else colors.onAccent
        else -> colors.text
    }
    Box(
        modifier = Modifier
            .height(40.dp)
            .clip(shape)
            .background(bg, shape)
            .then(if (!primary) Modifier.border(1.dp, colors.borderStrong, shape) else Modifier)
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, color = fg, style = EkText.label, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun SpacerHeight(height: Dp) {
    Box(Modifier.height(height))
}

@Composable
fun SpacerWidth(width: Dp) {
    Box(Modifier.width(width))
}

/** Keeps icon size explicit in accessibility calls without exposing decorative icons to TalkBack. */
fun Modifier.decorative(content: String): Modifier = semantics { contentDescription = content }

@Composable
fun EkspertizaBrandMark(modifier: Modifier = Modifier, size: Dp = 36.dp) {
    Image(
        painter = androidx.compose.ui.res.painterResource(com.ekspertizacamera.poc.R.drawable.ekspertiza_logo),
        contentDescription = "Ekspertiza",
        modifier = modifier.size(size),
    )
}

@Composable
fun CardHairline(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(1.dp).background(EkTheme.colors.divider))
}
