package com.ekspertizacamera.poc.ui.components

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

/**
 * Line icons used by Ekspertiza.
 *
 * The symbols marked "existing" are the exact Lucide symbols embedded in the
 * desktop Ekspertiza index.html (ISC licence). Symbols without an existing desktop
 * counterpart are official Lucide glyphs from the same icon pack, not custom drawings.
 * All of them share the 24-unit grid, 1.8 stroke and round caps used by `.ic` in style.css.
 */
object EkspertizaIcons {
    private const val STROKE = 1.8f

    val Camera: ImageVector by lazy {
        icon(
            "Camera",
            "M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z",
            circle(12f, 13f, 3f),
        )
    }

    val QrCode: ImageVector by lazy {
        icon(
            "QrCode",
            roundRect(3f, 3f, 5f, 5f, 1f),
            roundRect(16f, 3f, 5f, 5f, 1f),
            roundRect(3f, 16f, 5f, 5f, 1f),
            "M21 16h-3a2 2 0 0 0-2 2v3",
            "M21 21v.01",
            "M12 7v3a2 2 0 0 1-2 2H7",
            "M3 12h.01",
            "M12 3h.01",
            "M12 16v.01",
            "M16 12h1",
            "M21 12v.01",
            "M12 21v-1",
        )
    }

    val RefreshCw: ImageVector by lazy {
        icon(
            "RefreshCw",
            "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",
            "M21 3v5h-5",
            "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",
            "M8 16H3v5",
        )
    }

    val Wifi: ImageVector by lazy {
        icon(
            "Wifi",
            "M12 20h.01",
            "M2 8.82a15 15 0 0 1 20 0",
            "M5 12.859a10 10 0 0 1 14 0",
            "M8.5 16.429a5 5 0 0 1 7 0",
        )
    }

    val WifiOff: ImageVector by lazy {
        icon(
            "WifiOff",
            "M12 20h.01",
            "M8.5 16.429a5 5 0 0 1 7 0",
            "M5 12.859a10 10 0 0 1 5.17-2.69",
            "M19 12.859a10 10 0 0 0-2.007-1.523",
            "M2 8.82a15 15 0 0 1 4.177-2.643",
            "M22 8.82a15 15 0 0 0-11.288-3.764",
            "m2 2 20 20",
        )
    }

    val Sun: ImageVector by lazy {
        icon(
            "Sun",
            circle(12f, 12f, 4f),
            "M12 2v2",
            "M12 20v2",
            "m4.93 4.93 1.41 1.41",
            "m17.66 17.66 1.41 1.41",
            "M2 12h2",
            "M20 12h2",
            "m6.34 17.66-1.41 1.41",
            "m19.07 4.93-1.41 1.41",
        )
    }

    val Moon: ImageVector by lazy {
        icon(
            "Moon",
            "M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401",
        )
    }

    val CircleAlert: ImageVector by lazy {
        icon(
            "CircleAlert",
            circle(12f, 12f, 10f),
            "M12 8v4",
            "M12 16h.01",
        )
    }

    val CircleCheck: ImageVector by lazy {
        icon(
            "CircleCheck",
            circle(12f, 12f, 10f),
            "m16 9-5.5 5.5L8 12",
        )
    }

    val Inbox: ImageVector by lazy {
        icon(
            "Inbox",
            "M22 12h-6l-2 3h-4l-2-3H2",
            "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11",
        )
    }

    val Monitor: ImageVector by lazy {
        icon(
            "Monitor",
            roundRect(2f, 3f, 20f, 14f, 2f),
            "M8 21h8",
            "M12 17v4",
        )
    }

    val LoaderCircle: ImageVector by lazy {
        icon("LoaderCircle", "M21 12a9 9 0 1 1-6.219-8.56")
    }

    val Photo: ImageVector by lazy { // existing desktop symbol i-photo
        icon(
            "Photo",
            roundRect(3f, 3f, 18f, 18f, 2f),
            circle(9f, 9f, 2f),
            "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21",
        )
    }

    val Upload: ImageVector by lazy { // existing desktop symbol i-upload
        icon(
            "Upload",
            "M12 3v12",
            "m17 8-5-5-5 5",
            "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",
        )
    }

    val Wait: ImageVector by lazy { // existing desktop symbol i-wait
        icon(
            "Wait",
            "M5 22h14",
            "M5 2h14",
            "M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22",
            "M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2",
        )
    }

    val Check: ImageVector by lazy { // existing desktop symbol i-check
        icon("Check", "M20 6 9 17l-5-5")
    }

    val X: ImageVector by lazy { // existing desktop symbol i-x
        icon("X", "M18 6 6 18", "m6 6 12 12")
    }

    val Gear: ImageVector by lazy { // existing desktop symbol i-gear
        icon(
            "Gear",
            "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915",
            circle(12f, 12f, 3f),
        )
    }

    val Trash: ImageVector by lazy { // existing desktop symbol i-trash
        icon(
            "Trash",
            "M10 11v6",
            "M14 11v6",
            "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6",
            "M3 6h18",
            "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
        )
    }

    val Back: ImageVector by lazy { // existing desktop symbol i-back
        icon("Back", "m12 19-7-7 7-7", "M19 12H5")
    }

    val Add: ImageVector by lazy { // existing desktop symbol i-add
        icon("Add", "M5 12h14", "M12 5v14")
    }

    val Lock: ImageVector by lazy { // existing desktop symbol i-lock
        icon("Lock", roundRect(3f, 11f, 18f, 11f, 2f), "M7 11V7a5 5 0 0 1 10 0v4")
    }

    val ChevronRight: ImageVector by lazy { // official Lucide glyph from the same pack
        icon("ChevronRight", "m9 18 6-6-6-6")
    }

    val Zap: ImageVector by lazy { // official Lucide flash glyph (camera flash control)
        icon(
            "Zap",
            "M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z",
        )
    }

    val ZapOff: ImageVector by lazy { // official Lucide flash-off glyph
        icon(
            "ZapOff",
            "M10.768 5.111 13.44 2.44a1.5 1.5 0 0 1 2.474 1.561l-1.633 4.625",
            "m18.889 13.232.672-.672A1.5 1.5 0 0 0 18.5 10h-2.844",
            "m2 2 20 20",
            "m7.94 7.94-3.5 3.499A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l5.5-5.5",
        )
    }

    private fun icon(name: String, vararg paths: String): ImageVector {
        val builder = ImageVector.Builder(
            name = name,
            defaultWidth = 24.dp,
            defaultHeight = 24.dp,
            viewportWidth = 24f,
            viewportHeight = 24f,
        )
        paths.forEach { d ->
            builder.addPath(
                pathData = PathParser().parsePathString(d).toNodes(),
                fill = null,
                stroke = SolidColor(Color.Black),
                strokeLineWidth = STROKE,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
        }
        return builder.build()
    }

    private fun circle(cx: Float, cy: Float, r: Float): String =
        "M${cx - r} ${cy}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0Z"

    private fun roundRect(x: Float, y: Float, w: Float, h: Float, r: Float): String =
        "M${x + r} ${y}H${x + w - r}A$r $r 0 0 1 ${x + w} ${y + r}V${y + h - r}A$r $r 0 0 1 ${x + w - r} ${y + h}H${x + r}A$r $r 0 0 1 $x ${y + h - r}V${y + r}A$r $r 0 0 1 ${x + r} ${y}Z"
}
