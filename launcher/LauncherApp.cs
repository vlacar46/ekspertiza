using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Media;
using System.Text;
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
        HttpStaticServer server;
        HttpStaticServer pendingServer;
        MigrationService migration;
        CameraIntegrationService camera;
        WebView2Form appForm;
        System.Windows.Forms.Timer timer;
        StagedUpdate staged;
        bool checking, installing, rollingBack, postponed, appStarted;
        string installedVersion = "0.0.0", availableVersion = "";

        Label lblInstalled, lblAvailable, lblStatus, lblLastCheck;
        TextBox txtNotes;
        Button btnOpen, btnCheck, btnInstall, btnPostpone, btnRollback;

        public LauncherForm(string appRootPath, string exeDirPath, string stateDirPath, LauncherConfig config, Dictionary<string, string> options, Logger logger)
        {
            appRoot = appRootPath; exeDir = exeDirPath; stateDir = stateDirPath; cfg = config; opt = options; log = logger;
            baseUrl = "http://127.0.0.1:" + cfg.Port + "/";
            service = new UpdateService(cfg, appRoot, stateDir, log);
            BuildUi();
            Shown += async delegate { await OnShownAsync(); };
            FormClosing += OnClosing;
        }

        void BuildUi()
        {
            Text = "Ekspertiza Launcher " + LauncherInfo.LauncherVersion;
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            MinimizeBox = true;
            ClientSize = new Size(700, 410);
            Font = new Font("Segoe UI", 9F);

            var title = new Label { Text = "Ekspertiza — lokalna aplikacija i ažuriranja", Font = new Font("Segoe UI", 13F, FontStyle.Bold), AutoSize = true, Location = new Point(18, 14) };
            var lblRoot = new Label { Text = "Folder aplikacije: " + appRoot, AutoSize = true, ForeColor = SystemColors.GrayText, Location = new Point(20, 44) };
            lblInstalled = new Label { Text = "Instalirana verzija: ...", AutoSize = true, Font = new Font("Segoe UI", 10F, FontStyle.Bold), Location = new Point(20, 78) };
            lblAvailable = new Label { Text = "Dostupna verzija: —", AutoSize = true, Font = new Font("Segoe UI", 10F), Location = new Point(300, 78) };
            lblStatus = new Label { Text = "Status: pokretanje...", AutoSize = false, Location = new Point(20, 108), Size = new Size(660, 42) };
            lblLastCheck = new Label { Text = "Poslednja provera: nikad", AutoSize = true, ForeColor = SystemColors.GrayText, Location = new Point(20, 152) };
            txtNotes = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Location = new Point(20, 178), Size = new Size(660, 96), BackColor = SystemColors.Window, Text = "Napomena izdanja: —" };

            int y = 292, x = 20;
            btnOpen = MakeButton("Otvori aplikaciju", x, y, 160); x += 170;
            btnCheck = MakeButton("Proveri ažuriranja", x, y, 160); x += 170;
            btnInstall = MakeButton("Preuzmi i instaliraj", x, y, 170, true); x += 180;
            btnPostpone = MakeButton("Odloži", x, y, 70); btnPostpone.Enabled = false;
            btnRollback = MakeButton("Vrati prethodnu verziju", 20, y + 42, 200); btnRollback.Enabled = false;
            var lblShortcuts = new Label { Text = "Prečice u aplikaciji: Ctrl+Alt+N novi nalog, Ctrl+Alt+F pretraga, Ctrl+Alt+H dokumenti, Ctrl+Alt+D početni ekran, Ctrl+Alt+O podešavanja, Esc zatvara dijalog.", AutoSize = false, Location = new Point(232, y + 46), Size = new Size(450, 36), ForeColor = SystemColors.GrayText };

            Controls.AddRange(new Control[] { title, lblRoot, lblInstalled, lblAvailable, lblStatus, lblLastCheck, txtNotes, btnOpen, btnCheck, btnInstall, btnPostpone, btnRollback, lblShortcuts });

            btnOpen.Click += delegate { OpenBrowser(); };
            btnCheck.Click += async delegate { await CheckUpdatesAsync(false); };
            btnInstall.Click += async delegate { await InstallUpdatesAsync(); };
            btnPostpone.Click += delegate {
                if (staged == null) return;
                postponed = true;
                btnPostpone.Enabled = false;
                SetStatus("Ažuriranje " + staged.Manifest.Version + " je preuzeto; instalacija je odložena. Možete je instalirati kasnije dugmetom „Preuzmi i instaliraj”.");
                log.Info("Update postponed by user: " + staged.Manifest.Version);
            };
            btnRollback.Click += async delegate { await RollbackAsync(); };
        }

        Button MakeButton(string text, int x, int y, int w, bool primary = false)
        {
            var b = new Button { Text = text, Location = new Point(x, y), Size = new Size(w, 34), UseVisualStyleBackColor = true };
            if (primary) b.Font = new Font(Font, FontStyle.Bold);
            return b;
        }

        void SafeUi(Action a)
        {
            try
            {
                if (IsDisposed) return;
                if (InvokeRequired) BeginInvoke(a); else a();
            }
            catch { }
        }

        void SetStatus(string s)
        {
            SafeUi(delegate { lblStatus.Text = "Status: " + s; });
        }

        void RefreshVersions()
        {
            var vi = AppVersionInfo.ReadFromFile(appRoot);
            installedVersion = vi.Found ? vi.Version : "0.0.0";
            lblInstalled.Text = "Instalirana verzija: " + (vi.Found ? vi.Version : "nepoznata (0.0.0)");
            try { btnRollback.Enabled = !installing && !rollingBack && service.HasBackupForApp(); } catch { btnRollback.Enabled = false; }
        }

        void RefreshLastCheck()
        {
            try
            {
                string p = Path.Combine(stateDir, "updates", "last-check.json");
                if (!File.Exists(p)) { lblLastCheck.Text = "Poslednja provera: nikad"; return; }
                var o = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(p, Encoding.UTF8)));
                string at = MiniJson.GetString(o, "checkedAtUtc", "");
                string code = MiniJson.GetString(o, "code", "");
                bool ok = MiniJson.GetBool(o, "ok", false);
                lblLastCheck.Text = "Poslednja provera: " + (at.Length >= 19 ? at.Substring(0, 19).Replace('T', ' ') + " UTC" : "—") + (ok ? "" : " (" + code + ")");
            }
            catch { lblLastCheck.Text = "Poslednja provera: —"; }
        }

        void OpenBrowser()
        {
            EnsureApiServices();
            string url = baseUrl;
            if (camera != null)
            {
                if (migration != null && !migration.IsCompleted)
                    url = baseUrl + "ui/migration.html#target=" + Uri.EscapeDataString(migration.Token) + "&camera=" + Uri.EscapeDataString(camera.Token);
                else
                    url = baseUrl + "#camera=" + Uri.EscapeDataString(camera.Token);
            }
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
            catch (Exception e) { MessageBox.Show(this, "Ne mogu da otvorim pregledač:\n" + e.Message + "\n\nOtvorite ručno: " + url, "Ekspertiza", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        }

        bool StartServerIfNeeded(bool quiet)
        {
            if (server != null && server.IsRunning) return true;
            if (!Directory.Exists(appRoot) || !File.Exists(Path.Combine(appRoot, "index.html")))
            {
                string msg = "Aplikacija (index.html) nije pronađena u folderu: " + appRoot;
                log.Error("GUI app-not-found: " + msg);
                SetStatus(msg);
                if (!quiet) MessageBox.Show(this, msg, "Ekspertiza — greška pokretanja", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
            var s = new HttpStaticServer(appRoot, cfg.Port);
            try
            {
                s.Start();
                server = s;
                EnsureApiServices();
                log.Info("GUI static server listening on http://127.0.0.1:" + cfg.Port + "/");
                return true;
            }
            catch (LauncherException e)
            {
                if (e.Code == "port-in-use" && Program.ProbeExistingApp(cfg.Port))
                {
                    SetStatus("Aplikacija već radi na http://127.0.0.1:" + cfg.Port + "/ preko postojećeg servera (npr. x.bat). Launcher ne pokreće drugi server; ažuriranje zahteva zatvaranje tog servera.");
                    return true;
                }
                log.Error("GUI server start failed [" + e.Code + "]: " + e.Message);
                SetStatus(e.Message);
                if (!quiet) MessageBox.Show(this, e.Message + "\n\nAplikacija mora ostati na http://127.0.0.1:" + cfg.Port + "/ (isti origin) da bi IndexedDB podaci ostali dostupni. Launcher neće promeniti port automatski.", "Ekspertiza — greška pokretanja", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
        }

        void StopServer()
        {
            if (server != null) { try { server.Stop(); } catch { } server = null; }
        }

        async Task OnShownAsync()
        {
            SetStatus("Priprema...");
            try
            {
                if (service.RecoverInterruptedInstall()) SetStatus("Prekinuta instalacija je oporavljena; proverite instaliranu verziju.");
            }
            catch (Exception e) { log.Warn("Recovery warning: " + e.Message); }
            RefreshVersions();
            RefreshLastCheck();

            await RunStartupUpdateAsync();

            if (!StartServerIfNeeded(false)) return;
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
            StartAppUi();
        }

        bool StartupHealthCheck()
        {
            var srv = new HttpStaticServer(appRoot, cfg.Port);
            try
            {
                srv.Start();
                string body, err;
                if (!HttpUtil.ProbeSuccess("http://127.0.0.1:" + cfg.Port + "/index.html", 3000, out body, out err)) return false;
                if (body == null || body.IndexOf("js/app.js", StringComparison.OrdinalIgnoreCase) < 0) return false;
                var vi = AppVersionInfo.ReadFromFile(appRoot);
                if (!vi.Found) return false;
                string vbody, verr;
                if (!HttpUtil.ProbeSuccess("http://127.0.0.1:" + cfg.Port + "/version.json", 3000, out vbody, out verr)) return false;
                return vbody != null && vbody.IndexOf(vi.Version, StringComparison.Ordinal) >= 0;
            }
            catch (Exception e) { log.Warn("Startup update health check failed: " + e.Message); return false; }
            finally { try { srv.Stop(); } catch { } }
        }

        async Task RunStartupUpdateAsync()
        {
            if (opt.ContainsKey("no-startup-update")) return;
            SetStatus("Provera ažuriranja...");
            try
            {
                var probeCfg = cfg.Clone();
                probeCfg.HttpTimeoutSeconds = Math.Max(3, Math.Min(cfg.HttpTimeoutSeconds, 4));
                var probeSvc = new UpdateService(probeCfg, appRoot, stateDir, log);
                var check = await Task.Run(delegate { return probeSvc.CheckForUpdates(false, false, delegate(string m) { SetStatus(m); }); });
                ApplyCheckResult(check);
                if (!check.UpdateAvailable || !check.CanInstall)
                {
                    SetStatus(check.Message ?? "Aplikacija je ažurna.");
                    return;
                }
                string version = check.Manifest.Version;
                SetStatus("Pronađeno ažuriranje " + version + "; preuzimam, proveravam i instališem pre pokretanja...");
                string simulateFailure = opt.ContainsKey("simulate-failure") ? opt["simulate-failure"] : null;
                installing = true;
                try
                {
                    var outcome = await Task.Run(delegate { return service.InstallLatest(false, delegate(string m) { SetStatus(m); }, delegate { return StartupHealthCheck(); }, simulateFailure, null); });
                    staged = null; postponed = false;
                    RefreshVersions();
                    RefreshLastCheck();
                    log.Info("Startup update installed before application launch: " + outcome.FromVersion + " -> " + outcome.ToVersion);
                    SetStatus("Ažuriranje je instalirano: " + outcome.FromVersion + " -> " + outcome.ToVersion + ". Pokrećem aplikaciju...");
                }
                finally { installing = false; }
            }
            catch (LauncherException e)
            {
                RefreshVersions();
                RefreshLastCheck();
                if (e.Code == "update-source-missing" || e.Code == "config-error" || e.Code == "network-error" || e.Code == "http-error" || e.Code == "download-failed")
                {
                    log.Warn("Startup update check unavailable [" + e.Code + "]: " + e.Message);
                    SetStatus("Provera ažuriranja trenutno nije moguća; pokrećem instaliranu verziju " + installedVersion + ".");
                    return;
                }
                log.Error("Startup update failed [" + e.Code + "]: " + e.Message);
                SetStatus("Ažuriranje nije uspelo; prethodna verzija je zadržana. Pokrećem instaliranu verziju.");
                if (e.Code != "signature-invalid" && e.Code != "manifest-invalid" && !opt.ContainsKey("test-suppress-dialogs"))
                {
                    MessageBox.Show(this, "Ažuriranje nije instalirano:\n" + e.Message + "\n\nPrethodna ispravna verzija je sačuvana i biće pokrenuta.", "Ekspertiza — ažuriranje", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            }
            catch (Exception e)
            {
                RefreshVersions();
                RefreshLastCheck();
                log.Warn("Startup update check failed: " + e.Message);
                SetStatus("Provera ažuriranja nije uspela; pokrećem instaliranu verziju " + installedVersion + ".");
            }
        }

        void EnsureApiServices()
        {
            if (server == null) return;
            if (migration == null)
            {
                string token = opt.ContainsKey("migration-token") ? opt["migration-token"] : null;
                migration = new MigrationService(stateDir, cfg.Port, log, token);
            }
            if (camera == null) camera = new CameraIntegrationService(stateDir, cfg.Port, cfg, opt, log);
            server.ApiHandler = new CompositeLocalHttpHandler(migration, camera);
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
            string startUrl = baseUrl + (camera != null ? "#camera=" + Uri.EscapeDataString(camera.Token) : "");
            if (migration != null && !migration.IsCompleted)
                startUrl = baseUrl + "ui/migration.html#target=" + Uri.EscapeDataString(migration.Token)
                    + (camera != null ? "&camera=" + Uri.EscapeDataString(camera.Token) : "");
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
                    if (appForm == f) appForm = null;
                    SafeUi(delegate
                    {
                        ShowInTaskbar = true;
                        Show();
                        MessageBox.Show(this, message + "\n\nAplikacija će biti otvorena u podrazumevanom pregledaču.", "Ekspertiza — WebView2", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        OpenBrowser();
                    });
                });
            appForm = f;
            f.FormClosed += delegate
            {
                if (appForm == f)
                {
                    appForm = null;
                    if (!IsDisposed) Close();
                }
            };
            ShowInTaskbar = false;
            Hide();
            f.Show();
        }

        void WebView2Unavailable(string detail)
        {
            if (opt.ContainsKey("webview2-fallback-browser"))
            {
                log.Warn("WebView2 Runtime missing; test option falls back to default browser.");
                OpenBrowser();
                return;
            }
            DialogResult r = MessageBox.Show(this,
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
                availableVersion = r.Manifest.Version;
                lblAvailable.Text = "Dostupna verzija: " + availableVersion;
                txtNotes.Text = "Napomena izdanja (" + r.Manifest.Version + ", " + r.Manifest.ReleaseDate + "):\r\n" + (r.Manifest.Notes ?? "");
            }
            else
            {
                availableVersion = r.Manifest.Version;
                lblAvailable.Text = "Dostupna verzija: " + availableVersion + (r.UpToDate ? " (ažurno)" : " (starija — nije dozvoljena bez rollback-a)");
                txtNotes.Text = "Napomena izdanja: —";
            }
        }

        async Task CheckUpdatesAsync(bool automatic)
        {
            if (checking || installing || rollingBack) return;
            checking = true;
            SafeUi(delegate { btnCheck.Enabled = false; });
            SetStatus("Provera ažuriranja...");
            try
            {
                var res = await Task.Run(delegate { return service.CheckForUpdates(cfg.AutoDownloadUpdates, false, delegate(string m) { SetStatus(m); }); });
                ApplyCheckResult(res);
                if (res.UpdateAvailable && res.Staged != null)
                {
                    staged = res.Staged;
                    SafeUi(delegate { btnInstall.Enabled = true; btnPostpone.Enabled = !postponed; btnInstall.Text = "Instaliraj " + res.Manifest.Version; });
                    if (!postponed)
                    {
                        SetStatus("Ažuriranje " + res.Manifest.Version + " je preuzeto, verifikovano i spremno za instalaciju.");
                        try { SystemSounds.Asterisk.Play(); } catch { }
                    }
                    else SetStatus("Ažuriranje " + res.Manifest.Version + " je preuzeto (instalacija odložena).");
                }
                else if (res.UpdateAvailable)
                {
                    SafeUi(delegate { btnInstall.Enabled = true; btnInstall.Text = "Preuzmi i instaliraj " + res.Manifest.Version; });
                    SetStatus("Dostupna je nova verzija " + res.Manifest.Version + " (preuzimanje je isključeno u konfiguraciji).");
                }
                else
                {
                    SafeUi(delegate { btnInstall.Enabled = false; btnPostpone.Enabled = false; });
                    SetStatus(res.Message);
                }
            }
            catch (LauncherException e)
            {
                RefreshLastCheck();
                if (e.Code == "update-source-missing" || e.Code == "config-error")
                {
                    SetStatus(e.Message);
                    if (!automatic) MessageBox.Show(this, e.Message, "Ekspertiza — ažuriranja", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
                else
                {
                    SetStatus("Provera ažuriranja nije uspela: " + e.Message);
                    if (!automatic) MessageBox.Show(this, e.Message, "Ekspertiza — ažuriranje", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            }
            catch (Exception e)
            {
                SetStatus("Provera ažuriranja nije uspela: " + e.Message);
                log.Warn("GUI check exception: " + e.Message);
            }
            finally { checking = false; SafeUi(delegate { btnCheck.Enabled = true; }); }
        }

        async Task InstallUpdatesAsync()
        {
            if (installing || rollingBack || checking) return;
            if (staged == null)
            {
                MessageBox.Show(this, "Nema preuzetog ažuriranja. Kliknite „Proveri ažuriranja” (ili je preuzimanje isključeno u konfiguraciji).", "Ekspertiza — ažuriranje", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            var st = staged;
            string ver = st.Manifest.Version;
            if (MessageBox.Show(this,
                "Ažuriranje " + ver + " zamenjuje fajlove aplikacije (podaci u pregledaču/IndexedDB se ne diraju).\n\nSačuvajte trenutni rad i zatvorite druge kartice aplikacije pre nastavka.\nInstalirati ažuriranje sada?",
                "Ekspertiza — instalacija ažuriranja", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            installing = true;
            SafeUi(delegate { btnOpen.Enabled = btnCheck.Enabled = btnInstall.Enabled = btnPostpone.Enabled = btnRollback.Enabled = false; });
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
                if (pendingServer != null) { server = pendingServer; pendingServer = null; }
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
                MessageBox.Show(this, "Ažuriranje nije instalirano:\n" + e.Message + "\n\nPrethodna verzija je sačuvana/vraćena.", "Ekspertiza — greška ažuriranja", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            catch (Exception e)
            {
                log.Error("GUI update unexpected failure: " + e);
                if (pendingServer != null) { try { pendingServer.Stop(); } catch { } pendingServer = null; }
                StopServer();
                StartServerIfNeeded(true);
                RefreshVersions();
                SetStatus("Instalacija ažuriranja nije uspela: " + e.Message);
                MessageBox.Show(this, "Ažuriranje nije instalirano:\n" + e.Message, "Ekspertiza — greška ažuriranja", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally
            {
                installing = false;
                SafeUi(delegate {
                    btnOpen.Enabled = btnCheck.Enabled = true;
                    btnInstall.Enabled = staged != null; btnInstall.Text = staged != null ? "Instaliraj " + staged.Manifest.Version : "Preuzmi i instaliraj";
                    btnPostpone.Enabled = staged != null && !postponed;
                    btnRollback.Enabled = service.HasBackupForApp();
                });
            }
        }

        void ApplyInstallSuccess(InstallOutcome outcome)
        {
            RefreshVersions();
            RefreshLastCheck();
            lblAvailable.Text = "Dostupna verzija: " + outcome.ToVersion + " (instalirano)";
            SetStatus("Ažuriranje je instalirano: " + outcome.FromVersion + " -> " + outcome.ToVersion + ". Aplikacija je pokrenuta; kliknite \"Otvori aplikaciju\" ili osvežite otvorenu karticu.");
            try { SystemSounds.Asterisk.Play(); } catch { }
            MessageBox.Show(this, "Ažuriranje " + outcome.ToVersion + " je uspešno instalirano.\nPodaci u IndexedDB nisu dirani; kliknite \"Otvori aplikaciju\" ili osvežite staru karticu (F5).", "Ekspertiza — ažuriranje", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        async Task RollbackAsync()
        {
            if (installing || rollingBack || checking) return;
            if (!service.HasBackupForApp()) { MessageBox.Show(this, "Nema sačuvane prethodne verzije za rollback.", "Ekspertiza — rollback", MessageBoxButtons.OK, MessageBoxIcon.Information); return; }
            if (MessageBox.Show(this, "Vratiti prethodnu verziju aplikacije? Server će biti kratko zaustavljen; podaci u IndexedDB se ne diraju.", "Ekspertiza — rollback", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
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
                MessageBox.Show(this, "Vraćena je prethodna verzija " + outcome.ToVersion + ".", "Ekspertiza — rollback", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception e)
            {
                StartServerIfNeeded(true);
                RefreshVersions();
                SetStatus("Rollback nije uspeo: " + e.Message);
                MessageBox.Show(this, "Rollback nije uspeo:\n" + e.Message, "Ekspertiza — rollback", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally
            {
                rollingBack = false;
                SafeUi(delegate { btnOpen.Enabled = btnCheck.Enabled = true; btnRollback.Enabled = service.HasBackupForApp(); btnInstall.Enabled = staged != null; btnPostpone.Enabled = staged != null && !postponed; });
            }
        }

        void OnClosing(object sender, FormClosingEventArgs e)
        {
            if (installing)
            {
                e.Cancel = true;
                MessageBox.Show(this, "Instalacija ažuriranja je u toku. Sačekajte da se završi.", "Ekspertiza", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            if (timer != null) { try { timer.Stop(); timer.Dispose(); } catch { } }
            StopServer();
        }
    }
}
