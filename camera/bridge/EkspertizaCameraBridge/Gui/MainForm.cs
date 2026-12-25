using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Text;
using EkspertizaCameraBridge;

namespace EkspertizaCameraBridge.Gui;

internal sealed class TitleBarControl : Control
{
    private readonly MainForm _owner;
    private int _hover = -1;

    public TitleBarControl(MainForm owner)
    {
        _owner = owner;
        Dock = DockStyle.Fill;
        BackColor = UiTheme.Palette.Layer;
        SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
    }

    private RectangleF BtnRect(int i)
    {
        float w = 44, h = ClientSize.Height;
        return new RectangleF(ClientSize.Width - (4 - i) * w, 0, w, h);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        var p = UiTheme.Palette;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        using (var bg = new LinearGradientBrush(ClientRectangle, p.Layer, UiTheme.Mix(p.Layer, p.Background, 0.4f), 90f))
            g.FillRectangle(bg, ClientRectangle);
        using (var pen = new Pen(p.Border)) g.DrawLine(pen, 0, ClientSize.Height - 1, ClientSize.Width, ClientSize.Height - 1);
        try
        {
            if (_owner.LogoImage != null)
                Draw.DrawImageRounded(g, _owner.LogoImage, new RectangleF(14, 8, 28, 28), 8);
        }
        catch { }
        Draw.Text(g, "Ekspertiza Camera Bridge", UiFonts.BodyBold, p.Text, new RectangleF(50, 0, 250, ClientSize.Height));
        Draw.Pill(g, p, 264, (ClientSize.Height - 22) / 2f, "EKSPERTIZA CAMERA", p.TextMuted, p.ChipNeutral);
        // theme button
        var themeR = BtnRect(0);
        if (_hover == 0) UiTheme.FillRounded(g, themeR, 8, p.CardHover);
        SvgIcons.Draw(g, p.Dark ? "sun" : "moon", new RectangleF(themeR.X + 13, 11, 18, 18), p.TextMuted);
        // minimize
        var minR = BtnRect(1);
        if (_hover == 1) UiTheme.FillRounded(g, minR, 8, p.CardHover);
        using (var pen = new Pen(p.Text, 1.3f)) g.DrawLine(pen, minR.X + 16, minR.Y + 23, minR.X + 28, minR.Y + 23);
        // maximize / restore
        var maxR = BtnRect(2);
        if (_hover == 2) UiTheme.FillRounded(g, maxR, 8, p.CardHover);
        using (var pen = new Pen(p.Text, 1.3f))
        {
            if (_owner.WindowState == FormWindowState.Maximized)
            {
                g.DrawRectangle(pen, maxR.X + 16, maxR.Y + 16, 10, 10);
                g.DrawRectangle(pen, maxR.X + 19, maxR.Y + 13, 10, 10);
            }
            else g.DrawRectangle(pen, maxR.X + 16, maxR.Y + 14, 12, 12);
        }
        // close
        var closeR = BtnRect(3);
        if (_hover == 3) UiTheme.FillRounded(g, closeR, 8, Color.FromArgb(216, 59, 59));
        Color closeColor = _hover == 3 ? Color.White : p.Text;
        using (var pen = new Pen(closeColor, 1.4f))
        {
            g.DrawLine(pen, closeR.X + 16, 15, closeR.X + 28, 27);
            g.DrawLine(pen, closeR.X + 28, 15, closeR.X + 16, 27);
        }
    }

    private int Hit(Point pt)
    {
        for (int i = 0; i < 4; i++) if (BtnRect(i).Contains(pt)) return i;
        return -1;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        int h = Hit(e.Location);
        if (h != _hover) { _hover = h; Cursor = h >= 0 ? Cursors.Hand : Cursors.Default; Invalidate(); }
        base.OnMouseMove(e);
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        if (_hover != -1) { _hover = -1; Cursor = Cursors.Default; Invalidate(); }
        base.OnMouseLeave(e);
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        int h = Hit(e.Location);
        if (h < 0)
        {
            if (e.Clicks >= 2) _owner.ToggleMaximize();
            else NativeWindow.BeginDrag(this);
        }
    }

    protected override void OnMouseClick(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        int h = Hit(e.Location);
        if (h == 0) _owner.ToggleTheme();
        else if (h == 1) _owner.WindowState = FormWindowState.Minimized;
        else if (h == 2) _owner.ToggleMaximize();
        else if (h == 3) _owner.HideToTray();
    }
}

internal sealed class SidebarControl : Control
{
    private readonly MainForm _owner;
    private static readonly (string Key, string Label, string Icon)[] Items =
    {
        ("overview", "Pregled", "monitor"),
        ("qr", "Uparivanje", "qr-code"),
        ("devices", "Telefoni", "smartphone"),
        ("transfers", "Prenosi", "upload"),
        ("pending", "Čeka Ekspertizu", "inbox"),
        ("errors", "Greške", "circle-alert"),
    };
    private int _hover = -1;

    public string SelectedKey { get; set; } = "overview";

    public SidebarControl(MainForm owner)
    {
        _owner = owner;
        Dock = DockStyle.Fill;
        BackColor = UiTheme.Palette.Layer;
        SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
    }

    private RectangleF ItemRect(int i) => new(12, 104 + i * 46, Math.Max(160, ClientSize.Width - 24), 40);

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        var p = UiTheme.Palette;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        g.Clear(p.Layer);
        using (var pen = new Pen(p.Border)) g.DrawLine(pen, ClientSize.Width - 1, 0, ClientSize.Width - 1, ClientSize.Height);
        try
        {
            if (_owner.LogoImage != null)
                Draw.DrawImageRounded(g, _owner.LogoImage, new RectangleF(18, 22, 46, 46), 14);
        }
        catch { }
        Draw.Text(g, "Ekspertiza Camera", UiFonts.H3, p.Text, new RectangleF(74, 22, ClientSize.Width - 82, 22));
        Draw.Text(g, "Windows Bridge", UiFonts.Tiny, p.TextMuted, new RectangleF(74, 46, ClientSize.Width - 82, 18));
        Draw.Pill(g, p, 18, 78, "Lokalno · bez cloud-a", p.TextMuted, p.ChipNeutral, "shield");

        for (int i = 0; i < Items.Length; i++)
        {
            var r = ItemRect(i);
            bool sel = Items[i].Key == SelectedKey;
            bool hover = _hover == i;
            if (sel)
            {
                UiTheme.FillRounded(g, r, 10, p.Dark ? UiTheme.WithAlpha(p.Accent, 48) : UiTheme.WithAlpha(p.Accent, 22));
                UiTheme.FillRounded(g, new RectangleF(r.X, r.Y + 9, 3, r.Height - 18), 2, p.Accent);
            }
            else if (hover) UiTheme.FillRounded(g, r, 10, p.CardHover);
            SvgIcons.Draw(g, Items[i].Icon, new RectangleF(r.X + 16, r.Y + 10, 20, 20), sel ? p.Accent : hover ? p.Text : p.TextMuted);
            Draw.Text(g, Items[i].Label, sel ? UiFonts.BodyBold : UiFonts.Body, sel ? p.Text : p.TextMuted, new RectangleF(r.X + 48, r.Y, r.Width - 58, r.Height));
            if (sel) SvgIcons.Draw(g, "chevron-right", new RectangleF(r.Right - 26, r.Y + 12, 16, 16), p.Accent);
        }

        float fy = ClientSize.Height - 112;
        using (var pen = new Pen(p.Border)) g.DrawLine(pen, 18, fy, ClientSize.Width - 18, fy);
        using (var b = new SolidBrush(p.Success)) g.FillEllipse(b, 20, fy + 22, 9, 9);
        Draw.Text(g, "Bridge radi", UiFonts.SmallBold, p.Text, new RectangleF(36, fy + 15, ClientSize.Width - 48, 22));
        Draw.Text(g, "v" + BridgeOptions.ProductVersion, UiFonts.Tiny, p.TextFaint, new RectangleF(20, fy + 42, ClientSize.Width - 40, 18));
        Draw.Text(g, "Originali se čuvaju dok adapter", UiFonts.Tiny, p.TextFaint, new RectangleF(20, fy + 64, ClientSize.Width - 36, 16));
        Draw.Text(g, "ne potvrdi upis.", UiFonts.Tiny, p.TextFaint, new RectangleF(20, fy + 78, ClientSize.Width - 36, 16));
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        int h = -1;
        for (int i = 0; i < Items.Length; i++) if (ItemRect(i).Contains(e.Location)) h = i;
        if (h != _hover) { _hover = h; Cursor = h >= 0 ? Cursors.Hand : Cursors.Default; Invalidate(); }
        base.OnMouseMove(e);
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        if (_hover != -1) { _hover = -1; Cursor = Cursors.Default; Invalidate(); }
        base.OnMouseLeave(e);
    }

    protected override void OnMouseClick(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        for (int i = 0; i < Items.Length; i++)
        {
            if (!ItemRect(i).Contains(e.Location)) continue;
            _owner.Navigate(Items[i].Key);
            return;
        }
    }
}

internal sealed class ToastControl : Control
{
    private string _text = "";
    private bool _error;
    public DateTimeOffset Until { get; set; }

    public ToastControl()
    {
        Visible = false;
        SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
        SetStyle(ControlStyles.SupportsTransparentBackColor, true);
        BackColor = Color.Transparent;
    }

    public void ShowMessage(string text, bool error)
    {
        _text = text ?? "";
        _error = error;
        using var g = CreateGraphics();
        var size = g.MeasureString(_text, UiFonts.Small, 380);
        int h = Math.Max(52, (int)Math.Ceiling(size.Height) + 24);
        Width = 430;
        Height = h;
        Until = DateTimeOffset.UtcNow.AddSeconds(5);
        Visible = true;
        BringToFront();
        Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        var p = UiTheme.Palette;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
        var r = new RectangleF(0, 0, Width - 1, Height - 1);
        Color border = _error ? UiTheme.Mix(p.Error, p.Card, 0.45f) : UiTheme.Mix(p.Success, p.Card, 0.5f);
        UiTheme.FillAndStrokeRounded(g, r, 12, p.Card, border, 1);
        var iconRect = new RectangleF(14, (Height - 22) / 2f, 22, 22);
        SvgIcons.Draw(g, _error ? "circle-alert" : "circle-check", iconRect, _error ? p.Error : p.Success);
        Draw.Text(g, _text, UiFonts.Small, p.Text, new RectangleF(46, 8, Width - 60, Height - 16), StringAlignment.Near, StringAlignment.Center, wrap: true, ellipsis: false);
    }
}

internal sealed class MainForm : Form
{
    public BridgeHost Host { get; }
    public MockEkspertizaAdapter? Mock { get; }
    public LogStore Logs { get; }
    public PairingOfferInfo? CurrentOffer { get; private set; }
    public Image? LogoImage { get; private set; }

    private readonly TitleBarControl _titleBar;
    private readonly SidebarControl _sidebar;
    private readonly Panel _pageHost = new() { Dock = DockStyle.Fill, BackColor = UiTheme.Palette.Background };
    private readonly OverviewPage _overview;
    private readonly QrPage _qrPage;
    private readonly DevicesPage _devicesPage;
    private readonly TransfersPage _transfersPage;
    private readonly PendingPage _pendingPage;
    private readonly ErrorsPage _errorsPage;
    private readonly Dictionary<string, PageView> _pages = new();
    private PageView _current;
    private readonly System.Windows.Forms.Timer _refreshTimer = new() { Interval = 500 };
    private readonly System.Windows.Forms.Timer _toastTimer = new() { Interval = 250 };
    private readonly ToastControl _toast = new();
    private readonly NotifyIcon _tray;
    private readonly ContextMenuStrip _trayMenu;
    private readonly Icon _appIcon;
    private readonly Dictionary<string, (DateTime WriteUtc, Image Image)> _thumbs = new();
    private string _qrToken = "";
    private Image? _qrImage;
    private bool _reallyExit;
    private bool _trayHintShown;
    private readonly string? _screenshotPath;
    private readonly string _initialPage;
    private readonly string _windowTitle = "Ekspertiza Camera Bridge";

    public MainForm(BridgeHost host, MockEkspertizaAdapter? mock, LogStore logs, string? screenshotPath = null, string initialPage = "overview")
    {
        Host = host;
        Mock = mock;
        Logs = logs;
        _screenshotPath = screenshotPath;
        _initialPage = initialPage;

        Text = _windowTitle;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1260, 840);
        MinimumSize = new Size(1060, 720);
        BackColor = UiTheme.Palette.Border;
        Padding = new Padding(1);
        AutoScaleMode = AutoScaleMode.Dpi;
        DoubleBuffered = true;
        KeyPreview = true;
        try { LogoImage = Draw.LoadImageSafe(Path.Combine(AppContext.BaseDirectory, "assets", "ekspertiza_logo.png")); } catch { }
        try { _appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application; } catch { _appIcon = SystemIcons.Application; }
        try { Icon = _appIcon; } catch { }

        _titleBar = new TitleBarControl(this);
        _sidebar = new SidebarControl(this);
        _overview = new OverviewPage(this);
        _qrPage = new QrPage(this);
        _devicesPage = new DevicesPage(this);
        _transfersPage = new TransfersPage(this);
        _pendingPage = new PendingPage(this);
        _errorsPage = new ErrorsPage(this);
        _pages["overview"] = _overview;
        _pages["qr"] = _qrPage;
        _pages["devices"] = _devicesPage;
        _pages["transfers"] = _transfersPage;
        _pages["pending"] = _pendingPage;
        _pages["errors"] = _errorsPage;
        _current = _overview;

        foreach (var p in _pages.Values)
        {
            p.Visible = false;
            _pageHost.Controls.Add(p);
        }
        _current.Visible = true;

        var body = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, BackColor = UiTheme.Palette.Background,
            Margin = Padding.Empty, Padding = Padding.Empty,
        };
        body.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 232));
        body.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        body.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        body.Controls.Add(_sidebar, 0, 0);
        body.Controls.Add(_pageHost, 1, 0);

        var root = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 2, BackColor = UiTheme.Palette.Background,
            Margin = Padding.Empty, Padding = Padding.Empty,
        };
        root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        root.RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
        root.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        root.Controls.Add(_titleBar, 0, 0);
        root.Controls.Add(body, 0, 1);
        Controls.Add(root);

        _toast.Visible = false;
        Controls.Add(_toast);
        _toast.BringToFront();

        _trayMenu = new ContextMenuStrip();
        _trayMenu.Items.Add("Prikaži Ekspertiza Bridge", null, (_, _) => ShowFromTray());
        _trayMenu.Items.Add("Prikaži QR za uparivanje", null, (_, _) => { ShowFromTray(); Navigate("qr"); });
        _trayMenu.Items.Add(new ToolStripSeparator());
        _trayMenu.Items.Add("Izlaz", null, (_, _) => ExitApplication());
        _tray = new NotifyIcon { Icon = _appIcon, Text = "Ekspertiza Camera Bridge", Visible = true, ContextMenuStrip = _trayMenu };
        _tray.DoubleClick += (_, _) => ShowFromTray();

        _refreshTimer.Tick += (_, _) => OnRefreshTick();
        _refreshTimer.Start();
        _toastTimer.Tick += (_, _) =>
        {
            if (_toast.Visible && DateTimeOffset.UtcNow >= _toast.Until)
            {
                _toast.Visible = false;
                _toastTimer.Stop();
            }
        };
        UiTheme.Changed += OnThemeChanged;
        Shown += (_, _) =>
        {
            NativeWindow.ApplyRoundedCorners(this);
            PositionToast();
            Navigate(string.IsNullOrEmpty(_initialPage) ? "overview" : _initialPage);
            if (!string.IsNullOrEmpty(_screenshotPath)) StartScreenshotTimer();
        };
        Resize += (_, _) => PositionToast();
        FormClosing += OnFormClosing;
        FormClosed += (_, _) =>
        {
            _refreshTimer.Stop();
            _refreshTimer.Dispose();
            _toastTimer.Stop();
            _toastTimer.Dispose();
            UiTheme.Changed -= OnThemeChanged;
            _tray.Visible = false;
            _tray.Dispose();
            _trayMenu.Dispose();
            _toast.Dispose();
            _qrImage?.Dispose();
            LogoImage?.Dispose();
        };

        Logs.Info("Bridge GUI started.");
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ClassStyle |= 0x20000; // CS_DROPSHADOW
            return cp;
        }
    }

    public void HideToTray()
    {
        Hide();
        if (!_trayHintShown)
        {
            _trayHintShown = true;
            try { _tray.ShowBalloonTip(2500, "Ekspertiza Camera Bridge", "Bridge radi u pozadini. Otvorite ga iz sistemske trake.", ToolTipIcon.Info); } catch { }
        }
    }

    public void ShowFromTray()
    {
        Show();
        WindowState = FormWindowState.Normal;
        Activate();
        BringToFront();
    }

    public void ExitApplication()
    {
        _reallyExit = true;
        _tray.Visible = false;
        Close();
    }

    public void ToggleMaximize()
    {
        WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
        NativeWindow.ApplyRoundedCorners(this);
    }

    public void ToggleTheme()
    {
        UiTheme.Toggle();
        Logs.Info("Tema promenjena: " + (UiTheme.Palette.Dark ? "tamna" : "svetla") + ".");
    }

    private void OnThemeChanged()
    {
        _titleBar.Invalidate();
        _sidebar.Invalidate();
        _pageHost.BackColor = UiTheme.Palette.Background;
        _current.Invalidate();
        _toast.Invalidate();
        Invalidate(true);
    }

    public void Navigate(string key)
    {
        if (!_pages.TryGetValue(key, out var page)) page = _overview;
        if (key == "qr") EnsureOffer();
        foreach (var p in _pages.Values) p.Visible = false;
        _current = page;
        _current.Visible = true;
        _current.BringToFront();
        _current.AutoScrollPosition = new Point(0, 0);
        _sidebar.SelectedKey = _pages.FirstOrDefault(kv => ReferenceEquals(kv.Value, page)).Key ?? "overview";
        _sidebar.Invalidate();
        _current.OnShown();
        _current.Invalidate();
    }

    public PairingOfferInfo EnsureOffer(bool force = false)
    {
        if (!force && CurrentOffer != null && CurrentOffer.ExpiresAt > DateTimeOffset.UtcNow) return CurrentOffer;
        CurrentOffer = Host.Service.CreatePairingOffer();
        _qrImage?.Dispose();
        _qrImage = null;
        _qrToken = "";
        Logs.Info("Pairing QR generated (valid 5 minutes).");
        _qrPage.Invalidate();
        return CurrentOffer;
    }

    public Image? GetQrImage()
    {
        if (CurrentOffer == null) return null;
        if (_qrImage != null && _qrToken == CurrentOffer.Token) return _qrImage;
        try
        {
            byte[] bytes = Convert.FromBase64String(CurrentOffer.QrPngBase64);
            using var ms = new MemoryStream(bytes);
            using var temp = Image.FromStream(ms);
            _qrImage?.Dispose();
            _qrImage = new Bitmap(temp);
            _qrToken = CurrentOffer.Token;
            return _qrImage;
        }
        catch { return null; }
    }

    public Image? GetThumb(PhotoView photo, int maxPixels)
    {
        try
        {
            string? file = Host.Service.GetPhotoFile(photo.DeviceId, photo.PhotoId);
            if (string.IsNullOrEmpty(file)) return null;
            var mtime = File.GetLastWriteTimeUtc(file);
            string key = file + "|" + maxPixels;
            if (_thumbs.TryGetValue(key, out var cached) && cached.WriteUtc == mtime) return cached.Image;
            var img = Draw.LoadImageSafe(file, maxPixels);
            if (img == null) return null;
            _thumbs[key] = (mtime, img);
            if (_thumbs.Count > 160)
            {
                foreach (var oldKey in _thumbs.Keys.Take(40).ToList())
                {
                    if (_thumbs.Remove(oldKey, out var old)) old.Image.Dispose();
                }
            }
            return img;
        }
        catch { return null; }
    }

    public void ShowToast(string message, bool error = false)
    {
        _toast.ShowMessage(message, error);
        PositionToast();
        _toastTimer.Stop();
        _toastTimer.Start();
        _current.Invalidate();
    }

    private void PositionToast()
    {
        if (!IsHandleCreated) return;
        int x = Math.Max(12, ClientSize.Width - _toast.Width - 28);
        int y = Math.Max(56, ClientSize.Height - _toast.Height - (WindowState == FormWindowState.Maximized ? 54 : 26));
        _toast.Location = new Point(x, y);
    }

    private void OnRefreshTick()
    {
        try
        {
            if (_current.Visible) _current.Invalidate();
            _titleBar.Invalidate();
            _sidebar.Invalidate();
            if (CurrentOffer != null && CurrentOffer.ExpiresAt <= DateTimeOffset.UtcNow && _qrPage.Visible)
            {
                // QR page paints the expired overlay; no automatic regeneration.
            }
        }
        catch { }
    }

    public void HandleAction(string action, object? arg)
    {
        _ = HandleActionAsync(action, arg);
    }

    private async Task HandleActionAsync(string action, object? arg)
    {
        try
        {
            switch (action)
            {
                case "nav":
                    Navigate(arg?.ToString() ?? "overview");
                    break;
                case "qr.new":
                    EnsureOffer(true);
                    ShowToast("Novi QR kod je napravljen i važi 5 minuta.");
                    _qrPage.Invalidate();
                    break;
                case "qr.copy":
                    if (CurrentOffer == null || CurrentOffer.ExpiresAt <= DateTimeOffset.UtcNow)
                    {
                        ShowToast("QR kod je istekao. Napravite novi QR.", true);
                        break;
                    }
                    try { Clipboard.SetText(CurrentOffer.Uri); ShowToast("URI za uparivanje je kopiran."); }
                    catch (Exception ex) { ShowToast("Clipboard nije dostupan: " + ex.Message, true); }
                    break;
                case "mock.toggle":
                    if (Mock == null) { ShowToast("Mock adapter nije pokrenut.", true); break; }
                    bool next = !Mock.Available;
                    await Mock.SetAvailableAsync(next);
                    Logs.Info("Mock adapter " + (next ? "uključen." : "isključen."));
                    ShowToast(next ? "Mock adapter je dostupan." : "Mock adapter je nedostupan; red isporuke čuva originale.");
                    _overview.Invalidate();
                    _pendingPage.Invalidate();
                    break;
                case "mock.order":
                    await ChooseMockOrderAsync();
                    break;
                case "device.revoke":
                    await RevokeDeviceAsync(arg?.ToString() ?? "");
                    break;
                case "photo.manual":
                    await ManualAssignAsync(arg?.ToString() ?? "");
                    break;
                case "errors.copy":
                    try { Clipboard.SetText(BuildDiagnostics()); ShowToast("Dijagnostika je kopirana (bez tajni)."); }
                    catch (Exception ex) { ShowToast("Clipboard nije dostupan: " + ex.Message, true); }
                    break;
                case "errors.folder":
                    try { Process.Start(new ProcessStartInfo("explorer.exe", "\"" + Host.Options.DataDir + "\"") { UseShellExecute = true }); }
                    catch (Exception ex) { ShowToast("Folder nije moguće otvoriti: " + ex.Message, true); }
                    break;
            }
        }
        catch (ApiException ex)
        {
            Logs.Error($"{action}: [{ex.Code}] {ex.Message}");
            ShowToast(ex.Message, true);
            _current.Invalidate();
        }
        catch (Exception ex)
        {
            Logs.Error($"{action}: {ex.Message}");
            ShowToast("Akcija nije uspela: " + ex.Message, true);
        }
    }

    private async Task ChooseMockOrderAsync()
    {
        if (Mock == null) { ShowToast("Mock adapter nije pokrenut.", true); return; }
        var orders = Mock.Orders;
        var options = new List<PickerOption> { new("Nema otvorenog naloga", "Zatvori aktivan target (telefon tada snima kao nedodeljeno)") };
        options.AddRange(orders.Select(o => new PickerOption(o.OrderNo, $"{o.Customer ?? "—"} · {o.Model ?? "—"} · sačuvan mock nalog")));
        using var dlg = new OrderPickerDialog("Aktivni mock nalog",
            "Izaberite sačuvan mock nalog koji simulira otvoreni dokument u Ekspertizi.\nU Fazi 2 ovaj target lease objavljuje stvarna Ekspertiza.",
            options, 600, Math.Clamp(220 + options.Count * 74, 380, 640));
        if (dlg.ShowDialog(this) != DialogResult.OK || dlg.SelectedIndex < 0) return;
        string? order = dlg.SelectedIndex == 0 ? null : orders[dlg.SelectedIndex - 1].OrderNo;
        await Mock.SetActiveOrderAsync(order);
        Logs.Info(order == null ? "Mock active order cleared." : $"Mock active order set: {order}.");
        ShowToast(order == null ? "Aktivni mock nalog je zatvoren." : $"Aktivni mock nalog: {order}.");
        _overview.Invalidate();
    }

    private async Task RevokeDeviceAsync(string deviceId)
    {
        if (string.IsNullOrWhiteSpace(deviceId)) return;
        using var dlg = new ConfirmDialog("Ukloniti telefon?",
            "Telefon više neće moći da se povezuje na ovaj Bridge (mTLS zahtevi će biti odbijeni). Već primljeni originali ostaju sačuvani.",
            "Ukloni telefon", danger: true);
        if (dlg.ShowDialog(this) != DialogResult.OK) return;
        Host.Service.Revoke(new RevokeRequest(deviceId));
        Logs.Info("Device revoked from GUI: " + deviceId + ".");
        ShowToast("Telefon je uklonjen sa Bridge-a.");
        _devicesPage.Invalidate();
    }

    private async Task ManualAssignAsync(string arg)
    {
        string[] parts = arg.Split('|', 2);
        if (parts.Length != 2) return;
        string deviceId = parts[0], photoId = parts[1];
        var orders = Mock?.Orders ?? Host.Service.GetOrderCatalog();
        if (orders.Length == 0)
        {
            ShowToast("Nema sačuvanih naloga. Pokrenite mock adapter sa katalogom.", true);
            return;
        }
        var options = orders.Select(o => new PickerOption(o.OrderNo, $"{o.Customer ?? "—"} · {o.Model ?? "—"} · sačuvan nalog")).ToList();
        using var dlg = new OrderPickerDialog("Pridruži fotografiju nalogu",
            $"Fotografija {photoId} ostaje originalni JPEG. Mock adapter je upisuje u izabrani sačuvan nalog i tek posle uspešnog upisa šalje ACK Bridge-u.",
            options, 620, Math.Clamp(220 + options.Count * 74, 400, 640));
        if (dlg.ShowDialog(this) != DialogResult.OK || dlg.SelectedIndex < 0) return;
        var selected = orders[dlg.SelectedIndex];
        var res = Host.Service.ManualAssign(new ManualAssignRequest(deviceId, photoId, selected.OrderNo, selected.OrderInstanceId));
        Logs.Info($"Manual delivery queued: {res.DeliveryId} order={res.OrderNo} (mock adapter).");
        ShowToast($"Fotografija je predata mock adapteru za nalog {res.OrderNo}.");
        _pendingPage.Invalidate();
        _transfersPage.Invalidate();
        _overview.Invalidate();
        await Task.CompletedTask;
    }

    private string BuildDiagnostics()
    {
        var s = Host.Service.AdminState();
        var sb = new StringBuilder();
        sb.AppendLine("Ekspertiza Camera Bridge — dijagnostika (Faza 1)");
        sb.AppendLine("Vreme UTC: " + DateTimeOffset.UtcNow.ToString("O"));
        sb.AppendLine("Verzija: " + s.Version);
        sb.AppendLine("Bridge ID: " + s.BridgeId);
        sb.AppendLine("Data folder: " + s.DataDir);
        sb.AppendLine("Portovi: LAN HTTPS " + s.Port + ", adapter " + s.AdapterPort + ", mDNS UDP " + s.MdnsPort + " (" + (Host.MdnsRunning ? "radi" : "ne radi: " + Host.MdnsError) + ")");
        sb.AppendLine("Aktivan target: " + (s.ActiveTarget == null ? "nema" : $"{s.ActiveTarget.OrderNo} (target {s.ActiveTarget.Id}, klijent {s.ActiveTarget.ClientId}, do {s.ActiveTarget.LeaseExpiresAt:O})"));
        sb.AppendLine("Upareni telefoni: " + s.Devices.Length);
        sb.AppendLine("Fotografije: " + s.Photos.Length + " (unassigned " + s.Photos.Count(p => p.State == PhotoStates.Unassigned) + ", assigned " + s.Photos.Count(p => p.State == PhotoStates.Assigned) + ", uploading " + s.Photos.Count(p => p.State == PhotoStates.Uploading) + ", rejected " + s.Photos.Count(p => p.State == PhotoStates.Rejected) + ")");
        sb.AppendLine("Delivery queue: pending " + s.DeliveryCounts.Pending + ", claimed " + s.DeliveryCounts.Claimed + ", acked " + s.DeliveryCounts.Acked + ", failed " + s.DeliveryCounts.Failed + ", cancelled " + s.DeliveryCounts.Cancelled);
        if (Mock != null)
        {
            sb.AppendLine("Mock adapter: " + (Mock.Available ? "dostupan" : "nedostupan") + ", klijent " + Mock.ClientId + ", aktifni nalog " + (Mock.ActiveOrderNo ?? "nema") + ", target " + (Mock.TargetId ?? "nema") + ", ACK " + Mock.DeliveriesAcked + ", stored " + Mock.DeliveriesStored + ", NACK " + Mock.DeliveriesNacked + ", simulirani izgubljeni ACK " + Mock.DroppedAcks);
            if (!string.IsNullOrEmpty(Mock.LastError)) sb.AppendLine("Mock poslednja greška: " + Mock.LastError);
        }
        else sb.AppendLine("Mock adapter: nije pokrenut");
        sb.AppendLine("Log folder: " + Logs.FilePath);
        sb.AppendLine("--- poslednjih 80 log stavki ---");
        foreach (var e in Logs.Snapshot().TakeLast(80))
            sb.AppendLine($"{e.Time.ToLocalTime():yyyy-MM-dd HH:mm:ss} [{e.Level}] {e.Message}");
        return sb.ToString();
    }

    private void StartScreenshotTimer()
    {
        var timer = new System.Windows.Forms.Timer { Interval = 900 };
        timer.Tick += (_, _) =>
        {
            timer.Stop();
            timer.Dispose();
            try
            {
                string? path = _screenshotPath;
                if (!string.IsNullOrEmpty(path))
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
                    _toast.Visible = false;
                    using var bmp = new Bitmap(Width, Height);
                    DrawToBitmap(bmp, new Rectangle(0, 0, Width, Height));
                    bmp.Save(path, ImageFormat.Png);
                    Logs.Info("GUI screenshot saved: " + Path.GetFileName(path));
                }
            }
            catch (Exception ex) { Logs.Error("GUI screenshot failed: " + ex.Message); }
            _reallyExit = true;
            Close();
        };
        timer.Start();
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (!_reallyExit && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            HideToTray();
            return;
        }
        _reallyExit = true;
        _refreshTimer.Stop();
    }
}
