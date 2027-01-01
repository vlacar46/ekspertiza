using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Media;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace EkspertizaLauncher
{
    internal class LauncherForm : Form
    {
        readonly string appRoot, exeDir, stateDir, baseUrl;
        readonly LauncherConfig cfg;
        readonly Dictionary<string, string> opt;
        readonly Logger log;
        readonly UpdateService service;
        readonly BackupService backup;
        ArchiveService archive;
        HttpStaticServer server;
        HttpStaticServer pendingServer;
        MigrationService migration;
        CameraIntegrationService camera;
        WebView2Form appForm;
        System.Windows.Forms.Timer timer;
        System.Windows.Forms.Timer uiTimer;
        System.Windows.Forms.Timer fadeTimer;
        StagedUpdate staged;
        bool checking, installing, rollingBack, postponed, appStarted, existingServerDetected, layingOut, disposed;
        bool manualBusy, cameraQueryBusy, updateAvailable;
        bool testRestoreTriggered, testManualBackupTriggered;
        string pendingScreenshotPath;
        bool exitingApplication, hiddenToTray, trayHintLogged, startupComplete, pendingIpcOpen;
        bool dpiInitialized;
        readonly bool trayEnabled;
        readonly string pipeName;
        NotifyIcon trayIcon;
        ContextMenuStrip trayMenu;
        Icon trayIconOwned;
        Thread ipcThread;
        volatile bool ipcRunning;
        string installedVersion = "0.0.0", availableVersion = "";
        string serverRuntimeVersion = "";
        string statusLine = "Status: pokretanje...";
        string notesLine = "Napomena izdanja: —";
        string lastCheckLine = "Poslednja provera: nikad";
        string availableLine = "Dostupna verzija: —";
        string manualNotice = "";
        int manualNoticeTone = 0;
        int uiTick;
        string cameraState = "no_server", cameraError = "", cameraBridgeVersion = "";
        long cameraDevices = 0;
        readonly bool suppressCameraProbe;
        Icon windowIcon;
        Bitmap brandBitmap;

        // Top-level chrome and scrollable content
        Panel headerPanel, stripPanel, footerPanel, scrollHost;
        PictureBox brandPic;
        Label lblBrand, lblSub, lblShortcut;

        // Application/update card
        RoundedPanel cardApp;
        Label lblAppTitle, lblInstalled, lblAvailable, lblLastCheck, lblRoot, lblServer;
        UiInfoLabel lblStatus;
        TextBox txtNotes;
        UiButton btnOpen, btnCheck, btnInstall, btnPostpone, btnRollback;

        // Backup card
        RoundedPanel cardBackup;
        Label lblBackupTitle, lblBackupDir, lblBackupAttempt, lblBackupHint;
        UiInfoLabel lblBackupNext, lblBackupError, lblBackupNotice;
        UiStatTile tileLast, tileSize, tileCount, tileNext;
        UiButton btnBackupNow, btnOpenFolder, btnBackupSettings, btnRestore;

        // Pills shared chrome
        UiPill pillServer, pillSession, pillCamera, pillBackup;
        UiButton btnTheme;

        public LauncherForm(string appRootPath, string exeDirPath, string stateDirPath, LauncherConfig config, Dictionary<string, string> options, Logger logger)
        {
            appRoot = appRootPath;
            exeDir = exeDirPath;
            stateDir = stateDirPath;
            cfg = config;
            opt = options ?? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            log = logger;
            if (opt.ContainsKey("launcher-theme"))
            {
                string theme = (opt["launcher-theme"] ?? "").Trim().ToLowerInvariant();
                if (theme == "light") LauncherTheme.Dark = false;
                else if (theme == "dark") LauncherTheme.Dark = true;
            }
            if (opt.ContainsKey("launcher-screenshot") && !string.IsNullOrEmpty(opt["launcher-screenshot"]))
                pendingScreenshotPath = Path.GetFullPath(opt["launcher-screenshot"]);
            baseUrl = "http://127.0.0.1:" + cfg.Port + "/";
            service = new UpdateService(cfg, appRoot, stateDir, log);
            bool explicitBridge = opt.ContainsKey("bridge-url") || opt.ContainsKey("bridge-data-dir");
            bool legacyHooks = opt.ContainsKey("webview2-probe") || opt.ContainsKey("webview2-test-script")
                || opt.ContainsKey("webview2-test-result") || opt.ContainsKey("browser-probe")
                || opt.ContainsKey("browser-no-launch") || opt.ContainsKey("result")
                || opt.ContainsKey("test-suppress-dialogs") || opt.ContainsKey("shortcut-test-delay-ms");
            suppressCameraProbe = legacyHooks && !explicitBridge;
            trayEnabled = !opt.ContainsKey("no-tray");
            pipeName = LauncherIpc.PipeName(stateDir);
            backup = new BackupService(stateDir, cfg, opt, log);
            backup.Changed += delegate { SafeUi(delegate { RefreshBackupUi(); }); };
            if (cfg.ArchiveV54 || opt.ContainsKey("archive-v54") || opt.ContainsKey("archive-dir"))
            {
                archive = new ArchiveService(stateDir, cfg, opt, log, backup);
                backup.AttachArchive(archive);
                archive.Changed += delegate { SafeUi(delegate { RefreshBackupUi(); }); };
            }

            Text = "Ekspertiza Launcher " + LauncherInfo.LauncherVersion;
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.Sizable;
            MaximizeBox = true;
            MinimizeBox = true;
            MinimumSize = new Size(760, 600);
            ClientSize = new Size(980, 900);
            BackColor = LauncherTheme.Bg;
            ForeColor = LauncherTheme.Text;
            Font = LauncherTheme.Ui(9.2f);
            DoubleBuffered = true;
            AutoScaleMode = AutoScaleMode.None;
            KeyPreview = true;

            uiTimer = new System.Windows.Forms.Timer();
            uiTimer.Interval = 1000;
            uiTimer.Tick += delegate { OnUiTick(); };

            BuildUi();
            Shown += delegate
            {
                InitializeDpi();
                FitToWorkingArea();
                LauncherTheme.ApplyWindowTheme(this);
                StartFadeIn();
                OnShown();
            };
            DpiChanged += delegate(object sender, DpiChangedEventArgs e)
            {
                try
                {
                    MinimumSize = new Size(S(760), S(600));
                    if (WindowState == FormWindowState.Normal && e.SuggestedRectangle.Width > 0 && e.SuggestedRectangle.Height > 0)
                        Bounds = e.SuggestedRectangle;
                    LayoutUi();
                    FitToWorkingArea();
                    LauncherTheme.ApplyWindowTheme(this);
                    Invalidate(true);
                }
                catch { }
            };
            FormClosing += OnClosing;
            Resize += delegate { OnLauncherResize(); };
            KeyDown += delegate(object sender, KeyEventArgs e)
            {
                if (e.KeyCode == Keys.F5 && !checking && !installing && !rollingBack)
                {
                    e.Handled = true;
                    StartUpdateCheck();
                }
            };
        }

        // ---------------- Theme / UI construction ----------------

        void LoadBrand()
        {
            try
            {
                if (windowIcon != null) { windowIcon.Dispose(); windowIcon = null; }
                if (brandBitmap != null) { brandBitmap.Dispose(); brandBitmap = null; }
                string iconPath = DesktopShortcut.ResolveIconPathForWindow(exeDir, log);
                if (!string.IsNullOrEmpty(iconPath) && File.Exists(iconPath))
                {
                    windowIcon = new Icon(iconPath);
                    Icon = windowIcon;
                    brandBitmap = windowIcon.ToBitmap();
                }
            }
            catch (Exception e) { try { log.Warn("Launcher window icon could not be loaded: " + e.Message); } catch { } }
        }

        Label MakeLabel(Control parent, string text, Font font, Color color, Color back)
        {
            var l = new Label();
            l.Text = text ?? "";
            l.Font = font;
            l.ForeColor = color;
            l.BackColor = back;
            l.AutoSize = false;
            l.UseMnemonic = false;
            l.AutoEllipsis = true;
            l.TextAlign = ContentAlignment.MiddleLeft;
            parent.Controls.Add(l);
            return l;
        }

        void HookTooltip(Control c, string tip)
        {
            try
            {
                var tt = new ToolTip();
                tt.SetToolTip(c, tip);
            }
            catch { }
        }

        void BuildUi()
        {
            SuspendLayout();
            try
            {
                if (Controls.Count > 0)
                {
                    var old = new List<Control>();
                    foreach (Control c in Controls) old.Add(c);
                    Controls.Clear();
                    foreach (Control c in old) { try { c.Dispose(); } catch { } }
                }
                LoadBrand();
                BackColor = LauncherTheme.Bg;
                ForeColor = LauncherTheme.Text;

                headerPanel = new Panel { BackColor = LauncherTheme.Bg };
                stripPanel = new Panel { BackColor = LauncherTheme.Bg };
                footerPanel = new Panel { BackColor = LauncherTheme.Bg };
                scrollHost = new Panel { BackColor = LauncherTheme.Bg, AutoScroll = true };
                Controls.AddRange(new Control[] { headerPanel, stripPanel, scrollHost, footerPanel });

                brandPic = new PictureBox { BackColor = LauncherTheme.Bg, SizeMode = PictureBoxSizeMode.Zoom, Image = brandBitmap, TabStop = false };
                headerPanel.Controls.Add(brandPic);
                lblBrand = MakeLabel(headerPanel, "Ekspertiza", LauncherTheme.Ui(16f, FontStyle.Bold), LauncherTheme.Text, LauncherTheme.Bg);
                lblSub = MakeLabel(headerPanel, "Launcher " + LauncherInfo.LauncherVersion + " · lokalna Windows aplikacija", LauncherTheme.Ui(8.6f), LauncherTheme.Muted, LauncherTheme.Bg);
                btnTheme = new UiButton(LauncherTheme.Dark ? "Svetla tema" : "Tamna tema", UiButtonStyle.Ghost);
                btnTheme.Click += delegate
                {
                    LauncherTheme.Dark = !LauncherTheme.Dark;
                    RebuildForTheme();
                };
                HookTooltip(btnTheme, "Promeni svetlu/tamnu temu launcher-a (prati Windows 11 paletu)");
                headerPanel.Controls.Add(btnTheme);

                pillServer = new UiPill();
                pillSession = new UiPill();
                pillCamera = new UiPill();
                pillBackup = new UiPill();
                stripPanel.Controls.AddRange(new Control[] { pillServer, pillSession, pillCamera, pillBackup });

                lblShortcut = MakeLabel(footerPanel,
                    "Prečice u aplikaciji: Ctrl+Alt+N novi nalog, Ctrl+Alt+F pretraga, Ctrl+Alt+H dokumenti, Ctrl+Alt+D početni ekran, Ctrl+Alt+O podešavanja, Esc zatvara dijalog.",
                    LauncherTheme.Ui(8.3f), LauncherTheme.Muted, LauncherTheme.Bg);
                lblShortcut.TextAlign = ContentAlignment.MiddleLeft;

                // --- Application / updates card ---
                cardApp = new RoundedPanel { FillColor = LauncherTheme.Card, BorderColor = LauncherTheme.Border, Radius = 12 };
                scrollHost.Controls.Add(cardApp);
                lblAppTitle = MakeLabel(cardApp, "Aplikacija i ažuriranja", LauncherTheme.Ui(11.4f, FontStyle.Bold), LauncherTheme.Text, LauncherTheme.Card);
                lblLastCheck = MakeLabel(cardApp, "", LauncherTheme.Ui(8.4f), LauncherTheme.Muted, LauncherTheme.Card);
                lblLastCheck.TextAlign = ContentAlignment.MiddleRight;
                lblStatus = new UiInfoLabel { Tone = UiInfoLabel.Kind.Default, Wrap = true, LineHeight = 19 };
                lblStatus.BackColor = LauncherTheme.Card;
                cardApp.Controls.Add(lblStatus);
                lblInstalled = MakeLabel(cardApp, "Instalirana verzija: ...", LauncherTheme.Ui(12.3f, FontStyle.Bold), LauncherTheme.Text, LauncherTheme.Card);
                lblAvailable = MakeLabel(cardApp, "Dostupna verzija: —", LauncherTheme.Ui(9.8f), LauncherTheme.Text, LauncherTheme.Card);
                lblServer = MakeLabel(cardApp, "Server: pokretanje...", LauncherTheme.Ui(9.5f), LauncherTheme.Text, LauncherTheme.Card);
                lblRoot = MakeLabel(cardApp, "Folder aplikacije: " + appRoot, LauncherTheme.Ui(8.2f), LauncherTheme.Muted2, LauncherTheme.Card);
                txtNotes = new TextBox();
                txtNotes.Multiline = true;
                txtNotes.ReadOnly = true;
                txtNotes.ScrollBars = ScrollBars.Vertical;
                txtNotes.BorderStyle = BorderStyle.FixedSingle;
                txtNotes.BackColor = LauncherTheme.Card2;
                txtNotes.ForeColor = LauncherTheme.Muted;
                txtNotes.Font = LauncherTheme.Ui(8.8f);
                txtNotes.TabStop = false;
                txtNotes.Text = notesLine;
                cardApp.Controls.Add(txtNotes);

                btnOpen = new UiButton("Otvori aplikaciju", UiButtonStyle.Primary);
                btnCheck = new UiButton("Proveri ažuriranja", UiButtonStyle.Secondary);
                btnInstall = new UiButton("Preuzmi i instaliraj", UiButtonStyle.Secondary);
                btnPostpone = new UiButton("Odloži", UiButtonStyle.Ghost);
                btnRollback = new UiButton("Vrati prethodnu verziju", UiButtonStyle.Ghost);
                btnPostpone.Enabled = false;
                btnRollback.Enabled = false;
                HookTooltip(btnOpen, "Otvara Ekspertizu u WebView2 prozoru (ili fokusira već otvoren prozor)");
                HookTooltip(btnCheck, "Proveri da li je dostupna novija verzija (F5)");
                HookTooltip(btnInstall, "Preuzmi, verifikuj i instaliraj pripremljeno ažuriranje");
                HookTooltip(btnPostpone, "Odloži instalaciju već preuzetog ažuriranja");
                HookTooltip(btnRollback, "Vrati prethodnu instaliranu verziju iz launcher backup-a");
                cardApp.Controls.AddRange(new Control[] { btnOpen, btnCheck, btnInstall, btnPostpone, btnRollback });
                btnOpen.Click += delegate { OpenAppFromLauncher(); };
                btnCheck.Click += delegate { StartUpdateCheck(); };
                btnInstall.Click += async delegate { await InstallUpdatesAsync(); };
                btnPostpone.Click += delegate
                {
                    if (staged == null) return;
                    postponed = true;
                    btnPostpone.Enabled = false;
                    SetStatus("Ažuriranje " + staged.Manifest.Version + " je preuzeto; instalacija je odložena. Možete je instalirati kasnije dugmetom „Preuzmi i instaliraj”.");
                    log.Info("Update postponed by user: " + staged.Manifest.Version);
                };
                btnRollback.Click += async delegate { await RollbackAsync(); };

                // --- Backup card ---
                cardBackup = new RoundedPanel { FillColor = LauncherTheme.Card, BorderColor = LauncherTheme.Border, Radius = 12 };
                scrollHost.Controls.Add(cardBackup);
                lblBackupTitle = MakeLabel(cardBackup, "Automatski backup", LauncherTheme.Ui(11.4f, FontStyle.Bold), LauncherTheme.Text, LauncherTheme.Card);
                lblBackupDir = MakeLabel(cardBackup, "", LauncherTheme.Ui(8.5f), LauncherTheme.Muted, LauncherTheme.Card);
                tileLast = new UiStatTile { Caption = "Poslednji backup", Value = "—" };
                tileSize = new UiStatTile { Caption = "Veličina", Value = "—" };
                tileCount = new UiStatTile { Caption = "Kopija u folderu", Value = "0" };
                tileNext = new UiStatTile { Caption = "Sledeći backup", Value = "—" };
                cardBackup.Controls.AddRange(new Control[] { tileLast, tileSize, tileCount, tileNext });
                lblBackupNext = new UiInfoLabel { Tone = UiInfoLabel.Kind.Muted, Wrap = false, LineHeight = 18, Font = LauncherTheme.Ui(8.8f) };
                lblBackupNext.BackColor = LauncherTheme.Card;
                lblBackupAttempt = MakeLabel(cardBackup, "", LauncherTheme.Ui(8.5f), LauncherTheme.Muted, LauncherTheme.Card);
                lblBackupError = new UiInfoLabel { Tone = UiInfoLabel.Kind.Error, Wrap = true, LineHeight = 17, Font = LauncherTheme.Ui(8.7f) };
                lblBackupError.BackColor = LauncherTheme.Card;
                lblBackupNotice = new UiInfoLabel { Tone = UiInfoLabel.Kind.Success, Wrap = true, LineHeight = 17, Font = LauncherTheme.Ui(8.7f) };
                lblBackupNotice.BackColor = LauncherTheme.Card;
                lblBackupHint = MakeLabel(cardBackup,
                    "Najviše jedan uspešan automatski backup dnevno · format ekspertiza-backup v5 · rotiraju se samo Ekspertiza-auto kopije (podrazumevano 30); ručni i drugi backup-i se ne brišu.",
                    LauncherTheme.Ui(8.1f), LauncherTheme.Muted2, LauncherTheme.Card);
                cardBackup.Controls.AddRange(new Control[] { lblBackupNext, lblBackupAttempt, lblBackupError, lblBackupNotice, lblBackupHint });

                btnBackupNow = new UiButton("Napravi backup sada", UiButtonStyle.Primary);
                btnOpenFolder = new UiButton("Otvori folder backup-a", UiButtonStyle.Secondary);
                btnBackupSettings = new UiButton("Podesi backup…", UiButtonStyle.Secondary);
                btnRestore = new UiButton("Vrati iz backup-a…", UiButtonStyle.Danger);
                HookTooltip(btnBackupNow, "Ručno sačuvaj kompletan backup u izabrani folder (odmah, van dnevne rotacije)");
                HookTooltip(btnOpenFolder, "Otvara folder sa backup fajlovima u Windows Explorer-u");
                HookTooltip(btnBackupSettings, "Uključi/isključi automatski backup, promeni folder, broj kopija i fotografije");
                HookTooltip(btnRestore, "Otvara Podešavanja → Podaci → Vrati backup uz upozorenje o zameni podataka");
                cardBackup.Controls.AddRange(new Control[] { btnBackupNow, btnOpenFolder, btnBackupSettings, btnRestore });
                btnBackupNow.Click += async delegate
                {
                    try
                    {
                        if (archive != null && archive.CancelActiveOperationForUi())
                        {
                            manualNoticeTone = 1;
                            manualNotice = "Backup je prekinut.";
                            RefreshBackupUi();
                            return;
                        }
                    }
                    catch { }
                    await RunManualBackupAsync();
                };
                btnOpenFolder.Click += delegate { OpenBackupFolder(); };
                btnBackupSettings.Click += delegate { ShowBackupSettings(); };
                btnRestore.Click += delegate { RestoreFromBackupEntry(); };

                ApplyCameraPill();
                RefreshAllUi();
            }
            finally { ResumeLayout(true); }
            LayoutUi();
        }

        void RebuildForTheme()
        {
            Size keep = ClientSize;
            bool max = WindowState == FormWindowState.Maximized;
            BuildUi();
            try
            {
                if (!max) ClientSize = keep;
                LauncherTheme.ApplyWindowTheme(this);
                SyncTrayIcon();
                Invalidate(true);
            }
            catch { }
        }

        int S(int px) { return UiDpi.S(this, px); }

        void InitializeDpi()
        {
            if (dpiInitialized) return;
            dpiInitialized = true;
            try
            {
                MinimumSize = new Size(S(760), S(600));
                if (Math.Abs(UiDpi.Scale(this) - 1f) > 0.001f)
                    ClientSize = new Size(S(980), S(900));
                LayoutUi();
            }
            catch { }
        }

        void FitToWorkingArea()
        {
            try
            {
                Rectangle wa = Screen.FromControl(this).WorkingArea;
                if (wa.Width <= 0 || wa.Height <= 0) return;
                int minW = Math.Min(S(760), wa.Width);
                int minH = Math.Min(S(600), wa.Height);
                if (MinimumSize.Width > minW || MinimumSize.Height > minH)
                    MinimumSize = new Size(minW, minH);
                int maxW = Math.Max(1, wa.Width - S(40));
                int maxH = Math.Max(1, wa.Height - S(40));
                int w = Math.Min(Math.Max(Width, S(860)), maxW);
                int h = Math.Min(Math.Max(Height, S(680)), maxH);
                w = Math.Max(minW, Math.Min(w, wa.Width));
                h = Math.Max(minH, Math.Min(h, wa.Height));
                if (WindowState == FormWindowState.Normal)
                {
                    if (w != Width || h != Height) Size = new Size(w, h);
                    Location = new Point(wa.Left + Math.Max(0, (wa.Width - Width) / 2), wa.Top + Math.Max(0, (wa.Height - Height) / 2));
                }
            }
            catch { }
        }

        void ApplyWindowTheme()
        {
            LauncherTheme.ApplyWindowTheme(this);
        }

        void StartFadeIn()
        {
            try
            {
                if (fadeTimer != null) { fadeTimer.Stop(); fadeTimer.Dispose(); fadeTimer = null; }
                if (Environment.UserInteractive && !DesignMode)
                {
                    Opacity = 0.01;
                    fadeTimer = new System.Windows.Forms.Timer();
                    fadeTimer.Interval = 15;
                    fadeTimer.Tick += delegate
                    {
                        try
                        {
                            Opacity = Math.Min(1.0, Opacity + 0.13);
                            if (Opacity >= 0.999)
                            {
                                Opacity = 1.0;
                                if (fadeTimer != null) { fadeTimer.Stop(); fadeTimer.Dispose(); fadeTimer = null; }
                            }
                        }
                        catch { if (fadeTimer != null) { fadeTimer.Stop(); fadeTimer.Dispose(); fadeTimer = null; } }
                    };
                    fadeTimer.Start();
                }
            }
            catch { try { Opacity = 1.0; } catch { } }
        }

        int ButtonWidth(UiButton b, int fallback)
        {
            int fb = S(fallback);
            try { return Math.Max(fb, b.GetPreferredSize(Size.Empty).Width); } catch { return fb; }
        }

        void LayoutUi()
        {
            if (layingOut || disposed || scrollHost == null || scrollHost.IsDisposed) return;
            layingOut = true;
            try
            {
                int W = ClientSize.Width;
                int H = ClientSize.Height;
                if (W <= 0 || H <= 0) return;
                int headerH = S(66), stripH = S(36), footerH = S(36);
                headerPanel.SetBounds(0, 0, W, headerH);
                stripPanel.SetBounds(0, headerH, W, stripH);
                footerPanel.SetBounds(0, H - footerH, W, footerH);
                int scrollH = Math.Max(S(40), H - headerH - stripH - footerH);
                scrollHost.SetBounds(0, headerH + stripH, W, scrollH);

                brandPic.SetBounds(S(24), S(14), S(38), S(38));
                int brandW = Math.Max(S(180), W - S(24) - S(24) - S(140) - S(110));
                lblBrand.SetBounds(S(72), S(8), brandW, S(28));
                lblSub.SetBounds(S(72), S(36), brandW, S(20));
                int themeW = ButtonWidth(btnTheme, 112);
                btnTheme.SetBounds(W - S(24) - themeW, S(16), themeW, S(34));

                int px = S(24);
                int pServerW = pillServer.GetPreferredSize(Size.Empty).Width;
                int pSessionW = pillSession.GetPreferredSize(Size.Empty).Width;
                int pCamW = pillCamera.GetPreferredSize(Size.Empty).Width;
                int pBkW = pillBackup.GetPreferredSize(Size.Empty).Width;
                int pillGap = S(8);
                int maxPillRight = W - S(24);
                int totalPills = px + pServerW + pillGap + pSessionW + pillGap + pCamW + pillGap + pBkW;
                if (totalPills > maxPillRight)
                {
                    // keep pills inside the window; shorten the camera label first, then the session label
                    int over = totalPills - maxPillRight;
                    int cut = Math.Min(over, Math.Max(0, pCamW - S(96)));
                    pCamW -= cut; over -= cut;
                    if (over > 0) pSessionW = Math.Max(S(104), pSessionW - over);
                }
                int pillH = S(26);
                int pillY = S(5);
                pillServer.SetBounds(px, pillY, pServerW, pillH); px += pServerW + pillGap;
                pillSession.SetBounds(px, pillY, pSessionW, pillH); px += pSessionW + pillGap;
                pillCamera.SetBounds(px, pillY, pCamW, pillH); px += pCamW + pillGap;
                pillBackup.SetBounds(px, pillY, pBkW, pillH);

                lblShortcut.SetBounds(S(24), S(7), W - S(48), S(22));

                int reserved = SystemInformation.VerticalScrollBarWidth + S(18);
                int viewW = Math.Max(0, scrollHost.ClientSize.Width - reserved);
                int maxContent = S(1180);
                int cardW = Math.Min(maxContent, Math.Max(S(560), viewW - S(48)));
                int cardX = Math.Max(S(24), (scrollHost.ClientSize.Width - cardW) / 2);
                if (viewW - S(48) < S(560)) { cardW = Math.Max(S(400), viewW - S(32)); cardX = S(16); }
                bool wide = cardW >= S(720);

                // ---- App card ----
                cardApp.SetBounds(cardX, S(12), cardW, 0);
                int pad = S(20);
                lblAppTitle.SetBounds(pad, S(14), S(320), S(26));
                lblLastCheck.SetBounds(cardW - pad - S(300), S(16), S(300), S(22));
                lblStatus.SetBounds(pad, S(44), cardW - pad * 2, S(40));
                int appH;
                if (wide)
                {
                    int btnW = S(236);
                    int leftW = Math.Max(S(260), cardW - pad * 2 - btnW - S(24));
                    lblInstalled.SetBounds(pad, S(92), leftW, S(30));
                    lblAvailable.SetBounds(pad, S(126), leftW, S(22));
                    lblServer.SetBounds(pad, S(150), leftW, S(22));
                    lblRoot.SetBounds(pad, S(175), leftW, S(18));
                    txtNotes.SetBounds(pad, S(200), leftW, S(82));
                    int bx = pad + leftW + S(24);
                    btnOpen.SetBounds(bx, S(92), btnW, S(40));
                    btnCheck.SetBounds(bx, S(140), btnW, S(36));
                    btnInstall.SetBounds(bx, S(184), btnW, S(36));
                    btnPostpone.SetBounds(bx, S(228), btnW, S(36));
                    btnRollback.SetBounds(bx, S(272), btnW, S(36));
                    appH = S(328);
                }
                else
                {
                    int fullW = cardW - pad * 2;
                    lblInstalled.SetBounds(pad, S(90), fullW, S(28));
                    lblAvailable.SetBounds(pad, S(122), fullW, S(22));
                    lblServer.SetBounds(pad, S(146), fullW, S(22));
                    lblRoot.SetBounds(pad, S(170), fullW, S(18));
                    txtNotes.SetBounds(pad, S(194), fullW, S(74));
                    btnOpen.SetBounds(pad, S(280), fullW, S(40));
                    int half = (fullW - S(12)) / 2;
                    int halfGap = S(12);
                    btnCheck.SetBounds(pad, S(328), half, S(36));
                    btnInstall.SetBounds(pad + half + halfGap, S(328), half, S(36));
                    btnPostpone.SetBounds(pad, S(372), half, S(36));
                    btnRollback.SetBounds(pad + half + halfGap, S(372), half, S(36));
                    appH = S(424);
                }
                cardApp.Height = appH;

                // ---- Backup card ----
                int by = S(12) + appH + S(16);
                cardBackup.SetBounds(cardX, by, cardW, 0);
                lblBackupTitle.SetBounds(pad, S(14), S(360), S(26));
                lblBackupDir.SetBounds(pad, S(40), cardW - pad * 2, S(18));
                int tileTop = S(64);
                int tileH = S(64);
                if (wide)
                {
                    int gap = S(12);
                    int tw = (cardW - pad * 2 - gap * 3) / 4;
                    tileLast.SetBounds(pad, tileTop, tw, tileH);
                    tileSize.SetBounds(pad + (tw + gap), tileTop, tw, tileH);
                    tileCount.SetBounds(pad + (tw + gap) * 2, tileTop, tw, tileH);
                    tileNext.SetBounds(pad + (tw + gap) * 3, tileTop, tw, tileH);
                }
                else
                {
                    int gap = S(12);
                    int tw = (cardW - pad * 2 - gap) / 2;
                    tileLast.SetBounds(pad, tileTop, tw, tileH);
                    tileSize.SetBounds(pad + tw + gap, tileTop, tw, tileH);
                    tileCount.SetBounds(pad, tileTop + tileH + S(10), tw, tileH);
                    tileNext.SetBounds(pad + tw + gap, tileTop + tileH + S(10), tw, tileH);
                }
                int afterTiles = wide ? tileTop + tileH + S(10) : tileTop + tileH * 2 + S(20);
                int full = cardW - pad * 2;
                lblBackupNext.SetBounds(pad, afterTiles, full, S(18));
                lblBackupAttempt.SetBounds(pad, afterTiles + S(20), full, S(18));
                int msgY = afterTiles + S(40);
                int errH = lblBackupError.Visible ? S(34) : 0;
                int noticeH = lblBackupNotice.Visible ? S(34) : 0;
                lblBackupError.SetBounds(pad, msgY, full, S(34));
                lblBackupNotice.SetBounds(pad, msgY + errH, full, S(34));
                if (errH > 0 && noticeH > 0)
                {
                    lblBackupError.SetBounds(pad, msgY, full, S(32));
                    lblBackupNotice.SetBounds(pad, msgY + S(34), full, S(32));
                }
                int btnY = msgY + errH + noticeH + (errH + noticeH > 0 ? S(10) : S(4));
                int w1 = ButtonWidth(btnBackupNow, 170);
                int w2 = ButtonWidth(btnOpenFolder, 170);
                int w3 = ButtonWidth(btnBackupSettings, 140);
                int w4 = ButtonWidth(btnRestore, 160);
                int gapB = S(10);
                int buttonsBottom;
                if (w1 + w2 + w3 + w4 + gapB * 3 <= full)
                {
                    int bx = pad;
                    btnBackupNow.SetBounds(bx, btnY, w1, S(38)); bx += w1 + gapB;
                    btnOpenFolder.SetBounds(bx, btnY, w2, S(36)); bx += w2 + gapB;
                    btnBackupSettings.SetBounds(bx, btnY, w3, S(36)); bx += w3 + gapB;
                    btnRestore.SetBounds(bx, btnY, w4, S(36));
                    buttonsBottom = btnY + S(38);
                }
                else
                {
                    int half = (full - gapB) / 2;
                    btnBackupNow.SetBounds(pad, btnY, half, S(38));
                    btnOpenFolder.SetBounds(pad + half + gapB, btnY, half, S(36));
                    btnBackupSettings.SetBounds(pad, btnY + S(46), half, S(36));
                    btnRestore.SetBounds(pad + half + gapB, btnY + S(46), half, S(36));
                    buttonsBottom = btnY + S(46) + S(36);
                }
                int hintY = buttonsBottom + S(12);
                lblBackupHint.SetBounds(pad, hintY, full, S(34));
                int backupH = hintY + S(34) + S(16);
                cardBackup.Height = backupH;

                int totalH = by + backupH + S(24);
                scrollHost.AutoScrollMinSize = new Size(0, totalH);
            }
            finally { layingOut = false; }
        }

        // ---------------- UI state helpers ----------------

        void SafeUi(Action a)
        {
            try
            {
                if (disposed || IsDisposed) return;
                if (InvokeRequired) BeginInvoke(a);
                else a();
            }
            catch { }
        }

        // ---------------- Tray / single-instance activation ----------------

        void EnsureTrayIcon()
        {
            if (!trayEnabled) return;
            if (trayIcon != null) { SyncTrayIcon(); return; }
            try
            {
                trayMenu = new ContextMenuStrip();
                var openItem = new ToolStripMenuItem("Otvori Ekspertizu");
                openItem.Click += delegate { OpenAppFromLauncher(); };
                var showItem = new ToolStripMenuItem("Prikazi launcher");
                showItem.Click += delegate { ShowLauncherFromTray(); };
                var exitItem = new ToolStripMenuItem("Izlaz");
                exitItem.Click += delegate { ExitApplication(); };
                trayMenu.Items.Add(openItem);
                trayMenu.Items.Add(showItem);
                trayMenu.Items.Add(new ToolStripSeparator());
                trayMenu.Items.Add(exitItem);
                Icon source = windowIcon != null ? windowIcon : SystemIcons.Application;
                trayIconOwned = (Icon)source.Clone();
                trayIcon = new NotifyIcon
                {
                    Icon = trayIconOwned,
                    Text = "Ekspertiza Launcher",
                    Visible = true,
                    ContextMenuStrip = trayMenu
                };
                trayIcon.DoubleClick += delegate { ShowLauncherFromTray(); };
            }
            catch (Exception e) { log.Warn("Tray icon could not be created: " + e.Message); }
        }

        void SyncTrayIcon()
        {
            if (!trayEnabled || trayIcon == null) return;
            try
            {
                Icon source = windowIcon != null ? windowIcon : SystemIcons.Application;
                Icon next = (Icon)source.Clone();
                Icon old = trayIconOwned;
                trayIconOwned = next;
                trayIcon.Icon = next;
                if (old != null) { try { old.Dispose(); } catch { } }
            }
            catch { }
        }

        void DisposeTrayIcon()
        {
            try { if (trayIcon != null) { trayIcon.Visible = false; trayIcon.Dispose(); } } catch { }
            trayIcon = null;
            try { if (trayMenu != null) trayMenu.Dispose(); } catch { }
            trayMenu = null;
            try { if (trayIconOwned != null) trayIconOwned.Dispose(); } catch { }
            trayIconOwned = null;
        }

        void HideLauncherToTray(bool userMinimized)
        {
            if (!trayEnabled)
            {
                if (userMinimized) WindowState = FormWindowState.Minimized;
                return;
            }
            EnsureTrayIcon();
            hiddenToTray = true;
            try
            {
                ShowInTaskbar = false;
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                Hide();
            }
            catch { }
            if (!trayHintLogged)
            {
                trayHintLogged = true;
                log.Info(userMinimized ? "Launcher minimized to tray." : "Launcher hidden to tray (no update available).");
            }
        }

        void ShowLauncherFromTray()
        {
            if (IsDisposed) return;
            hiddenToTray = false;
            try
            {
                ShowInTaskbar = true;
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                if (!Visible) Show();
                Activate();
                BringToFront();
            }
            catch { }
        }

        void ExitApplication()
        {
            exitingApplication = true;
            ipcRunning = false;
            try { if (trayIcon != null) trayIcon.Visible = false; } catch { }
            try { Close(); } catch { try { Application.Exit(); } catch { } }
        }

        void OnLauncherResize()
        {
            LayoutUi();
            if (trayEnabled && !hiddenToTray && Visible && WindowState == FormWindowState.Minimized)
            {
                try { BeginInvoke(new Action(delegate { if (!disposed && !hiddenToTray && Visible && WindowState == FormWindowState.Minimized) HideLauncherToTray(true); })); }
                catch { HideLauncherToTray(true); }
            }
        }

        void StartIpcServer()
        {
            if (ipcRunning || string.IsNullOrEmpty(pipeName)) return;
            ipcRunning = true;
            ipcThread = new Thread(IpcLoop);
            ipcThread.IsBackground = true;
            ipcThread.Name = "EkspertizaLauncherIpc";
            ipcThread.Start();
        }

        void IpcLoop()
        {
            while (ipcRunning && !disposed)
            {
                try
                {
                    using (var server = new NamedPipeServerStream(pipeName, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.None))
                    {
                        server.WaitForConnection();
                        if (!ipcRunning || disposed) return;
                        string msg;
                        using (var sr = new StreamReader(server, Encoding.UTF8, false, 256, true))
                            msg = sr.ReadLine();
                        msg = (msg ?? "").Trim().ToLowerInvariant();
                        if (msg == "show") HandleIpcActivation(false);
                        else HandleIpcActivation(true);
                    }
                }
                catch (Exception e)
                {
                    if (ipcRunning && !disposed)
                    {
                        try { log.Warn("Launcher IPC listener error: " + e.Message); } catch { }
                        try { Thread.Sleep(200); } catch { }
                    }
                }
            }
        }

        void HandleIpcActivation(bool openApp)
        {
            if (disposed) return;
            if (openApp && !startupComplete)
            {
                pendingIpcOpen = true;
                log.Info("Second launcher invocation received during startup; opening application after startup completes.");
                return;
            }
            if (openApp) log.Info("Second launcher invocation received; opening/activating WebView2 only (launcher stays in background).");
            else log.Info("Second launcher invocation received; showing launcher window.");
            SafeUi(delegate
            {
                if (openApp) OpenAppFromLauncher();
                else ShowLauncherFromTray();
            });
        }

        void SetStatus(string s)
        {
            statusLine = "Status: " + (s ?? "");
            SafeUi(delegate { if (lblStatus != null && !lblStatus.IsDisposed) lblStatus.Text = statusLine; });
        }

        void RefreshVersions()
        {
            var vi = AppVersionInfo.ReadFromFile(appRoot);
            installedVersion = vi.Found ? vi.Version : "0.0.0";
            string text = "Instalirana verzija: " + (vi.Found ? vi.Version : "nepoznata (0.0.0)");
            if (lblInstalled != null && !lblInstalled.IsDisposed) lblInstalled.Text = text;
            try { if (btnRollback != null && !btnRollback.IsDisposed) btnRollback.Enabled = !installing && !rollingBack && service.HasBackupForApp(); } catch { }
        }

        static string ShortVersionText(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return raw ?? "";
            string s = raw.Trim();
            int paren = s.IndexOf(" (", StringComparison.Ordinal);
            if (paren > 0) s = s.Substring(0, paren);
            return s;
        }

        void RefreshLastCheck()
        {
            try
            {
                string p = Path.Combine(stateDir, "updates", "last-check.json");
                if (!File.Exists(p)) { lastCheckLine = "Poslednja provera: nikad"; }
                else
                {
                    var o = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(p, Encoding.UTF8)));
                    string at = MiniJson.GetString(o, "checkedAtUtc", "");
                    string code = MiniJson.GetString(o, "code", "");
                    bool ok = MiniJson.GetBool(o, "ok", false);
                    lastCheckLine = "Poslednja provera: " + (at.Length >= 19 ? at.Substring(0, 19).Replace('T', ' ') + " UTC" : "—") + (ok ? "" : " (" + code + ")");
                }
            }
            catch { lastCheckLine = "Poslednja provera: —"; }
            if (lblLastCheck != null && !lblLastCheck.IsDisposed) lblLastCheck.Text = lastCheckLine;
        }

        bool ServerAvailable()
        {
            return (server != null && server.IsRunning) || existingServerDetected;
        }

        void RefreshServerUi()
        {
            if (lblServer == null || lblServer.IsDisposed) return;
            if (server != null && server.IsRunning)
            {
                lblServer.Text = "Server radi na " + baseUrl;
                lblServer.ForeColor = LauncherTheme.Text;
                pillServer.SetState("Server: radi", LauncherTheme.Good, LauncherTheme.GoodSoft, LauncherTheme.Text);
            }
            else if (existingServerDetected)
            {
                lblServer.Text = "Aplikacija već radi na " + baseUrl + " (postojeći server)";
                lblServer.ForeColor = LauncherTheme.Text;
                pillServer.SetState("Server: postojeći", LauncherTheme.Accent, LauncherTheme.AccentSoft, LauncherTheme.Text);
            }
            else
            {
                lblServer.Text = "Server nije pokrenut";
                lblServer.ForeColor = LauncherTheme.Muted;
                pillServer.SetState("Server: zaustavljen", LauncherTheme.Danger, LauncherTheme.DangerSoft, LauncherTheme.Text);
            }
        }

        void ApplyCameraPill()
        {
            if (pillCamera == null || pillCamera.IsDisposed) return;
            if (cameraState == "connected")
            {
                string extra = cameraDevices > 0 ? " · " + cameraDevices.ToString(CultureInfo.InvariantCulture) + " uređ." : "";
                pillCamera.SetState("Kamera Bridge: povezan" + extra, LauncherTheme.Good, LauncherTheme.GoodSoft, LauncherTheme.Text);
                pillCamera.AccessibleDescription = "Bridge " + (string.IsNullOrEmpty(cameraBridgeVersion) ? "" : "v" + cameraBridgeVersion + ", ") + cameraDevices + " uređaja";
            }
            else if (cameraState == "disconnected" || cameraState == "error")
            {
                pillCamera.SetState("Kamera Bridge: nije dostupan", LauncherTheme.Warn, LauncherTheme.WarnSoft, LauncherTheme.Text);
                pillCamera.AccessibleDescription = string.IsNullOrEmpty(cameraError) ? "Bridge nije dostupan" : cameraError;
            }
            else if (cameraState == "waiting")
            {
                pillCamera.SetState("Kamera Bridge: proveravam…", LauncherTheme.Accent, LauncherTheme.AccentSoft, LauncherTheme.Text);
                pillCamera.AccessibleDescription = "Provera lokalnog Camera Bridge statusa";
            }
            else if (cameraState == "skipped")
            {
                pillCamera.SetState("Kamera Bridge: test režim", LauncherTheme.Muted2, LauncherTheme.Card2, LauncherTheme.Muted);
                pillCamera.AccessibleDescription = "Camera Bridge provera je isključena za test/dijagnostički režim bez izričite bridge konfiguracije";
            }
            else
            {
                pillCamera.SetState("Kamera Bridge: čeka server", LauncherTheme.Muted2, LauncherTheme.Card2, LauncherTheme.Muted);
                pillCamera.AccessibleDescription = "Lokalni server još nije pokrenut";
            }
        }

        void QueryCameraStatus()
        {
            if (suppressCameraProbe) { cameraState = "skipped"; ApplyCameraPill(); return; }
            if (cameraQueryBusy || camera == null) return;
            if (!ServerAvailable()) { cameraState = "no_server"; ApplyCameraPill(); return; }
            cameraQueryBusy = true;
            var svc = camera;
            Task.Run(delegate { return svc.QueryUiStatus(2500); }).ContinueWith(delegate(Task<Dictionary<string, object>> t)
            {
                cameraQueryBusy = false;
                if (t.IsFaulted || t.IsCanceled) return;
                var d = t.Result;
                SafeUi(delegate { ApplyCameraStatus(d); });
            });
        }

        void ApplyCameraStatus(Dictionary<string, object> d)
        {
            if (d == null) return;
            bool ok = MiniJson.GetBool(d, "ok", false);
            bool connected = MiniJson.GetBool(d, "bridgeConnected", false);
            string err = MiniJson.GetString(d, "lastError", "") ?? "";
            cameraDevices = MiniJson.GetLong(d, "devicesCount", 0L);
            cameraBridgeVersion = MiniJson.GetString(d, "bridgeVersion", "") ?? "";
            cameraError = err;
            if (!ok) cameraState = "error";
            else if (connected) cameraState = "connected";
            else cameraState = "disconnected";
            ApplyCameraPill();
        }

        void ApplySessionPill(BackupUiStatus u)
        {
            if (pillSession == null || pillSession.IsDisposed) return;
            bool webOpen = appForm != null && !appForm.IsDisposed;
            if (u != null && u.ExternalServerMode)
            {
                pillSession.SetState("Aplikacija: eksterni server", LauncherTheme.Warn, LauncherTheme.WarnSoft, LauncherTheme.Text);
                pillSession.AccessibleDescription = u.ExternalServerMessage ?? "Aplikacija radi preko postojećeg servera; backup agent nije dostupan.";
            }
            else if (u != null && u.AppReady)
            {
                string state = webOpen ? "Aplikacija: aktivna" : "Aplikacija: aktivna (pregledač)";
                pillSession.SetState(state, LauncherTheme.Good, LauncherTheme.GoodSoft, LauncherTheme.Text);
                pillSession.AccessibleDescription = "Aplikaciona sesija je aktivna; backup agent je dostupan (WebView2: " + (webOpen ? "otvoren" : "nije aktivan") + ").";
            }
            else if (webOpen && u != null && u.AppSessionState == "expired")
            {
                pillSession.SetState("Aplikacija: sesija istekla", LauncherTheme.Warn, LauncherTheme.WarnSoft, LauncherTheme.Text);
                pillSession.AccessibleDescription = "WebView2 proces je otvoren, ali aplikaciona sesija ne šalje heartbeat i nije spremna.";
            }
            else if (webOpen)
            {
                pillSession.SetState("Aplikacija: učitava…", LauncherTheme.Accent, LauncherTheme.AccentSoft, LauncherTheme.Text);
                pillSession.AccessibleDescription = "WebView2 proces je otvoren, ali aplikaciona sesija još nije spremna.";
            }
            else
            {
                pillSession.SetState("Aplikacija: zatvorena", LauncherTheme.Muted2, LauncherTheme.Card2, LauncherTheme.Muted);
                pillSession.AccessibleDescription = "WebView2 proces nije aktivan i aplikaciona sesija nije dostupna.";
            }
        }

        void RefreshBackupUi()
        {
            if (lblBackupNext == null || lblBackupNext.IsDisposed) return;
            BackupUiStatus u;
            try { u = backup.GetUiStatus(); }
            catch (Exception e) { log.Warn("Backup status failed: " + e.Message); return; }
            Dictionary<string, object> v54 = null;
            bool v54ActiveOp = false;
            try { if (archive != null && archive.ArchiveV54Enabled) v54 = archive.ProcessStatus(); } catch { }
            string today = DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            string state; Color dot, fill, txt;
            // Never present an active/ready/success-current backup state while the application session is unavailable.
            if (u.ExternalServerMode || !u.BackupAvailable) { state = "Backup: nije dostupan (x.bat)"; dot = LauncherTheme.Warn; fill = LauncherTheme.WarnSoft; txt = LauncherTheme.Text; }
            else if (u.Running && u.AppReady) { state = "Backup: u toku…"; dot = LauncherTheme.Accent; fill = LauncherTheme.AccentSoft; txt = LauncherTheme.Text; }
            else if (!u.Settings.Enabled) { state = "Backup: isključen"; dot = LauncherTheme.Muted2; fill = LauncherTheme.Card2; txt = LauncherTheme.Muted; }
            else if (!u.AppReady) { state = "Backup: čeka aplikaciju"; dot = LauncherTheme.Warn; fill = LauncherTheme.WarnSoft; txt = LauncherTheme.Text; }
            else if (!string.IsNullOrEmpty(u.LastError)) { state = "Backup: greška"; dot = LauncherTheme.Danger; fill = LauncherTheme.DangerSoft; txt = LauncherTheme.Text; }
            else if ((u.LastAutoSuccessDate ?? "") == today) { state = "Backup: danas sačuvan"; dot = LauncherTheme.Good; fill = LauncherTheme.GoodSoft; txt = LauncherTheme.Text; }
            else { state = "Backup: uključen"; dot = LauncherTheme.Accent; fill = LauncherTheme.AccentSoft; txt = LauncherTheme.Text; }
            pillBackup.SetState(state, dot, fill, txt);
            pillBackup.AccessibleDescription = u.LastError ?? "";
            ApplySessionPill(u);

            lblBackupDir.Text = "Folder: " + u.DirectoryPath;
            string shortLast = "—";
            DateTime lastUtc;
            if (!string.IsNullOrEmpty(u.LastSuccessAtUtc)
                && DateTime.TryParse(u.LastSuccessAtUtc, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out lastUtc))
            {
                DateTime local = lastUtc.ToLocalTime();
                shortLast = (local.Date == DateTime.Today ? "danas " : local.ToString("dd.MM. ", CultureInfo.InvariantCulture)) + local.ToString("HH:mm", CultureInfo.InvariantCulture);
            }
            else if (!string.IsNullOrEmpty(u.LastSuccessDate)) shortLast = u.LastSuccessDate;
            tileLast.Value = shortLast;
            tileLast.ValueColor = string.IsNullOrEmpty(u.LastError) ? LauncherTheme.Text : LauncherTheme.Text;
            tileSize.Value = u.LastSizeText;
            tileCount.Value = u.BackupCountText;
            string shortNext;
            if (u.ExternalServerMode || !u.BackupAvailable) shortNext = "nije dostupan";
            else if (!u.Settings.Enabled) shortNext = "—";
            else if (!u.AppReady) shortNext = "čeka app";
            else if (u.Running) shortNext = "u toku";
            else if ((u.LastAutoSuccessDate ?? "") == today) shortNext = "sutra";
            else if (!string.IsNullOrEmpty(u.NextExpectedText) && u.NextExpectedText.IndexOf("ponovni", StringComparison.OrdinalIgnoreCase) >= 0) shortNext = "ponovni";
            else shortNext = "odmah";
            tileNext.Value = shortNext;
            if (!string.IsNullOrEmpty(u.LastError)) tileNext.ValueColor = LauncherTheme.Danger; else tileNext.ValueColor = LauncherTheme.Text;

            lblBackupNext.Text = u.ExternalServerMode ? (u.ExternalServerMessage ?? u.NextExpectedText) : u.NextExpectedText;
            lblBackupNext.Tone = (!string.IsNullOrEmpty(u.LastError) && u.Settings.Enabled) ? UiInfoLabel.Kind.Error : UiInfoLabel.Kind.Muted;
            lblBackupAttempt.Text = u.ExternalServerMode ? "Backup API nije dostupan (postojeći server)" : ("Poslednji pokušaj: " + u.LastAttemptText);
            lblBackupError.Text = string.IsNullOrEmpty(u.LastError) ? "" : "Poslednja greška: " + u.LastError;
            lblBackupNotice.Text = manualNotice ?? "";
            lblBackupNotice.Tone = manualNoticeTone == 1 ? UiInfoLabel.Kind.Success : UiInfoLabel.Kind.Error;
            if (v54 != null)
            {
                Dictionary<string, object> counts = MiniJson.AsObject(v54.ContainsKey("counts") ? v54["counts"] : null);
                Dictionary<string, object> pend = MiniJson.AsObject(v54.ContainsKey("pending") ? v54["pending"] : null);
                Dictionary<string, object> ao = MiniJson.AsObject(v54.ContainsKey("activeOperation") ? v54["activeOperation"] : null);
                Dictionary<string, object> cats = MiniJson.AsObject(v54.ContainsKey("categories") ? v54["categories"] : null);
                v54ActiveOp = ao != null;
                string pendStatus = pend == null ? "" : MiniJson.GetString(pend, "status", "");
                string pendErr = pend == null ? "" : MiniJson.GetString(pend, "lastError", "");
                if (!string.IsNullOrEmpty(pendErr)) lblBackupError.Text = "Poslednja greška: " + pendErr;
                if (v54ActiveOp)
                {
                    long processed = MiniJson.GetLong(ao, "processedBytes", 0);
                    lblBackupNext.Text = "U toku: " + MiniJson.GetString(ao, "category", "") + " (" + MiniJson.GetString(ao, "phase", "") + ", " + FormatSizeUi(processed) + ")";
                    pillBackup.SetState("Backup: u toku.", LauncherTheme.Accent, LauncherTheme.AccentSoft, LauncherTheme.Text);
                }
                else if (pend != null)
                {
                    string ps = MiniJson.GetString(pend, "category", "") + " " + MiniJson.GetString(pend, "slot", "");
                    if (pendStatus == "running" || pendStatus == "claimed") { lblBackupNext.Text = "U toku: " + ps.Trim(); pillBackup.SetState("Backup: u toku.", LauncherTheme.Accent, LauncherTheme.AccentSoft, LauncherTheme.Text); }
                    else lblBackupNext.Text = "Ceka aplikaciju: " + ps.Trim();
                }
                else if (counts != null && cats != null)
                {
                    Dictionary<string, object> dcat = MiniJson.AsObject(cats.ContainsKey("daily") ? cats["daily"] : null);
                    Dictionary<string, object> wcat = MiniJson.AsObject(cats.ContainsKey("weekly") ? cats["weekly"] : null);
                    Dictionary<string, object> mcat = MiniJson.AsObject(cats.ContainsKey("monthly") ? cats["monthly"] : null);
                    lblBackupNext.Text = "v5.4 .ekpz: dnevni " + MiniJson.GetLong(counts, "daily", 0) + "/" + (dcat != null ? MiniJson.GetLong(dcat, "keep", 30) : 30)
                        + " • nedeljni " + MiniJson.GetLong(counts, "weekly", 0) + "/" + (wcat != null ? MiniJson.GetLong(wcat, "keep", 4) : 4)
                        + " • mesecni " + MiniJson.GetLong(counts, "monthly", 0) + "/" + (mcat != null ? MiniJson.GetLong(mcat, "keep", 12) : 12)
                        + " • godisnji " + MiniJson.GetLong(counts, "annual", 0)
                        + " • rucni " + MiniJson.GetLong(counts, "manual", 0) + " • safety " + MiniJson.GetLong(counts, "safety", 0);
                }
                Dictionary<string, object> expCounts = MiniJson.AsObject(v54.ContainsKey("expiryCounts") ? v54["expiryCounts"] : null);
                if (expCounts != null)
                {
                    long exExp = MiniJson.GetLong(expCounts, "expired", 0), exMiss = MiniJson.GetLong(expCounts, "missing", 0), exCor = MiniJson.GetLong(expCounts, "corrupt", 0);
                    string expWarn = "";
                    if (exExp > 0) expWarn += "Isteklo (EXPIRED): " + exExp + " - fajlovi ostaju sačuvani do eksplicitnog brisanja/izvoza u ARHIVI. ";
                    if (exMiss > 0) expWarn += "Nedostaje (MISSING): " + exMiss + ". ";
                    if (exCor > 0) expWarn += "Oštećeno (CORRUPT): " + exCor + ". ";
                    if (expWarn.Length > 0)
                    {
                        lblBackupNotice.Text = expWarn;
                        lblBackupNotice.Tone = UiInfoLabel.Kind.Error;
                    }
                }
                lblBackupHint.Text = "v5.4 .ekpz format: dnevni backup bez fotografija (čuva se 30), nedeljni sa fotografijama (4), mesečni (12), godišnji (5 godina/expiry); ručni i safety se nikad ne rotiraju. Stari v5 JSON fajlovi ostaju netaknuti.";
            }
            bool errVisible = !string.IsNullOrEmpty(lblBackupError.Text);
            bool noticeVisible = !string.IsNullOrEmpty(lblBackupNotice.Text);
            bool visibilityChanged = lblBackupError.Visible != errVisible || lblBackupNotice.Visible != noticeVisible;
            if (lblBackupError.Visible != errVisible) lblBackupError.Visible = errVisible;
            if (lblBackupNotice.Visible != noticeVisible) lblBackupNotice.Visible = noticeVisible;
            if (visibilityChanged) LayoutUi();

            if (btnBackupNow != null && !btnBackupNow.IsDisposed)
            {
                btnBackupNow.Text = v54ActiveOp ? "Prekini backup" : (manualBusy ? "Backup je u toku…" : "Napravi backup sada");
                btnBackupNow.Enabled = v54ActiveOp || (!manualBusy && !u.Running && u.BackupAvailable);
            }
            if (btnBackupSettings != null && !btnBackupSettings.IsDisposed) btnBackupSettings.Enabled = !u.Running && u.BackupAvailable;
            if (btnOpenFolder != null && !btnOpenFolder.IsDisposed) btnOpenFolder.Enabled = true;
            if (btnRestore != null && !btnRestore.IsDisposed) btnRestore.Enabled = !installing && !rollingBack;
        }

        void RefreshAllUi()
        {
            if (lblInstalled == null || lblInstalled.IsDisposed) return;
            RefreshVersions();
            RefreshLastCheck();
            lblAvailable.Text = availableLine;
            if (txtNotes != null && !txtNotes.IsDisposed) txtNotes.Text = notesLine;
            if (lblStatus != null && !lblStatus.IsDisposed) lblStatus.Text = statusLine;
            RefreshServerUi();
            RefreshBackupUi();
            ApplyCameraPill();
            if (btnInstall != null && !btnInstall.IsDisposed && staged == null && string.IsNullOrEmpty(availableVersion))
            {
                // keep initial text
            }
        }

        void RefreshUpdateButtons()
        {
            if (btnCheck == null || btnCheck.IsDisposed) return;
            btnCheck.Enabled = !checking && !installing && !rollingBack;
            btnOpen.Enabled = !installing && !rollingBack;
            btnInstall.Enabled = !checking && !installing && !rollingBack && (staged != null || updateAvailable);
            if (staged != null) btnInstall.Text = "Instaliraj " + staged.Manifest.Version;
            else btnInstall.Text = "Preuzmi i instaliraj";
            btnPostpone.Enabled = staged != null && !postponed && !installing && !rollingBack;
            btnPostpone.Visible = true;
            try { btnRollback.Enabled = !installing && !rollingBack && !checking && service.HasBackupForApp(); } catch { btnRollback.Enabled = false; }
        }

        void CaptureLauncherScreenshot(string file)
        {
            try
            {
                if (string.IsNullOrEmpty(file)) return;
                Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(file)));
                Refresh();
                Application.DoEvents();
                using (var bmp = new Bitmap(Math.Max(1, Width), Math.Max(1, Height)))
                {
                    DrawToBitmap(bmp, new Rectangle(0, 0, bmp.Width, bmp.Height));
                    bmp.Save(file, ImageFormat.Png);
                }
                log.Info("Launcher screenshot saved: " + Path.GetFileName(file) + " (theme=" + (LauncherTheme.Dark ? "dark" : "light") + ")");
            }
            catch (Exception e) { log.Warn("Launcher screenshot failed: " + e.Message); }
        }

        void OnUiTick()
        {
            try
            {
                uiTick++;
                RefreshServerUi();
                RefreshBackupUi();
                if (uiTick == 1 || uiTick % 5 == 0) QueryCameraStatus();
                if (!string.IsNullOrEmpty(pendingScreenshotPath) && uiTick >= 2)
                {
                    string p = pendingScreenshotPath;
                    pendingScreenshotPath = null;
                    CaptureLauncherScreenshot(p);
                }
                if (!testManualBackupTriggered && opt.ContainsKey("test-manual-backup-on-ready") && appForm != null && !appForm.IsDisposed)
                {
                    try
                    {
                        if (backup.GetUiStatus().AppReady)
                        {
                            testManualBackupTriggered = true;
                            var ignoredTask = RunManualBackupAsync();
                        }
                    }
                    catch (Exception e) { log.Warn("Test manual backup trigger failed: " + e.Message); testManualBackupTriggered = true; }
                }
                if (!testRestoreTriggered && opt.ContainsKey("test-restore-on-ready") && appForm != null && !appForm.IsDisposed)
                {
                    try
                    {
                        if (backup.GetUiStatus().AppReady)
                        {
                            testRestoreTriggered = true;
                            RestoreFromBackupEntry();
                        }
                    }
                    catch (Exception e) { log.Warn("Test restore trigger failed: " + e.Message); testRestoreTriggered = true; }
                }
            }
            catch { }
        }

        // ---------------- App URL / windows ----------------

        string BuildAppUrl(bool restore)
        {
            EnsureApiServices();
            var parts = new List<string>();
            if (migration != null) migration.ReopenAutoSkipped();
            bool explicitMigration = opt.ContainsKey("migration-token") && !string.IsNullOrEmpty(opt["migration-token"]);
            bool skipMigration = opt.ContainsKey("skip-migration");
            bool migrationPending = migration != null && !migration.IsCompleted && !skipMigration
                && (explicitMigration || migration.HasLegacyBrowserData());
            if (migration != null && !migration.IsCompleted && !migrationPending)
            {
                log.Info("Legacy browser detection found no origin for port " + cfg.Port + " across " + migration.LastRootsChecked + " root(s).");
                migration.MarkCompletedAutomatically(skipMigration ? "skip-migration-option" : "no-legacy-browser-data");
            }
            bool agentTokensAllowed = !existingServerDetected && (backup == null || !backup.ExternalServerMode);
            if (migrationPending)
            {
                parts.Add("target=" + Uri.EscapeDataString(migration.Token));
                if (camera != null && agentTokensAllowed) parts.Add("camera=" + Uri.EscapeDataString(camera.Token));
                if (backup != null && backup.AgentTokenExposed && agentTokensAllowed) parts.Add("backup=" + Uri.EscapeDataString(backup.Token));
                return baseUrl + "ui/migration.html#" + string.Join("&", parts.ToArray());
            }
            if (camera != null && agentTokensAllowed) parts.Add("camera=" + Uri.EscapeDataString(camera.Token));
            if (backup != null && backup.AgentTokenExposed && agentTokensAllowed) parts.Add("backup=" + Uri.EscapeDataString(backup.Token));
            if (restore) parts.Add("restore=1");
            return baseUrl + (parts.Count > 0 ? "#" + string.Join("&", parts.ToArray()) : "");
        }

        void OpenBrowser()
        {
            OpenBrowserUrl(BuildAppUrl(false));
        }

        void OpenBrowserUrl(string url)
        {
            string probe = opt.ContainsKey("browser-probe") ? opt["browser-probe"] : null;
            if (!string.IsNullOrEmpty(probe))
            {
                try { File.AppendAllText(probe, url + Environment.NewLine, Encoding.UTF8); } catch { }
            }
            if (opt.ContainsKey("browser-no-launch"))
            {
                log.Info("Browser launch suppressed by test option; probe recorded.");
                return;
            }
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch (Exception e) { ShowMessageBox("Ne mogu da otvorim pregledač:\n" + e.Message + "\n\nOtvorite ručno: " + url, "Ekspertiza", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        }

        void OpenAppFromLauncher()
        {
            if (installing || rollingBack) return;
            EnsureApiServices();
            if (appForm != null && !appForm.IsDisposed)
            {
                try
                {
                    if (appForm.WindowState == FormWindowState.Minimized) appForm.WindowState = FormWindowState.Normal;
                    appForm.Show();
                    appForm.Activate();
                    appForm.BringToFront();
                }
                catch { }
                return;
            }
            if (opt.ContainsKey("external-browser") || opt.ContainsKey("webview2-simulate-missing"))
            {
                OpenBrowser();
                return;
            }
            string rv = "", re = "";
            if (WebView2Support.IsRuntimeAvailable(out rv, out re))
            {
                string startUrl = BuildAppUrl(false);
                ShowWebView2Window(startUrl, rv);
                appStarted = true;
            }
            else
            {
                OpenBrowser();
            }
        }

        bool StartServerIfNeeded(bool quiet)
        {
            if (server != null && server.IsRunning) { RefreshServerUi(); return true; }
            if (!Directory.Exists(appRoot) || !File.Exists(Path.Combine(appRoot, "index.html")))
            {
                string msg = "Aplikacija (index.html) nije pronađena u folderu: " + appRoot;
                log.Error("GUI app-not-found: " + msg);
                SetStatus(msg);
                if (!quiet) ShowMessageBox(msg, "Ekspertiza — greška pokretanja", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
            var s = new HttpStaticServer(appRoot, cfg.Port);
            try
            {
                s.Start();
                server = s;
                existingServerDetected = false;
                backup.ClearExternalServerMode();
                EnsureApiServices();
                log.Info("GUI static server listening on http://127.0.0.1:" + cfg.Port + "/");
                RefreshServerUi();
                return true;
            }
            catch (LauncherException e)
            {
                if (e.Code == "port-in-use" && Program.ProbeExistingApp(cfg.Port))
                {
                    existingServerDetected = true;
                    string extMsg = "Backup nije dostupan u režimu postojećeg servera (npr. x.bat). Pokrenite Ekspertizu preko launcher-a za automatski backup.";
                    try { backup.MarkExternalServerMode(extMsg); } catch { }
                    log.Info("Existing application server detected on port " + cfg.Port + "; launcher does not start its own server and backup API is unavailable.");
                    SetStatus("Aplikacija već radi na http://127.0.0.1:" + cfg.Port + "/ preko postojećeg servera (npr. x.bat). Launcher ne pokreće drugi server; ažuriranje zahteva zatvaranje tog servera. " + extMsg);
                    RefreshServerUi();
                    return true;
                }
                log.Error("GUI server start failed [" + e.Code + "]: " + e.Message);
                SetStatus(e.Message);
                if (!quiet) ShowMessageBox(e.Message + "\n\nAplikacija mora ostati na http://127.0.0.1:" + cfg.Port + "/ (isti origin) da bi IndexedDB podaci ostali dostupni. Launcher neće promeniti port automatski.", "Ekspertiza — greška pokretanja", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
        }

        void StopServer()
        {
            try { if (backup != null) backup.MarkAppUnavailable("Lokalni server je zaustavljen (azuriranje/rollback)."); } catch { }
            if (server != null) { try { server.Stop(); } catch { } server = null; }
            existingServerDetected = false;
            RefreshServerUiSafe();
        }

        void RefreshServerUiSafe()
        {
            SafeUi(delegate { RefreshServerUi(); });
        }

        void OnShown()
        {
            SetStatus("Priprema...");
            uiTimer.Start();
            StartIpcServer();
            EnsureTrayIcon();
            try
            {
                if (service.RecoverInterruptedInstall()) SetStatus("Prekinuta instalacija je oporavljena; proverite instaliranu verziju.");
            }
            catch (Exception e) { log.Warn("Recovery warning: " + e.Message); }
            RefreshVersions();
            RefreshLastCheck();
            RefreshUpdateButtons();
            RefreshAllUi();

            if (!StartServerIfNeeded(false)) { RefreshAllUi(); return; }
            EnsureApiServices();
            if (server != null && server.IsRunning) SetStatus("Aplikacija je pokrenuta na http://127.0.0.1:" + cfg.Port + "/");
            if (cfg.CheckIntervalHours > 0)
            {
                timer = new System.Windows.Forms.Timer();
                double ms = cfg.CheckIntervalHours * 3600000.0;
                if (ms < 60000) ms = 60000;
                if (ms > int.MaxValue) ms = int.MaxValue;
                timer.Interval = (int)ms;
                timer.Tick += async delegate { if (!checking && !installing && !rollingBack) await CheckUpdatesAsync(true); };
                timer.Start();
            }
            RefreshAllUi();
            StartAppUi();
            try { if (btnOpen != null && !btnOpen.IsDisposed && btnOpen.CanFocus) btnOpen.Focus(); } catch { }
            if (trayEnabled && !opt.ContainsKey("no-auto-tray"))
                HideLauncherToTray(false);
            startupComplete = true;
            if (pendingIpcOpen)
            {
                pendingIpcOpen = false;
                try { OpenAppFromLauncher(); } catch { }
            }
            if (!opt.ContainsKey("no-startup-update"))
            {
                var ignoredStartupCheck = CheckUpdatesAsync(true);
            }
            if (opt.ContainsKey("test-open-folder-on-ready"))
            {
                try { OpenBackupFolder(); } catch { }
            }
        }

        void EnsureApiServices()
        {
            if (server == null) return;
            if (migration == null)
            {
                string token = opt.ContainsKey("migration-token") ? opt["migration-token"] : null;
                migration = new MigrationService(stateDir, cfg.Port, log, token, cfg.MigrationRoots);
            }
            if (camera == null) camera = new CameraIntegrationService(stateDir, cfg.Port, cfg, opt, log);
            server.ApiHandler = archive == null
                ? new CompositeLocalHttpHandler(migration, camera, backup)
                : new CompositeLocalHttpHandler(migration, camera, backup, archive);
        }

        string WebView2UserDataFolder()
        {
            string root = Path.GetFullPath(appRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string child = Path.GetFullPath(Path.Combine(stateDir, "WebView2"));
            if (child.StartsWith(root, StringComparison.OrdinalIgnoreCase))
            {
                log.Warn("StateDir is inside appRoot; WebView2 User Data Folder uses LOCALAPPDATA to survive updates.");
                child = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "EkspertizaLauncher", "WebView2");
            }
            return child;
        }

        void StartAppUi()
        {
            if (appStarted && appForm != null && !appForm.IsDisposed)
            {
                try { appForm.Activate(); } catch { }
                return;
            }
            if (appStarted && appForm == null && !opt.ContainsKey("external-browser") && !opt.ContainsKey("webview2-simulate-missing"))
            {
                // App window was closed by the user; allow reopening.
                appStarted = false;
            }
            if (appStarted) return;
            appStarted = true;
            if (opt.ContainsKey("external-browser"))
            {
                log.Info("External browser requested by option; WebView2 not started.");
                OpenBrowser();
                return;
            }
            string runtimeVersion = "", runtimeError = "";
            bool runtimeOk = !opt.ContainsKey("webview2-simulate-missing") && WebView2Support.IsRuntimeAvailable(out runtimeVersion, out runtimeError);
            if (!runtimeOk)
            {
                log.Warn("WebView2 Runtime unavailable: " + runtimeError);
                WebView2Unavailable(runtimeError);
                return;
            }
            EnsureApiServices();
            serverRuntimeVersion = runtimeVersion;
            string startUrl = BuildAppUrl(false);
            ShowWebView2Window(startUrl, runtimeVersion);
        }

        void ShowWebView2Window(string startUrl, string runtimeVersion)
        {
            string dataFolder = WebView2UserDataFolder();
            WebView2Form f = null;
            f = new WebView2Form(appRoot, exeDir, stateDir, dataFolder, startUrl, cfg.Port, runtimeVersion, opt, log,
                delegate(string message)
                {
                    log.Error("WebView2 startup failed: " + message);
                    bool current = appForm == f;
                    if (current)
                    {
                        appForm = null;
                        try { backup.MarkAppUnavailable("WebView2 aplikacija se nije uspela pokrenuti."); } catch { }
                    }
                    SafeUi(delegate
                    {
                        appStarted = false;
                        Show();
                        ShowInTaskbar = true;
                        ShowMessageBox(message + "\n\nAplikacija ce biti otvorena u podrazumevanom pregledacu.", "Ekspertiza - WebView2", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        OpenBrowser();
                    });
                });
            appForm = f;
            f.Resize += delegate
            {
                try { backup.SetAppWindowMinimized(f.WindowState == FormWindowState.Minimized); } catch { }
            };
            f.Activated += delegate
            {
                try { backup.SetAppWindowMinimized(f.WindowState == FormWindowState.Minimized); } catch { }
            };
            f.ProcessFailed += delegate(string message)
            {
                log.Warn("WebView2 ProcessFailed callback: " + message);
                try { backup.MarkAppUnavailable(message); } catch { }
                SafeUi(delegate
                {
                    SetStatus(message + " Aplikacija se ponovo ucitava ili je mozete ponovo otvoriti.");
                    RefreshAllUi();
                });
            };
            f.FormClosed += delegate
            {
                try { backup.SetAppWindowMinimized(false); } catch { }
                if (appForm == f)
                {
                    appForm = null;
                    appStarted = false;
                    try { backup.MarkAppUnavailable("WebView2 aplikacija je zatvorena."); } catch { }
                    SafeUi(delegate
                    {
                        SetStatus("Aplikacija je zatvorena. Mozete je ponovo otvoriti dugmetom ,Otvori aplikaciju.");
                        RefreshAllUi();
                    });
                }
            };
            f.Show();
            try { f.Activate(); } catch { }
        }

        void WebView2Unavailable(string detail)
        {
            if (opt.ContainsKey("webview2-fallback-browser"))
            {
                log.Warn("WebView2 Runtime missing; test option falls back to default browser.");
                OpenBrowser();
                return;
            }
            DialogResult r = ShowMessageBox(
                "Ekspertiza koristi Microsoft Edge WebView2 Runtime, koji nije dostupan na ovom računaru.\n\n" +
                "Da — otvori Microsoft stranicu za instalaciju WebView2 Runtime-a\n" +
                "Ne — pokreni aplikaciju u podrazumevanom pregledaču\n" +
                "Otkaži — zatvori Ekspertizu\n\nDetalj: " + detail,
                "Ekspertiza — WebView2 Runtime", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Warning);
            if (r == DialogResult.Yes)
            {
                try { Process.Start(new ProcessStartInfo(WebView2Support.DownloadUrl) { UseShellExecute = true }); }
                catch (Exception e) { log.Warn("Could not open WebView2 download page: " + e.Message); }
            }
            else if (r == DialogResult.No)
            {
                log.Warn("WebView2 Runtime unavailable; user selected external browser fallback.");
                appStarted = true;
                OpenBrowser();
            }
        }

        void ApplyCheckResult(UpdateCheckResult r)
        {
            RefreshVersions();
            RefreshLastCheck();
            if (r == null) return;
            if (r.UpdateAvailable)
            {
                updateAvailable = true;
                availableVersion = r.Manifest.Version;
                availableLine = "Dostupna verzija: " + availableVersion;
                notesLine = "Napomena izdanja (" + r.Manifest.Version + ", " + r.Manifest.ReleaseDate + "):\r\n" + (r.Manifest.Notes ?? "");
            }
            else
            {
                updateAvailable = false;
                availableVersion = r.Manifest.Version;
                availableLine = "Dostupna verzija: " + availableVersion + (r.UpToDate ? " (ažurno)" : " (starija — nije dozvoljena bez rollback-a)");
                notesLine = "Napomena izdanja: —";
            }
            if (lblAvailable != null && !lblAvailable.IsDisposed) lblAvailable.Text = availableLine;
            if (txtNotes != null && !txtNotes.IsDisposed) txtNotes.Text = notesLine;
            RefreshUpdateButtons();
        }

        void StartUpdateCheck()
        {
            if (checking || installing || rollingBack) return;
            var ignored = CheckUpdatesAsync(false);
        }

        async Task CheckUpdatesAsync(bool automatic)
        {
            if (checking || installing || rollingBack) return;
            checking = true;
            RefreshUpdateButtons();
            SetStatus("Provera ažuriranja...");
            try
            {
                var res = await Task.Run(delegate { return service.CheckForUpdates(cfg.AutoDownloadUpdates, false, delegate(string m) { SetStatus(m); }); });
                ApplyCheckResult(res);
                if (res.UpdateAvailable && res.Staged != null)
                {
                    staged = res.Staged;
                    RefreshUpdateButtons();
                    if (automatic) log.Info("Startup update staged in background: " + res.Manifest.Version);
                    if (!postponed)
                    {
                        SetStatus("Ažuriranje " + res.Manifest.Version + " je preuzeto, verifikovano i spremno za instalaciju.");
                        try { SystemSounds.Asterisk.Play(); } catch { }
                    }
                    else SetStatus("Ažuriranje " + res.Manifest.Version + " je preuzeto (instalacija odložena).");
                }
                else if (res.UpdateAvailable)
                {
                    RefreshUpdateButtons();
                    SetStatus("Dostupna je nova verzija " + res.Manifest.Version + " (preuzimanje je isključeno u konfiguraciji).");
                }
                else
                {
                    RefreshUpdateButtons();
                    SetStatus(res.Message);
                }
            }
            catch (LauncherException e)
            {
                RefreshLastCheck();
                if (e.Code == "update-source-missing" || e.Code == "config-error")
                {
                    if (automatic) log.Warn("Startup update check unavailable [" + e.Code + "]: " + e.Message);
                    else log.Warn("Update check unavailable [" + e.Code + "]: " + e.Message);
                    SetStatus(e.Message);
                    if (!automatic) ShowMessageBox(e.Message, "Ekspertiza — ažuriranja", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
                else
                {
                    if (automatic) log.Warn("Startup update check failed [" + e.Code + "]: " + e.Message);
                    else log.Warn("Update check failed [" + e.Code + "]: " + e.Message);
                    SetStatus("Provera ažuriranja nije uspela: " + e.Message);
                    if (!automatic) ShowMessageBox(e.Message, "Ekspertiza — ažuriranje", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            }
            catch (Exception e)
            {
                if (automatic) log.Warn("Startup update check failed: " + e.Message);
                SetStatus("Provera ažuriranja nije uspela: " + e.Message);
                log.Warn("GUI check exception: " + e.Message);
            }
            finally
            {
                checking = false;
                SafeUi(delegate { RefreshUpdateButtons(); RefreshAllUi(); });
            }
        }

        async Task InstallUpdatesAsync()
        {
            if (installing || rollingBack || checking) return;
            if (staged == null)
            {
                ShowMessageBox("Nema preuzetog ažuriranja. Kliknite „Proveri ažuriranja” (ili je preuzimanje isključeno u konfiguraciji).", "Ekspertiza — ažuriranje", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            var st = staged;
            string ver = st.Manifest.Version;
            if (ShowMessageBox(
                "Ažuriranje " + ver + " zamenjuje fajlove aplikacije (podaci u pregledaču/IndexedDB se ne diraju).\n\nSačuvajte trenutni rad i zatvorite druge kartice aplikacije pre nastavka.\nInstalirati ažuriranje sada?",
                "Ekspertiza — instalacija ažuriranja", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            installing = true;
            SafeUi(delegate
            {
                btnOpen.Enabled = btnCheck.Enabled = btnInstall.Enabled = btnPostpone.Enabled = btnRollback.Enabled = false;
            });
            SetStatus("Zaustavljam lokalni server i instaliram ažuriranje " + ver + "...");
            StopServer();
            log.Info("GUI installing update " + ver);
            pendingServer = null;
            try
            {
                Func<bool> health = delegate
                {
                    var ns = new HttpStaticServer(appRoot, cfg.Port);
                    try
                    {
                        ns.Start();
                        string body, err;
                        if (!HttpUtil.ProbeSuccess("http://127.0.0.1:" + cfg.Port + "/index.html", 3000, out body, out err)) { ns.Stop(); return false; }
                        if (body == null || body.IndexOf("js/app.js", StringComparison.OrdinalIgnoreCase) < 0) { ns.Stop(); return false; }
                        string vbody, verr;
                        if (!HttpUtil.ProbeSuccess("http://127.0.0.1:" + cfg.Port + "/version.json", 3000, out vbody, out verr) || vbody == null || vbody.IndexOf(ver, StringComparison.Ordinal) < 0) { ns.Stop(); return false; }
                        pendingServer = ns;
                        return true;
                    }
                    catch (Exception e) { log.Warn("GUI health check failed: " + e.Message); try { ns.Stop(); } catch { } return false; }
                };
                var outcome = await Task.Run(delegate { return service.InstallStaged(st, false, delegate(string m) { SetStatus(m); }, health, null, null); });
                if (pendingServer != null) { server = pendingServer; pendingServer = null; EnsureApiServices(); }
                staged = null; postponed = false;
                ApplyInstallSuccess(outcome);
            }
            catch (LauncherException e)
            {
                log.Error("GUI update install failed [" + e.Code + "]: " + e.Message);
                if (pendingServer != null) { try { pendingServer.Stop(); } catch { } pendingServer = null; }
                StopServer();
                bool oldStarted = StartServerIfNeeded(true);
                RefreshVersions();
                SetStatus("Instalacija ažuriranja nije uspela: " + e.Message);
                if (oldStarted && server != null) SetStatus("Instalacija nije uspela; prethodna verzija " + installedVersion + " je vraćena i server radi.");
                ShowMessageBox("Ažuriranje nije instalirano:\n" + e.Message + "\n\nPrethodna verzija je sačuvana/vraćena.", "Ekspertiza — greška ažuriranja", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            catch (Exception e)
            {
                log.Error("GUI update unexpected failure: " + e);
                if (pendingServer != null) { try { pendingServer.Stop(); } catch { } pendingServer = null; }
                StopServer();
                StartServerIfNeeded(true);
                RefreshVersions();
                SetStatus("Instalacija ažuriranja nije uspela: " + e.Message);
                ShowMessageBox("Ažuriranje nije instalirano:\n" + e.Message, "Ekspertiza — greška ažuriranja", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally
            {
                installing = false;
                SafeUi(delegate
                {
                    RefreshUpdateButtons();
                    RefreshAllUi();
                });
            }
        }

        void ApplyInstallSuccess(InstallOutcome outcome)
        {
            RefreshVersions();
            RefreshLastCheck();
            updateAvailable = false;
            availableVersion = outcome.ToVersion;
            availableLine = "Dostupna verzija: " + outcome.ToVersion + " (instalirano)";
            SetStatus("Ažuriranje je instalirano: " + outcome.FromVersion + " -> " + outcome.ToVersion + ". Aplikacija je pokrenuta; kliknite \"Otvori aplikaciju\" ili osvežite otvorenu karticu.");
            try { SystemSounds.Asterisk.Play(); } catch { }
            RefreshAllUi();
            ShowMessageBox("Ažuriranje " + outcome.ToVersion + " je uspešno instalirano.\nPodaci u IndexedDB nisu dirani; kliknite \"Otvori aplikaciju\" ili osvežite staru karticu (F5).", "Ekspertiza — ažuriranje", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        async Task RollbackAsync()
        {
            if (installing || rollingBack || checking) return;
            if (!service.HasBackupForApp()) { ShowMessageBox("Nema sačuvane prethodne verzije za rollback.", "Ekspertiza — rollback", MessageBoxButtons.OK, MessageBoxIcon.Information); return; }
            if (ShowMessageBox("Vratiti prethodnu verziju aplikacije? Server će biti kratko zaustavljen; podaci u IndexedDB se ne diraju.", "Ekspertiza — rollback", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            rollingBack = true;
            SafeUi(delegate { btnOpen.Enabled = btnCheck.Enabled = btnInstall.Enabled = btnPostpone.Enabled = btnRollback.Enabled = false; });
            SetStatus("Vraćam prethodnu verziju...");
            StopServer();
            try
            {
                var outcome = await Task.Run(delegate { return service.RollbackLatest(delegate(string m) { SetStatus(m); }); });
                StartServerIfNeeded(true);
                RefreshVersions();
                SetStatus("Vraćena je verzija " + outcome.ToVersion + " (bila " + outcome.FromVersion + "). Kliknite \"Otvori aplikaciju\".");
                RefreshAllUi();
                ShowMessageBox("Vraćena je prethodna verzija " + outcome.ToVersion + ".", "Ekspertiza — rollback", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception e)
            {
                StartServerIfNeeded(true);
                RefreshVersions();
                SetStatus("Rollback nije uspeo: " + e.Message);
                ShowMessageBox("Rollback nije uspeo:\n" + e.Message, "Ekspertiza — rollback", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally
            {
                rollingBack = false;
                SafeUi(delegate { RefreshUpdateButtons(); RefreshAllUi(); });
            }
        }

        // ---------------- Backup actions ----------------

        async Task RunManualBackupAsync()
        {
            if (manualBusy) return;
            if (backup.ExternalServerMode || !backup.AgentTokenExposed)
            {
                manualNoticeTone = 0;
                manualNotice = backup.ExternalServerMode
                    ? (string.IsNullOrEmpty(backup.ExternalServerMessage) ? "Backup nije dostupan u režimu postojećeg servera." : backup.ExternalServerMessage)
                    : "Backup API nije dostupan u ovom režimu rada.";
                RefreshBackupUi();
                return;
            }
            manualBusy = true;
            manualNotice = "";
            RefreshBackupUi();
            try
            {
                bool includePhotos = backup.GetSettings().IncludePhotos;
                BackupRunResult r = await backup.RequestBackupAsync("manual", "manual", includePhotos);
                if (r.Ok)
                {
                    manualNoticeTone = 1;
                    manualNotice = "Ručni backup je sačuvan: " + r.FileName + " (" + FormatSizeUi(r.Size) + ").";
                    log.Info("Manual backup saved from launcher UI: " + r.FileName);
                }
                else
                {
                    manualNoticeTone = 0;
                    manualNotice = "Ručni backup nije sačuvan: " + (r.Message ?? r.Code ?? "nepoznata greška");
                    log.Warn("Manual backup failed from launcher UI [" + r.Code + "]: " + r.Message);
                }
            }
            catch (Exception e)
            {
                manualNoticeTone = 0;
                manualNotice = "Ručni backup nije sačuvan: " + e.Message;
                log.Warn("Manual backup exception: " + e.Message);
            }
            finally
            {
                manualBusy = false;
                SafeUi(delegate { RefreshBackupUi(); });
            }
        }

        static string FormatSizeUi(long n)
        {
            if (n <= 0) return "0 B";
            if (n < 1024) return n.ToString(CultureInfo.InvariantCulture) + " B";
            if (n < 1024L * 1024L) return (n / 1024.0).ToString("0.0", CultureInfo.InvariantCulture) + " KB";
            if (n < 1024L * 1024L * 1024L) return (n / (1024.0 * 1024.0)).ToString("0.0", CultureInfo.InvariantCulture) + " MB";
            return (n / (1024.0 * 1024.0 * 1024.0)).ToString("0.00", CultureInfo.InvariantCulture) + " GB";
        }

        void OpenBackupFolder()
        {
            try
            {
                backup.OpenFolder();
                log.Info("Backup folder opened: " + backup.EffectiveDirectory());
            }
            catch (Exception e)
            {
                log.Warn("Backup folder could not be opened: " + e.Message);
                ShowMessageBox("Folder backup-a nije mogao da se otvori:\n" + e.Message, "Ekspertiza - backup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        void ShowBackupSettings()
        {
            try
            {
                using (var dlg = new BackupSettingsDialog(backup, log, Icon))
                {
                    dlg.ShowDialog(this);
                }
                RefreshBackupUi();
            }
            catch (Exception e)
            {
                log.Warn("Backup settings dialog failed: " + e.Message);
                ShowMessageBox("Podešavanja backup-a nije moguće otvoriti:\n" + e.Message, "Ekspertiza — backup", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        void RestoreFromBackupEntry()
        {
            if (installing || rollingBack) return;
            if (migration != null && !migration.IsCompleted)
            {
                ShowMessageBox("Prvo završite početno podešavanje i prenos podataka, a zatim vratite backup iz Podešavanja → Podaci.", "Ekspertiza — vraćanje backup-a", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            DialogResult r = ShowMessageBox(
                "Vrati podatke iz backup-a?\n\n" +
                "Ovo otvara Podešavanja → Podaci → „Vrati backup”. Trenutni podaci, istorija, podešavanja i fotografije biće zamenjeni tek kada izaberete backup fajl i potvrdite u aplikaciji.\n\n" +
                "Preporuka: napravite backup sada (ili kopirajte trenutni backup fajl) pre vraćanja.\n\nNastaviti?",
                "Ekspertiza — vraćanje backup-a", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
            if (r != DialogResult.Yes) return;
            EnsureApiServices();
            string url = BuildAppUrl(true);
            if (appForm != null && !appForm.IsDisposed)
            {
                appForm.OpenRestoreSection(url);
                try { appForm.Show(); appForm.Activate(); } catch { }
                return;
            }
            if (opt.ContainsKey("external-browser") || opt.ContainsKey("webview2-simulate-missing"))
            {
                OpenBrowserUrl(url);
                return;
            }
            string rv = "", re = "";
            if (WebView2Support.IsRuntimeAvailable(out rv, out re))
            {
                ShowWebView2Window(url, rv);
                appStarted = true;
            }
            else OpenBrowserUrl(url);
        }

        DialogResult ShowMessageBox(string text, string caption, MessageBoxButtons buttons, MessageBoxIcon icon)
        {
            if (opt.ContainsKey("test-suppress-dialogs"))
            {
                log.Info("Dialog suppressed by test option: " + caption + " / " + (buttons == MessageBoxButtons.YesNo || buttons == MessageBoxButtons.YesNoCancel ? "Yes" : "OK"));
                if (buttons == MessageBoxButtons.YesNo || buttons == MessageBoxButtons.YesNoCancel) return DialogResult.Yes;
                return DialogResult.OK;
            }
            return MessageBox.Show(this, text, caption, buttons, icon);
        }

        void OnClosing(object sender, FormClosingEventArgs e)
        {
            if (installing)
            {
                e.Cancel = true;
                ShowMessageBox("Instalacija ažuriranja je u toku. Sačekajte da se završi.", "Ekspertiza", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            if (!exitingApplication && !disposed && e.CloseReason == CloseReason.UserClosing && trayEnabled && !opt.ContainsKey("no-tray"))
            {
                e.Cancel = true;
                HideLauncherToTray(false);
                return;
            }
            disposed = true;
            ipcRunning = false;
            DisposeTrayIcon();
            if (fadeTimer != null) { try { fadeTimer.Stop(); fadeTimer.Dispose(); } catch { } fadeTimer = null; }
            if (uiTimer != null) { try { uiTimer.Stop(); uiTimer.Dispose(); } catch { } uiTimer = null; }
            if (timer != null) { try { timer.Stop(); timer.Dispose(); } catch { } timer = null; }
            try { if (appForm != null && !appForm.IsDisposed) appForm.Close(); } catch { }
            StopServer();
            try { backup.Dispose(); } catch { }
            try { if (archive != null) archive.Dispose(); } catch { }
            if (windowIcon != null) { try { windowIcon.Dispose(); } catch { } windowIcon = null; }
            if (brandBitmap != null) { try { brandBitmap.Dispose(); } catch { } brandBitmap = null; }
        }
    }

    internal class BackupDialogLayout
    {
        public int WorkingWidth, WorkingHeight, Dpi;
        public float Scale;
        public int Margin, ChromeWidth, ChromeHeight;
        public int ClientWidth, ClientHeight, ContentHeight, FooterHeight;
        public int Pad, CardX, CardY, CardWidth, CardHeight;
        public int TitleY, TitleHeight, IntroY, IntroHeight, ErrorY, ErrorHeight, ContentBottom;
        public int ButtonWidth, ButtonHeight, ButtonXSave, ButtonXCancel, ButtonY;
        public bool ScrollNeeded;

        public static BackupDialogLayout Compute(int waW, int waH, int dpi, int chromeWOverride, int chromeHOverride)
        {
            if (dpi < 48 || dpi > 480) dpi = 96;
            if (waW < 200) waW = 200;
            if (waH < 160) waH = 160;
            float s = dpi / 96f;
            int margin = Math.Max(8, (int)Math.Round(24 * s));
            int chromeW = chromeWOverride >= 0 ? chromeWOverride : Math.Max(8, (int)Math.Round(16 * s));
            int chromeH = chromeHOverride >= 0 ? chromeHOverride : Math.Max(32, (int)Math.Round(48 * s));
            int availW = Math.Max(200, waW - 2 * margin - chromeW);
            int availH = Math.Max(160, waH - 2 * margin - chromeH);
            int desiredW = (int)Math.Round(640 * s);
            int desiredH = (int)Math.Round(540 * s);
            int clientW = Math.Min(desiredW, availW);
            int clientH = Math.Min(desiredH, availH);
            int footerH = Math.Min(clientH, Math.Max(52, (int)Math.Round(64 * s)));
            int contentH = Math.Max(0, clientH - footerH);
            int pad = Math.Min(margin, Math.Max(8, (int)Math.Round(24 * s)));
            int cardX = pad;
            int cardW = Math.Max(160, clientW - 2 * pad);
            int titleY = (int)Math.Round(18 * s);
            int titleH = (int)Math.Round(32 * s);
            int introY = (int)Math.Round(52 * s);
            int introH = (int)Math.Round(40 * s);
            int cardY = (int)Math.Round(100 * s);
            int cardH = (int)Math.Round(304 * s);
            int errorY = cardY + cardH + (int)Math.Round(10 * s);
            int errorH = (int)Math.Round(42 * s);
            int contentBottom = errorY + errorH + (int)Math.Round(12 * s);
            int gap = Math.Max(6, (int)Math.Round(12 * s));
            int btnW0 = (int)Math.Round(96 * s);
            int btnH = (int)Math.Round(38 * s);
            int maxBtnW = Math.Max(56, (clientW - 2 * pad - gap) / 2);
            int btnW = Math.Min(btnW0, maxBtnW);
            int saveX = Math.Max(pad, clientW - pad - btnW);
            int cancelX = Math.Max(pad, saveX - gap - btnW);
            if (cancelX + btnW > saveX) cancelX = Math.Max(0, saveX - gap - btnW);
            int btnY = contentH + Math.Max(0, (footerH - btnH) / 2);
            var L = new BackupDialogLayout();
            L.WorkingWidth = waW; L.WorkingHeight = waH; L.Dpi = dpi; L.Scale = s;
            L.Margin = margin; L.ChromeWidth = chromeW; L.ChromeHeight = chromeH;
            L.ClientWidth = clientW; L.ClientHeight = clientH; L.ContentHeight = contentH; L.FooterHeight = footerH;
            L.Pad = pad; L.CardX = cardX; L.CardY = cardY; L.CardWidth = cardW; L.CardHeight = cardH;
            L.TitleY = titleY; L.TitleHeight = titleH; L.IntroY = introY; L.IntroHeight = introH;
            L.ErrorY = errorY; L.ErrorHeight = errorH; L.ContentBottom = contentBottom;
            L.ButtonWidth = btnW; L.ButtonHeight = btnH; L.ButtonXCancel = cancelX; L.ButtonXSave = saveX; L.ButtonY = btnY;
            L.ScrollNeeded = contentBottom > contentH;
            return L;
        }

        public Dictionary<string, object> ToJson()
        {
            var o = new Dictionary<string, object>();
            o["workingWidth"] = (long)WorkingWidth; o["workingHeight"] = (long)WorkingHeight; o["dpi"] = (long)Dpi;
            o["scale"] = Math.Round(Scale, 3);
            o["margin"] = (long)Margin; o["chromeWidth"] = (long)ChromeWidth; o["chromeHeight"] = (long)ChromeHeight;
            o["clientWidth"] = (long)ClientWidth; o["clientHeight"] = (long)ClientHeight;
            o["outerWidthEstimate"] = (long)(ClientWidth + ChromeWidth); o["outerHeightEstimate"] = (long)(ClientHeight + ChromeHeight);
            o["contentHeight"] = (long)ContentHeight; o["footerHeight"] = (long)FooterHeight;
            o["cardWidth"] = (long)CardWidth; o["cardHeight"] = (long)CardHeight;
            o["contentBottom"] = (long)ContentBottom; o["scrollNeeded"] = ScrollNeeded;
            o["buttonWidth"] = (long)ButtonWidth; o["buttonHeight"] = (long)ButtonHeight;
            o["saveX"] = (long)ButtonXSave; o["cancelX"] = (long)ButtonXCancel; o["buttonY"] = (long)ButtonY;
            bool buttonsVisible = ButtonY >= ContentHeight && ButtonY + ButtonHeight <= ClientHeight && ButtonXCancel >= 0 && ButtonXSave + ButtonWidth <= ClientWidth;
            bool noOverlap = ButtonXCancel + ButtonWidth <= ButtonXSave;
            bool fitsW = ClientWidth + ChromeWidth <= WorkingWidth;
            bool fitsH = ClientHeight + ChromeHeight <= WorkingHeight;
            o["buttonsVisible"] = buttonsVisible; o["buttonsNoOverlap"] = noOverlap;
            o["fitsWorkingArea"] = fitsW && fitsH;
            return o;
        }
    }

    internal class BackupSettingsDialog : Form
    {
        readonly BackupService service;
        readonly Logger log;
        RoundedPanel card;
        Panel scrollHost, footerPanel;
        Label lblTitle, lblDir, lblKeep, lblHint, lblKeepHint;
        UiInfoLabel lblIntro, lblError;
        CheckBox chkEnabled, chkPhotos, chkRotate;
        TextBox txtDir;
        NumericUpDown numKeep;
        UiButton btnBrowse, btnSave, btnCancel;
        BackupDialogLayout layout;
        bool layingOut;

        public BackupSettingsDialog(BackupService backupService, Logger logger, Icon ownerIcon)
        {
            service = backupService;
            log = logger;
            Text = "Ekspertiza — podešavanja backup-a";
            StartPosition = FormStartPosition.Manual;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            ShowInTaskbar = false;
            ClientSize = new Size(640, 540);
            BackColor = LauncherTheme.Bg;
            ForeColor = LauncherTheme.Text;
            Font = LauncherTheme.Ui(9.2f);
            AutoScaleMode = AutoScaleMode.None;
            KeyPreview = true;
            try { if (ownerIcon != null) Icon = ownerIcon; } catch { }
            BuildDialog();
            LoadFrom(service.GetSettings());
            Load += delegate { try { ApplyResponsiveLayout(); } catch { } };
            Shown += delegate { try { ApplyResponsiveLayout(); LauncherTheme.ApplyWindowTheme(this); chkEnabled.Focus(); } catch { } };
            DpiChanged += delegate { try { ApplyResponsiveLayout(); LauncherTheme.ApplyWindowTheme(this); Invalidate(true); } catch { } };
            KeyDown += delegate(object sender, KeyEventArgs e)
            {
                if (e.KeyCode == Keys.Escape) { e.Handled = true; Close(); }
                else if (e.KeyCode == Keys.Enter && !(ActiveControl is TextBox)) { e.Handled = true; Save(); }
            };
        }

        int R(double logical)
        {
            double s = layout != null ? layout.Scale : 1.0;
            return (int)Math.Round(logical * s);
        }

        Label DialogLabel(Control parent, string text, Font font, Color color)
        {
            return new Label
            {
                Text = text ?? "", Font = font, ForeColor = color, BackColor = parent.BackColor,
                AutoSize = false, UseMnemonic = false, AutoEllipsis = true, TextAlign = ContentAlignment.MiddleLeft
            };
        }

        void BuildDialog()
        {
            scrollHost = new Panel { Location = new Point(0, 0), Size = new Size(640, 476), AutoScroll = true, BackColor = LauncherTheme.Bg };
            footerPanel = new Panel { Location = new Point(0, 476), Size = new Size(640, 64), BackColor = LauncherTheme.Bg };

            lblTitle = new Label { Text = "Automatski backup", Font = LauncherTheme.Ui(15f, FontStyle.Bold), ForeColor = LauncherTheme.Text, BackColor = LauncherTheme.Bg, AutoSize = false, Bounds = new Rectangle(24, 18, 560, 32), UseMnemonic = false };
            lblIntro = new UiInfoLabel
            {
                Tone = UiInfoLabel.Kind.Muted, Wrap = true, LineHeight = 18, Font = LauncherTheme.Ui(8.9f), BackColor = LauncherTheme.Bg,
                Bounds = new Rectangle(24, 52, 592, 40),
                Text = "Launcher pravi najviše jedan uspešan automatski backup dnevno koristeći postojeći Ekspertiza izvoz (format ekspertiza-backup v5)."
            };
            card = new RoundedPanel { Bounds = new Rectangle(24, 100, 592, 304), FillColor = LauncherTheme.Card, BorderColor = LauncherTheme.Border, Radius = 12 };
            chkEnabled = new CheckBox { Text = "Uključi automatski dnevni backup", AutoSize = true, BackColor = LauncherTheme.Card, ForeColor = LauncherTheme.Text, Font = LauncherTheme.Ui(9.4f), FlatStyle = FlatStyle.Standard, Location = new Point(20, 18) };
            lblDir = DialogLabel(card, "Folder za backup fajlove", LauncherTheme.Ui(8.7f), LauncherTheme.Muted);
            lblDir.SetBounds(20, 54, 420, 20);
            txtDir = new TextBox { BorderStyle = BorderStyle.FixedSingle, BackColor = LauncherTheme.Card2, ForeColor = LauncherTheme.Text, Font = LauncherTheme.Ui(9.2f), Location = new Point(20, 76), Size = new Size(452, 28) };
            btnBrowse = new UiButton("Izaberi…", UiButtonStyle.Secondary);
            btnBrowse.SetBounds(482, 72, 90, 34);
            btnBrowse.Click += delegate
            {
                using (var fb = new FolderBrowserDialog())
                {
                    fb.Description = "Izaberite folder za automatske backup-e";
                    fb.ShowNewFolderButton = true;
                    try
                    {
                        string cur = (txtDir.Text ?? "").Trim();
                        if (cur.Length > 0 && Directory.Exists(cur)) fb.SelectedPath = cur;
                    }
                    catch { }
                    if (fb.ShowDialog(this) == DialogResult.OK && !string.IsNullOrEmpty(fb.SelectedPath)) txtDir.Text = fb.SelectedPath;
                }
            };
            lblKeep = DialogLabel(card, "Najviše automatskih kopija", LauncherTheme.Ui(8.7f), LauncherTheme.Muted);
            lblKeep.SetBounds(20, 122, 240, 20);
            numKeep = new NumericUpDown { Minimum = 1, Maximum = 1000, Value = 30, BorderStyle = BorderStyle.FixedSingle, BackColor = LauncherTheme.Card2, ForeColor = LauncherTheme.Text, Font = LauncherTheme.Ui(9.2f), Location = new Point(20, 144), Size = new Size(96, 28) };
            lblKeepHint = DialogLabel(card, "1–1000 · podrazumevano 30", LauncherTheme.Ui(8.4f), LauncherTheme.Muted2);
            lblKeepHint.SetBounds(126, 148, 220, 20);
            chkPhotos = new CheckBox { Text = "Uključi fotografije i priloge u backup", AutoSize = true, BackColor = LauncherTheme.Card, ForeColor = LauncherTheme.Text, Font = LauncherTheme.Ui(9.2f), Location = new Point(20, 186) };
            chkRotate = new CheckBox { Text = "Automatski rotiraj stare automatske kopije (Ekspertiza-auto-*.json)", AutoSize = true, BackColor = LauncherTheme.Card, ForeColor = LauncherTheme.Text, Font = LauncherTheme.Ui(9.2f), Location = new Point(20, 218) };
            lblHint = DialogLabel(card, "Ručni backup-i, sigurnosne kopije i drugi fajlovi se ne rotiraju. Promena foldera važi za sledeće backup-e.", LauncherTheme.Ui(8.3f), LauncherTheme.Muted2);
            lblHint.SetBounds(20, 252, 552, 38);
            card.Controls.AddRange(new Control[] { chkEnabled, lblDir, txtDir, btnBrowse, lblKeep, numKeep, lblKeepHint, chkPhotos, chkRotate, lblHint });

            lblError = new UiInfoLabel { Tone = UiInfoLabel.Kind.Error, Wrap = true, LineHeight = 17, Font = LauncherTheme.Ui(8.8f), BackColor = LauncherTheme.Bg };
            lblError.SetBounds(24, 414, 592, 42);
            lblError.Visible = false;

            btnCancel = new UiButton("Otkaži", UiButtonStyle.Secondary);
            btnSave = new UiButton("Sačuvaj", UiButtonStyle.Primary);
            btnCancel.SetBounds(420, 13, 96, 38);
            btnSave.SetBounds(528, 13, 96, 38);
            btnCancel.Click += delegate { DialogResult = DialogResult.Cancel; Close(); };
            btnSave.Click += delegate { Save(); };

            scrollHost.Controls.AddRange(new Control[] { lblTitle, lblIntro, card, lblError });
            footerPanel.Controls.AddRange(new Control[] { btnCancel, btnSave });
            Controls.AddRange(new Control[] { scrollHost, footerPanel });
        }

        void ApplyResponsiveLayout()
        {
            if (layingOut || !IsHandleCreated) return;
            layingOut = true;
            try
            {
                Rectangle wa = Screen.FromControl(this).WorkingArea;
                int dpi = DeviceDpi > 0 ? DeviceDpi : 96;
                int chromeW = Math.Max(0, Width - ClientSize.Width);
                int chromeH = Math.Max(0, Height - ClientSize.Height);
                BackupDialogLayout L = null;
                for (int attempt = 0; attempt < 2; attempt++)
                {
                    L = BackupDialogLayout.Compute(wa.Width, wa.Height, dpi, chromeW, chromeH);
                    ClientSize = new Size(L.ClientWidth, L.ClientHeight);
                    int overW = Math.Max(0, Width - wa.Width);
                    int overH = Math.Max(0, Height - wa.Height);
                    if (overW == 0 && overH == 0) break;
                    chromeW += overW + 2;
                    chromeH += overH + 2;
                }
                layout = L;
                scrollHost.SetBounds(0, 0, L.ClientWidth, L.ContentHeight);
                scrollHost.AutoScrollMinSize = new Size(0, Math.Max(L.ContentHeight, L.ContentBottom));
                footerPanel.SetBounds(0, L.ContentHeight, L.ClientWidth, L.FooterHeight);

                lblTitle.SetBounds(L.CardX, L.TitleY, L.CardWidth, L.TitleHeight);
                lblIntro.SetBounds(L.CardX, L.IntroY, L.CardWidth, L.IntroHeight);
                card.SetBounds(L.CardX, L.CardY, L.CardWidth, L.CardHeight);
                lblError.SetBounds(L.CardX, L.ErrorY, L.CardWidth, L.ErrorHeight);

                int padIn = R(20);
                int right = L.CardWidth - padIn;
                int browseW = Math.Min(R(90), Math.Max(R(56), right - padIn - R(120)));
                int browseH = R(34);
                int txtW = Math.Max(R(80), right - padIn - browseW - R(12));
                chkEnabled.Location = new Point(padIn, R(18));
                lblDir.SetBounds(padIn, R(54), Math.Max(R(80), right - padIn), R(20));
                txtDir.SetBounds(padIn, R(76), txtW, R(28));
                btnBrowse.SetBounds(Math.Max(padIn, right - browseW), R(72), browseW, browseH);
                lblKeep.SetBounds(padIn, R(122), Math.Max(R(80), right - padIn), R(20));
                numKeep.SetBounds(padIn, R(144), R(96), R(28));
                lblKeepHint.SetBounds(padIn + R(106), R(148), Math.Max(R(80), right - padIn - R(106)), R(20));
                chkPhotos.Location = new Point(padIn, R(186));
                chkRotate.Location = new Point(padIn, R(218));
                lblHint.SetBounds(padIn, R(252), Math.Max(R(80), right - padIn), R(38));

                int localBtnY = L.ButtonY - L.ContentHeight;
                btnCancel.SetBounds(L.ButtonXCancel, localBtnY, L.ButtonWidth, L.ButtonHeight);
                btnSave.SetBounds(L.ButtonXSave, localBtnY, L.ButtonWidth, L.ButtonHeight);

                int x = wa.Left + Math.Max(L.Margin, (wa.Width - Width) / 2);
                int y = wa.Top + Math.Max(L.Margin, (wa.Height - Height) / 2);
                if (x + Width > wa.Right) x = Math.Max(wa.Left, wa.Right - Width);
                if (y + Height > wa.Bottom) y = Math.Max(wa.Top, wa.Bottom - Height);
                Location = new Point(x, y);
            }
            finally { layingOut = false; }
        }

        void LoadFrom(BackupSettings s)
        {
            chkEnabled.Checked = s.Enabled;
            txtDir.Text = s.Directory ?? "";
            try { numKeep.Value = Math.Max(1, Math.Min(1000, s.Keep)); } catch { numKeep.Value = 30; }
            chkPhotos.Checked = s.IncludePhotos;
            chkRotate.Checked = s.AutoRotate;
            if (service.ArchiveV54Enabled)
            {
                lblTitle.Text = "Automatski backup (v5.4 .ekpz)";
                lblIntro.Text = "Launcher u v5.4 pravi komprimovane .ekpz backup-e po kategorijama: dnevni (bez fotografija, 30), nedeljni (sa fotografijama, 4), mesecni (12), godisnji (5 godina). Rucni i safety backup-i se nikad ne rotiraju.";
                lblKeep.Text = "Najvise dnevnih kopija (keep)";
                chkRotate.Text = "Rotiraj kategorije po keep limitu (dnevni/nedeljni/mesecni)";
                lblHint.Text = "v5.4 .ekpz: dnevni backup je metadata-only; fotografije cuvaju nedeljni, mesecni, godisnji, rucni i safety. Stari v5 JSON fajlovi ostaju netaknuti. Promena foldera vazi za sledece backup-e.";
            }
        }

        void Save()
        {
            try
            {
                var ns = new BackupSettings();
                ns.Enabled = chkEnabled.Checked;
                ns.Directory = (txtDir.Text ?? "").Trim();
                ns.Keep = (int)numKeep.Value;
                ns.IncludePhotos = chkPhotos.Checked;
                ns.AutoRotate = chkRotate.Checked;
                service.UpdateSettings(ns);
                DialogResult = DialogResult.OK;
                Close();
            }
            catch (Exception e)
            {
                lblError.Text = "Podešavanja nisu sačuvana: " + e.Message;
                lblError.Visible = true;
                try { log.Warn("Backup settings were not saved: " + e.Message); } catch { }
            }
        }
    }

}
