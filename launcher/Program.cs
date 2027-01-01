using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace EkspertizaLauncher
{
    internal static class Program
    {
        static string MutexName = "Local\\EkspertizaLauncher.Phase3";
        static Mutex heldMutex;

        [STAThread]
        static int Main(string[] args)
        {
            LauncherInfo.InitTls();
            var opt = ParseArgs(args);
            if (opt.ContainsKey("instance-id"))
            {
                string sid = "";
                foreach (char ch in (opt["instance-id"] ?? "")) { if (char.IsLetterOrDigit(ch) || ch == '-' || ch == '_') sid += ch; if (sid.Length >= 48) break; }
                if (sid.Length > 0) MutexName = MutexName + "-" + sid;
            }
            if (opt.ContainsKey("help") || opt.ContainsKey("h") || opt.ContainsKey("?"))
            {
                string help = UsageText();
                if (opt.ContainsKey("result")) TryWriteResult(opt["result"], Ok("help", help));
                Console.WriteLine(help);
                return 0;
            }
            string exePath = ResolveExecutablePath();
            string exeDir = Path.GetDirectoryName(exePath).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string configPath = opt.ContainsKey("config") ? Path.GetFullPath(opt["config"]) : Path.Combine(exeDir, "launcher.config.json");
            if (!File.Exists(configPath) && opt.ContainsKey("config"))
            {
                return Finish(opt, Error("config-error", "Konfiguracija nije pronađena: " + configPath), 1);
            }
            if (!File.Exists(configPath)) configPath = null;
            var cfg = LauncherConfig.Load(configPath);
            if (opt.ContainsKey("port"))
            {
                int p;
                if (int.TryParse(opt["port"], NumberStyles.Integer, CultureInfo.InvariantCulture, out p) && p > 0 && p <= 65535) cfg.Port = p;
                else return Finish(opt, Error("config-error", "Neispravan --port."), 1);
            }
            if (opt.ContainsKey("manifest-url")) cfg.UpdateManifestUrl = opt["manifest-url"].Trim();
            if (opt.ContainsKey("public-key")) cfg.TrustedPublicKeyPath = Path.GetFullPath(opt["public-key"]);
            if (opt.ContainsKey("check-hours"))
            {
                double h;
                if (double.TryParse(opt["check-hours"], NumberStyles.Float, CultureInfo.InvariantCulture, out h) && h > 0) cfg.CheckIntervalHours = h;
            }
            if (opt.ContainsKey("reserve-bytes"))
            {
                long r;
                if (long.TryParse(opt["reserve-bytes"], NumberStyles.Integer, CultureInfo.InvariantCulture, out r) && r >= 0) cfg.MinFreeSpaceReserveBytes = r;
            }
            if (opt.ContainsKey("auto-download")) cfg.AutoDownloadUpdates = !opt["auto-download"].Equals("false", StringComparison.OrdinalIgnoreCase);
            if (opt.ContainsKey("no-auto-open")) cfg.AutoOpenBrowser = false;
            if (opt.ContainsKey("migration-root"))
            {
                foreach (string part in (opt["migration-root"] ?? "").Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries))
                {
                    string p = part.Trim();
                    if (p.Length > 0) cfg.MigrationRoots.Add(p);
                }
            }
            if (!string.IsNullOrEmpty(cfg.ConfigError)) { /* server/GUI may still run; update modes will report */ }

            string appRoot = ResolveAppRoot(exeDir, opt);
            string stateDir = ResolveStateDir(exeDir, cfg, opt, configPath);
            var log = new Logger(stateDir);
            bool serve = opt.ContainsKey("serve");
            bool check = opt.ContainsKey("check-update");
            bool install = opt.ContainsKey("install-update");
            bool rollback = opt.ContainsKey("rollback");
            bool status = opt.ContainsKey("status");
            bool layoutProbe = opt.ContainsKey("backup-layout-probe");
            bool migrationProbe = opt.ContainsKey("migration-probe");
            bool gui = !serve && !check && !install && !rollback && !status && !layoutProbe && !migrationProbe;
            string mode = gui ? "gui" : serve ? "serve" : check ? "check-update" : install ? "install-update" : rollback ? "rollback" : layoutProbe ? "backup-layout-probe" : migrationProbe ? "migration-probe" : "status";
            log.Info("Launcher " + LauncherInfo.LauncherVersion + " start mode=" + mode + " appRoot=" + appRoot + " state=" + stateDir + " port=" + cfg.Port + " config=" + (configPath ?? "(none)"));
            if (cfg.LegacyAutoOpenBrowserIgnored)
                log.Warn("AutoOpenBrowser=true in configuration is ignored; launcher never opens a browser automatically.");
            if (!opt.ContainsKey("no-desktop-shortcut"))
            {
                string desktopOverride = opt.ContainsKey("desktop-dir") ? opt["desktop-dir"] : null;
                int shortcutDelayMs = 0;
                if (opt.ContainsKey("shortcut-test-delay-ms"))
                    int.TryParse(opt["shortcut-test-delay-ms"], NumberStyles.Integer, CultureInfo.InvariantCulture, out shortcutDelayMs);
                if (shortcutDelayMs < 0) shortcutDelayMs = 0;
                if (gui)
                {
                    // Never block window creation on COM shortcut creation (OneDrive/AV-redirected Desktop can be slow).
                    var shortcutThread = new Thread(delegate()
                    {
                        try { DesktopShortcut.EnsureCreated(exePath, exeDir, desktopOverride, log, shortcutDelayMs); }
                        catch (Exception e) { try { log.Warn("Desktop shortcut thread failed: " + e.Message); } catch { } }
                    });
                    shortcutThread.IsBackground = true;
                    shortcutThread.Name = "EkspertizaDesktopShortcut";
                    try { shortcutThread.SetApartmentState(ApartmentState.STA); } catch { }
                    shortcutThread.Start();
                }
                else
                {
                    DesktopShortcut.EnsureCreated(exePath, exeDir, desktopOverride, log, shortcutDelayMs);
                }
            }

            try
            {
                if (layoutProbe) return RunBackupLayoutProbe(opt);
                if (migrationProbe) return RunMigrationProbe(opt, cfg);
                if (gui)
                {
                    return RunGuiMode(appRoot, exeDir, stateDir, cfg, opt, log);
                }
                if (serve)
                {
                    bool created;
                    heldMutex = new Mutex(true, MutexName, out created);
                    if (!created)
                    {
                        heldMutex.Dispose(); heldMutex = null;
                        var dup = Error("already-running", "Ekspertiza launcher je već pokrenut.");
                        dup["url"] = "http://127.0.0.1:" + cfg.Port + "/";
                        dup["port"] = (long)cfg.Port;
                        dup["installedVersion"] = InstalledVersionString(appRoot);
                        return Finish(opt, dup, 3);
                    }
                    return RunServeMode(appRoot, stateDir, cfg, opt, log, mode);
                }
                if (check)
                {
                    var service = new UpdateService(cfg, appRoot, stateDir, log);
                    bool download = opt.ContainsKey("download");
                    bool allowDowngrade = opt.ContainsKey("allow-downgrade") || opt.ContainsKey("allow-rollback");
                    var r = service.CheckForUpdates(download, allowDowngrade, ProgressLogger(log));
                    var res = CheckResultToJson(mode, r, appRoot, stateDir);
                    return Finish(opt, res, 0);
                }
                if (install)
                {
                    if (!AcquireMutex()) return Finish(opt, Error("launcher-running", "Launcher je već pokrenut. Zatvorite ga pre instalacije ažuriranja."), 1);
                    var service = new UpdateService(cfg, appRoot, stateDir, log);
                    bool allowDowngrade = opt.ContainsKey("allow-downgrade") || opt.ContainsKey("allow-rollback");
                    string simulateFailure = opt.ContainsKey("simulate-failure") ? opt["simulate-failure"] : null;
                    string simulateCrash = opt.ContainsKey("simulate-crash") ? opt["simulate-crash"] : null;
                    Func<bool> health = delegate { return CliHealthCheck(appRoot, cfg.Port); };
                    var outcome = service.InstallLatest(allowDowngrade, ProgressLogger(log), health, simulateFailure, simulateCrash);
                    var res = Ok("updated", "Ažuriranje je instalirano: " + outcome.FromVersion + " -> " + outcome.ToVersion + ".");
                    res["installed"] = true;
                    res["fromVersion"] = outcome.FromVersion;
                    res["toVersion"] = outcome.ToVersion;
                    res["installedVersion"] = InstalledVersionString(appRoot);
                    res["backupDir"] = outcome.BackupDir ?? "";
                    return Finish(opt, res, 0);
                }
                if (rollback)
                {
                    if (!AcquireMutex()) return Finish(opt, Error("launcher-running", "Launcher je već pokrenut. Zatvorite ga pre rollback-a."), 1);
                    var service = new UpdateService(cfg, appRoot, stateDir, log);
                    var outcome = service.RollbackLatest(ProgressLogger(log));
                    var res = Ok("rolled-back", "Vraćena je prethodna verzija: " + outcome.FromVersion + " -> " + outcome.ToVersion + ".");
                    res["rolledBack"] = true;
                    res["fromVersion"] = outcome.FromVersion;
                    res["toVersion"] = outcome.ToVersion;
                    res["installedVersion"] = InstalledVersionString(appRoot);
                    res["backupDir"] = outcome.BackupDir ?? "";
                    return Finish(opt, res, 0);
                }
                // status
                var st = new UpdateService(cfg, appRoot, stateDir, log);
                bool running = IsMutexHeld();
                bool recovered = false;
                if (!running) recovered = st.RecoverInterruptedInstall();
                var res2 = Ok("status", "Status launcher-a.");
                res2["installedVersion"] = InstalledVersionString(appRoot);
                res2["url"] = "http://127.0.0.1:" + cfg.Port + "/";
                res2["port"] = (long)cfg.Port;
                res2["appRoot"] = appRoot;
                res2["stateDir"] = stateDir;
                res2["launcherRunning"] = running;
                res2["recovered"] = recovered;
                res2["configError"] = cfg.ConfigError ?? "";
                string existingBody; string existingErr;
                res2["portInUse"] = !st.IsPortFree(cfg.Port);
                res2["appResponding"] = HttpUtil.ProbeSuccess("http://127.0.0.1:" + cfg.Port + "/index.html", 1200, out existingBody, out existingErr);
                return Finish(opt, res2, 0);
            }
            catch (LauncherException e)
            {
                log.Error("[" + e.Code + "] " + e.Message);
                var res = Error(e.Code, e.Message);
                res["appRoot"] = appRoot;
                res["stateDir"] = stateDir;
                res["installedVersion"] = InstalledVersionString(appRoot);
                return Finish(opt, res, 1);
            }
            catch (Exception e)
            {
                log.Error("Neočekivana greška: " + e);
                var res = Error("unexpected-error", e.Message);
                res["appRoot"] = appRoot;
                res["stateDir"] = stateDir;
                return Finish(opt, res, 1);
            }
            finally
            {
                if (heldMutex != null)
                {
                    try { heldMutex.ReleaseMutex(); } catch { }
                    try { heldMutex.Dispose(); } catch { }
                    heldMutex = null;
                }
            }
        }

        static Action<string> ProgressLogger(Logger log)
        {
            return delegate(string m) { log.Info("Progress: " + m); };
        }

        static bool AcquireMutex()
        {
            bool created;
            heldMutex = new Mutex(true, MutexName, out created);
            if (!created) { heldMutex.Dispose(); heldMutex = null; return false; }
            return true;
        }
        static bool IsMutexHeld()
        {
            Mutex m = null;
            try { m = Mutex.OpenExisting(MutexName); }
            catch (WaitHandleCannotBeOpenedException) { return false; }
            catch (UnauthorizedAccessException) { return true; }
            catch { return false; }
            finally { if (m != null) m.Dispose(); }
            return true;
        }

        static string ResolveExecutablePath()
        {
            string path = TryExistingFullPath(delegate { return Process.GetCurrentProcess().MainModule.FileName; });
            if (path == null) path = TryExistingFullPath(delegate { return Application.ExecutablePath; });
            if (path == null)
            {
                try
                {
                    Assembly entry = Assembly.GetEntryAssembly();
                    if (entry != null) path = TryExistingFullPath(delegate { return entry.Location; });
                }
                catch { }
            }
            if (path == null)
            {
                // Last resort derived from the running AppDomain (never a hardcoded installation path/filename).
                try
                {
                    string name = AppDomain.CurrentDomain.FriendlyName;
                    if (!string.IsNullOrEmpty(name))
                    {
                        if (!name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) name += ".exe";
                        path = TryExistingFullPath(delegate { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, name); });
                    }
                }
                catch { }
            }
            if (path != null) return path;
            try
            {
                string name = AppDomain.CurrentDomain.FriendlyName;
                if (string.IsNullOrEmpty(name)) name = Process.GetCurrentProcess().ProcessName;
                if (string.IsNullOrEmpty(name)) name = "launcher";
                if (!name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) name += ".exe";
                return Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, name));
            }
            catch
            {
                return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, Process.GetCurrentProcess().ProcessName + ".exe");
            }
        }

        static string TryExistingFullPath(Func<string> getter)
        {
            try
            {
                string raw = getter();
                if (string.IsNullOrEmpty(raw)) return null;
                string full = Path.GetFullPath(raw);
                return File.Exists(full) ? full : null;
            }
            catch { return null; }
        }

        static string ResolveAppRoot(string exeDir, Dictionary<string, string> opt)
        {
            string root;
            if (opt.ContainsKey("root")) root = opt["root"];
            else
            {
                string packaged = Path.Combine(exeDir, "app");
                if (Directory.Exists(packaged) && File.Exists(Path.Combine(packaged, "index.html"))) root = packaged;
                else if (File.Exists(Path.Combine(exeDir, "index.html"))) root = exeDir;
                else root = packaged;
            }
            return Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        }

        static string ResolveStateDir(string exeDir, LauncherConfig cfg, Dictionary<string, string> opt, string configPath)
        {
            string dir;
            if (opt.ContainsKey("state")) dir = opt["state"];
            else if (!string.IsNullOrEmpty(cfg.StateDir))
            {
                dir = cfg.StateDir;
                if (!Path.IsPathRooted(dir)) dir = Path.Combine(configPath != null ? Path.GetDirectoryName(configPath) : exeDir, dir);
            }
            else dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "EkspertizaLauncher");
            return Path.GetFullPath(dir);
        }

        static string InstalledVersionString(string appRoot)
        {
            var vi = AppVersionInfo.ReadFromFile(appRoot);
            return vi.Found ? vi.Version : "0.0.0";
        }

        static Dictionary<string, string> ParseArgs(string[] args)
        {
            var o = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i] ?? "";
                if (!a.StartsWith("--")) continue;
                string k = a.Substring(2);
                string val = "true";
                int eq = k.IndexOf('=');
                if (eq >= 0) { val = k.Substring(eq + 1); k = k.Substring(0, eq); }
                else if (i + 1 < args.Length && !args[i + 1].StartsWith("--")) { val = args[++i]; }
                o[k.ToLowerInvariant()] = val;
            }
            return o;
        }

        static Dictionary<string, object> Ok(string code, string message)
        {
            return new Dictionary<string, object> {
                { "ok", true }, { "code", code }, { "message", message }, { "launcherVersion", LauncherInfo.LauncherVersion }, { "timestampUtc", DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture) }
            };
        }
        static Dictionary<string, object> Error(string code, string message)
        {
            var o = Ok(code, message); o["ok"] = false; return o;
        }

        static Dictionary<string, object> CheckResultToJson(string mode, UpdateCheckResult r, string appRoot, string stateDir)
        {
            string code = r.UpdateAvailable ? "update-available" : r.UpToDate ? "up-to-date" : "older-release";
            if (r.Staged != null) code = "update-staged";
            var res = Ok(code, r.Message);
            res["installedVersion"] = r.Installed.Found ? r.Installed.Version : "0.0.0";
            res["installedVersionFound"] = r.Installed.Found;
            res["availableVersion"] = r.Manifest.Version;
            res["availableReleaseId"] = r.Manifest.ReleaseId;
            res["availableReleaseDate"] = r.Manifest.ReleaseDate;
            res["availableNotes"] = r.Manifest.Notes;
            res["updateAvailable"] = r.UpdateAvailable;
            res["upToDate"] = r.UpToDate;
            res["older"] = r.Older;
            res["canInstall"] = r.CanInstall;
            res["staged"] = r.Staged != null;
            res["packageSha256"] = r.Manifest.PackageSha256;
            res["packageSize"] = r.Manifest.PackageSize;
            res["appRoot"] = appRoot;
            res["stateDir"] = stateDir;
            res["mode"] = mode;
            return res;
        }

        static int RunBackupLayoutProbe(Dictionary<string, string> opt)
        {
            var res = Ok("backup-layout", "Backup settings dialog geometry probe.");
            var list = new List<object>();
            string spec = opt.ContainsKey("backup-layout-probe") ? opt["backup-layout-probe"] : "";
            foreach (string raw in spec.Split(new char[] { ',' }, StringSplitOptions.RemoveEmptyEntries))
            {
                string s = raw.Trim();
                int w = 1366, h = 728, dpi = 96;
                string[] at = s.Split('@');
                string[] dims = at[0].Split('x');
                int.TryParse(dims.Length > 0 ? dims[0] : "", out w);
                int.TryParse(dims.Length > 1 ? dims[1] : "", out h);
                if (at.Length > 1) int.TryParse(at[1], out dpi);
                if (w <= 0) w = 1366; if (h <= 0) h = 728; if (dpi <= 0) dpi = 96;
                list.Add(BackupDialogLayout.Compute(w, h, dpi, -1, -1).ToJson());
            }
            res["layouts"] = list;
            return Finish(opt, res, 0);
        }

        static int RunMigrationProbe(Dictionary<string, string> opt, LauncherConfig cfg)
        {
            var res = Ok("migration-probe", "Legacy browser profile detection probe.");
            int port = cfg.Port;
            if (opt.ContainsKey("migration-probe-port")) int.TryParse(opt["migration-probe-port"], out port);
            var roots = new List<string>(cfg.MigrationRoots);
            string spec = opt.ContainsKey("migration-probe") ? opt["migration-probe"] : "";
            if (!string.Equals(spec, "true", StringComparison.OrdinalIgnoreCase))
                foreach (string part in spec.Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries)) roots.Add(part.Trim());
            int checkedRoots;
            var hits = MigrationService.FindLegacyOriginsInRoots(roots, port, out checkedRoots);
            res["port"] = (long)port;
            res["rootsChecked"] = (long)checkedRoots;
            res["matchCount"] = (long)hits.Count;
            res["matches"] = hits;
            return Finish(opt, res, 0);
        }

        static int Finish(Dictionary<string, string> opt, Dictionary<string, object> result, int exitCode)
        {
            if (opt.ContainsKey("result")) TryWriteResult(opt["result"], result);
            try { Console.WriteLine(MiniJson.Stringify(result)); } catch { }
            return exitCode;
        }
        static void TryWriteResult(string path, Dictionary<string, object> result)
        {
            try { FileUtil.WriteAllTextAtomic(Path.GetFullPath(path), MiniJson.Stringify(result) + Environment.NewLine); } catch { }
        }

        internal static bool ProbeExistingApp(int port)
        {
            string body, err;
            if (!HttpUtil.ProbeSuccess("http://127.0.0.1:" + port + "/index.html", 1500, out body, out err)) return false;
            return body != null && (body.IndexOf("BATTERY SERVIS", StringComparison.OrdinalIgnoreCase) >= 0 || body.IndexOf("js/app.js", StringComparison.OrdinalIgnoreCase) >= 0);
        }

        static bool CliHealthCheck(string appRoot, int port)
        {
            var srv = new HttpStaticServer(appRoot, port);
            try
            {
                srv.Start();
                string body, err;
                if (!HttpUtil.ProbeSuccess("http://127.0.0.1:" + port + "/index.html", 3000, out body, out err)) return false;
                if (body == null || body.IndexOf("<title>BATTERY SERVIS</title>", StringComparison.OrdinalIgnoreCase) < 0) return false;
                string vbody, verr;
                if (!HttpUtil.ProbeSuccess("http://127.0.0.1:" + port + "/version.json", 3000, out vbody, out verr)) return false;
                var vi = AppVersionInfo.ReadFromFile(appRoot);
                if (!vi.Found) return false;
                return vbody != null && vbody.IndexOf(vi.Version, StringComparison.Ordinal) >= 0;
            }
            catch { return false; }
            finally { try { srv.Stop(); } catch { } }
        }

        static int RunServeMode(string appRoot, string stateDir, LauncherConfig cfg, Dictionary<string, string> opt, Logger log, string mode)
        {
            var service = new UpdateService(cfg, appRoot, stateDir, log);
            service.RecoverInterruptedInstall();
            if (!Directory.Exists(appRoot) || !File.Exists(Path.Combine(appRoot, "index.html")))
                throw new LauncherException("app-not-found", "Aplikacija (index.html) nije pronađena u folderu: " + appRoot);
            var vi = AppVersionInfo.ReadFromFile(appRoot);
            var server = new HttpStaticServer(appRoot, cfg.Port);
            var migrationServe = new MigrationService(stateDir, cfg.Port, log, opt.ContainsKey("migration-token") ? opt["migration-token"] : null, cfg.MigrationRoots);
            var cameraServe = new CameraIntegrationService(stateDir, cfg.Port, cfg, opt, log);
            var backupServe = new BackupService(stateDir, cfg, opt, log);
            ArchiveService archiveServe = null;
            if (cfg.ArchiveV54 || opt.ContainsKey("archive-v54") || opt.ContainsKey("archive-dir"))
            {
                archiveServe = new ArchiveService(stateDir, cfg, opt, log, backupServe);
                backupServe.AttachArchive(archiveServe);
            }
            server.ApiHandler = archiveServe == null
                ? new CompositeLocalHttpHandler(migrationServe, cameraServe, backupServe)
                : new CompositeLocalHttpHandler(migrationServe, cameraServe, backupServe, archiveServe);
            try { server.Start(); }
            catch (LauncherException e)
            {
                if (e.Code == "port-in-use" && ProbeExistingApp(cfg.Port))
                {
                    var ex = Ok("existing-app-server", "Aplikacija već radi na portu " + cfg.Port + " preko postojećeg lokalnog servera (npr. x.bat). Launcher nije pokrenuo drugi server. Backup API nije dostupan u ovom režimu; pokrenite Ekspertizu preko launcher-a za automatski backup.");
                    ex["url"] = "http://127.0.0.1:" + cfg.Port + "/"; ex["port"] = (long)cfg.Port;
                    ex["installedVersion"] = vi.Found ? vi.Version : "0.0.0"; ex["mode"] = mode;
                    ex["backupAvailable"] = false; ex["externalServerMode"] = true;
                    return Finish(opt, ex, 0);
                }
                throw;
            }
            try
            {
                var ready = Ok("listening", "Lokalni server radi na http://127.0.0.1:" + cfg.Port + "/");
                ready["mode"] = mode;
                ready["url"] = "http://127.0.0.1:" + cfg.Port + "/";
                ready["port"] = (long)cfg.Port;
                ready["pid"] = (long)Process.GetCurrentProcess().Id;
                ready["installedVersion"] = vi.Found ? vi.Version : "0.0.0";
                ready["appRoot"] = appRoot;
                ready["stateDir"] = stateDir;
                if (opt.ContainsKey("result")) TryWriteResult(opt["result"], ready);
                try { Console.WriteLine(MiniJson.Stringify(ready)); } catch { }
                log.Info("Static server listening on http://127.0.0.1:" + cfg.Port + "/ (root " + appRoot + ")");
                new ManualResetEvent(false).WaitOne();
                return 0;
            }
            finally { server.Stop(); }
        }

        static int RunGuiMode(string appRoot, string exeDir, string stateDir, LauncherConfig cfg, Dictionary<string, string> opt, Logger log)
        {
            bool created;
            heldMutex = new Mutex(true, MutexName, out created);
            if (!created)
            {
                heldMutex.Dispose(); heldMutex = null;
                if (LauncherIpc.TrySend(stateDir, "open-app", 1800))
                {
                    log.Info("Launcher already running; activation sent to existing instance to open/activate the WebView2 application only.");
                    return 0;
                }
                string url = "http://127.0.0.1:" + cfg.Port + "/";
                log.Warn("Launcher already running but IPC activation was unavailable; showing existing-instance notice.");
                MessageBox.Show("Ekspertiza launcher je već pokrenut.\nAplikacija radi na:\n" + url + "\n\nOtvorite je iz launcher prozora dugmetom \"Otvori aplikaciju\" ili ručno u pregledaču.", "Ekspertiza", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }
            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                var form = new LauncherForm(appRoot, exeDir, stateDir, cfg, opt, log);
                Application.Run(form);
                return 0;
            }
            finally
            {
                if (heldMutex != null)
                {
                    try { heldMutex.ReleaseMutex(); } catch { }
                    try { heldMutex.Dispose(); } catch { }
                    heldMutex = null;
                }
            }
        }

        static string UsageText()
        {
            return "EkspertizaLauncher " + LauncherInfo.LauncherVersion + "\n" +
                "GUI (bez argumenata): proverava i po potrebi instalira ažuriranje pre pokretanja, pokreće server na 127.0.0.1:8080 i prikazuje Ekspertizu u WebView2 prozoru.\n" +
                "Opcije: --root <app folder> --state <folder> --config <json> --port <n> --manifest-url <url> --public-key <xml> --result <json>\n" +
                "--desktop-dir <folder> / --no-desktop-shortcut / --browser-probe <file> / --shortcut-test-delay-ms <n> : testni hook-ovi\n" +
                "--webview2-probe <file> / --webview2-test-script <file> / --webview2-test-result <file> / --migration-token <token> : testni hook-ovi\n" +
                "--camera-token <token> / --bridge-url <http://127.0.0.1:8444> / --bridge-data-dir <folder> / --bridge-token <token> : camera API konfiguracija/test hookovi\n" +
                "--backup-token <token> / --backup-dir <folder> / --backup-keep <n> / --no-auto-backup / --backup-no-photos / --backup-no-rotate : backup API/test hookovi\n" +
                "--archive-v54 / --archive-dir <folder> / --archive-tick-ms <n> : v5.4 .ekpz arhivski API/test hookovi (ili config ArchiveV54=true)\n" +
                "--backup-layout-probe <WxH@dpi,...> : ispis geometrije BackupSettingsDialog za zadate radne povrsine i DPI\n" +
                "--migration-probe <root1;root2...> [--migration-probe-port <n>] : ispis detekcije legacy IndexedDB origin-a u zadatim synthetic root folderima\n" +
                "--migration-root <folder[;folder...]> : dodatni Chromium user-data folderi za auto-detekciju migracije\n" +
                "--instance-id <id> : testni hook za odvojen single-instance mutex\n" +
                "--backup-tick-ms <n> / --backup-session-stale-ms <n> / --backup-timeout-seconds <n> / --backup-upload-timeout-seconds <n> / --backup-validation-delay-ms <n> / --backup-finalize-delay-ms <n> / --backup-list-delay-ms <n> : backup dijagnosticki/test hookovi\n" +
                "--test-restore-on-ready / --no-auto-tray / --no-tray : launcher test/ponasanje hookovi (tray i restore)\n" +
                "--launcher-theme light|dark / --launcher-screenshot <png> / --test-open-folder-on-ready / --test-manual-backup-on-ready : launcher GUI prihvatni test hookovi\n" +
                "--webview2-test-minimize-ms <n> / --webview2-test-restore-ms <n> : testni hook za minimizirani WebView2\n" +
                "--webview2-test-process-failed-ms <n> / --webview2-test-process-failed-kind <kind> : testni hook za ProcessFailed\n" +
                "--external-browser : pokreni aplikaciju u podrazumevanom pregledaču umesto WebView2 prozora\n" +
                "--no-startup-update : preskoči proveru ažuriranja pre pokretanja (testno/dijagnostički)\n" +
                "--serve            : samo lokalni server (za testove/headless), bez GUI\n" +
                "--check-update     : proveri ažuriranja (dodaj --download za preuzimanje i verifikaciju)\n" +
                "--install-update   : preuzmi, verifikuj i instaliraj ažuriranje uz rollback\n" +
                "--rollback         : vrati prethodnu verziju iz backup-a\n" +
                "--status           : status instalacije/servera (i oporavak prekinute instalacije)\n" +
                "--allow-downgrade  : eksplicitno dozvoli instalaciju starije verzije\n" +
                "--simulate-failure <phase> / --simulate-crash <phase> : testni prekidači za proveru rollback-a i oporavka\n";
        }
    }
}
