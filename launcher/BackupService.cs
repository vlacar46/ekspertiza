using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace EkspertizaLauncher
{
    internal class BackupSettings
    {
        public bool Enabled = true;
        public string Directory = "";
        public int Keep = 30;
        public bool IncludePhotos = true;
        public bool AutoRotate = true;

        public BackupSettings Clone()
        {
            return new BackupSettings
            {
                Enabled = Enabled,
                Directory = Directory,
                Keep = Keep,
                IncludePhotos = IncludePhotos,
                AutoRotate = AutoRotate
            };
        }
    }

    internal class BackupFileEntry
    {
        public string FileName = "";
        public string FilePath = "";
        public string Kind = "";
        public long Size = 0;
        public DateTime ModifiedLocal = DateTime.MinValue;
        public string ModifiedText = "";
    }

    internal class BackupRunResult
    {
        public bool Ok = false;
        public bool Skipped = false;
        public bool Busy = false;
        public string Code = "";
        public string Message = "";
        public string Id = "";
        public string Kind = "";
        public string Trigger = "";
        public string FileName = "";
        public string FilePath = "";
        public long Size = 0;
        public string Sha256 = "";
        public string CreatedAtUtc = "";
        public int KvEntries = 0;
        public int PhotoRecords = 0;
        public int PhotoCount = 0;
        public bool PhotosIncluded = true;

        public Dictionary<string, object> ToDictionary()
        {
            var o = new Dictionary<string, object>();
            o["ok"] = Ok;
            o["skipped"] = Skipped;
            o["busy"] = Busy;
            o["code"] = Code ?? "";
            o["message"] = Message ?? "";
            o["id"] = Id ?? "";
            o["kind"] = Kind ?? "";
            o["trigger"] = Trigger ?? "";
            o["fileName"] = FileName ?? "";
            o["filePath"] = FilePath ?? "";
            o["size"] = Size;
            o["sha256"] = Sha256 ?? "";
            o["createdAtUtc"] = CreatedAtUtc ?? "";
            o["kvEntries"] = (long)KvEntries;
            o["photoRecords"] = (long)PhotoRecords;
            o["photoCount"] = (long)PhotoCount;
            o["photosIncluded"] = PhotosIncluded;
            return o;
        }
    }

    internal class BackupUiStatus
    {
        public BackupSettings Settings;
        public bool Running;
        public bool AppReady;
        public string AppSessionState = "unavailable";
        public string LastAgentSeenUtc = "";
        public string LastSuccessDate = "";
        public string LastSuccessAtUtc = "";
        public string LastSuccessText = "Nema uspešnog backup-a";
        public string LastAutoSuccessDate = "";
        public string LastSuccessName = "";
        public string LastSuccessPath = "";
        public string LastAutoSuccessName = "";
        public string LastBackupName = "";
        public string LastBackupPath = "";
        public long LastSize = 0;
        public string LastSizeText = "—";
        public string LastAttemptText = "Nema pokušaja";
        public string LastAttemptAtUtc = "";
        public string LastAttemptStatus = "idle";
        public string LastError = "";
        public string NextExpectedText = "";
        public string NextRetryAtUtc = "";
        public string DirectoryPath = "";
        public int BackupCount = 0;
        public string BackupCountText = "0";
        public List<BackupFileEntry> Files = new List<BackupFileEntry>();
    }

    /// <summary>
    /// Daily local file backup using the existing Ekspertiza v5 snapshot format ("ekspertiza-backup", version 5).
    /// The loaded application page exports EkspertizaDB.exportSnapshot() through the existing backup/export code
    /// and uploads it to this authenticated loopback API. Uploads are written to a temporary .part file in the
    /// destination folder, flushed, validated, and only then atomically renamed. Rotation only touches files
    /// created by automatic backups (Ekspertiza-auto-*.json); manual/safety/other backups are never deleted.
    /// </summary>
    internal class BackupService : ILocalHttpHandler, IDisposable
    {
        public const long MaxUploadBytes = 512L * 1024 * 1024;
        const long MaxSmallBodyBytes = 64L * 1024;
        const long DefaultFreeReserveBytes = 8L * 1024 * 1024;
        const int DefaultTimeoutSeconds = 180;
        const int DefaultRetrySeconds = 120;
        const int DefaultTickMs = 10000;
        const int DefaultSessionStaleMs = 8000;

        readonly string stateDir, settingsPath, statePath, baseUrl;
        readonly int port;
        readonly Logger log;
        readonly object gate = new object();
        readonly int timeoutMs, retrySeconds, tickMs, sessionStaleMs;
        readonly int validationDelayMs, finalizeDelayMs;
        readonly long freeReserveBytes;
        readonly bool agentSuppressed;
        readonly Timer scheduler;
        public readonly string Token;

        BackupSettings settings = new BackupSettings();

        string lastSuccessDate = "", lastSuccessAtUtc = "", lastSuccessPath = "", lastSuccessKind = "", lastSuccessName = "";
        long lastSuccessSize = 0;

        string lastAutoSuccessDate = "", lastAutoSuccessAtUtc = "", lastAutoSuccessPath = "", lastAutoSuccessName = "";
        long lastAutoSuccessSize = 0;

        string lastAttemptAtUtc = "", lastAttemptStatus = "idle", lastAttemptTrigger = "", lastAttemptKind = "", lastError = "";
        long lastAttemptSize = 0;
        DateTime nextAutoRetryUtc = DateTime.MinValue;
        string lastObservedDate = TodayLocal();
        List<Dictionary<string, object>> records = new List<Dictionary<string, object>>();

        bool appReady = false;
        DateTime lastAgentSeenUtc = DateTime.MinValue;
        bool running = false, uploadInProgress = false;
        string currentRequestId = "", currentKind = "", currentTrigger = "", activeDir = "";
        bool currentIncludePhotos = true;
        PendingRequest pending = null;
        TaskCompletionSource<BackupRunResult> activeTcs = null;
        int checkInFlight = 0;

        internal class OperationAbortedException : Exception
        {
            public string Code;
            public int Status;
            public OperationAbortedException(string code, string message, int status = 409) : base(message)
            {
                Code = code ?? "backup_canceled";
                Status = status;
            }
        }

        class PendingRequest
        {
            public string Id = "";
            public string Kind = "auto";
            public string Trigger = "";
            public bool IncludePhotos = true;
            public string RequestedAtUtc = "";
        }

        public event Action Changed;

        public bool AgentTokenExposed { get { return !agentSuppressed; } }

        public BackupService(string stateDirPath, LauncherConfig cfg, Dictionary<string, string> opt, Logger logger)
        {
            stateDir = Path.GetFullPath(stateDirPath);
            settingsPath = Path.Combine(stateDir, "backup-settings.json");
            statePath = Path.Combine(stateDir, "backup-state.json");
            port = cfg == null ? 8080 : cfg.Port;
            baseUrl = "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture);
            log = logger;
            opt = opt ?? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            Token = opt.ContainsKey("backup-token") && !string.IsNullOrEmpty(opt["backup-token"])
                ? opt["backup-token"].Trim() : MigrationService.GenerateToken();
            LogSanitizer.RegisterSecret(Token);
            int timeoutSec = ParseIntOpt(opt, "backup-timeout-seconds", DefaultTimeoutSeconds);
            timeoutMs = Math.Max(1000, timeoutSec) * 1000;
            int retrySec = ParseIntOpt(opt, "backup-retry-seconds", DefaultRetrySeconds);
            if (retrySec < 1) retrySec = 1;
            retrySeconds = Math.Min(86400, retrySec);
            int tick = ParseIntOpt(opt, "backup-tick-ms", DefaultTickMs);
            if (tick < 100) tick = 100;
            tickMs = Math.Min(3600000, tick);
            int staleMs = ParseIntOpt(opt, "backup-session-stale-ms", DefaultSessionStaleMs);
            if (staleMs < 100) staleMs = 100;
            sessionStaleMs = Math.Min(3600000, staleMs);
            validationDelayMs = Math.Max(0, Math.Min(10000, ParseIntOpt(opt, "backup-validation-delay-ms", 0)));
            finalizeDelayMs = Math.Max(0, Math.Min(10000, ParseIntOpt(opt, "backup-finalize-delay-ms", 0)));
            long reserveBytes = ParseLongOpt(opt, "backup-min-free-bytes", -1L);
            if (reserveBytes >= 0) freeReserveBytes = reserveBytes;
            else
            {
                int reserveMb = ParseIntOpt(opt, "backup-free-reserve-mb", 0);
                freeReserveBytes = reserveMb > 0 ? reserveMb * 1024L * 1024L : DefaultFreeReserveBytes;
            }

            settings.Enabled = cfg == null ? true : cfg.AutoBackup;
            settings.Directory = cfg == null ? "" : (cfg.BackupDirectory ?? "");
            settings.Keep = cfg == null || cfg.BackupKeep <= 0 ? 30 : cfg.BackupKeep;
            settings.IncludePhotos = cfg == null ? true : cfg.BackupIncludePhotos;
            settings.AutoRotate = cfg == null ? true : cfg.BackupAutoRotate;

            bool settingsFile = File.Exists(settingsPath);
            LoadSettingsFile();
            ApplyOptOverrides(opt);

            bool explicitBackupSource = opt.ContainsKey("backup-dir")
                || opt.ContainsKey("backup-keep")
                || opt.ContainsKey("auto-backup")
                || (cfg != null && !string.IsNullOrEmpty(cfg.BackupDirectory))
                || settingsFile;
            bool legacyTestHooks = opt.ContainsKey("webview2-probe") || opt.ContainsKey("webview2-test-script")
                || opt.ContainsKey("webview2-test-result") || opt.ContainsKey("browser-probe")
                || opt.ContainsKey("result") || opt.ContainsKey("test-suppress-dialogs")
                || opt.ContainsKey("shortcut-test-delay-ms");
            if (legacyTestHooks && !explicitBackupSource)
            {
                settings.Enabled = false;
                agentSuppressed = true;
                log.Info("Auto backup disabled for test/diagnostic run without explicit backup directory.");
            }
            NormalizeSettings();
            LoadState();
            lastObservedDate = TodayLocal();
            if (!agentSuppressed) CleanupStaleParts(EffectiveDirectory());
            log.Info("Backup service: enabled=" + BoolText(settings.Enabled) + ", dir=" + EffectiveDirectory()
                + ", keep=" + settings.Keep.ToString(CultureInfo.InvariantCulture)
                + ", includePhotos=" + BoolText(settings.IncludePhotos)
                + ", autoRotate=" + BoolText(settings.AutoRotate)
                + ", agent=" + BoolText(!agentSuppressed)
                + ", sessionStaleMs=" + sessionStaleMs.ToString(CultureInfo.InvariantCulture));

            scheduler = new Timer(SchedulerTick, null, 1000, tickMs);
        }

        // ---------------- application session lifecycle ----------------

        bool UploadActiveLocked(string id)
        {
            return running && uploadInProgress && string.Equals(currentRequestId, id, StringComparison.Ordinal);
        }

        void CheckUploadActive(string id)
        {
            bool active;
            lock (gate) active = UploadActiveLocked(id);
            if (!active) throw new OperationAbortedException("backup_canceled", "Backup zahtev je prekinut.", 409);
        }

        void WaitWithCancel(string id, int delayMs)
        {
            int left = delayMs;
            while (left > 0)
            {
                CheckUploadActive(id);
                int step = Math.Min(50, left);
                Thread.Sleep(step);
                left -= step;
            }
            CheckUploadActive(id);
        }

        bool IsSessionStaleLocked()
        {
            if (!appReady) return false;
            if (uploadInProgress) return false; // an in-flight upload itself proves the page is alive; heartbeat also runs
            if (lastAgentSeenUtc == DateTime.MinValue) return true;
            return (DateTime.UtcNow - lastAgentSeenUtc).TotalMilliseconds > sessionStaleMs;
        }

        bool ExpireSessionIfStaleLocked()
        {
            if (!IsSessionStaleLocked()) return false;
            appReady = false;
            return true;
        }

        bool AppReadyLocked()
        {
            ExpireSessionIfStaleLocked();
            return appReady;
        }

        void TouchSessionLocked()
        {
            appReady = true;
            lastAgentSeenUtc = DateTime.UtcNow;
        }

        public void Dispose()
        {
            try { scheduler.Dispose(); } catch { }
        }

        /// <summary>Called when the app WebView2/pages closes, server stops or the app session is gone.</summary>
        public void MarkAppUnavailable(string reason)
        {
            string id = "";
            lock (gate)
            {
                appReady = false;
                lastAgentSeenUtc = DateTime.MinValue;
                id = currentRequestId ?? "";
            }
            string why = string.IsNullOrEmpty(reason) ? "Aplikacija više nije dostupna." : reason;
            if (!string.IsNullOrEmpty(id))
                DeferActiveIfCurrent(id, why);
            else
            {
                log.Info("Application session unavailable: " + why);
                Notify();
            }
        }

        static int ParseIntOpt(Dictionary<string, string> opt, string key, int fallback)
        {
            string v;
            if (opt == null || !opt.TryGetValue(key, out v) || string.IsNullOrEmpty(v)) return fallback;
            int n;
            return int.TryParse(v.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out n) ? n : fallback;
        }

        static long ParseLongOpt(Dictionary<string, string> opt, string key, long fallback)
        {
            string v;
            if (opt == null || !opt.TryGetValue(key, out v) || string.IsNullOrEmpty(v)) return fallback;
            long n;
            return long.TryParse(v.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out n) ? n : fallback;
        }

        void ApplyOptOverrides(Dictionary<string, string> opt)
        {
            string v;
            if (opt.TryGetValue("backup-dir", out v) && !string.IsNullOrEmpty(v)) settings.Directory = v.Trim();
            if (opt.TryGetValue("backup-keep", out v))
            {
                int n;
                if (int.TryParse(v.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out n)) settings.Keep = n;
            }
            if (opt.ContainsKey("no-auto-backup")) settings.Enabled = false;
            if (opt.ContainsKey("auto-backup")) settings.Enabled = !opt["auto-backup"].Equals("false", StringComparison.OrdinalIgnoreCase);
            if (opt.ContainsKey("backup-no-photos")) settings.IncludePhotos = false;
            if (opt.ContainsKey("backup-no-rotate")) settings.AutoRotate = false;
        }

        void NormalizeSettings()
        {
            if (settings == null) settings = new BackupSettings();
            if (settings.Keep < 1) settings.Keep = 1;
            if (settings.Keep > 1000) settings.Keep = 1000;
            settings.Directory = ResolveDirectory(settings.Directory);
        }

        static string DefaultBackupDirectory()
        {
            try
            {
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "EkspertizaBackups");
            }
            catch { return Path.Combine(Path.GetTempPath(), "EkspertizaBackups"); }
        }

        string ResolveDirectory(string dir)
        {
            try
            {
                string d = string.IsNullOrEmpty(dir) ? "" : Environment.ExpandEnvironmentVariables(dir.Trim());
                if (string.IsNullOrEmpty(d)) d = DefaultBackupDirectory();
                return Path.GetFullPath(d);
            }
            catch
            {
                return Path.GetFullPath(DefaultBackupDirectory());
            }
        }

        public string EffectiveDirectory()
        {
            BackupSettings s;
            lock (gate) s = settings.Clone();
            return ResolveDirectory(s.Directory);
        }

        public BackupSettings GetSettings()
        {
            lock (gate) return settings.Clone();
        }

        public void OpenFolder()
        {
            string dir = EffectiveDirectory();
            EnsureWritableDirectory(dir);
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("explorer.exe", "\"" + dir + "\"") { UseShellExecute = true });
        }

        static string BoolText(bool b) { return b ? "true" : "false"; }

        void LoadSettingsFile()
        {
            if (!File.Exists(settingsPath)) return;
            try
            {
                var o = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(settingsPath, Encoding.UTF8)));
                if (o == null) return;
                if (o.ContainsKey("enabled")) settings.Enabled = MiniJson.GetBool(o, "enabled", settings.Enabled);
                string d = MiniJson.GetString(o, "directory", settings.Directory);
                if (d != null) settings.Directory = d;
                long keep = MiniJson.GetLong(o, "keep", settings.Keep);
                if (keep > 0) settings.Keep = (int)Math.Min(1000L, keep);
                if (o.ContainsKey("includePhotos")) settings.IncludePhotos = MiniJson.GetBool(o, "includePhotos", settings.IncludePhotos);
                if (o.ContainsKey("autoRotate")) settings.AutoRotate = MiniJson.GetBool(o, "autoRotate", settings.AutoRotate);
            }
            catch (Exception e) { log.Warn("Backup settings could not be read: " + e.Message); }
        }

        void SaveSettingsLocked()
        {
            var o = new Dictionary<string, object>();
            o["enabled"] = settings.Enabled;
            o["directory"] = settings.Directory;
            o["keep"] = (long)settings.Keep;
            o["includePhotos"] = settings.IncludePhotos;
            o["autoRotate"] = settings.AutoRotate;
            try { FileUtil.WriteAllTextAtomic(settingsPath, MiniJson.Stringify(o)); }
            catch (Exception e) { log.Warn("Backup settings could not be saved: " + e.Message); }
        }

        void LoadState()
        {
            if (!File.Exists(statePath)) return;
            try
            {
                var o = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(statePath, Encoding.UTF8)));
                if (o == null) return;
                lastSuccessDate = MiniJson.GetString(o, "lastSuccessDate", "") ?? "";
                lastSuccessAtUtc = MiniJson.GetString(o, "lastSuccessAtUtc", "") ?? "";
                lastSuccessPath = MiniJson.GetString(o, "lastSuccessPath", "") ?? "";
                lastSuccessKind = MiniJson.GetString(o, "lastSuccessKind", "") ?? "";
                lastSuccessName = MiniJson.GetString(o, "lastSuccessName", "") ?? "";
                lastSuccessSize = MiniJson.GetLong(o, "lastSuccessSize", 0L);
                lastAutoSuccessDate = MiniJson.GetString(o, "lastAutoSuccessDate", "") ?? "";
                lastAutoSuccessAtUtc = MiniJson.GetString(o, "lastAutoSuccessAtUtc", "") ?? "";
                lastAutoSuccessPath = MiniJson.GetString(o, "lastAutoSuccessPath", "") ?? "";
                lastAutoSuccessName = MiniJson.GetString(o, "lastAutoSuccessName", "") ?? "";
                lastAutoSuccessSize = MiniJson.GetLong(o, "lastAutoSuccessSize", 0L);
                lastAttemptAtUtc = MiniJson.GetString(o, "lastAttemptAtUtc", "") ?? "";
                lastAttemptStatus = MiniJson.GetString(o, "lastAttemptStatus", "idle") ?? "idle";
                lastAttemptTrigger = MiniJson.GetString(o, "lastAttemptTrigger", "") ?? "";
                lastAttemptKind = MiniJson.GetString(o, "lastAttemptKind", "") ?? "";
                lastError = MiniJson.GetString(o, "lastError", "") ?? "";
                lastAttemptSize = MiniJson.GetLong(o, "lastAttemptSize", 0L);
                string retry = MiniJson.GetString(o, "nextAutoRetryAtUtc", "") ?? "";
                nextAutoRetryUtc = ParseUtc(retry, DateTime.MinValue);
                records.Clear();
                var arr = MiniJson.AsArray(o.ContainsKey("records") ? o["records"] : null);
                if (arr != null)
                {
                    foreach (object item in arr)
                    {
                        var rec = item as Dictionary<string, object>;
                        if (rec != null) records.Add(rec);
                    }
                }
                if (lastAttemptStatus == "running")
                {
                    lastAttemptStatus = "failed";
                    lastError = "Prethodni backup je prekinut (launcher je zatvoren u toku backup-a).";
                    nextAutoRetryUtc = DateTime.UtcNow;
                    AddRecordLocked(NewRecordLocked("failed", lastAttemptKind, lastAttemptTrigger, "", 0, "", 0, 0, 0, true, lastError));
                    SaveStateLocked();
                    log.Warn("Previous backup was interrupted; stale temporary files are cleaned on start.");
                }
            }
            catch (Exception e) { log.Warn("Backup state could not be read: " + e.Message); }
        }

        void SaveStateLocked()
        {
            try
            {
                var o = new Dictionary<string, object>();
                o["lastSuccessDate"] = lastSuccessDate ?? "";
                o["lastSuccessAtUtc"] = lastSuccessAtUtc ?? "";
                o["lastSuccessPath"] = lastSuccessPath ?? "";
                o["lastSuccessKind"] = lastSuccessKind ?? "";
                o["lastSuccessName"] = lastSuccessName ?? "";
                o["lastSuccessSize"] = lastSuccessSize;
                o["lastAutoSuccessDate"] = lastAutoSuccessDate ?? "";
                o["lastAutoSuccessAtUtc"] = lastAutoSuccessAtUtc ?? "";
                o["lastAutoSuccessPath"] = lastAutoSuccessPath ?? "";
                o["lastAutoSuccessName"] = lastAutoSuccessName ?? "";
                o["lastAutoSuccessSize"] = lastAutoSuccessSize;
                o["lastAttemptAtUtc"] = lastAttemptAtUtc ?? "";
                o["lastAttemptStatus"] = lastAttemptStatus ?? "idle";
                o["lastAttemptTrigger"] = lastAttemptTrigger ?? "";
                o["lastAttemptKind"] = lastAttemptKind ?? "";
                o["lastError"] = lastError ?? "";
                o["lastAttemptSize"] = lastAttemptSize;
                o["nextAutoRetryAtUtc"] = nextAutoRetryUtc == DateTime.MinValue ? "" : nextAutoRetryUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                o["records"] = records;
                FileUtil.WriteAllTextAtomic(statePath, MiniJson.Stringify(o));
            }
            catch (Exception e) { log.Warn("Backup state could not be saved: " + e.Message); }
        }

        void AddRecordLocked(Dictionary<string, object> rec)
        {
            records.Add(rec);
            if (records.Count > 200) records.RemoveRange(0, records.Count - 200);
        }

        void Notify()
        {
            var h = Changed;
            if (h == null) return;
            foreach (Action d in h.GetInvocationList())
            {
                try { d(); } catch { }
            }
        }

        static string UtcNowText() { return DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture); }
        static string TodayLocal() { return DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture); }

        static string LocalFromUtc(string utc)
        {
            if (string.IsNullOrEmpty(utc)) return "";
            DateTime d = ParseUtc(utc, DateTime.MinValue);
            if (d == DateTime.MinValue) return utc;
            return d.ToLocalTime().ToString("dd.MM.yyyy. HH:mm", CultureInfo.InvariantCulture);
        }

        static DateTime ParseUtc(string text, DateTime fallback)
        {
            if (string.IsNullOrEmpty(text)) return fallback;
            DateTime d;
            if (!DateTime.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out d)) return fallback;
            return d.ToUniversalTime();
        }

        static void TryDelete(string path)
        {
            try { if (!string.IsNullOrEmpty(path) && File.Exists(path)) File.Delete(path); } catch { }
        }

        void CleanupStaleParts(string dir)
        {
            CleanupStalePartsExcept(dir, null);
        }

        void CleanupStalePartsExcept(string dir, string keepPath)
        {
            try
            {
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return;
                string keepFull = null;
                try { if (!string.IsNullOrEmpty(keepPath)) keepFull = Path.GetFullPath(keepPath); } catch { keepFull = null; }
                foreach (string f in Directory.GetFiles(dir, ".ekspertiza-backup-*.part"))
                {
                    try
                    {
                        if (keepFull != null && string.Equals(Path.GetFullPath(f), keepFull, StringComparison.OrdinalIgnoreCase)) continue;
                        File.Delete(f);
                        log.Info("Removed stale backup temp file: " + Path.GetFileName(f));
                    }
                    catch { }
                }
            }
            catch { }
        }

        static string KindFromName(string name)
        {
            string n = (name ?? "").ToLowerInvariant();
            if (n.StartsWith("ekspertiza-auto-")) return "auto";
            if (n.StartsWith("ekspertiza-manual-")) return "manual";
            if (n.StartsWith("ekspertiza-safety-")) return "safety";
            return "existing";
        }

        public List<BackupFileEntry> ListBackups()
        {
            var list = new List<BackupFileEntry>();
            string dir = EffectiveDirectory();
            try
            {
                if (!Directory.Exists(dir)) return list;
                foreach (string path in Directory.GetFiles(dir, "Ekspertiza*.json"))
                {
                    try
                    {
                        var fi = new FileInfo(path);
                        if (!fi.Name.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) continue;
                        if (fi.Name.IndexOf(".part", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                        list.Add(new BackupFileEntry
                        {
                            FileName = fi.Name,
                            FilePath = fi.FullName,
                            Kind = KindFromName(fi.Name),
                            Size = fi.Length,
                            ModifiedLocal = fi.LastWriteTime,
                            ModifiedText = fi.LastWriteTime.ToString("dd.MM.yyyy. HH:mm", CultureInfo.InvariantCulture)
                        });
                    }
                    catch { }
                }
                list.Sort(delegate(BackupFileEntry a, BackupFileEntry b)
                {
                    int c = b.ModifiedLocal.CompareTo(a.ModifiedLocal);
                    return c != 0 ? c : StringComparer.OrdinalIgnoreCase.Compare(b.FileName, a.FileName);
                });
            }
            catch (Exception e) { log.Warn("Backup directory could not be listed: " + e.Message); }
            return list;
        }

        static string FormatSize(long n)
        {
            if (n <= 0) return "0 B";
            if (n < 1024) return n.ToString(CultureInfo.InvariantCulture) + " B";
            if (n < 1024L * 1024L) return (n / 1024.0).ToString("0.0", CultureInfo.InvariantCulture) + " KB";
            if (n < 1024L * 1024L * 1024L) return (n / (1024.0 * 1024.0)).ToString("0.0", CultureInfo.InvariantCulture) + " MB";
            return (n / (1024.0 * 1024.0 * 1024.0)).ToString("0.00", CultureInfo.InvariantCulture) + " GB";
        }

        public BackupUiStatus GetUiStatus()
        {
            BackupUiStatus u = new BackupUiStatus();
            bool ready, isRunning;
            BackupSettings s;
            string sd, sat, sname, spath, skind, sad, snameAuto, aat, astatus, atrigger, akind, err, dir, retryText;
            string sessionState, lastSeenText;
            long ssize, autoSize;
            lock (gate)
            {
                s = settings.Clone();
                dir = ResolveDirectory(s.Directory);
                if (IsSessionStaleLocked()) appReady = false;
                ready = appReady; isRunning = running;
                sessionState = ready ? "active" : (lastAgentSeenUtc == DateTime.MinValue ? "unavailable" : "expired");
                lastSeenText = lastAgentSeenUtc == DateTime.MinValue ? "" : lastAgentSeenUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                sd = lastSuccessDate; sat = lastSuccessAtUtc; sname = lastSuccessName; spath = lastSuccessPath;
                skind = lastSuccessKind; ssize = lastSuccessSize;
                sad = lastAutoSuccessDate; snameAuto = lastAutoSuccessName; autoSize = lastAutoSuccessSize;
                aat = lastAttemptAtUtc; astatus = lastAttemptStatus; atrigger = lastAttemptTrigger; akind = lastAttemptKind; err = lastError;
                retryText = nextAutoRetryUtc == DateTime.MinValue ? "" : nextAutoRetryUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
            }
            u.Settings = s; u.Running = isRunning; u.AppReady = ready; u.AppSessionState = sessionState; u.LastAgentSeenUtc = lastSeenText; u.DirectoryPath = dir;
            u.LastSuccessDate = sd ?? "";
            u.LastSuccessAtUtc = sat ?? "";
            if (!string.IsNullOrEmpty(sat)) u.LastSuccessText = LocalFromUtc(sat) + (string.IsNullOrEmpty(skind) ? "" : " · " + KindLabel(skind));
            else if (!string.IsNullOrEmpty(sd)) u.LastSuccessText = sd;
            u.LastAutoSuccessDate = sad ?? "";
            u.LastSuccessName = sname ?? "";
            u.LastSuccessPath = spath ?? "";
            u.LastAutoSuccessName = snameAuto ?? "";
            u.LastBackupName = string.IsNullOrEmpty(sname) ? (snameAuto ?? "") : sname;
            u.LastBackupPath = spath ?? "";
            u.LastSize = ssize > 0 ? ssize : autoSize;
            u.LastSizeText = u.LastSize > 0 ? FormatSize(u.LastSize) : "—";
            u.LastAttemptStatus = string.IsNullOrEmpty(astatus) ? "idle" : astatus;
            u.LastAttemptAtUtc = aat ?? "";
            if (!string.IsNullOrEmpty(aat))
                u.LastAttemptText = LocalFromUtc(aat) + " · " + StatusLabel(u.LastAttemptStatus) + (string.IsNullOrEmpty(atrigger) ? "" : " (" + TriggerLabel(atrigger) + ")");
            else u.LastAttemptText = "Nema pokušaja";
            u.LastError = err ?? "";
            u.Files = ListBackups();
            u.BackupCount = u.Files.Count;
            u.BackupCountText = u.BackupCount.ToString(CultureInfo.InvariantCulture);
            string today = TodayLocal();
            u.NextRetryAtUtc = retryText;
            DateTime retryAt = ParseUtc(retryText, DateTime.MinValue);
            if (!s.Enabled) u.NextExpectedText = "Automatski backup je isključen";
            else if (isRunning && ready) u.NextExpectedText = "Backup je u toku…";
            else if (!ready && (sad ?? "") == today) u.NextExpectedText = "Aplikacija nije dostupna; današnji automatski backup je već sačuvan (sledeći: sutra)";
            else if (!ready) u.NextExpectedText = "Sledeći očekivani: odmah kada aplikacija ponovo bude spremna";
            else if ((sad ?? "") == today) u.NextExpectedText = "Sledeći očekivani: sutra (današnji automatski backup je završen)";
            else if (retryAt != DateTime.MinValue && retryAt > DateTime.UtcNow)
                u.NextExpectedText = "Sledeći očekivani: ponovni pokušaj u " + retryAt.ToLocalTime().ToString("HH:mm", CultureInfo.InvariantCulture);
            else u.NextExpectedText = "Sledeći očekivani: odmah (danas još nije napravljen)";
            return u;
        }

        static string KindLabel(string k)
        {
            if (k == "auto") return "automatski";
            if (k == "manual") return "ručni";
            if (k == "safety") return "sigurnosna kopija";
            return k ?? "";
        }

        static string StatusLabel(string s)
        {
            if (s == "success") return "uspešno";
            if (s == "failed") return "neuspešno";
            if (s == "running") return "u toku";
            if (s == "deferred") return "odloženo";
            if (s == "skipped") return "preskočeno";
            return "nema pokušaja";
        }

        static string TriggerLabel(string t)
        {
            if (t == "startup") return "pokretanje";
            if (t == "app-ready") return "aplikacija spremna";
            if (t == "timer") return "dnevna provera";
            if (t == "manual") return "ručno";
            if (t == "retry") return "ponovni pokušaj";
            if (t == "api") return "API";
            if (t == "settings") return "podešavanja";
            return t ?? "";
        }

        Dictionary<string, object> SettingsDictionary(BackupSettings s)
        {
            var o = new Dictionary<string, object>();
            o["enabled"] = s.Enabled;
            o["directory"] = ResolveDirectory(s.Directory);
            o["keep"] = (long)s.Keep;
            o["includePhotos"] = s.IncludePhotos;
            o["autoRotate"] = s.AutoRotate;
            return o;
        }

        Dictionary<string, object> StatusDictionary()
        {
            BackupUiStatus u = GetUiStatus();
            var o = new Dictionary<string, object>();
            o["ok"] = true;
            o["running"] = u.Running;
            o["appReady"] = u.AppReady;
            o["appSession"] = u.AppSessionState ?? "unavailable";
            o["lastAgentSeenUtc"] = u.LastAgentSeenUtc ?? "";
            o["lastSuccessDate"] = u.LastSuccessDate ?? "";
            o["lastSuccessAtUtc"] = u.LastSuccessAtUtc ?? "";
            o["lastSuccessText"] = u.LastSuccessText ?? "";
            o["lastAutoSuccessDate"] = u.LastAutoSuccessDate ?? "";
            o["lastSuccessName"] = u.LastSuccessName ?? "";
            o["lastSuccessPath"] = u.LastSuccessPath ?? "";
            o["lastAutoSuccessName"] = u.LastAutoSuccessName ?? "";
            o["lastBackupName"] = u.LastBackupName ?? "";
            o["lastBackupPath"] = u.LastBackupPath ?? "";
            o["lastSize"] = u.LastSize;
            o["lastSizeText"] = u.LastSizeText ?? "";
            o["lastAttemptAtUtc"] = u.LastAttemptAtUtc ?? "";
            o["lastAttemptText"] = u.LastAttemptText ?? "";
            o["lastAttemptStatus"] = u.LastAttemptStatus ?? "";
            o["lastError"] = u.LastError ?? "";
            o["nextExpectedText"] = u.NextExpectedText ?? "";
            o["nextRetryAtUtc"] = u.NextRetryAtUtc ?? "";
            o["directory"] = u.DirectoryPath ?? "";
            o["backupCount"] = (long)u.Files.Count;
            o["settings"] = SettingsDictionary(u.Settings);
            var files = new List<object>();
            foreach (BackupFileEntry f in u.Files)
            {
                var fo = new Dictionary<string, object>();
                fo["fileName"] = f.FileName;
                fo["kind"] = f.Kind;
                fo["size"] = f.Size;
                fo["modifiedAtUtc"] = f.ModifiedLocal.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                fo["modifiedLocal"] = f.ModifiedText;
                files.Add(fo);
            }
            o["files"] = files;
            return o;
        }

        public void UpdateSettings(BackupSettings ns)
        {
            if (ns == null) throw new ArgumentNullException("ns");
            BackupSettings updated = ns.Clone();
            if (updated.Keep < 1) updated.Keep = 1;
            if (updated.Keep > 1000) updated.Keep = 1000;
            updated.Directory = ResolveDirectory(updated.Directory);
            EnsureWritableDirectory(updated.Directory);
            lock (gate)
            {
                settings = updated;
                SaveSettingsLocked();
            }
            log.Info("Backup settings updated: enabled=" + BoolText(updated.Enabled) + ", dir=" + updated.Directory
                + ", keep=" + updated.Keep + ", includePhotos=" + BoolText(updated.IncludePhotos)
                + ", autoRotate=" + BoolText(updated.AutoRotate));
            Notify();
            if (updated.Enabled) QueueCheck("settings");
        }

        static void EnsureWritableDirectory(string dir)
        {
            if (string.IsNullOrEmpty(dir)) throw new InvalidOperationException("Folder za backup nije izabran.");
            try { Directory.CreateDirectory(dir); }
            catch (Exception e) { throw new InvalidOperationException("Folder za backup nije moguće napraviti: " + e.Message); }
            string probe = Path.Combine(dir, ".ekspertiza-write-test-" + Guid.NewGuid().ToString("N"));
            try
            {
                using (var fs = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None)) { fs.WriteByte(0); fs.Flush(true); }
            }
            catch (Exception e) { throw new InvalidOperationException("Folder za backup nije upisiv: " + e.Message); }
            finally { TryDelete(probe); }
        }

        static long GetFreeBytes(string dir)
        {
            string root = Path.GetPathRoot(Path.GetFullPath(dir));
            if (string.IsNullOrEmpty(root)) return long.MaxValue;
            return new DriveInfo(root).AvailableFreeSpace;
        }

        static void EnsureFreeSpace(string dir, long incomingBytes)
        {
            long free = GetFreeBytes(dir);
            if (free < DefaultFreeReserveBytes && incomingBytes <= 0) return; // low-space error checked against configured reserve by caller
            if (free < incomingBytes) throw new IOException("Nema dovoljno slobodnog prostora na disku za backup.");
        }

        void SchedulerTick(object state)
        {
            try
            {
                bool enabled, ready, run;
                string today = TodayLocal();
                bool dateChanged = false;
                bool sessionExpired = false;
                DateTime retryAt;
                string autoDate, lastErr;
                lock (gate)
                {
                    sessionExpired = ExpireSessionIfStaleLocked();
                    enabled = settings.Enabled;
                    ready = appReady;
                    run = running;
                    autoDate = lastAutoSuccessDate;
                    retryAt = nextAutoRetryUtc;
                    lastErr = lastError;
                    if (!string.Equals(lastObservedDate, today, StringComparison.Ordinal))
                    {
                        lastObservedDate = today;
                        dateChanged = true;
                        if (nextAutoRetryUtc != DateTime.MinValue) nextAutoRetryUtc = DateTime.MinValue;
                        retryAt = DateTime.MinValue;
                    }
                }
                if (sessionExpired)
                {
                    log.Info("Application session expired (no heartbeat); automatic backup deferred until the application is available again.");
                    Notify();
                }
                if (dateChanged) Notify();
                if (!enabled || !ready || run) return;
                if ((autoDate ?? "") == today && !dateChanged) return;
                if (!dateChanged && retryAt != DateTime.MinValue && retryAt > DateTime.UtcNow) return;
                string trigger = dateChanged ? "timer" : (string.IsNullOrEmpty(lastErr) ? "timer" : "retry");
                QueueCheck(trigger);
            }
            catch (Exception e) { try { log.Warn("Backup scheduler tick failed: " + e.Message); } catch { } }
        }

        void QueueCheck(string trigger)
        {
            if (Interlocked.CompareExchange(ref checkInFlight, 1, 0) != 0) return;
            Task.Run(async delegate
            {
                try { await CheckDailyIfDueAsync(trigger); }
                catch (Exception e) { log.Warn("Auto backup check failed: " + e.Message); }
                finally { Interlocked.Exchange(ref checkInFlight, 0); }
            });
        }

        public async Task<BackupRunResult> CheckDailyIfDueAsync(string trigger)
        {
            BackupSettings s = GetSettings();
            if (!s.Enabled)
                return Skip("disabled", "Automatski backup je isključen.", "auto", trigger);
            bool ready, isRunning;
            string autoDate;
            lock (gate)
            {
                if (IsSessionStaleLocked()) appReady = false;
                ready = appReady;
                isRunning = running;
                autoDate = lastAutoSuccessDate;
            }
            if (!ready)
                return Skip("app_not_ready", "Aplikacija trenutno nije dostupna; automatski backup je odložen do sledeće dostupne sesije.", "auto", trigger);
            if (isRunning) return Busy("Backup je već u toku.", "auto", trigger);
            string today = TodayLocal();
            if ((autoDate ?? "") == today)
                return Skip("already_today", "Današnji automatski backup je već napravljen.", "auto", trigger);

            string existing = FindValidAutoBackupForDate(s.Directory, today);
            if (!string.IsNullOrEmpty(existing))
            {
                try
                {
                    var fi = new FileInfo(existing);
                    lock (gate)
                    {
                        if (lastAutoSuccessDate != today || running)
                        {
                            lastAutoSuccessDate = today;
                            lastAutoSuccessAtUtc = fi.LastWriteTimeUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                            lastAutoSuccessPath = fi.FullName;
                            lastAutoSuccessName = fi.Name;
                            lastAutoSuccessSize = fi.Length;
                            lastSuccessDate = today;
                            lastSuccessAtUtc = lastAutoSuccessAtUtc;
                            lastSuccessPath = fi.FullName;
                            lastSuccessName = fi.Name;
                            lastSuccessKind = "auto";
                            lastSuccessSize = fi.Length;
                            nextAutoRetryUtc = DateTime.MinValue;
                            var rec = NewRecordLocked("success", "auto", "recovery", fi.Name, fi.Length, "", 0, 0, 0, true, "");
                            rec["note"] = "Pronađen postojeći današnji automatski backup.";
                            AddRecordLocked(rec);
                            SaveStateLocked();
                        }
                    }
                    log.Info("Auto backup already exists for " + today + ": " + Path.GetFileName(existing));
                    Notify();
                    return Skip("already_today", "Današnji automatski backup već postoji.", "auto", trigger);
                }
                catch (Exception e) { log.Warn("Existing daily backup could not be evaluated: " + e.Message); }
            }
            return await RequestBackupAsync("auto", trigger, s.IncludePhotos);
        }

        string FindValidAutoBackupForDate(string dir, string localDate)
        {
            try
            {
                string d = ResolveDirectory(dir);
                if (!Directory.Exists(d) || string.IsNullOrEmpty(localDate)) return null;
                string pattern = "Ekspertiza-auto-" + localDate + "_*.json";
                var candidates = new List<FileInfo>();
                foreach (string f in Directory.GetFiles(d, pattern))
                {
                    try
                    {
                        var fi = new FileInfo(f);
                        if (fi.Length <= 0) continue;
                        if (!fi.Name.StartsWith("Ekspertiza-auto-" + localDate + "_", StringComparison.OrdinalIgnoreCase)) continue;
                        candidates.Add(fi);
                    }
                    catch { }
                }
                candidates.Sort(delegate(FileInfo a, FileInfo b) { return b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc); });
                foreach (FileInfo fi in candidates)
                {
                    int kv, pr, pc;
                    string verr;
                    if (ValidateSnapshotFile(fi.FullName, null, out kv, out pr, out pc, out verr)) return fi.FullName;
                    log.Warn("Existing auto backup for " + localDate + " is invalid and will not be treated as complete: " + fi.Name + " (" + verr + ")");
                }
                return null;
            }
            catch { return null; }
        }

        BackupRunResult Skip(string code, string msg, string kind, string trigger)
        {
            return new BackupRunResult { Ok = false, Skipped = true, Code = code, Message = msg, Kind = kind, Trigger = trigger, PhotosIncluded = GetSettings().IncludePhotos };
        }

        BackupRunResult Busy(string msg, string kind, string trigger)
        {
            return new BackupRunResult { Ok = false, Busy = true, Code = "busy", Message = msg, Kind = kind, Trigger = trigger };
        }

        public async Task<BackupRunResult> RequestBackupAsync(string kind, string trigger, bool includePhotos)
        {
            kind = NormalizeKind(kind);
            trigger = string.IsNullOrEmpty(trigger) ? "manual" : trigger;
            string dir, requestId;
            TaskCompletionSource<BackupRunResult> tcs = null;
            BackupRunResult earlyFail = null;
            string startUtc = UtcNowText();
            lock (gate)
            {
                if (running) return Busy("Backup je već u toku.", kind, trigger);
                if (!AppReadyLocked()) return new BackupRunResult { Ok = false, Code = "app_not_ready", Message = "Aplikacija trenutno nije dostupna za bezbedan izvoz podataka. Otvorite Ekspertizu i pokušajte ponovo.", Kind = kind, Trigger = trigger, PhotosIncluded = includePhotos };
                dir = ResolveDirectory(settings.Directory);
                try
                {
                    EnsureWritableDirectory(dir);
                    long free = GetFreeBytes(dir);
                    if (free < freeReserveBytes)
                        throw new IOException("Nema dovoljno slobodnog prostora na disku za backup (rezerva " + FormatSize(freeReserveBytes) + ", slobodno " + FormatSize(free) + ").");
                }
                catch (Exception e)
                {
                    string msg = e.Message;
                    string code = freeReserveBytes > 0 && msg.IndexOf("slobodnog prostora", StringComparison.OrdinalIgnoreCase) >= 0 ? "disk_full" : "directory_error";
                    lastAttemptAtUtc = startUtc;
                    lastAttemptStatus = "failed";
                    lastAttemptTrigger = trigger;
                    lastAttemptKind = kind;
                    lastError = msg;
                    lastAttemptSize = 0;
                    if (kind == "auto") nextAutoRetryUtc = DateTime.UtcNow.AddSeconds(retrySeconds);
                    AddRecordLocked(NewRecordLocked("failed", kind, trigger, "", 0, "", 0, 0, 0, includePhotos, msg));
                    SaveStateLocked();
                    earlyFail = new BackupRunResult { Ok = false, Code = code, Message = msg, Kind = kind, Trigger = trigger, PhotosIncluded = includePhotos };
                }
                if (earlyFail == null)
                {
                    requestId = Guid.NewGuid().ToString("N");
                    currentRequestId = requestId;
                    currentKind = kind;
                    currentTrigger = trigger;
                    currentIncludePhotos = includePhotos;
                    activeDir = dir;
                    running = true;
                    uploadInProgress = false;
                    pending = new PendingRequest { Id = requestId, Kind = kind, Trigger = trigger, IncludePhotos = includePhotos, RequestedAtUtc = startUtc };
                    tcs = new TaskCompletionSource<BackupRunResult>();
                    activeTcs = tcs;
                    lastAttemptAtUtc = startUtc;
                    lastAttemptStatus = "running";
                    lastAttemptTrigger = trigger;
                    lastAttemptKind = kind;
                    lastError = "";
                    lastAttemptSize = 0;
                    SaveStateLocked();
                    requestId = currentRequestId;
                    lastAgentSeenUtc = DateTime.UtcNow;
                }
                else requestId = "";
            }
            if (earlyFail != null)
            {
                log.Warn("Backup cannot start [" + earlyFail.Code + "]: " + earlyFail.Message);
                Notify();
                return earlyFail;
            }
            log.Info("Backup requested: kind=" + kind + ", trigger=" + trigger + ", id=" + requestId + ", includePhotos=" + BoolText(includePhotos));
            Notify();
            int waited = 0;
            int interval = 500;
            while (true)
            {
                Task done = await Task.WhenAny(tcs.Task, Task.Delay(interval));
                if (done == tcs.Task) break;
                bool up;
                bool expired = false;
                lock (gate)
                {
                    up = uploadInProgress;
                    if (!up && running && currentRequestId == requestId)
                    {
                        if (IsSessionStaleLocked()) { appReady = false; expired = true; }
                        else if (!appReady) expired = true;
                    }
                }
                if (expired)
                {
                    DeferActiveIfCurrent(requestId, "Aplikacija više nije dostupna; backup je odložen do sledeće dostupne sesije.");
                    break;
                }
                if (up) { waited = 0; interval = 1000; continue; }
                if (waited >= timeoutMs)
                {
                    FailActiveIfCurrent(requestId, "timeout", "Aplikacija nije završila backup na vreme.");
                    break;
                }
                waited += interval;
            }
            return await tcs.Task;
        }

        string NormalizeKind(string kind)
        {
            string k = string.IsNullOrEmpty(kind) ? "manual" : kind.Trim().ToLowerInvariant();
            if (k == "auto" || k == "manual" || k == "safety") return k;
            return "manual";
        }

        Dictionary<string, object> NewRecordLocked(string status, string kind, string trigger, string fileName, long size, string sha, int kv, int photoRecords, int photoCount, bool includePhotos, string error)
        {
            var rec = new Dictionary<string, object>();
            rec["atUtc"] = UtcNowText();
            rec["status"] = status;
            rec["kind"] = kind ?? "";
            rec["trigger"] = trigger ?? "";
            rec["fileName"] = fileName ?? "";
            rec["size"] = size;
            rec["sha256"] = sha ?? "";
            rec["kvEntries"] = (long)kv;
            rec["photoRecords"] = (long)photoRecords;
            rec["photoCount"] = (long)photoCount;
            rec["photosIncluded"] = includePhotos;
            rec["error"] = error ?? "";
            return rec;
        }

        void DeferActiveIfCurrent(string id, string reason)
        {
            TaskCompletionSource<BackupRunResult> tcs = null;
            BackupRunResult res = null;
            lock (gate)
            {
                if (!running || currentRequestId != id) return;
                string msg = string.IsNullOrEmpty(reason)
                    ? "Aplikacija više nije dostupna; backup je odložen do sledeće dostupne sesije."
                    : reason;
                res = new BackupRunResult
                {
                    Ok = false, Skipped = true, Code = "app_unavailable", Message = msg, Id = currentRequestId,
                    Kind = currentKind, Trigger = currentTrigger, PhotosIncluded = currentIncludePhotos
                };
                lastAttemptAtUtc = UtcNowText();
                lastAttemptStatus = "deferred";
                lastAttemptTrigger = currentTrigger;
                lastAttemptKind = currentKind;
                lastError = "";
                lastAttemptSize = 0;
                nextAutoRetryUtc = DateTime.MinValue;
                AddRecordLocked(NewRecordLocked("deferred", currentKind, currentTrigger, "", 0, "", 0, 0, 0, currentIncludePhotos, ""));
                SaveStateLocked();
                tcs = activeTcs;
                running = false;
                uploadInProgress = false;
                pending = null;
                activeTcs = null;
                currentRequestId = "";
                currentKind = "";
                currentTrigger = "";
            }
            if (res != null)
            {
                log.Info("Backup deferred: " + res.Message);
                if (tcs != null) tcs.TrySetResult(res);
                Notify();
            }
        }

        void FailActiveIfCurrent(string id, string code, string message)
        {
            TaskCompletionSource<BackupRunResult> tcs = null;
            BackupRunResult res = null;
            bool notify = false;
            lock (gate)
            {
                if (!running || currentRequestId != id) return;
                res = new BackupRunResult { Ok = false, Code = code ?? "backup_failed", Message = message ?? "Backup nije uspeo.", Id = currentRequestId, Kind = currentKind, Trigger = currentTrigger, PhotosIncluded = currentIncludePhotos };
                lastAttemptAtUtc = UtcNowText();
                lastAttemptStatus = "failed";
                lastAttemptTrigger = currentTrigger;
                lastAttemptKind = currentKind;
                lastError = res.Message;
                lastAttemptSize = 0;
                if (currentKind == "auto") nextAutoRetryUtc = DateTime.UtcNow.AddSeconds(retrySeconds);
                AddRecordLocked(NewRecordLocked("failed", currentKind, currentTrigger, "", 0, "", 0, 0, 0, currentIncludePhotos, res.Message));
                SaveStateLocked();
                tcs = activeTcs;
                running = false;
                uploadInProgress = false;
                pending = null;
                activeTcs = null;
                currentRequestId = "";
                notify = true;
            }
            if (notify)
            {
                log.Warn("Backup failed [" + res.Code + "]: " + res.Message);
                if (tcs != null) tcs.TrySetResult(res);
                Notify();
            }
        }

        void FinishActiveSuccessLocked(string id, string fileName, string filePath, long size, string sha256,
            int kvEntries, int photoRecords, int photoCount, bool photosIncluded, string createdAtUtc,
            out TaskCompletionSource<BackupRunResult> tcs, out BackupRunResult result)
        {
            tcs = null;
            result = null;
            if (!running || currentRequestId != id) return;
            DateTime nowLocal = DateTime.Now;
            string today = nowLocal.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            result = new BackupRunResult
            {
                Ok = true,
                Code = "ok",
                Message = "Backup je sačuvan.",
                Id = id,
                Kind = currentKind,
                Trigger = currentTrigger,
                FileName = fileName,
                FilePath = filePath,
                Size = size,
                Sha256 = sha256,
                CreatedAtUtc = createdAtUtc,
                KvEntries = kvEntries,
                PhotoRecords = photoRecords,
                PhotoCount = photoCount,
                PhotosIncluded = photosIncluded
            };
            lastAttemptAtUtc = UtcNowText();
            lastAttemptStatus = "success";
            lastAttemptTrigger = currentTrigger;
            lastAttemptKind = currentKind;
            lastError = "";
            lastAttemptSize = size;
            nextAutoRetryUtc = DateTime.MinValue;
            if (currentKind == "auto" || currentKind == "manual")
            {
                lastSuccessDate = today;
                lastSuccessAtUtc = createdAtUtc;
                lastSuccessPath = filePath;
                lastSuccessName = fileName;
                lastSuccessKind = currentKind;
                lastSuccessSize = size;
            }
            if (currentKind == "auto")
            {
                lastAutoSuccessDate = today;
                lastAutoSuccessAtUtc = createdAtUtc;
                lastAutoSuccessPath = filePath;
                lastAutoSuccessName = fileName;
                lastAutoSuccessSize = size;
            }
            try { AddRecordLocked(NewRecordLocked("success", currentKind, currentTrigger, fileName, size, sha256, kvEntries, photoRecords, photoCount, photosIncluded, "")); } catch { }
            SaveStateLocked();
            if (currentKind == "auto" && settings.AutoRotate)
                RotateAutoLocked(activeDir, filePath, settings.Keep);
            tcs = activeTcs;
            running = false;
            uploadInProgress = false;
            pending = null;
            activeTcs = null;
            currentRequestId = "";
        }

        void RotateAutoLocked(string dir, string currentPath, int keep)
        {
            try
            {
                if (!Directory.Exists(dir)) return;
                var autos = new List<FileInfo>();
                foreach (string f in Directory.GetFiles(dir, "Ekspertiza-auto-*.json"))
                {
                    try
                    {
                        var fi = new FileInfo(f);
                        if (!string.Equals(fi.FullName, currentPath, StringComparison.OrdinalIgnoreCase)) autos.Add(fi);
                    }
                    catch { }
                }
                autos.Sort(delegate(FileInfo a, FileInfo b)
                {
                    int c = b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc);
                    return c != 0 ? c : StringComparer.OrdinalIgnoreCase.Compare(b.Name, a.Name);
                });
                int allowedOthers = Math.Max(0, keep - 1); // current backup is always preserved
                int kept = 1, removed = 0;
                foreach (FileInfo fi in autos)
                {
                    if (kept - 1 < allowedOthers)
                    {
                        kept++;
                        continue;
                    }
                    try { fi.Delete(); removed++; log.Info("Auto backup rotated out: " + fi.Name); }
                    catch (Exception e) { log.Warn("Old auto backup could not be removed (" + fi.Name + "): " + e.Message); }
                }
                if (removed > 0) log.Info("Auto backup rotation kept " + kept + ", removed " + removed + " old automatic backup(s); manual/safety copies untouched.");
            }
            catch (Exception e) { log.Warn("Auto backup rotation failed: " + e.Message); }
        }

        // ---------------- HTTP API ----------------

        public bool TryHandle(MigrationRequest req)
        {
            if (req == null || string.IsNullOrEmpty(req.Path) || !req.Path.StartsWith("/api/backup/", StringComparison.OrdinalIgnoreCase)) return false;
            try
            {
                if (!HostAllowed(req)) { WriteJson(req, 403, ErrorObject("forbidden-host", "Nedozvoljen lokalni Host.")); return true; }
                if (!TokenValid(req)) { WriteJson(req, 403, ErrorObject("forbidden-token", "Nedozvoljena backup sesija.")); return true; }
                string action = req.Path.Substring("/api/backup/".Length).Trim('/').ToLowerInvariant();
                string method = (req.Method ?? "").ToUpperInvariant();
                if (action == "ready" && method == "POST") { HandleReady(req); return true; }
                if (action == "heartbeat" && method == "POST") { HandleHeartbeat(req); return true; }
                if (action == "unavailable" && method == "POST") { HandleUnavailable(req); return true; }
                if (action == "next" && method == "GET") { HandleNext(req); return true; }
                if (action == "upload" && method == "POST") { HandleUpload(req); return true; }
                if (action == "error" && method == "POST") { HandleError(req); return true; }
                if (action == "status" && method == "GET") { WriteJson(req, 200, StatusDictionary()); return true; }
                if (action == "settings" && method == "GET") { WriteJson(req, 200, SettingsResponse()); return true; }
                if (action == "settings" && method == "POST") { HandleSettings(req); return true; }
                if (action == "request" && method == "POST") { HandleRequest(req); return true; }
                WriteJson(req, 404, ErrorObject("not-found", "Nepoznata backup ruta."));
            }
            catch (Exception e)
            {
                log.Warn("Backup API error: " + e.Message);
                try { WriteJson(req, 500, ErrorObject("backup-api-error", "Backup API greška: " + e.Message)); } catch { }
            }
            return true;
        }

        bool HostAllowed(MigrationRequest req)
        {
            string host;
            if (req.Headers == null || !req.Headers.TryGetValue("Host", out host) || string.IsNullOrEmpty(host)) return false;
            if (!string.Equals(host.Trim(), "127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture), StringComparison.OrdinalIgnoreCase)) return false;
            string origin;
            if (req.Headers.TryGetValue("Origin", out origin) && !string.IsNullOrEmpty(origin)
                && !string.Equals(origin.Trim(), baseUrl, StringComparison.OrdinalIgnoreCase)) return false;
            return true;
        }

        bool TokenValid(MigrationRequest req)
        {
            string supplied;
            if (req.Headers == null || !req.Headers.TryGetValue("X-Backup-Token", out supplied) || string.IsNullOrEmpty(supplied)) return false;
            return FixedTimeEquals(supplied.Trim(), Token);
        }

        static bool FixedTimeEquals(string a, string b)
        {
            if (a == null || b == null) return false;
            byte[] x = Encoding.UTF8.GetBytes(a), y = Encoding.UTF8.GetBytes(b);
            if (x.Length != y.Length) return false;
            int diff = 0;
            for (int i = 0; i < x.Length; i++) diff |= x[i] ^ y[i];
            return diff == 0;
        }

        void HandleReady(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req, MaxSmallBodyBytes);
            if (body == null) return;
            lock (gate) TouchSessionLocked();
            log.Info("Backup agent ready (application page loaded).");
            WriteJson(req, 200, OkDictionary());
            Notify();
            QueueCheck("app-ready");
        }

        void HandleHeartbeat(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req, MaxSmallBodyBytes);
            if (body == null) return;
            bool becameReady;
            lock (gate)
            {
                becameReady = !AppReadyLocked();
                TouchSessionLocked();
            }
            var res = OkDictionary();
            res["appReady"] = true;
            WriteJson(req, 200, res);
            if (becameReady)
            {
                log.Info("Backup agent heartbeat received; application session ready.");
                Notify();
                QueueCheck("app-ready");
            }
        }

        void HandleUnavailable(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req, MaxSmallBodyBytes);
            if (body == null) return;
            string reason = "Aplikaciona sesija je zatvorena.";
            if (body.Length > 0)
            {
                try
                {
                    var o = MiniJson.AsObject(MiniJson.Parse(Encoding.UTF8.GetString(body)));
                    string supplied = o == null ? "" : (MiniJson.GetString(o, "reason", "") ?? "");
                    if (!string.IsNullOrEmpty(supplied))
                    {
                        if (supplied.Length > 200) supplied = supplied.Substring(0, 200);
                        reason = supplied;
                    }
                }
                catch { }
            }
            MarkAppUnavailable(reason);
            WriteJson(req, 200, OkDictionary());
        }

        void HandleNext(MigrationRequest req)
        {
            bool becameReady = false;
            Dictionary<string, object> requestObj = null;
            bool isRunning;
            lock (gate)
            {
                becameReady = !AppReadyLocked();
                TouchSessionLocked();
                if (running && pending != null && !uploadInProgress)
                {
                    requestObj = new Dictionary<string, object>();
                    requestObj["id"] = pending.Id;
                    requestObj["kind"] = pending.Kind;
                    requestObj["trigger"] = pending.Trigger;
                    requestObj["includePhotos"] = pending.IncludePhotos;
                    requestObj["requestedAtUtc"] = pending.RequestedAtUtc;
                }
                isRunning = running;
            }
            var res = OkDictionary();
            res["request"] = requestObj;
            res["running"] = isRunning;
            WriteJson(req, 200, res);
            if (becameReady)
            {
                log.Info("Backup agent connected via /next; application ready.");
                Notify();
                QueueCheck("app-ready");
            }
        }

        Dictionary<string, object> SettingsResponse()
        {
            var res = OkDictionary();
            res["settings"] = SettingsDictionary(GetSettings());
            res["status"] = StatusDictionary();
            return res;
        }

        void HandleSettings(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req, MaxSmallBodyBytes);
            if (body == null) return;
            Dictionary<string, object> o;
            try { o = MiniJson.AsObject(MiniJson.Parse(Encoding.UTF8.GetString(body))); }
            catch (Exception) { WriteJson(req, 400, ErrorObject("invalid-json", "Neispravan JSON.")); return; }
            if (o == null) { WriteJson(req, 400, ErrorObject("invalid-json", "Očekuje se JSON objekat.")); return; }
            BackupSettings cur = GetSettings();
            BackupSettings ns = cur.Clone();
            if (o.ContainsKey("enabled")) ns.Enabled = MiniJson.GetBool(o, "enabled", ns.Enabled);
            if (o.ContainsKey("directory")) ns.Directory = MiniJson.GetString(o, "directory", ns.Directory) ?? ns.Directory;
            else if (o.ContainsKey("folder")) ns.Directory = MiniJson.GetString(o, "folder", ns.Directory) ?? ns.Directory;
            else if (o.ContainsKey("backupDirectory")) ns.Directory = MiniJson.GetString(o, "backupDirectory", ns.Directory) ?? ns.Directory;
            if (o.ContainsKey("keep")) ns.Keep = (int)Math.Max(1L, Math.Min(1000L, MiniJson.GetLong(o, "keep", ns.Keep)));
            else if (o.ContainsKey("maxBackups")) ns.Keep = (int)Math.Max(1L, Math.Min(1000L, MiniJson.GetLong(o, "maxBackups", ns.Keep)));
            if (o.ContainsKey("includePhotos")) ns.IncludePhotos = MiniJson.GetBool(o, "includePhotos", ns.IncludePhotos);
            if (o.ContainsKey("autoRotate")) ns.AutoRotate = MiniJson.GetBool(o, "autoRotate", ns.AutoRotate);
            try { UpdateSettings(ns); }
            catch (Exception e)
            {
                WriteJson(req, 409, ErrorObject("invalid-settings", e.Message));
                return;
            }
            WriteJson(req, 200, SettingsResponse());
        }

        void HandleRequest(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req, MaxSmallBodyBytes);
            if (body == null) return;
            Dictionary<string, object> o = null;
            if (body.Length > 0)
            {
                string text = Encoding.UTF8.GetString(body).Trim();
                if (text.Length > 0)
                {
                    try { o = MiniJson.AsObject(MiniJson.Parse(text)); }
                    catch (Exception) { WriteJson(req, 400, ErrorObject("invalid-json", "Neispravan JSON.")); return; }
                    if (o == null) { WriteJson(req, 400, ErrorObject("invalid-json", "Očekuje se JSON objekat.")); return; }
                }
            }
            if (o == null) o = new Dictionary<string, object>();
            string kind = NormalizeKind(MiniJson.GetString(o, "kind", "manual"));
            bool wait = !o.ContainsKey("wait") || MiniJson.GetBool(o, "wait", true);
            BackupSettings s = GetSettings();
            bool includePhotos = o.ContainsKey("includePhotos") ? MiniJson.GetBool(o, "includePhotos", s.IncludePhotos) : s.IncludePhotos;
            bool ready;
            lock (gate) ready = appReady;
            if (!ready)
            {
                WriteJson(req, 409, ErrorObject("app_not_ready", "Aplikacija još nije spremna za bezbedan izvoz podataka."));
                return;
            }
            Task<BackupRunResult> task = RequestBackupAsync(kind, "api", includePhotos);
            if (!wait)
            {
                if (task.IsCompleted)
                {
                    BackupRunResult done = task.IsFaulted ? new BackupRunResult { Ok = false, Code = "backup_failed", Message = "Backup nije pokrenut." } : task.Result;
                    if (done != null && done.Busy) { WriteJson(req, 409, ErrorObject("busy", done.Message)); return; }
                    if (done != null && (done.Code == "app_unavailable" || done.Code == "app_not_ready")) { WriteJson(req, 409, ErrorObject(done.Code, done.Message)); return; }
                    var err = done == null ? new Dictionary<string, object>() : done.ToDictionary();
                    err["ok"] = false;
                    WriteJson(req, done != null && done.Code == "disk_full" ? 507 : 500, err);
                    return;
                }
                string id = "";
                bool accepted = false;
                lock (gate) { id = currentRequestId ?? ""; accepted = running && !string.IsNullOrEmpty(id); }
                var res = OkDictionary();
                res["accepted"] = accepted;
                res["id"] = id;
                res["busy"] = !accepted;
                if (!accepted) res["message"] = "Backup trenutno nije moguće pokrenuti.";
                WriteJson(req, accepted ? 200 : 409, res);
                return;
            }
            BackupRunResult r = task.GetAwaiter().GetResult();
            if (r.Ok) { WriteJson(req, 200, r.ToDictionary()); return; }
            var errObj = r.ToDictionary();
            errObj["ok"] = false;
            int status = (r.Busy || r.Code == "app_unavailable" || r.Code == "app_not_ready") ? 409 : (r.Code == "disk_full" ? 507 : 500);
            WriteJson(req, status, errObj);
        }

        void HandleError(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req, MaxSmallBodyBytes);
            if (body == null) return;
            Dictionary<string, object> o;
            try { o = MiniJson.AsObject(MiniJson.Parse(Encoding.UTF8.GetString(body))); }
            catch (Exception) { WriteJson(req, 400, ErrorObject("invalid-json", "Neispravan JSON.")); return; }
            string id = o == null ? "" : (MiniJson.GetString(o, "id", "") ?? "");
            string msg = o == null ? "Nepoznata greška u aplikaciji." : (MiniJson.GetString(o, "message", "Backup nije uspeo.") ?? "Backup nije uspeo.");
            msg = LogSanitizer.Sanitize(msg);
            if (msg.Length > 2000) msg = msg.Substring(0, 2000);
            FailActiveIfCurrent(id, "app_error", msg);
            WriteJson(req, 200, OkDictionary());
        }

        void HandleUpload(MigrationRequest req)
        {
            string id = QueryParam(req.Query, "id");
            string dir = "";
            string activeId = "";
            string rejectCode = "", rejectMessage = "";
            lock (gate)
            {
                if (!running || string.IsNullOrEmpty(currentRequestId)) { rejectCode = "no-active-request"; rejectMessage = "Nema aktivnog backup zahteva."; }
                else if (string.IsNullOrEmpty(id) || !string.Equals(id, currentRequestId, StringComparison.Ordinal)) { rejectCode = "wrong-request"; rejectMessage = "ID backup zahteva se ne poklapa."; }
                else if (uploadInProgress) { rejectCode = "upload-in-progress"; rejectMessage = "Backup prenos je već u toku."; }
                else if (!AppReadyLocked()) { rejectCode = "app_not_ready"; rejectMessage = "Aplikacija nije spremna."; }
                else
                {
                    uploadInProgress = true;
                    activeId = currentRequestId;
                    dir = activeDir;
                    TouchSessionLocked();
                }
            }
            if (!string.IsNullOrEmpty(rejectCode))
            {
                DrainRequestBody(req, 16L * 1024 * 1024);
                WriteJson(req, 409, ErrorObject(rejectCode, rejectMessage));
                return;
            }
            string tmp = null;
            string movedFinalPath = null;
            bool handedToSuccess = false;
            try
            {
                string ct;
                if (!req.Headers.TryGetValue("Content-Type", out ct) || ct == null
                    || ct.IndexOf("application/json", StringComparison.OrdinalIgnoreCase) < 0)
                    throw new InvalidOperationException("content_type");
                if (req.Headers.ContainsKey("Transfer-Encoding"))
                    throw new InvalidOperationException("chunked_unsupported");
                long length;
                string lt;
                if (!req.Headers.TryGetValue("Content-Length", out lt) || !long.TryParse(lt, NumberStyles.Integer, CultureInfo.InvariantCulture, out length) || length <= 0)
                    throw new InvalidOperationException("content_length");
                if (length > MaxUploadBytes) throw new InvalidOperationException("too_large");
                CheckUploadActive(activeId);
                Directory.CreateDirectory(dir);
                CleanupStaleParts(dir);
                try
                {
                    long free = GetFreeBytes(dir);
                    if (free < freeReserveBytes || length > free - freeReserveBytes)
                        throw new IOException("disk_full: Nema dovoljno slobodnog prostora na disku za backup (rezerva " + FormatSize(freeReserveBytes) + ", slobodno " + FormatSize(free) + ").");
                }
                catch (IOException) { throw; }
                catch (Exception e) { log.Warn("Free space check failed: " + e.Message); }
                tmp = Path.Combine(dir, ".ekspertiza-backup-" + activeId + ".part");
                TryDelete(tmp);
                long total = 0;
                byte[] hash;
                try { if (req.Stream.CanTimeout) req.Stream.ReadTimeout = 60000; } catch { }
                using (var sha = SHA256.Create())
                using (var fs = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    int initial = Math.Min(req.InitialBodyLength, (int)Math.Min(length, int.MaxValue));
                    if (initial > 0)
                    {
                        CheckUploadActive(activeId);
                        fs.Write(req.InitialBody, req.InitialBodyOffset, initial);
                        sha.TransformBlock(req.InitialBody, req.InitialBodyOffset, initial, null, 0);
                    }
                    total = initial;
                    byte[] buf = new byte[65536];
                    while (total < length)
                    {
                        CheckUploadActive(activeId);
                        int want = (int)Math.Min(buf.Length, length - total);
                        int n = req.Stream.Read(buf, 0, want);
                        if (n <= 0) throw new IOException("Prenos backup-a je prekinut.");
                        CheckUploadActive(activeId);
                        fs.Write(buf, 0, n);
                        sha.TransformBlock(buf, 0, n, null, 0);
                        total += n;
                    }
                    sha.TransformFinalBlock(new byte[0], 0, 0);
                    hash = sha.Hash;
                    fs.Flush(true);
                }
                string shaHex = ToHex(hash);
                CleanupStalePartsExcept(dir, tmp);

                if (validationDelayMs > 0) WaitWithCancel(activeId, validationDelayMs);
                CheckUploadActive(activeId);
                bool requestIncludePhotos;
                lock (gate)
                {
                    if (!UploadActiveLocked(activeId))
                        throw new OperationAbortedException("backup_canceled", "Backup zahtev je prekinut pre validacije.");
                    requestIncludePhotos = currentIncludePhotos;
                }
                int kvEntries, photoRecords, photoCount;
                string validationError;
                if (!ValidateSnapshotFile(tmp, requestIncludePhotos, out kvEntries, out photoRecords, out photoCount, out validationError))
                    throw new InvalidOperationException("invalid_backup: " + validationError);
                CheckUploadActive(activeId);

                TaskCompletionSource<BackupRunResult> tcs = null;
                BackupRunResult result = null;
                string finalName = null;
                long size = 0;
                lock (gate)
                {
                    if (!UploadActiveLocked(activeId))
                        throw new OperationAbortedException("backup_canceled", "Backup zahtev je prekinut pre finalizacije.");
                    if (finalizeDelayMs > 0) Thread.Sleep(finalizeDelayMs);
                    string kind = currentKind;
                    bool photosForFinal = currentIncludePhotos;
                    DateTime nowLocal = DateTime.Now;
                    string createdAtUtc = UtcNowText();
                    finalName = UniqueBackupName(dir, KindPrefix(kind), nowLocal);
                    string finalPath = Path.Combine(dir, finalName);
                    FoundationMove(tmp, finalPath);
                    tmp = null;
                    movedFinalPath = finalPath;
                    size = new FileInfo(finalPath).Length;
                    FinishActiveSuccessLocked(activeId, finalName, finalPath, size, shaHex, kvEntries, photoRecords, photoCount, photosForFinal, createdAtUtc, out tcs, out result);
                    if (result == null)
                    {
                        TryDelete(finalPath);
                        movedFinalPath = null;
                        throw new OperationAbortedException("backup_canceled", "Backup zahtev je otkazan pre završetka.");
                    }
                }
                handedToSuccess = true;
                movedFinalPath = null;
                log.Info("Backup saved: kind=" + result.Kind + ", file=" + finalName + ", size=" + size + ", sha256=" + shaHex
                    + ", kv=" + kvEntries + ", photoRecords=" + photoRecords + ", photos=" + photoCount);
                if (tcs != null) tcs.TrySetResult(result);
                Notify();
                WriteJson(req, 200, result.ToDictionary());
            }
            catch (OperationAbortedException oae)
            {
                if (!string.IsNullOrEmpty(tmp)) TryDelete(tmp);
                if (!handedToSuccess && !string.IsNullOrEmpty(movedFinalPath)) TryDelete(movedFinalPath);
                bool stillActive;
                lock (gate) stillActive = running && string.Equals(currentRequestId, activeId, StringComparison.Ordinal);
                if (stillActive) DeferActiveIfCurrent(activeId, oae.Message);
                DrainRequestBody(req, 16L * 1024 * 1024);
                try { WriteJson(req, oae.Status, ErrorObject(oae.Code, oae.Message)); } catch { }
            }
            catch (Exception e)
            {
                if (!string.IsNullOrEmpty(tmp)) TryDelete(tmp);
                if (!handedToSuccess && !string.IsNullOrEmpty(movedFinalPath)) TryDelete(movedFinalPath);
                string msg = FriendlyUploadError(e);
                string code = ClassifyUploadError(e);
                if (!handedToSuccess)
                {
                    TaskCompletionSource<BackupRunResult> tcs = null;
                    BackupRunResult result = null;
                    lock (gate)
                    {
                        if (running && currentRequestId == activeId)
                        {
                            result = new BackupRunResult { Ok = false, Code = code, Message = msg, Id = activeId, Kind = currentKind, Trigger = currentTrigger, PhotosIncluded = currentIncludePhotos };
                            lastAttemptAtUtc = UtcNowText();
                            lastAttemptStatus = "failed";
                            lastAttemptTrigger = currentTrigger;
                            lastAttemptKind = currentKind;
                            lastError = msg;
                            lastAttemptSize = 0;
                            if (currentKind == "auto") nextAutoRetryUtc = DateTime.UtcNow.AddSeconds(retrySeconds);
                            AddRecordLocked(NewRecordLocked("failed", currentKind, currentTrigger, "", 0, "", 0, 0, 0, currentIncludePhotos, msg));
                            SaveStateLocked();
                            tcs = activeTcs;
                            running = false;
                            uploadInProgress = false;
                            pending = null;
                            activeTcs = null;
                            currentRequestId = "";
                        }
                    }
                    if (result != null)
                    {
                        log.Warn("Backup upload failed [" + code + "]: " + msg);
                        DrainRequestBody(req, 16L * 1024 * 1024);
                        try { WriteJson(req, code == "disk_full" ? 507 : (code == "too_large" ? 413 : (code == "invalid_backup" || code == "content_type" || code == "content_length" || code == "chunked_unsupported" ? 400 : 500)), ErrorObject(code, msg)); } catch { }
                        if (tcs != null) tcs.TrySetResult(result);
                        Notify();
                    }
                    else
                    {
                        DrainRequestBody(req, 16L * 1024 * 1024);
                        try { WriteJson(req, 500, ErrorObject(code, msg)); } catch { }
                    }
                }
            }
        }

        static void DrainRequestBody(MigrationRequest req, long maxBytes)
        {
            try
            {
                long length = 0;
                string lt;
                if (req == null || req.Headers == null || !req.Headers.TryGetValue("Content-Length", out lt)
                    || !long.TryParse(lt, NumberStyles.Integer, CultureInfo.InvariantCulture, out length) || length <= 0) return;
                long remaining = Math.Max(0L, length - Math.Max(0, req.InitialBodyLength));
                if (remaining <= 0) return;
                if (remaining > maxBytes)
                {
                    // Best effort only: do not block on an oversized/broken body.
                    remaining = Math.Min(remaining, maxBytes);
                }
                try { if (req.Stream != null && req.Stream.CanTimeout) req.Stream.ReadTimeout = 500; } catch { }
                byte[] buf = new byte[16384];
                while (remaining > 0)
                {
                    int n = req.Stream.Read(buf, 0, (int)Math.Min(buf.Length, remaining));
                    if (n <= 0) break;
                    remaining -= n;
                }
            }
            catch { }
        }

        static void FoundationMove(string source, string dest)
        {
            if (File.Exists(dest)) throw new IOException("Odredišni backup fajl već postoji.");
            File.Move(source, dest);
        }

        static string ClassifyUploadError(Exception e)
        {
            string m = e == null ? "" : (e.Message ?? "");
            if (m.StartsWith("invalid_backup")) return "invalid_backup";
            if (m.StartsWith("disk_full")) return "disk_full";
            if (m == "content_type") return "content_type";
            if (m == "chunked_unsupported") return "chunked_unsupported";
            if (m == "content_length") return "content_length";
            if (m == "too_large") return "too_large";
            if (e is IOException)
            {
                int hr = e.HResult & 0xFFFF;
                if (hr == 39 || hr == 112 || m.IndexOf("prostora", StringComparison.OrdinalIgnoreCase) >= 0 || m.IndexOf("disk full", StringComparison.OrdinalIgnoreCase) >= 0)
                    return "disk_full";
            }
            return "backup_failed";
        }

        static string FriendlyUploadError(Exception e)
        {
            string m = e == null ? "" : (e.Message ?? "");
            if (m.StartsWith("invalid_backup")) return m.Substring("invalid_backup".Length).TrimStart(':', ' ');
            if (m.StartsWith("disk_full")) return m.Substring("disk_full".Length).TrimStart(':', ' ');
            if (m == "content_type") return "Neispravan Content-Type backup upload-a.";
            if (m == "chunked_unsupported") return "Chunked prenos nije podržan za backup.";
            if (m == "content_length") return "Nedostaje ispravna Content-Length vrednost.";
            if (m == "too_large") return "Backup je veći od dozvoljenog maksimuma.";
            return "Backup nije sačuvan: " + m;
        }

        static string KindPrefix(string kind)
        {
            if (kind == "auto") return "auto";
            if (kind == "safety") return "safety";
            return "manual";
        }

        static string UniqueBackupName(string dir, string prefix, DateTime localNow)
        {
            string baseName = "Ekspertiza-" + prefix + "-" + localNow.ToString("yyyy-MM-dd_HHmmss", CultureInfo.InvariantCulture);
            string name = baseName + ".json";
            int n = 2;
            while (File.Exists(Path.Combine(dir, name))) name = baseName + "-" + (n++).ToString(CultureInfo.InvariantCulture) + ".json";
            return name;
        }

        static bool ValidateSnapshotFile(string path, bool? includePhotos, out int kvEntries, out int photoRecords, out int photoCount, out string error)
        {
            kvEntries = 0;
            photoRecords = 0;
            photoCount = 0;
            error = "";
            try
            {
                string text = File.ReadAllText(path, Encoding.UTF8);
                var o = MiniJson.AsObject(MiniJson.Parse(text));
                if (o == null) { error = "Backup nije JSON objekat."; return false; }
                if ((MiniJson.GetString(o, "format", "") ?? "") != "ekspertiza-backup") { error = "Nepoznat format backup-a (očekivano „ekspertiza-backup“)."; return false; }
                if (!o.ContainsKey("version")) { error = "Nedostaje verzija backup formata."; return false; }
                if (MiniJson.GetLong(o, "version", 0L) != 5L) { error = "Nepodržana verzija backup formata."; return false; }
                bool? declaredPhotos = null;
                if (o.ContainsKey("photosIncluded"))
                {
                    object pv = o["photosIncluded"];
                    if (pv is bool) declaredPhotos = (bool)pv;
                    else { error = "Polje photosIncluded nije logička vrednost."; return false; }
                }
                if (includePhotos == true && declaredPhotos != true) { error = "Backup ne sadrži fotografije i priloge (photosIncluded nije true)."; return false; }
                if (includePhotos == false && declaredPhotos == true) { error = "Backup sadrži fotografije suprotno izabranoj opciji."; return false; }
                if (!o.ContainsKey("kv")) { error = "Nedostaje niz kv zapisa."; return false; }
                List<object> kv = MiniJson.AsArray(o["kv"]);
                if (kv == null) { error = "Polje kv nije niz."; return false; }
                if (kv.Count == 0) { error = "Backup nema nijedan kv zapis."; return false; }
                foreach (object item in kv)
                {
                    var ko = item as Dictionary<string, object>;
                    if (ko == null) { error = "Neispravan kv zapis u backup-u."; return false; }
                    string key = MiniJson.GetString(ko, "key", "");
                    if (string.IsNullOrEmpty(key)) { error = "Kv zapis nema ispravan ključ."; return false; }
                    if (!ko.ContainsKey("value")) { error = "Kv zapis nema vrednost."; return false; }
                    kvEntries++;
                }
                if (!o.ContainsKey("photos")) { error = "Nedostaje niz fotografija."; return false; }
                List<object> photos = MiniJson.AsArray(o["photos"]);
                if (photos == null) { error = "Polje photos nije niz."; return false; }
                foreach (object item in photos)
                {
                    var po = item as Dictionary<string, object>;
                    if (po == null) { error = "Neispravan zapis fotografija u backup-u."; return false; }
                    string key = MiniJson.GetString(po, "key", "");
                    if (string.IsNullOrEmpty(key)) { error = "Zapis fotografija nema ispravan ključ."; return false; }
                    List<object> list = MiniJson.AsArray(po.ContainsKey("photos") ? po["photos"] : null);
                    if (list == null) { error = "Zapis fotografija nema niz photos."; return false; }
                    foreach (object p in list)
                    {
                        var pmo = p as Dictionary<string, object>;
                        if (pmo == null) { error = "Neispravna stavka fotografije."; return false; }
                        string d = MiniJson.GetString(pmo, "d", "");
                        if (string.IsNullOrEmpty(d)) { error = "Fotografija nema podatke slike."; return false; }
                        photoCount++;
                    }
                    photoRecords++;
                }
                return true;
            }
            catch (Exception e) { error = "Backup nije čitljiv JSON: " + e.Message; return false; }
        }

        byte[] ReadSmallBody(MigrationRequest req, long max)
        {
            long length = 0;
            string lt;
            if (req.Headers.TryGetValue("Content-Length", out lt))
            {
                if (!long.TryParse(lt, NumberStyles.Integer, CultureInfo.InvariantCulture, out length) || length < 0)
                {
                    WriteJson(req, 400, ErrorObject("content-length", "Neispravna Content-Length."));
                    return null;
                }
            }
            else if (req.InitialBodyLength > 0) length = req.InitialBodyLength;
            if (length > max) { WriteJson(req, 413, ErrorObject("too-large", "Telo zahteva je preveliko.")); return null; }
            using (var ms = new MemoryStream())
            {
                int initial = Math.Min(req.InitialBodyLength, (int)Math.Min(length, int.MaxValue));
                if (initial > 0) ms.Write(req.InitialBody, req.InitialBodyOffset, initial);
                long total = initial;
                byte[] buf = new byte[16384];
                while (total < length)
                {
                    int want = (int)Math.Min(buf.Length, length - total);
                    int n = req.Stream.Read(buf, 0, want);
                    if (n <= 0) break;
                    ms.Write(buf, 0, n);
                    total += n;
                }
                if (total != length) { WriteJson(req, 400, ErrorObject("incomplete-body", "Nepotpuno telo zahteva.")); return null; }
                return ms.ToArray();
            }
        }

        static string QueryParam(string query, string name)
        {
            if (string.IsNullOrEmpty(query)) return "";
            foreach (string part in query.Split('&'))
            {
                if (string.IsNullOrEmpty(part)) continue;
                int eq = part.IndexOf('=');
                string k = eq >= 0 ? part.Substring(0, eq) : part;
                if (!string.Equals(k, name, StringComparison.OrdinalIgnoreCase)) continue;
                string v = eq >= 0 ? part.Substring(eq + 1) : "";
                try { return Uri.UnescapeDataString(v.Replace('+', ' ')); } catch { return v; }
            }
            return "";
        }

        static string ToHex(byte[] bytes)
        {
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes) sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
            return sb.ToString();
        }

        static Dictionary<string, object> OkDictionary()
        {
            var o = new Dictionary<string, object>();
            o["ok"] = true;
            return o;
        }

        static Dictionary<string, object> ErrorObject(string code, string message)
        {
            var err = new Dictionary<string, object>();
            err["code"] = code;
            err["message"] = message;
            var o = new Dictionary<string, object>();
            o["ok"] = false;
            o["error"] = err;
            return o;
        }

        static void WriteJson(MigrationRequest req, int status, Dictionary<string, object> obj)
        {
            byte[] body = Encoding.UTF8.GetBytes(MiniJson.Stringify(obj));
            string reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 403 ? "Forbidden" : status == 404 ? "Not Found" : status == 409 ? "Conflict" : status == 413 ? "Payload Too Large" : status == 415 ? "Unsupported Media Type" : status == 507 ? "Insufficient Storage" : "Error";
            string headers = "HTTP/1.1 " + status.ToString(CultureInfo.InvariantCulture) + " " + reason
                + "\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + body.Length.ToString(CultureInfo.InvariantCulture)
                + "\r\nCache-Control: no-store\r\nPragma: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
            byte[] hb = Encoding.ASCII.GetBytes(headers);
            req.Stream.Write(hb, 0, hb.Length);
            if (req.Method != "HEAD") req.Stream.Write(body, 0, body.Length);
            req.Stream.Flush();
        }
    }
}
