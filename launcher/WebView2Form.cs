using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Text;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace EkspertizaLauncher
{
    internal static class WebView2Support
    {
        public const string DownloadUrl = "https://developer.microsoft.com/microsoft-edge/webview2/";

        public static bool IsRuntimeAvailable(out string version, out string error)
        {
            version = "";
            error = "";
            try
            {
                version = CoreWebView2Environment.GetAvailableBrowserVersionString();
                if (string.IsNullOrEmpty(version))
                {
                    error = "Microsoft Edge WebView2 Runtime nije dostupan.";
                    return false;
                }
                return true;
            }
            catch (WebView2RuntimeNotFoundException e)
            {
                error = e.Message;
                return false;
            }
            catch (Exception e)
            {
                error = e.Message;
                return false;
            }
        }
    }

    internal class WebView2Form : Form
    {
        readonly string appRoot, exeDir, stateDir, userDataFolder, startUrl, runtimeVersion;
        readonly int port;
        readonly Dictionary<string, string> opt;
        readonly Logger log;
        readonly Action<string> onStartupFailure;
        readonly int testCloseMs;
        readonly int testMinimizeMs, testRestoreMs, testProcessFailedMs;
        readonly string testProcessFailedKind;
        WebView2 webView;
        Icon windowIcon;
        System.Windows.Forms.Timer testCloseTimer;
        System.Windows.Forms.Timer testMinimizeTimer;
        System.Windows.Forms.Timer testRestoreTimer;
        System.Windows.Forms.Timer testProcessFailedTimer;
        bool initialized, scriptExecuted, closingByFailure, testHooksScheduled;
        public event Action<string> ProcessFailed;

        public WebView2Form(string appRootPath, string exeDirPath, string stateDirPath, string webViewDataFolder,
            string startUrlValue, int portNumber, string runtimeVersionValue, Dictionary<string, string> options,
            Logger logger, Action<string> onFailure)
        {
            appRoot = appRootPath;
            exeDir = exeDirPath;
            stateDir = stateDirPath;
            userDataFolder = webViewDataFolder;
            startUrl = startUrlValue;
            port = portNumber;
            runtimeVersion = runtimeVersionValue;
            opt = options;
            log = logger;
            onStartupFailure = onFailure;
            if (opt != null && opt.ContainsKey("webview2-test-close-ms"))
            {
                int parsed;
                if (int.TryParse(opt["webview2-test-close-ms"], NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed) && parsed > 0)
                    testCloseMs = Math.Max(50, Math.Min(120000, parsed));
            }
            testMinimizeMs = ParseTestMs("webview2-test-minimize-ms");
            testRestoreMs = ParseTestMs("webview2-test-restore-ms");
            testProcessFailedMs = ParseTestMs("webview2-test-process-failed-ms");
            testProcessFailedKind = opt != null && opt.ContainsKey("webview2-test-process-failed-kind")
                ? (opt["webview2-test-process-failed-kind"] ?? "").Trim() : "BrowserProcessExited";

            Text = "Ekspertiza";
            Name = "Ekspertiza";
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(1180, 780);
            MinimumSize = new Size(720, 520);
            FormBorderStyle = FormBorderStyle.Sizable;
            MaximizeBox = true;
            MinimizeBox = true;
            ShowInTaskbar = true;
            BackColor = Color.White;
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            try
            {
                string iconPath = DesktopShortcut.ResolveIconPathForWindow(exeDir, log);
                if (File.Exists(iconPath))
                {
                    windowIcon = new Icon(iconPath);
                    Icon = windowIcon;
                }
            }
            catch (Exception e) { log.Warn("Application window icon could not be loaded: " + e.Message); }

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = Color.White;
            webView.AllowExternalDrop = true;
            Controls.Add(webView);

            Shown += async delegate { FitToWorkingArea(); await InitializeAsync(); };
            DpiChanged += delegate(object sender, DpiChangedEventArgs e)
            {
                try
                {
                    if (WindowState == FormWindowState.Normal && e.SuggestedRectangle.Width > 0 && e.SuggestedRectangle.Height > 0)
                        Bounds = e.SuggestedRectangle;
                    FitToWorkingArea();
                }
                catch { }
            };
            FormClosing += OnFormClosing;
        }

        int ParseTestMs(string key)
        {
            if (opt == null || !opt.ContainsKey(key)) return 0;
            int parsed;
            if (int.TryParse(opt[key], NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed) && parsed > 0)
                return Math.Max(50, Math.Min(120000, parsed));
            return 0;
        }

        void ScheduleTestTimers()
        {
            if (testHooksScheduled) return;
            testHooksScheduled = true;
            if (testMinimizeMs > 0)
            {
                testMinimizeTimer = new System.Windows.Forms.Timer();
                testMinimizeTimer.Interval = testMinimizeMs;
                testMinimizeTimer.Tick += delegate
                {
                    try { if (testMinimizeTimer != null) { testMinimizeTimer.Stop(); testMinimizeTimer.Dispose(); testMinimizeTimer = null; } } catch { }
                    try
                    {
                        log.Info("WebView2 test minimize hook: minimizing window.");
                        WindowState = FormWindowState.Minimized;
                    }
                    catch { }
                };
                testMinimizeTimer.Start();
            }
            if (testRestoreMs > 0)
            {
                testRestoreTimer = new System.Windows.Forms.Timer();
                testRestoreTimer.Interval = Math.Max(testRestoreMs, testMinimizeMs + 50);
                testRestoreTimer.Tick += delegate
                {
                    try { if (testRestoreTimer != null) { testRestoreTimer.Stop(); testRestoreTimer.Dispose(); testRestoreTimer = null; } } catch { }
                    try
                    {
                        log.Info("WebView2 test minimize hook: restoring window.");
                        WindowState = FormWindowState.Normal;
                        Show();
                        Activate();
                        BringToFront();
                    }
                    catch { }
                };
                testRestoreTimer.Start();
            }
            if (testProcessFailedMs > 0)
            {
                testProcessFailedTimer = new System.Windows.Forms.Timer();
                testProcessFailedTimer.Interval = testProcessFailedMs;
                testProcessFailedTimer.Tick += delegate
                {
                    try { if (testProcessFailedTimer != null) { testProcessFailedTimer.Stop(); testProcessFailedTimer.Dispose(); testProcessFailedTimer = null; } } catch { }
                    CoreWebView2ProcessFailedKind kind = CoreWebView2ProcessFailedKind.BrowserProcessExited;
                    try { kind = (CoreWebView2ProcessFailedKind)Enum.Parse(typeof(CoreWebView2ProcessFailedKind), testProcessFailedKind, true); } catch { }
                    HandleProcessFailed(kind, "test-hook", true);
                };
                testProcessFailedTimer.Start();
            }
        }

        void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            HandleProcessFailed(e.ProcessFailedKind, "", false);
        }

        void HandleProcessFailed(CoreWebView2ProcessFailedKind kind, string reason, bool synthetic)
        {
            string msg = "WebView2 proces je prekinut (" + kind.ToString() + (string.IsNullOrEmpty(reason) ? "" : ", " + reason) + ").";
            if (synthetic) log.Warn("Test hook: " + msg);
            else log.Error(msg);
            var handler = ProcessFailed;
            if (handler != null)
            {
                try { handler(msg); } catch (Exception ex) { log.Warn("WebView2 ProcessFailed handler failed: " + ex.Message); }
            }
            if (kind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
            {
                try
                {
                    BeginInvoke(new Action(delegate
                    {
                        try { if (!IsDisposed && !closingByFailure) Close(); } catch { }
                    }));
                }
                catch { }
            }
            else
            {
                try
                {
                    BeginInvoke(new Action(delegate
                    {
                        try
                        {
                            if (!IsDisposed && webView != null && webView.CoreWebView2 != null)
                            {
                                log.Info("Reloading WebView2 page after process failure.");
                                webView.CoreWebView2.Reload();
                            }
                        }
                        catch (Exception ex) { log.Warn("WebView2 reload after process failure failed: " + ex.Message); }
                    }));
                }
                catch { }
            }
        }

        public async void OpenRestoreSection(string fallbackUrl)
        {
            try
            {
                if (IsDisposed) return;
                if (InvokeRequired)
                {
                    try { BeginInvoke(new Action<string>(OpenRestoreSection), fallbackUrl); } catch { }
                    return;
                }
                if (webView != null && webView.CoreWebView2 != null)
                {
                    const string script = "(function(){try{var a=window.EkspertizaBackupAgent;if(a&&typeof a.openRestore==='function'){a.openRestore();return 'opened';}return 'missing';}catch(e){return 'error:'+String(e&&e.message||e);}})()";
                    string res = null;
                    try { res = await webView.CoreWebView2.ExecuteScriptAsync(script); }
                    catch (Exception ex) { log.Warn("WebView2 restore section script failed: " + ex.Message); }
                    if (!string.IsNullOrEmpty(res) && res.IndexOf("opened", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        log.Info("WebView2 restore section opened without navigation.");
                        return;
                    }
                    log.Warn("WebView2 restore section agent unavailable; navigating to restore entry.");
                }
                if (!string.IsNullOrEmpty(fallbackUrl)) NavigateTo(fallbackUrl);
            }
            catch (Exception e) { log.Warn("WebView2 restore section request failed: " + e.Message); }
        }

        public void NavigateTo(string url)
        {
            try
            {
                if (IsDisposed || string.IsNullOrEmpty(url)) return;
                if (InvokeRequired)
                {
                    BeginInvoke(new Action<string>(NavigateTo), url);
                    return;
                }
                log.Info("WebView2 navigation requested: " + LogSanitizer.SafeUrl(url));
                if (webView != null && webView.CoreWebView2 != null)
                    webView.CoreWebView2.Navigate(url);
                else if (webView != null)
                    webView.Source = new Uri(url);
            }
            catch (Exception e) { log.Warn("WebView2 navigation failed: " + e.Message); }
        }

        void FitToWorkingArea()
        {
            try
            {
                Rectangle wa = Screen.FromControl(this).WorkingArea;
                if (wa.Width <= 0 || wa.Height <= 0) return;
                int minW = Math.Min(MinimumSize.Width, wa.Width);
                int minH = Math.Min(MinimumSize.Height, wa.Height);
                if (MinimumSize.Width > minW || MinimumSize.Height > minH)
                    MinimumSize = new Size(minW, minH);
                int w = Math.Max(minW, Math.Min(Width, wa.Width));
                int h = Math.Max(minH, Math.Min(Height, wa.Height));
                if (WindowState == FormWindowState.Normal)
                {
                    if (w != Width || h != Height) Size = new Size(w, h);
                    Location = new Point(wa.Left + Math.Max(0, (wa.Width - Width) / 2), wa.Top + Math.Max(0, (wa.Height - Height) / 2));
                }
            }
            catch { }
        }

        async System.Threading.Tasks.Task InitializeAsync()
        {
            if (initialized) return;
            initialized = true;
            try
            {
                log.Info("WebView2 initializing (runtime " + runtimeVersion + ", userDataFolder=" + userDataFolder + ")");
                Directory.CreateDirectory(userDataFolder);
                var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder, null);
                await webView.EnsureCoreWebView2Async(env);
                var core = webView.CoreWebView2;
                ConfigureSettings(core);
                core.NavigationStarting += OnNavigationStarting;
                core.NavigationCompleted += OnNavigationCompleted;
                core.ProcessFailed += OnProcessFailed;
                core.NewWindowRequested += OnNewWindowRequested;
                core.PermissionRequested += OnPermissionRequested;
                core.DownloadStarting += OnDownloadStarting;
                webView.CoreWebView2InitializationCompleted += delegate { };
                webView.ZoomFactor = 1.0;
                log.Info("WebView2 initialized; opening " + LogSanitizer.SafeUrl(startUrl));
                webView.Source = new Uri(startUrl);
            }
            catch (Exception e)
            {
                log.Error("WebView2 initialization failed: " + e.Message);
                FailStartup("WebView2 nije mogao da se pokrene: " + e.Message);
            }
        }

        void ConfigureSettings(CoreWebView2 core)
        {
            var s = core.Settings;
            s.AreDevToolsEnabled = false;
            s.AreDefaultContextMenusEnabled = false;
            s.AreDefaultScriptDialogsEnabled = true;
            s.IsWebMessageEnabled = false;
            s.AreHostObjectsAllowed = false;
            s.AreBrowserAcceleratorKeysEnabled = false;
            s.IsZoomControlEnabled = false;
            s.IsStatusBarEnabled = false;
            s.IsBuiltInErrorPageEnabled = false;
            s.IsGeneralAutofillEnabled = false;
            s.IsPasswordAutosaveEnabled = false;
            s.IsPinchZoomEnabled = false;
            s.IsSwipeNavigationEnabled = false;
        }

        bool IsLocalAppUri(string uriText)
        {
            Uri u;
            if (!Uri.TryCreate(uriText, UriKind.Absolute, out u)) return false;
            return string.Equals(u.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
                && string.Equals(u.Host, "127.0.0.1", StringComparison.OrdinalIgnoreCase)
                && u.Port == port;
        }

        bool IsExternalUri(string uriText)
        {
            Uri u;
            if (!Uri.TryCreate(uriText, UriKind.Absolute, out u)) return false;
            return string.Equals(u.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
                || string.Equals(u.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
                || string.Equals(u.Scheme, Uri.UriSchemeMailto, StringComparison.OrdinalIgnoreCase);
        }

        void OpenExternal(string uriText)
        {
            try
            {
                string externalProbe = opt.ContainsKey("webview2-external-probe") ? opt["webview2-external-probe"] : null;
                if (!string.IsNullOrEmpty(externalProbe))
                {
                    File.AppendAllText(Path.GetFullPath(externalProbe), LogSanitizer.SafeUrl(uriText) + Environment.NewLine, Encoding.UTF8);
                    log.Info("External URI recorded by test option: " + LogSanitizer.SafeUrl(uriText));
                    return;
                }
                log.Info("Opening external URI in default browser: " + LogSanitizer.SafeUrl(uriText));
                Process.Start(new ProcessStartInfo(uriText) { UseShellExecute = true });
            }
            catch (Exception e) { log.Warn("Could not open external URI: " + e.Message); }
        }

        void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (IsLocalAppUri(e.Uri)) return;
            if (IsExternalUri(e.Uri)) OpenExternal(e.Uri);
            else log.Warn("Blocked WebView2 navigation: " + LogSanitizer.SafeUrl(e.Uri));
            e.Cancel = true;
        }

        void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            if (IsLocalAppUri(e.Uri))
            {
                try { webView.CoreWebView2.Navigate(e.Uri); } catch { }
                return;
            }
            if (IsExternalUri(e.Uri)) OpenExternal(e.Uri);
            else log.Warn("Blocked WebView2 popup: " + LogSanitizer.SafeUrl(e.Uri));
        }

        void OnPermissionRequested(object sender, CoreWebView2PermissionRequestedEventArgs e)
        {
            e.State = CoreWebView2PermissionState.Deny;
        }

        void OnDownloadStarting(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            string dir = opt.ContainsKey("webview2-download-dir") ? opt["webview2-download-dir"] : null;
            if (string.IsNullOrEmpty(dir)) return;
            try
            {
                dir = Path.GetFullPath(dir);
                Directory.CreateDirectory(dir);
                string name = Path.GetFileName(e.ResultFilePath);
                if (string.IsNullOrEmpty(name)) name = "download.bin";
                log.Info("WebView2 test download: " + name);
                e.ResultFilePath = Path.Combine(dir, name);
            }
            catch (Exception ex) { log.Warn("WebView2 test download directory could not be applied: " + ex.Message); }
        }

        async void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!e.IsSuccess)
            {
                if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                string msg = "Aplikacija nije mogla da se učita (WebView2: " + e.WebErrorStatus + ").";
                log.Error(msg);
                if (!closingByFailure) FailStartup(msg);
                return;
            }
            try
            {
                string current = webView.CoreWebView2.Source;
                string safeCurrent = LogSanitizer.SafeUrl(current);
                log.Info("WebView2 navigation completed: " + safeCurrent);
                ScheduleTestTimers();
                if (testCloseMs > 0 && testCloseTimer == null)
                {
                    testCloseTimer = new System.Windows.Forms.Timer();
                    testCloseTimer.Interval = testCloseMs;
                    testCloseTimer.Tick += delegate
                    {
                        try { if (testCloseTimer != null) { testCloseTimer.Stop(); testCloseTimer.Dispose(); testCloseTimer = null; } } catch { }
                        try { Close(); } catch { }
                    };
                    testCloseTimer.Start();
                }
                string probe = opt.ContainsKey("webview2-probe") ? opt["webview2-probe"] : null;
                if (!string.IsNullOrEmpty(probe))
                {
                    var o = new Dictionary<string, object>();
                    o["ok"] = true;
                    o["url"] = safeCurrent;
                    o["windowTitle"] = Text;
                    o["windowHasIcon"] = Icon != null;
                    o["title"] = webView.CoreWebView2.DocumentTitle ?? "";
                    o["runtimeVersion"] = runtimeVersion;
                    o["userDataFolder"] = userDataFolder;
                    FileUtil.WriteAllTextAtomic(Path.GetFullPath(probe), MiniJson.Stringify(o) + Environment.NewLine);
                }
                if (!scriptExecuted && opt.ContainsKey("webview2-test-script"))
                {
                    string scriptPath = opt["webview2-test-script"];
                    if (!File.Exists(scriptPath)) throw new Exception("WebView2 test script not found: " + scriptPath);
                    scriptExecuted = true;
                    string script = File.ReadAllText(scriptPath, Encoding.UTF8);
                    await webView.CoreWebView2.ExecuteScriptAsync(script);
                    if (opt.ContainsKey("webview2-test-result"))
                    {
                        // Test scripts run asynchronously and publish their final value on window.__EKS_TEST_RESULT.
                        DateTime deadline = DateTime.UtcNow.AddMilliseconds(90000);
                        while (!IsDisposed && DateTime.UtcNow < deadline)
                        {
                            string r = await webView.CoreWebView2.ExecuteScriptAsync("window.__EKS_TEST_RESULT === undefined ? null : window.__EKS_TEST_RESULT");
                            if (!string.IsNullOrEmpty(r) && r != "null")
                            {
                                FileUtil.WriteAllTextAtomic(Path.GetFullPath(opt["webview2-test-result"]), r + Environment.NewLine);
                                break;
                            }
                            await System.Threading.Tasks.Task.Delay(25);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                log.Error("WebView2 post-navigation step failed: " + ex.Message);
            }
        }

        void FailStartup(string message)
        {
            if (closingByFailure) return;
            closingByFailure = true;
            if (onStartupFailure != null) onStartupFailure(message);
            try { Close(); } catch { }
        }

        void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (testCloseTimer != null) { try { testCloseTimer.Stop(); testCloseTimer.Dispose(); } catch { } testCloseTimer = null; }
            if (testMinimizeTimer != null) { try { testMinimizeTimer.Stop(); testMinimizeTimer.Dispose(); } catch { } testMinimizeTimer = null; }
            if (testRestoreTimer != null) { try { testRestoreTimer.Stop(); testRestoreTimer.Dispose(); } catch { } testRestoreTimer = null; }
            if (testProcessFailedTimer != null) { try { testProcessFailedTimer.Stop(); testProcessFailedTimer.Dispose(); } catch { } testProcessFailedTimer = null; }
            try
            {
                if (webView != null)
                {
                    if (webView.CoreWebView2 != null)
                    {
                        try { webView.CoreWebView2.Stop(); } catch { }
                    }
                    try { webView.Dispose(); } catch { }
                }
            }
            catch { }
            if (windowIcon != null) { try { windowIcon.Dispose(); } catch { } windowIcon = null; }
        }
    }
}
