package com.ekspertizacamera.poc.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Palette and typography derived from the Windows Ekspertiza stylesheet:
 * Windows 11 Fluent / WinUI surfaces, Segoe-like system typography, the blue accent
 * (#2563eb light / #6ea0ff dark) and the same green/red status colours.
 * Segoe UI Variable is not redistributable on Android, so the platform sans-serif
 * (Roboto) is used with WinUI-like weights and spacing.
 */
@Immutable
data class EkColors(
    val isDark: Boolean,
    val background: Color,
    val layer: Color,
    val card: Color,
    val cardHover: Color,
    val cardPressed: Color,
    val text: Color,
    val textMuted: Color,
    val textFaint: Color,
    val border: Color,
    val borderStrong: Color,
    val accent: Color,
    val accentHover: Color,
    val accentSecondary: Color,
    val onAccent: Color,
    val success: Color,
    val successSoft: Color,
    val error: Color,
    val errorSoft: Color,
    val warning: Color,
    val warningSoft: Color,
    val shadow: Color,
    val divider: Color,
)

val LightEkColors = EkColors(
    isDark = false,
    background = Color(0xFFF3F4F7),
    layer = Color(0xFFFAFBFC),
    card = Color(0xFFFFFFFF),
    cardHover = Color(0xFFF5F6F9),
    cardPressed = Color(0xFFECEEF3),
    text = Color(0xFF15171C),
    textMuted = Color(0xFF5B6170),
    textFaint = Color(0xFF8A909E),
    border = Color(0xFFE4E6EC),
    borderStrong = Color(0xFFCFD3DC),
    accent = Color(0xFF2563EB),
    accentHover = Color(0xFF3B74F0),
    accentSecondary = Color(0xFF5B5FF0),
    onAccent = Color(0xFFFFFFFF),
    success = Color(0xFF0F7B0F),
    successSoft = Color(0xFFE6F2E6),
    error = Color(0xFFC42B1C),
    errorSoft = Color(0xFFFBEAE8),
    warning = Color(0xFFC77700),
    warningSoft = Color(0xFFFFF4E0),
    shadow = Color(0x14000000),
    divider = Color(0xFFE9EBF0),
)

val DarkEkColors = EkColors(
    isDark = true,
    background = Color(0xFF0E1013),
    layer = Color(0xFF13161B),
    card = Color(0xFF1A1E25),
    cardHover = Color(0xFF222731),
    cardPressed = Color(0xFF2A303B),
    text = Color(0xFFF2F4F8),
    textMuted = Color(0xFFB4BAC6),
    textFaint = Color(0xFF7D8594),
    border = Color(0xFF272C36),
    borderStrong = Color(0xFF3A414E),
    accent = Color(0xFF6EA0FF),
    accentHover = Color(0xFF5B8FF0),
    accentSecondary = Color(0xFF8B9BFB),
    onAccent = Color(0xFF081120),
    success = Color(0xFF6CCB5F),
    successSoft = Color(0xFF16281A),
    error = Color(0xFFFF8A98),
    errorSoft = Color(0xFF331A1F),
    warning = Color(0xFFF0A830),
    warningSoft = Color(0xFF2D2415),
    shadow = Color(0x80000000),
    divider = Color(0xFF232831),
)

val LocalEkColors = staticCompositionLocalOf { LightEkColors }

object EkTheme {
    val colors: EkColors
        @Composable
        @ReadOnlyComposable
        get() = LocalEkColors.current
}

private val EkFont = FontFamily.SansSerif

private val EkTypography = Typography(
    displayLarge = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.Bold, fontSize = 36.sp, lineHeight = 42.sp, letterSpacing = (-0.6).sp),
    displaySmall = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.SemiBold, fontSize = 28.sp, lineHeight = 34.sp, letterSpacing = (-0.4).sp),
    headlineMedium = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.SemiBold, fontSize = 22.sp, lineHeight = 28.sp, letterSpacing = (-0.2).sp),
    titleLarge = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.SemiBold, fontSize = 20.sp, lineHeight = 26.sp, letterSpacing = (-0.15).sp),
    titleMedium = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, lineHeight = 22.sp),
    titleSmall = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, lineHeight = 20.sp),
    bodyLarge = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 22.sp),
    bodyMedium = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.Normal, fontSize = 13.5.sp, lineHeight = 19.sp),
    bodySmall = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.Normal, fontSize = 12.sp, lineHeight = 16.sp),
    labelLarge = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, lineHeight = 18.sp),
    labelMedium = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 16.sp, letterSpacing = 0.1.sp),
    labelSmall = TextStyle(fontFamily = EkFont, fontWeight = FontWeight.SemiBold, fontSize = 10.5.sp, lineHeight = 14.sp, letterSpacing = 0.8.sp),
)

private val EkShapes = Shapes(
    extraSmall = RoundedCornerShape(6.dp),
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp),
    extraLarge = RoundedCornerShape(22.dp),
)

@Composable
fun EkspertizaTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val colors = if (darkTheme) DarkEkColors else LightEkColors
    val scheme = if (darkTheme) {
        darkColorScheme(
            primary = colors.accent,
            onPrimary = colors.onAccent,
            secondary = colors.accentSecondary,
            background = colors.background,
            surface = colors.card,
            onSurface = colors.text,
            surfaceVariant = colors.cardHover,
            onSurfaceVariant = colors.textMuted,
            outline = colors.borderStrong,
            error = colors.error,
        )
    } else {
        lightColorScheme(
            primary = colors.accent,
            onPrimary = colors.onAccent,
            secondary = colors.accentSecondary,
            background = colors.background,
            surface = colors.card,
            onSurface = colors.text,
            surfaceVariant = colors.cardHover,
            onSurfaceVariant = colors.textMuted,
            outline = colors.borderStrong,
            error = colors.error,
        )
    }
    CompositionLocalProvider(LocalEkColors provides colors) {
        MaterialTheme(
            colorScheme = scheme,
            typography = EkTypography,
            shapes = EkShapes,
            content = content,
        )
    }
}

/** Short, reusable text styles that match the Windows Ekspertiza hierarchy. */
object EkText {
    val section = TextStyle(
        fontFamily = EkFont,
        fontWeight = FontWeight.SemiBold,
        fontSize = 11.sp,
        lineHeight = 14.sp,
        letterSpacing = 0.9.sp,
    )
    val hero = TextStyle(
        fontFamily = EkFont,
        fontWeight = FontWeight.Bold,
        fontSize = 34.sp,
        lineHeight = 40.sp,
        letterSpacing = (-0.6).sp,
    )
    val metric = TextStyle(
        fontFamily = EkFont,
        fontWeight = FontWeight.Bold,
        fontSize = 30.sp,
        lineHeight = 34.sp,
        letterSpacing = (-0.4).sp,
    )
    val title = TextStyle(
        fontFamily = EkFont,
        fontWeight = FontWeight.SemiBold,
        fontSize = 17.sp,
        lineHeight = 23.sp,
        letterSpacing = (-0.1).sp,
    )
    val body = TextStyle(
        fontFamily = EkFont,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    )
    val small = TextStyle(
        fontFamily = EkFont,
        fontWeight = FontWeight.Normal,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
    )
    val tiny = TextStyle(
        fontFamily = EkFont,
        fontWeight = FontWeight.Normal,
        fontSize = 11.5.sp,
        lineHeight = 15.sp,
    )
    val label = TextStyle(
        fontFamily = EkFont,
        fontWeight = FontWeight.SemiBold,
        fontSize = 13.sp,
        lineHeight = 18.sp,
    )
}
