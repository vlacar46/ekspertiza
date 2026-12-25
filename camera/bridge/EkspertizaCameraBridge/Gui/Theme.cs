using System.Drawing.Drawing2D;
using System.Drawing.Text;
using Microsoft.Win32;

namespace EkspertizaCameraBridge.Gui;

internal sealed class Palette
{
    public bool Dark { get; init; }
    public Color Background { get; init; }
    public Color Layer { get; init; }
    public Color Card { get; init; }
    public Color CardHover { get; init; }
    public Color CardPressed { get; init; }
    public Color Text { get; init; }
    public Color TextMuted { get; init; }
    public Color TextFaint { get; init; }
    public Color Border { get; init; }
    public Color BorderStrong { get; init; }
    public Color Accent { get; init; }
    public Color AccentHover { get; init; }
    public Color AccentSecondary { get; init; }
    public Color OnAccent { get; init; }
    public Color Success { get; init; }
    public Color SuccessSoft { get; init; }
    public Color Error { get; init; }
    public Color ErrorSoft { get; init; }
    public Color Warning { get; init; }
    public Color WarningSoft { get; init; }
    public Color Shadow { get; init; }
    public Color Divider { get; init; }
    public Color ChipNeutral { get; init; }
}

internal enum ThemeMode { System, Light, Dark }

internal static class UiTheme
{
    public static Palette Light { get; } = new()
    {
        Dark = false,
        Background = FromHex("#F3F4F7"), Layer = FromHex("#FAFBFC"), Card = FromHex("#FFFFFF"),
        CardHover = FromHex("#F5F6F9"), CardPressed = FromHex("#ECEEF3"), Text = FromHex("#15171C"),
        TextMuted = FromHex("#5B6170"), TextFaint = FromHex("#8A909E"), Border = FromHex("#E4E6EC"),
        BorderStrong = FromHex("#CFD3DC"), Accent = FromHex("#2563EB"), AccentHover = FromHex("#3B74F0"),
        AccentSecondary = FromHex("#5B5FF0"), OnAccent = Color.White, Success = FromHex("#0F7B0F"),
        SuccessSoft = FromHex("#E6F2E6"), Error = FromHex("#C42B1C"), ErrorSoft = FromHex("#FBEAE8"),
        Warning = FromHex("#C77700"), WarningSoft = FromHex("#FFF4E0"), Shadow = Color.FromArgb(20, 0, 0, 0),
        Divider = FromHex("#E9EBF0"), ChipNeutral = FromHex("#EDF0F5"),
    };

    public static Palette Dark { get; } = new()
    {
        Dark = true,
        Background = FromHex("#0E1013"), Layer = FromHex("#13161B"), Card = FromHex("#1A1E25"),
        CardHover = FromHex("#222731"), CardPressed = FromHex("#2A303B"), Text = FromHex("#F2F4F8"),
        TextMuted = FromHex("#B4BAC6"), TextFaint = FromHex("#7D8594"), Border = FromHex("#272C36"),
        BorderStrong = FromHex("#3A414E"), Accent = FromHex("#6EA0FF"), AccentHover = FromHex("#5B8FF0"),
        AccentSecondary = FromHex("#8B9BFB"), OnAccent = FromHex("#081120"), Success = FromHex("#6CCB5F"),
        SuccessSoft = FromHex("#16281A"), Error = FromHex("#FF8A98"), ErrorSoft = FromHex("#331A1F"),
        Warning = FromHex("#F0A830"), WarningSoft = FromHex("#2D2415"), Shadow = Color.FromArgb(128, 0, 0, 0),
        Divider = FromHex("#232831"), ChipNeutral = FromHex("#252B35"),
    };

    public static ThemeMode Mode { get; private set; } = ThemeMode.System;
    public static Palette Palette => Mode == ThemeMode.Dark || (Mode == ThemeMode.System && IsSystemDark()) ? Dark : Light;
    public static event Action? Changed;

    public static void SetMode(ThemeMode mode, bool raiseEvent = true)
    {
        if (Mode == mode) return;
        Mode = mode;
        if (raiseEvent) Changed?.Invoke();
    }

    public static void Toggle()
    {
        var next = Palette.Dark ? ThemeMode.Light : ThemeMode.Dark;
        SetMode(next);
    }

    public static bool IsSystemDark()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            object? v = key?.GetValue("AppsUseLightTheme");
            if (v is int i) return i == 0;
        }
        catch { }
        return false;
    }

    public static Color FromHex(string hex)
    {
        hex = hex.TrimStart('#');
        int a = 255, r = 0, g = 0, b = 0;
        if (hex.Length == 8)
        {
            a = Convert.ToInt32(hex[..2], 16); hex = hex[2..];
        }
        if (hex.Length == 6)
        {
            r = Convert.ToInt32(hex[..2], 16); g = Convert.ToInt32(hex[2..4], 16); b = Convert.ToInt32(hex[4..6], 16);
        }
        return Color.FromArgb(a, r, g, b);
    }

    public static Color Mix(Color a, Color b, float t)
    {
        t = Math.Clamp(t, 0f, 1f);
        return Color.FromArgb((int)(a.A + (b.A - a.A) * t), (int)(a.R + (b.R - a.R) * t),
            (int)(a.G + (b.G - a.G) * t), (int)(a.B + (b.B - a.B) * t));
    }

    public static Color WithAlpha(Color c, int alpha) => Color.FromArgb(Math.Clamp(alpha, 0, 255), c.R, c.G, c.B);

    public static GraphicsPath RoundedPath(RectangleF r, float radius)
    {
        var path = new GraphicsPath();
        float radiusMax = Math.Min(r.Width, r.Height) / 2f;
        radius = Math.Max(0, Math.Min(radius, radiusMax));
        if (radius <= 0.01f)
        {
            path.AddRectangle(r);
            return path;
        }
        float d = radius * 2f;
        path.AddArc(r.X, r.Y, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    public static void FillRounded(Graphics g, RectangleF rect, float radius, Color color)
    {
        using var path = RoundedPath(rect, radius);
        using var b = new SolidBrush(color);
        g.FillPath(b, path);
    }

    public static void StrokeRounded(Graphics g, RectangleF rect, float radius, Color color, float width = 1f)
    {
        rect = new RectangleF(rect.X + width / 2f, rect.Y + width / 2f, rect.Width - width, rect.Height - width);
        using var path = RoundedPath(rect, Math.Max(0, radius - width / 2f));
        using var p = new Pen(color, width);
        g.DrawPath(p, path);
    }

    public static void FillAndStrokeRounded(Graphics g, RectangleF rect, float radius, Color fill, Color border, float borderWidth = 1f)
    {
        FillRounded(g, rect, radius, fill);
        if (borderWidth > 0) StrokeRounded(g, rect, radius, border, borderWidth);
    }

    public static void DrawAccentGradient(Graphics g, RectangleF rect, float radius, Palette p)
    {
        using var path = RoundedPath(rect, radius);
        using var brush = new LinearGradientBrush(rect,
            p.Accent, p.AccentSecondary, 0f);
        g.FillPath(brush, path);
    }
}

internal static class UiFonts
{
    private static readonly string Family = PickFamily();
    private static string PickFamily()
    {
        try
        {
            using var installed = new InstalledFontCollection();
            var names = installed.Families.Select(f => f.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
            if (names.Contains("Segoe UI Variable Text")) return "Segoe UI Variable Text";
            if (names.Contains("Segoe UI Variable Display")) return "Segoe UI Variable Display";
            if (names.Contains("Segoe UI")) return "Segoe UI";
        }
        catch { }
        return "Segoe UI";
    }

    public static Font Display(float size, FontStyle style = FontStyle.Regular) => new(Family, size, style, GraphicsUnit.Point);
    public static readonly Font Hero = Display(24f, FontStyle.Bold);
    public static readonly Font PageTitle = Display(21f, FontStyle.Bold);
    public static readonly Font H2 = Display(13.5f, FontStyle.Bold);
    public static readonly Font H3 = Display(11f, FontStyle.Bold);
    public static readonly Font Body = Display(10f);
    public static readonly Font BodyBold = Display(10f, FontStyle.Bold);
    public static readonly Font Small = Display(9f);
    public static readonly Font SmallBold = Display(9f, FontStyle.Bold);
    public static readonly Font Tiny = Display(8.25f);
    public static readonly Font TinyBold = Display(8.25f, FontStyle.Bold);
    public static readonly Font Metric = Display(22f, FontStyle.Bold);
    public static readonly Font Mono = new("Cascadia Mono", 8.5f, GraphicsUnit.Point);
}

internal static class Draw
{
    public static void Text(Graphics g, string text, Font font, Color color, RectangleF rect,
        StringAlignment h = StringAlignment.Near, StringAlignment v = StringAlignment.Center, bool wrap = false, bool ellipsis = true)
    {
        using var brush = new SolidBrush(color);
        using var fmt = new StringFormat(StringFormat.GenericTypographic)
        {
            Alignment = h,
            LineAlignment = v,
            Trimming = ellipsis ? StringTrimming.EllipsisCharacter : StringTrimming.None,
            FormatFlags = wrap ? 0 : StringFormatFlags.NoWrap,
        };
        if (wrap)
        {
            fmt.Trimming = StringTrimming.EllipsisWord;
        }
        g.DrawString(text ?? "", font, brush, rect, fmt);
    }

    public static SizeF MeasureText(Graphics g, string text, Font font)
    {
        using var fmt = new StringFormat(StringFormat.GenericTypographic) { FormatFlags = StringFormatFlags.NoWrap };
        return g.MeasureString(text ?? "", font, int.MaxValue, fmt);
    }

    public static string Ellipsis(string text, int max)
    {
        text ??= "";
        return text.Length <= max ? text : text[..Math.Max(0, max - 1)] + "…";
    }

    public static string ShortHash(string? sha, int chars = 12)
    {
        if (string.IsNullOrEmpty(sha)) return "—";
        return sha.Length <= chars ? sha : sha[..chars] + "…";
    }

    public static string Bytes(long bytes)
    {
        if (bytes >= 1024 * 1024) return (bytes / (1024.0 * 1024.0)).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + " MB";
        if (bytes >= 1024) return Math.Round(bytes / 1024.0).ToString("0", System.Globalization.CultureInfo.InvariantCulture) + " KB";
        return bytes + " B";
    }

    public static string LocalTime(DateTimeOffset? t)
    {
        return t.HasValue ? t.Value.ToLocalTime().ToString("dd.MM.yyyy. HH:mm:ss") : "—";
    }

    public static void ProgressBar(Graphics g, RectangleF rect, float fraction, Color track, Color fill)
    {
        using var p = UiTheme.RoundedPath(rect, rect.Height / 2f);
        using var b = new SolidBrush(track);
        g.FillPath(b, p);
        fraction = Math.Clamp(fraction, 0f, 1f);
        if (fraction <= 0.01f) return;
        var fillRect = new RectangleF(rect.X, rect.Y, Math.Max(rect.Height, rect.Width * fraction), rect.Height);
        using var fp = UiTheme.RoundedPath(fillRect, rect.Height / 2f);
        using var fb = new SolidBrush(fill);
        g.FillPath(fb, fp);
    }

    public static Image? LoadImageSafe(string path, int maxPixels = 0)
    {
        try
        {
            if (!File.Exists(path)) return null;
            using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var img = Image.FromStream(fs, false, true);
            if (maxPixels <= 0) return new Bitmap(img);
            float scale = Math.Min(1f, (float)maxPixels / Math.Max(img.Width, img.Height));
            int w = Math.Max(1, (int)Math.Round(img.Width * scale));
            int h = Math.Max(1, (int)Math.Round(img.Height * scale));
            var bmp = new Bitmap(w, h);
            using var g = Graphics.FromImage(bmp);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.DrawImage(img, 0, 0, w, h);
            return bmp;
        }
        catch { return null; }
    }

    public static void DrawImageRounded(Graphics g, Image img, RectangleF rect, float radius)
    {
        using var path = UiTheme.RoundedPath(rect, radius);
        var oldClip = g.Clip;
        g.SetClip(path);
        g.DrawImage(img, rect);
        g.Clip = oldClip;
    }

    public static float Pill(Graphics g, Palette p, float x, float y, string text, Color fg, Color bg, string? icon = null)
    {
        var tw = MeasureText(g, text, UiFonts.SmallBold).Width;
        float iconW = string.IsNullOrEmpty(icon) ? 0 : 16f;
        float width = tw + iconW + (iconW > 0 ? 7 : 0) + 20;
        var r = new RectangleF(x, y, width, 24);
        UiTheme.FillRounded(g, r, 12, bg);
        float tx = x + 10;
        if (!string.IsNullOrEmpty(icon))
        {
            SvgIcons.Draw(g, icon!, new RectangleF(tx, y + 5, 14, 14), fg);
            tx += iconW + 7;
        }
        Text(g, text, UiFonts.SmallBold, fg, new RectangleF(tx, y, tw + 4, 24));
        return width;
    }
}
