using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace EkspertizaCameraBridge.Gui;

internal sealed record PickerOption(string Title, string Subtitle);

internal static class NativeWindow
{
    [DllImport("user32.dll")] public static extern bool ReleaseCapture();
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    public const int WM_NCLBUTTONDOWN = 0xA1;
    public const int HTCAPTION = 2;
    public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    public const int DWMWCP_ROUND = 2;

    public static void ApplyRoundedCorners(Form form)
    {
        try
        {
            int pref = DWMWCP_ROUND;
            DwmSetWindowAttribute(form.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref pref, sizeof(int));
        }
        catch { }
    }

    public static void BeginDrag(Control control)
    {
        try
        {
            ReleaseCapture();
            SendMessage(control.FindForm()?.Handle ?? IntPtr.Zero, WM_NCLBUTTONDOWN, HTCAPTION, 0);
        }
        catch { }
    }
}

internal sealed class ConfirmDialog : Form
{
    private readonly string _title;
    private readonly string _message;
    private readonly string _confirmText;
    private readonly bool _danger;
    private RectangleF _cancelRect, _confirmRect;
    private int _hover = -1;
    private int _hitCount;

    public ConfirmDialog(string title, string message, string confirmText = "Potvrdi", bool danger = false)
    {
        _title = title;
        _message = message;
        _confirmText = confirmText;
        _danger = danger;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterParent;
        ShowInTaskbar = false;
        MinimizeBox = false;
        MaximizeBox = false;
        ClientSize = new Size(470, 228);
        BackColor = UiTheme.Palette.Background;
        DoubleBuffered = true;
        KeyPreview = true;
        AutoScaleMode = AutoScaleMode.Dpi;
        Shown += (_, _) => { NativeWindow.ApplyRoundedCorners(this); Activate(); };
        KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.Escape) { DialogResult = DialogResult.Cancel; Close(); }
            else if (e.KeyCode == Keys.Enter) { DialogResult = DialogResult.OK; Close(); }
        };
        MouseDown += (_, e) =>
        {
            if (e.Button == MouseButtons.Left) NativeWindow.BeginDrag(this);
        };
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        var p = UiTheme.Palette;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        g.Clear(p.Border);
        using (var bg = new SolidBrush(p.Background)) g.FillRectangle(bg, 1, 1, ClientSize.Width - 2, ClientSize.Height - 2);
        Draw.Text(g, _title, UiFonts.Hero, p.Text, new RectangleF(26, 22, ClientSize.Width - 52, 34));
        var msgRect = new RectangleF(26, 68, ClientSize.Width - 52, 86);
        using (var b = new SolidBrush(p.TextMuted))
        using (var fmt = new StringFormat { Trimming = StringTrimming.EllipsisWord })
            g.DrawString(_message, UiFonts.Body, b, msgRect, fmt);
        int y = ClientSize.Height - 58;
        _hitCount = 0;
        _cancelRect = new RectangleF(ClientSize.Width - 274, y, 112, 36);
        _confirmRect = new RectangleF(ClientSize.Width - 150, y, 124, 36);
        DrawDialogButton(g, _cancelRect, "Otkaži", false, false, _hover == 0, p);
        DrawDialogButton(g, _confirmRect, _confirmText, true, _danger, _hover == 1, p);
        _hitCount = 2;
    }

    private static void DrawDialogButton(Graphics g, RectangleF r, string text, bool primary, bool danger, bool hover, Palette p)
    {
        Color bg, fg, border = p.Border;
        if (primary)
        {
            bg = danger ? (hover ? UiTheme.Mix(p.Error, Color.Black, 0.12f) : p.Error) : (hover ? p.AccentHover : p.Accent);
            fg = Color.White; border = bg;
        }
        else
        {
            bg = hover ? p.CardHover : p.Card; fg = p.Text; border = p.BorderStrong;
        }
        UiTheme.FillAndStrokeRounded(g, r, 9, bg, border, 1);
        Draw.Text(g, text, UiFonts.BodyBold, fg, r, StringAlignment.Center, StringAlignment.Center);
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        int h = _cancelRect.Contains(e.Location) ? 0 : _confirmRect.Contains(e.Location) ? 1 : -1;
        if (h != _hover) { _hover = h; Cursor = h >= 0 ? Cursors.Hand : Cursors.Default; Invalidate(); }
    }

    protected override void OnMouseLeave(EventArgs e) { if (_hover != -1) { _hover = -1; Cursor = Cursors.Default; Invalidate(); } base.OnMouseLeave(e); }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        if (_cancelRect.Contains(e.Location)) { DialogResult = DialogResult.Cancel; Close(); }
        else if (_confirmRect.Contains(e.Location)) { DialogResult = DialogResult.OK; Close(); }
        else NativeWindow.BeginDrag(this);
    }
}

internal sealed class OrderPickerDialog : Form
{
    private readonly string _title;
    private readonly string _subtitle;
    private readonly List<PickerOption> _options;
    public int SelectedIndex { get; internal set; } = -1;
    private readonly PickerSurface _surface;

    public OrderPickerDialog(string title, string subtitle, IEnumerable<PickerOption> options, int width = 620, int height = 560)
    {
        _title = title;
        _subtitle = subtitle;
        _options = options.ToList();
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterParent;
        ShowInTaskbar = false;
        MinimizeBox = false;
        MaximizeBox = false;
        ClientSize = new Size(width, height);
        BackColor = UiTheme.Palette.Border;
        AutoScaleMode = AutoScaleMode.Dpi;
        KeyPreview = true;
        _surface = new PickerSurface(_title, _subtitle, _options, this) { Dock = DockStyle.Fill, Padding = new Padding(1) };
        Controls.Add(_surface);
        Shown += (_, _) => { NativeWindow.ApplyRoundedCorners(this); Activate(); };
        KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.Escape) { SelectedIndex = -1; DialogResult = DialogResult.Cancel; Close(); }
        };
    }
}

internal sealed class PickerSurface : ScrollableControl
{
    private sealed record Hit(RectangleF Rect, int Index, bool IsCancel);
    private readonly string _title, _subtitle;
    private readonly List<PickerOption> _options;
    private readonly OrderPickerDialog _owner;
    private readonly List<Hit> _hits = new();
    private int _hover = -1;

    public PickerSurface(string title, string subtitle, List<PickerOption> options, OrderPickerDialog owner)
    {
        _title = title; _subtitle = subtitle; _options = options; _owner = owner;
        AutoScroll = true;
        SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        var p = UiTheme.Palette;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        g.Clear(p.Background);
        g.TranslateTransform(AutoScrollPosition.X, AutoScrollPosition.Y);
        float width = ClientSize.Width - (VerticalScroll.Visible ? SystemInformation.VerticalScrollBarWidth : 0);
        float x = 28;
        float w = Math.Max(100, width - 56);
        float y = 24;
        Draw.Text(g, _title, UiFonts.PageTitle, p.Text, new RectangleF(x, y, w - 50, 34));
        y += 38;
        Draw.Text(g, _subtitle, UiFonts.Small, p.TextMuted, new RectangleF(x, y, w, 30), wrap: true, ellipsis: false);
        y += 40;
        _hits.Clear();
        for (int i = 0; i < _options.Count; i++)
        {
            var r = new RectangleF(x, y, w, 66);
            bool hover = _hover == i;
            var opt = _options[i];
            UiTheme.FillAndStrokeRounded(g, r, 12, hover ? p.CardHover : p.Card, p.Border, 1);
            UiTheme.FillRounded(g, new RectangleF(r.X + 16, r.Y + 17, 32, 32), 9, hover ? p.Accent : p.ChipNeutral);
            SvgIcons.Draw(g, "inbox", new RectangleF(r.X + 23, r.Y + 24, 18, 18), hover ? p.OnAccent : p.TextMuted);
            Draw.Text(g, opt.Title, UiFonts.BodyBold, p.Text, new RectangleF(r.X + 62, r.Y + 12, r.Width - 110, 22));
            Draw.Text(g, opt.Subtitle, UiFonts.Small, p.TextMuted, new RectangleF(r.X + 62, r.Y + 35, r.Width - 110, 18));
            SvgIcons.Draw(g, "chevron-right", new RectangleF(r.Right - 34, r.Y + 23, 18, 18), p.TextFaint);
            _hits.Add(new Hit(r, i, false));
            y += 74;
        }
        y += 6;
        var cancel = new RectangleF(x + w - 120, y, 120, 36);
        bool cancelHover = _hover == 10000;
        UiTheme.FillAndStrokeRounded(g, cancel, 9, cancelHover ? p.CardHover : p.Card, p.BorderStrong, 1);
        Draw.Text(g, "Otkaži", UiFonts.BodyBold, p.Text, cancel, StringAlignment.Center, StringAlignment.Center);
        _hits.Add(new Hit(cancel, -1, true));
        y += 56;
        AutoScrollMinSize = new Size(0, (int)Math.Ceiling(y));
    }

    private Hit? HitAt(Point location)
    {
        var v = new PointF(location.X, location.Y - AutoScrollPosition.Y);
        return _hits.LastOrDefault(h => h.Rect.Contains(v));
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        var hit = HitAt(e.Location);
        int id = hit == null ? -1 : hit.IsCancel ? 10000 : hit.Index;
        if (id != _hover) { _hover = id; Cursor = hit != null ? Cursors.Hand : Cursors.Default; Invalidate(); }
        base.OnMouseMove(e);
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        if (_hover != -1) { _hover = -1; Cursor = Cursors.Default; Invalidate(); }
        base.OnMouseLeave(e);
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button == MouseButtons.Left) NativeWindow.BeginDrag(_owner);
        base.OnMouseDown(e);
    }

    protected override void OnMouseClick(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        var hit = HitAt(e.Location);
        if (hit == null) return;
        if (hit.IsCancel) { _owner.SelectedIndex = -1; _owner.DialogResult = DialogResult.Cancel; _owner.Close(); }
        else { _owner.SelectedIndex = hit.Index; _owner.DialogResult = DialogResult.OK; _owner.Close(); }
    }
}
