using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

namespace EkspertizaLauncher
{
    internal static class UiDpi
    {
        public static float Scale(Control c)
        {
            try
            {
                int dpi = c != null ? c.DeviceDpi : 96;
                if (dpi < 48 || dpi > 480) dpi = 96;
                return dpi / 96f;
            }
            catch { return 1f; }
        }

        public static int S(Control c, int px)
        {
            return (int)Math.Round(px * Scale(c));
        }

        public static float F(Control c, float px)
        {
            return px * Scale(c);
        }

        public static SizeF Measure(Control c, string text, Font font)
        {
            try
            {
                using (Graphics g = c.CreateGraphics())
                {
                    Size sz = TextRenderer.MeasureText(g, text ?? "", font);
                    return new SizeF(sz.Width, sz.Height);
                }
            }
            catch
            {
                Size sz = TextRenderer.MeasureText(text ?? "", font);
                return new SizeF(sz.Width, sz.Height);
            }
        }
    }

    /// <summary>Windows 11 / Ekspertiza visual tokens for the launcher UI (light/dark).</summary>
    internal static class LauncherTheme
    {
        public static bool Dark = DetectDark();
        static readonly string FontFamilyName = ResolveFontFamily();

        public static Color Bg { get { return Dark ? Color.FromArgb(14, 16, 19) : Color.FromArgb(243, 244, 247); } }
        public static Color Card { get { return Dark ? Color.FromArgb(26, 30, 37) : Color.FromArgb(255, 255, 255); } }
        public static Color Card2 { get { return Dark ? Color.FromArgb(34, 39, 48) : Color.FromArgb(247, 248, 250); } }
        public static Color Hover { get { return Dark ? Color.FromArgb(44, 51, 62) : Color.FromArgb(238, 240, 244); } }
        public static Color Border { get { return Dark ? Color.FromArgb(39, 44, 54) : Color.FromArgb(228, 230, 236); } }
        public static Color BorderStrong { get { return Dark ? Color.FromArgb(66, 75, 91) : Color.FromArgb(208, 212, 222); } }
        public static Color Text { get { return Dark ? Color.FromArgb(242, 244, 248) : Color.FromArgb(21, 23, 28); } }
        public static Color Muted { get { return Dark ? Color.FromArgb(180, 186, 198) : Color.FromArgb(91, 97, 112); } }
        public static Color Muted2 { get { return Dark ? Color.FromArgb(125, 133, 148) : Color.FromArgb(138, 144, 158); } }
        public static Color Accent { get { return Dark ? Color.FromArgb(110, 160, 255) : Color.FromArgb(37, 99, 235); } }
        public static Color AccentHover { get { return Dark ? Color.FromArgb(91, 143, 240) : Color.FromArgb(59, 116, 240); } }
        public static Color AccentText { get { return Dark ? Color.FromArgb(6, 18, 31) : Color.FromArgb(255, 255, 255); } }
        public static Color AccentSoft { get { return Blend(Card, Accent, Dark ? 0.18 : 0.10); } }
        public static Color Good { get { return Dark ? Color.FromArgb(108, 203, 95) : Color.FromArgb(15, 123, 15); } }
        public static Color GoodSoft { get { return Blend(Card, Good, Dark ? 0.18 : 0.12); } }
        public static Color Danger { get { return Dark ? Color.FromArgb(255, 138, 152) : Color.FromArgb(196, 43, 28); } }
        public static Color DangerSoft { get { return Blend(Card, Danger, Dark ? 0.16 : 0.10); } }
        public static Color Warn { get { return Dark ? Color.FromArgb(252, 204, 102) : Color.FromArgb(157, 93, 0); } }
        public static Color WarnSoft { get { return Blend(Card, Warn, Dark ? 0.16 : 0.12); } }

        static bool DetectDark()
        {
            try
            {
                object v = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1);
                if (v is int) return (int)v == 0;
                if (v is long) return (long)v == 0;
            }
            catch { }
            return false;
        }

        static string ResolveFontFamily()
        {
            string[] names = { "Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", "Tahoma" };
            try
            {
                var installed = FontFamily.Families;
                foreach (string name in names)
                {
                    foreach (FontFamily f in installed)
                    {
                        if (string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase)) return f.Name;
                    }
                }
            }
            catch { }
            return SystemFonts.MessageBoxFont.FontFamily.Name;
        }

        public static Font Ui(float size, FontStyle style = FontStyle.Regular)
        {
            return new Font(FontFamilyName, size, style, GraphicsUnit.Point);
        }

        public static Color Blend(Color a, Color b, double t)
        {
            if (t <= 0) return a;
            if (t >= 1) return b;
            int r = (int)Math.Round(a.R + (b.R - a.R) * t);
            int g = (int)Math.Round(a.G + (b.G - a.G) * t);
            int bl = (int)Math.Round(a.B + (b.B - a.B) * t);
            int al = (int)Math.Round(a.A + (b.A - a.A) * t);
            return Color.FromArgb(Math.Max(0, Math.Min(255, al)), Math.Max(0, Math.Min(255, r)), Math.Max(0, Math.Min(255, g)), Math.Max(0, Math.Min(255, bl)));
        }

        public static GraphicsPath RoundRect(Rectangle rect, int radius)
        {
            var p = new GraphicsPath();
            int w = Math.Max(1, rect.Width);
            int h = Math.Max(1, rect.Height);
            int r = Math.Max(0, Math.Min(radius, Math.Min(w, h) / 2));
            if (r <= 0)
            {
                p.AddRectangle(new Rectangle(rect.X, rect.Y, w, h));
                return p;
            }
            int d = r * 2;
            p.AddArc(rect.X, rect.Y, d, d, 180, 90);
            p.AddArc(rect.X + w - d, rect.Y, d, d, 270, 90);
            p.AddArc(rect.X + w - d, rect.Y + h - d, d, d, 0, 90);
            p.AddArc(rect.X, rect.Y + h - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        [DllImport("dwmapi.dll", PreserveSig = true)]
        static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        public static void ApplyWindowTheme(Form form)
        {
            try
            {
                if (form == null || !form.IsHandleCreated) return;
                int dark = Dark ? 1 : 0;
                try { DwmSetWindowAttribute(form.Handle, 20, ref dark, sizeof(int)); } catch { }
                try { DwmSetWindowAttribute(form.Handle, 19, ref dark, sizeof(int)); } catch { }
                int corner = 2; // DWMWCP_ROUND on Windows 11
                try { DwmSetWindowAttribute(form.Handle, 33, ref corner, sizeof(int)); } catch { }
            }
            catch { }
        }
    }

    internal class RoundedPanel : Panel
    {
        int radius = 10;
        Color fill = LauncherTheme.Card;
        Color border = LauncherTheme.Border;
        int borderWidth = 1;

        public int Radius { get { return radius; } set { radius = Math.Max(0, value); UpdateRegion(); Invalidate(); } }
        public Color FillColor { get { return fill; } set { fill = value; BackColor = value; Invalidate(); } }
        public Color BorderColor { get { return border; } set { border = value; Invalidate(); } }
        public int BorderWidth { get { return borderWidth; } set { borderWidth = Math.Max(0, value); Invalidate(); } }

        public RoundedPanel()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            BackColor = fill;
            Padding = new Padding(0);
        }

        protected override void OnResize(EventArgs eventargs)
        {
            base.OnResize(eventargs);
            UpdateRegion();
        }

        void UpdateRegion()
        {
            try
            {
                Region old = Region;
                using (var path = LauncherTheme.RoundRect(new Rectangle(0, 0, Math.Max(1, Width), Math.Max(1, Height)), UiDpi.S(this, radius)))
                    Region = new Region(path);
                if (old != null) old.Dispose();
            }
            catch { }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            UpdateRegion();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var rect = new Rectangle(0, 0, Math.Max(1, Width), Math.Max(1, Height));
            using (var path = LauncherTheme.RoundRect(new Rectangle(0, 0, Math.Max(1, Width - 1), Math.Max(1, Height - 1)), UiDpi.S(this, radius)))
            using (var brush = new SolidBrush(fill))
            {
                e.Graphics.FillPath(brush, path);
                if (borderWidth > 0 && border.A > 0)
                {
                    using (var pen = new Pen(border, Math.Max(1f, UiDpi.F(this, borderWidth)))) e.Graphics.DrawPath(pen, path);
                }
            }
            base.OnPaint(e);
        }
    }

    internal enum UiButtonStyle { Primary, Secondary, Danger, Ghost }

    internal class UiButton : Control
    {
        readonly UiButtonStyle style;
        bool hovered, pressed, mouseDown;
        double hoverT;
        System.Windows.Forms.Timer anim;

        public UiButtonStyle Style { get { return style; } }

        public UiButton(string text, UiButtonStyle style)
        {
            this.style = style;
            Text = text ?? "";
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.Selectable | ControlStyles.SupportsTransparentBackColor, true);
            TabStop = true;
            AccessibleRole = AccessibleRole.PushButton;
            AccessibleName = Text;
            Cursor = Cursors.Default;
            Font = LauncherTheme.Ui(9.5f, style == UiButtonStyle.Primary ? FontStyle.Bold : FontStyle.Regular);
            Height = UiDpi.S(this, 36);
            BackColor = Color.Transparent;
            UpdateRegion();
        }

        void UpdateRegion()
        {
            try
            {
                Region old = Region;
                using (var path = LauncherTheme.RoundRect(new Rectangle(0, 0, Math.Max(1, Width), Math.Max(1, Height)), UiDpi.S(this, 6)))
                    Region = new Region(path);
                if (old != null) old.Dispose();
            }
            catch { }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            UpdateRegion();
        }

        protected override void OnTextChanged(EventArgs e)
        {
            base.OnTextChanged(e);
            AccessibleName = Text;
            if (Parent != null) Parent.PerformLayout();
            Invalidate();
        }

        public override Size GetPreferredSize(Size proposedSize)
        {
            int w = 0;
            try
            {
                w = (int)Math.Ceiling(UiDpi.Measure(this, Text ?? "", Font).Width);
            }
            catch { w = (Text ?? "").Length * 8; }
            return new Size(w + UiDpi.S(this, 30), UiDpi.S(this, 36));
        }

        public void PerformClick()
        {
            if (!Enabled) return;
            OnClick(EventArgs.Empty);
        }

        protected override void OnEnabledChanged(EventArgs e)
        {
            base.OnEnabledChanged(e);
            if (!Enabled) { hovered = false; pressed = false; mouseDown = false; }
            Invalidate();
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            UpdateRegion();
        }

        void SetHover(bool on)
        {
            if (hovered == on) return;
            hovered = on;
            StartAnim();
            Invalidate();
        }

        void StartAnim()
        {
            double target = (hovered && Enabled) ? (pressed ? 0.55 : 1.0) : 0.0;
            if (Math.Abs(hoverT - target) < 0.01) { hoverT = target; return; }
            if (anim == null)
            {
                anim = new System.Windows.Forms.Timer();
                anim.Interval = 15;
                anim.Tick += delegate
                {
                    double t = (hovered && Enabled) ? (pressed ? 0.55 : 1.0) : 0.0;
                    double step = 0.2;
                    if (hoverT < t) hoverT = Math.Min(t, hoverT + step);
                    else if (hoverT > t) hoverT = Math.Max(t, hoverT - step);
                    Invalidate();
                    if (Math.Abs(hoverT - t) < 0.01)
                    {
                        hoverT = t;
                        if (anim != null) { anim.Stop(); anim.Dispose(); anim = null; }
                    }
                };
            }
            anim.Start();
        }

        protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); SetHover(true); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); mouseDown = false; pressed = false; SetHover(false); }
        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left) { mouseDown = true; pressed = true; Focus(); StartAnim(); Invalidate(); }
        }
        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button == MouseButtons.Left && mouseDown)
            {
                mouseDown = false;
                pressed = false;
                StartAnim();
                Invalidate();
                if (ClientRectangle.Contains(e.Location)) OnClick(EventArgs.Empty);
            }
        }
        protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
        protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); pressed = false; mouseDown = false; Invalidate(); }
        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);
            if (e.KeyCode == Keys.Enter || e.KeyCode == Keys.Space)
            {
                e.Handled = true;
                e.SuppressKeyPress = true;
                if (Enabled && !pressed) { pressed = true; StartAnim(); Invalidate(); }
            }
        }
        protected override void OnKeyUp(KeyEventArgs e)
        {
            base.OnKeyUp(e);
            if (e.KeyCode == Keys.Enter || e.KeyCode == Keys.Space)
            {
                e.Handled = true;
                e.SuppressKeyPress = true;
                if (pressed) { pressed = false; StartAnim(); Invalidate(); if (Enabled) OnClick(EventArgs.Empty); }
            }
        }
        protected override bool IsInputKey(Keys keyData)
        {
            if (keyData == Keys.Enter || keyData == Keys.Space) return true;
            return base.IsInputKey(keyData);
        }

        Color BaseFill(bool on)
        {
            if (!on)
            {
                if (style == UiButtonStyle.Primary) return LauncherTheme.Blend(LauncherTheme.Card2, LauncherTheme.Accent, LauncherTheme.Dark ? 0.22 : 0.20);
                return LauncherTheme.Card2;
            }
            if (style == UiButtonStyle.Primary) return LauncherTheme.Accent;
            if (style == UiButtonStyle.Danger) return LauncherTheme.Blend(LauncherTheme.Card2, LauncherTheme.Danger, LauncherTheme.Dark ? 0.16 : 0.11);
            if (style == UiButtonStyle.Ghost) return LauncherTheme.Card;
            return LauncherTheme.Card2;
        }

        Color HoverFill()
        {
            if (style == UiButtonStyle.Primary) return LauncherTheme.AccentHover;
            if (style == UiButtonStyle.Danger) return LauncherTheme.DangerSoft;
            if (style == UiButtonStyle.Ghost) return LauncherTheme.Hover;
            return LauncherTheme.Hover;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            bool on = Enabled;
            Color baseColor = BaseFill(on);
            Color fill = LauncherTheme.Blend(baseColor, HoverFill(), Enabled ? hoverT : 0);
            if (pressed && Enabled) fill = LauncherTheme.Blend(fill, LauncherTheme.Dark ? Color.Black : Color.FromArgb(21, 23, 28), 0.10);
            int s = UiDpi.S(this, 6);
            int pad = UiDpi.S(this, 10);
            var rect = new Rectangle(0, 0, Math.Max(1, Width - 1), Math.Max(1, Height - 1));
            using (var path = LauncherTheme.RoundRect(rect, s))
            using (var brush = new SolidBrush(fill))
            {
                e.Graphics.FillPath(brush, path);
                Color border = Color.Transparent;
                if (style == UiButtonStyle.Primary) border = on ? LauncherTheme.Blend(LauncherTheme.Accent, LauncherTheme.AccentText, LauncherTheme.Dark ? 0.18 : 0.08) : LauncherTheme.Border;
                else if (style == UiButtonStyle.Danger) border = on ? LauncherTheme.Blend(LauncherTheme.Danger, LauncherTheme.Card2, 0.45) : LauncherTheme.Border;
                else if (style == UiButtonStyle.Secondary) border = on ? LauncherTheme.BorderStrong : LauncherTheme.Border;
                if (border.A > 0)
                {
                    using (var pen = new Pen(border, Math.Max(1f, UiDpi.F(this, 1f)))) e.Graphics.DrawPath(pen, path);
                }
            }
            Color textColor;
            if (!Enabled) textColor = LauncherTheme.Muted2;
            else if (style == UiButtonStyle.Primary) textColor = LauncherTheme.AccentText;
            else if (style == UiButtonStyle.Danger) textColor = LauncherTheme.Danger;
            else textColor = LauncherTheme.Text;
            var textRect = new Rectangle(pad, 0, Math.Max(1, Width - pad * 2), Height);
            TextRenderer.DrawText(e.Graphics, Text ?? "", Font, textRect, textColor,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
            if (Focused && Enabled)
            {
                e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
                int inset = UiDpi.S(this, 2);
                using (var path = LauncherTheme.RoundRect(new Rectangle(inset, inset, Math.Max(1, Width - inset - UiDpi.S(this, 3)), Math.Max(1, Height - inset - UiDpi.S(this, 3))), UiDpi.S(this, 5)))
                using (var pen = new Pen(style == UiButtonStyle.Primary ? LauncherTheme.AccentText : LauncherTheme.Accent, Math.Max(1f, UiDpi.F(this, 1.6f))))
                {
                    pen.Alignment = PenAlignment.Inset;
                    e.Graphics.DrawPath(pen, path);
                }
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && anim != null) { try { anim.Stop(); anim.Dispose(); } catch { } anim = null; }
            base.Dispose(disposing);
        }
    }

    internal class UiPill : Control
    {
        string stateText = "";
        Color dot = LauncherTheme.Muted2;
        Color fill = LauncherTheme.Card2;
        Color textColor = LauncherTheme.Muted;

        public Color DotColor { get { return dot; } }

        public UiPill()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            Height = UiDpi.S(this, 26);
            Font = LauncherTheme.Ui(8.5f, FontStyle.Bold);
            BackColor = Color.Transparent;
            TabStop = false;
        }

        public void SetState(string text, Color dotColor, Color fillColor, Color textCol)
        {
            stateText = text ?? "";
            dot = dotColor;
            fill = fillColor;
            textColor = textCol;
            AccessibleName = stateText;
            Invalidate();
        }

        public override Size GetPreferredSize(Size proposedSize)
        {
            int w = 0;
            try { w = (int)Math.Ceiling(UiDpi.Measure(this, stateText ?? "", Font).Width); } catch { w = (stateText ?? "").Length * 7; }
            return new Size(Math.Max(UiDpi.S(this, 64), w + UiDpi.S(this, 38)), UiDpi.S(this, 26));
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var rect = new Rectangle(0, 0, Math.Max(1, Width - 1), Math.Max(1, Height - 1));
            using (var path = LauncherTheme.RoundRect(rect, Height / 2))
            using (var brush = new SolidBrush(fill))
                e.Graphics.FillPath(brush, path);
            int cy = Height / 2;
            int dx = UiDpi.S(this, 13);
            int dotSize = Math.Max(2, UiDpi.S(this, 7));
            using (var b = new SolidBrush(dot)) e.Graphics.FillEllipse(b, dx - dotSize / 2, cy - dotSize / 2, dotSize, dotSize);
            var tr = new Rectangle(dx + UiDpi.S(this, 9), 0, Math.Max(1, Width - dx - UiDpi.S(this, 15)), Height);
            TextRenderer.DrawText(e.Graphics, stateText ?? "", Font, tr, textColor,
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
        }
    }

    internal class UiStatTile : Control
    {
        string caption = "", value = "";
        Color valueColor = LauncherTheme.Text;

        public string Caption { get { return caption; } set { caption = value ?? ""; Invalidate(); } }
        public string Value { get { return value; } set { this.value = value ?? ""; Invalidate(); } }
        public Color ValueColor { get { return valueColor; } set { valueColor = value; Invalidate(); } }

        public UiStatTile()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            Height = UiDpi.S(this, 64);
            BackColor = LauncherTheme.Card;
            TabStop = false;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var rect = new Rectangle(0, 0, Math.Max(1, Width - 1), Math.Max(1, Height - 1));
            using (var path = LauncherTheme.RoundRect(rect, UiDpi.S(this, 7)))
            using (var brush = new SolidBrush(LauncherTheme.Card2))
            using (var pen = new Pen(LauncherTheme.Border, Math.Max(1f, UiDpi.F(this, 1f))))
            {
                e.Graphics.FillPath(brush, path);
                e.Graphics.DrawPath(pen, path);
            }
            using (var fCap = LauncherTheme.Ui(8.2f))
            using (var fVal = LauncherTheme.Ui(11.2f, FontStyle.Bold))
            {
                int px = UiDpi.S(this, 12);
                var capRect = new Rectangle(px, UiDpi.S(this, 8), Math.Max(1, Width - px * 2), UiDpi.S(this, 16));
                var valRect = new Rectangle(px, UiDpi.S(this, 25), Math.Max(1, Width - px * 2), Height - UiDpi.S(this, 31));
                TextRenderer.DrawText(e.Graphics, caption, fCap, capRect, LauncherTheme.Muted,
                    TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
                TextRenderer.DrawText(e.Graphics, value, fVal, valRect, valueColor,
                    TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
            }
        }
    }

    internal class UiInfoLabel : Control
    {
        public enum Kind { Default, Muted, Error, Success, Accent }
        Kind kind = Kind.Default;
        bool wrap = true;
        string content = "";
        int lineHeight = 20;

        public Kind Tone { get { return kind; } set { kind = value; Invalidate(); } }
        public bool Wrap { get { return wrap; } set { wrap = value; Invalidate(); } }
        public int LineHeight { get { return lineHeight; } set { lineHeight = Math.Max(12, value); Invalidate(); } }

        public UiInfoLabel()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            BackColor = LauncherTheme.Card;
            Font = LauncherTheme.Ui(9.2f);
            TabStop = false;
        }

        public override string Text
        {
            get { return content; }
            set { content = value ?? ""; AccessibleName = content; Invalidate(); }
        }

        public Color TextColor
        {
            get
            {
                if (kind == Kind.Muted) return LauncherTheme.Muted;
                if (kind == Kind.Error) return LauncherTheme.Danger;
                if (kind == Kind.Success) return LauncherTheme.Good;
                if (kind == Kind.Accent) return LauncherTheme.Accent;
                return LauncherTheme.Text;
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.None;
            var rect = new Rectangle(0, 0, Math.Max(1, Width), Math.Max(1, Height));
            TextFormatFlags flags = TextFormatFlags.Left | TextFormatFlags.Top | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis | TextFormatFlags.WordBreak;
            if (!wrap) flags = TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
            TextRenderer.DrawText(e.Graphics, content, Font, rect, TextColor, flags);
        }
    }
}
