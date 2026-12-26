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
        public bool ExternalServerMode = false;
        public string ExternalServerMessage = "";
        public bool BackupAvailable = true;
        public int ActivePages = 0;
        public bool WindowMinimized = false;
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

        readonly string stateDir, settingsPath, statePath, journalPath, baseUrl;
        readonly int port;
        readonly Logger log;
        readonly object gate = new object();
        readonly int timeoutMs, uploadTimeoutMs, retrySeconds, tickMs, sessionStaleMs;
        readonly int validationDelayMs, finalizeDelayMs, listDelayMs;
        readonly bool crashAfterMove;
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
        readonly Dictionary<string, PageSession> pageSessions = new Dictionary<string, PageSession>(StringComparer.Ordinal);
        bool appWindowMinimized = false;
        bool externalServerMode = false;
        string externalServerReason = "";
        internal ArchiveService Archive;
        bool archiveV54Mode = false;
        public void AttachArchive(ArchiveService archiveService)
        {
            Archive = archiveService;
            if (archiveService != null && externalServerMode) archiveService.MarkExternalMode(externalServerReason);
        }
        const string DefaultPageId = "default";
        bool running = false, uploadInProgress = false;
        string currentRequestId = "", currentKind = "", currentTrigger = "", activeDir = "";
        bool currentIncludePhotos = true;
        DateTime uploadDeadlineUtc = DateTime.MinValue;
        DateTime autoInvalidatedBeforeUtc = DateTime.MinValue;
        PendingRequest pending = null;
        TaskCompletionSource<BackupRunResult> activeTcs = null;
        int checkInFlight = 0;

        readonly object filesGate = new object();
        List<BackupFileEntry> cachedFiles = new List<BackupFileEntry>();
        string filesCachedDir = "";
        DateTime filesCachedUtc = DateTime.MinValue;
        bool filesRefreshPending = false;
        int filesRefreshRunning = 0;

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

        internal class BackupPersistenceException : Exception
        {
            public BackupPersistenceException(string message, Exception inner = null) : base(message, inner) { }
        }

        class PendingRequest
        {
            public string Id = "";
            public string Kind = "auto";
            public string Trigger = "";
            public bool IncludePhotos = true;
            public string RequestedAtUtc = "";
            public string ClaimedPageId = "";
        }

        class PageSession
        {
            public DateTime LastSeenUtc = DateTime.MinValue;
            public string LastEvent = "";
        }

        public event Action Changed;

        public bool AgentTokenExposed { get { return !agentSuppressed; } }

        public bool ExternalServerMode
        {
            get { lock (gate) return externalServerMode; }
        }

        public bool ArchiveV54Enabled { get { return archiveV54Mode; } }

        public bool AppSessionReady
        {
            get { lock (gate) { ExpireSessionIfStaleLocked(); return appReady && !externalServerMode; } }
        }

        public void PersistState()
        {
            lock (gate)
            {
                try { SaveStateLocked(); } catch (Exception e) { try { log.Warn("Backup state could not be saved: " + e.Message); } catch { } }
            }
        }

        public void RecordArchiveBackup(string kind, string trigger, string fileName, string filePath, long size, string sha256,
            int kvEntries, int photoRecords, int photoCount, bool photosIncluded, string createdAtUtc)
        {
            lock (gate)
            {
                try
                {
                    ApplySuccessStateLocked(kind, trigger, fileName, filePath, size, sha256, kvEntries, photoRecords, photoCount, photosIncluded, createdAtUtc);
                    SaveStateLocked();
                }
                catch (Exception e) { try { log.Warn("Archive backup state could not be saved: " + e.Message); } catch { } }
            }
            Notify();
        }

        public string ExternalServerMessage
        {
            get { lock (gate) return externalServerReason ?? ""; }
        }

        public BackupService(string stateDirPath, LauncherConfig cfg, Dictionary<string, string> opt, Logger logger)
        {
            stateDir = Path.GetFullPath(stateDirPath);
            settingsPath = Path.Combine(stateDir, "backup-settings.json");
            statePath = Path.Combine(stateDir, "backup-state.json");
            journalPath = Path.Combine(stateDir, "backup-journal.json");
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
            int uploadTimeoutSec = ParseIntOpt(opt, "backup-upload-timeout-seconds", Math.Max(1, timeoutSec));
            if (uploadTimeoutSec < 1) uploadTimeoutSec = 1;
            if (uploadTimeoutSec > 86400) uploadTimeoutSec = 86400;
            uploadTimeoutMs = uploadTimeoutSec * 1000;
            validationDelayMs = Math.Max(0, Math.Min(10000, ParseIntOpt(opt, "backup-validation-delay-ms", 0)));
            finalizeDelayMs = Math.Max(0, Math.Min(10000, ParseIntOpt(opt, "backup-finalize-delay-ms", 0)));
            listDelayMs = Math.Max(0, Math.Min(10000, ParseIntOpt(opt, "backup-list-delay-ms", 0)));
            crashAfterMove = opt.ContainsKey("backup-crash-after-move");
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
            archiveV54Mode = opt.ContainsKey("archive-v54") || opt.ContainsKey("archive-dir") || (cfg != null && cfg.ArchiveV54);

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
                + ", sessionStaleMs=" + sessionStaleMs.ToString(CultureInfo.InvariantCulture)
                + ", uploadTimeoutMs=" + uploadTimeoutMs.ToString(CultureInfo.InvariantCulture));
            if (!agentSuppressed) RecoverUploadJournal();
            RequestFilesRefresh(true);

            scheduler = new Timer(SchedulerTick, null, 1000, tickMs);
        }

        // ---------------- application session lifecycle ----------------

        bool UploadActiveLocked(string id)
        {
            return running && uploadInProgress && string.Equals(currentRequestId, id, StringComparison.Ordinal);
        }

        bool UploadDeadlineExpired(DateTime deadlineUtc)
        {
            return deadlineUtc != DateTime.MinValue && DateTime.UtcNow >= deadlineUtc;
        }

        int UploadRemainingMs(DateTime deadlineUtc)
        {
            if (deadlineUtc == DateTime.MinValue) return Math.Min(60000, uploadTimeoutMs);
            double ms = (deadlineUtc - DateTime.UtcNow).TotalMilliseconds;
            if (ms <= 0) return 0;
            return (int)Math.Min((double)int.MaxValue, Math.Max(1.0, ms));
        }

        string UploadTimeoutMessage()
        {
            return "Backup upload je prekoračio dozvoljeno vreme (" + (uploadTimeoutMs / 1000).ToString(CultureInfo.InvariantCulture) + " s) i prekinut je.";
        }

        void CheckUploadActiveLocked(string id, DateTime deadlineUtc)
        {
            if (UploadDeadlineExpired(deadlineUtc))
                throw new OperationAbortedException("upload_timeout", UploadTimeoutMessage(), 408);
            if (!UploadActiveLocked(id))
                throw new OperationAbortedException("backup_canceled", "Backup zahtev je prekinut.", 409);
        }

        void CheckUploadActiveLocked(string id)
        {
            CheckUploadActiveLocked(id, uploadDeadlineUtc);
        }

        void CheckUploadActive(string id)
        {
            lock (gate) CheckUploadActiveLocked(id);
        }

        void CheckUploadActive(string id, DateTime deadlineUtc)
        {
            lock (gate) CheckUploadActiveLocked(id, deadlineUtc);
        }

        int UploadReadTimeoutMs(string id, DateTime deadlineUtc)
        {
            lock (gate)
            {
                CheckUploadActiveLocked(id, deadlineUtc);
                int ms = UploadRemainingMs(deadlineUtc);
                if (ms <= 0) throw new OperationAbortedException("upload_timeout", UploadTimeoutMessage(), 408);
                return ms;
            }
        }

        void WaitWithCancel(string id, int delayMs)
        {
            WaitWithCancel(id, delayMs, DateTime.MinValue);
        }

        void WaitWithCancel(string id, int delayMs, DateTime deadlineUtc)
        {
            int left = delayMs;
            while (left > 0)
            {
                CheckUploadActive(id, deadlineUtc);
                int step = Math.Min(50, left);
                Thread.Sleep(step);
                left -= step;
            }
            CheckUploadActive(id, deadlineUtc);
        }

        static string NormalizePageId(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return DefaultPageId;
            string s = raw.Trim();
            if (s.Length > 80) s = s.Substring(0, 80);
            var sb = new StringBuilder(s.Length);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (char.IsLetterOrDigit(c) || c == '_' || c == '-' || c == '.') sb.Append(c);
            }
            return sb.Length == 0 ? DefaultPageId : sb.ToString();
        }

        static string HeaderValue(MigrationRequest req, string name)
        {
            string v;
            if (req == null || req.Headers == null || !req.Headers.TryGetValue(name, out v)) return "";
            return v == null ? "" : v.Trim();
        }

        static string PageIdFromRequest(MigrationRequest req, byte[] jsonBody)
        {
            string id = HeaderValue(req, "X-Backup-Page");
            if (string.IsNullOrEmpty(id)) id = HeaderValue(req, "X-Backup-Tab");
            if (string.IsNullOrEmpty(id) && jsonBody != null && jsonBody.Length > 0)
            {
                try
                {
                    var o = MiniJson.AsObject(MiniJson.Parse(Encoding.UTF8.GetString(jsonBody)));
                    if (o != null)
                    {
                        id = MiniJson.GetString(o, "pageId", "") ?? "";
                        if (string.IsNullOrEmpty(id)) id = MiniJson.GetString(o, "tabId", "") ?? "";
                    }
                }
                catch { }
            }
            if (string.IsNullOrEmpty(id)) id = QueryParam(req == null ? "" : req.Query, "page");
            if (string.IsNullOrEmpty(id)) id = QueryParam(req == null ? "" : req.Query, "pageId");
            return NormalizePageId(id);
        }

        void RefreshLastSeenLocked()
        {
            DateTime max = DateTime.MinValue;
            foreach (var kv in pageSessions)
            {
                if (kv.Value != null && kv.Value.LastSeenUtc > max) max = kv.Value.LastSeenUtc;
            }
            lastAgentSeenUtc = max;
            appReady = pageSessions.Count > 0;
        }

        bool RemoveStalePagesLocked(DateTime now)
        {
            if (appWindowMinimized) return false;
            List<string> remove = null;
            foreach (var kv in pageSessions)
            {
                PageSession ps = kv.Value;
                if (ps == null || (now - ps.LastSeenUtc).TotalMilliseconds > sessionStaleMs)
                {
                    if (remove == null) remove = new List<string>();
                    remove.Add(kv.Key);
                }
            }
            if (remove == null) return false;
            for (int i = 0; i < remove.Count; i++) pageSessions.Remove(remove[i]);
            return true;
        }

        bool IsSessionStaleLocked()
        {
            if (!appReady) return false;
            if (uploadInProgress) return false; // an in-flight upload itself proves the page is alive; heartbeat also runs
            if (externalServerMode) return false;
            if (appWindowMinimized) return false; // minimized WebView2 may throttle page timers; native form/window is alive
            DateTime now = DateTime.UtcNow;
            if (pageSessions.Count > 0)
            {
                if (RemoveStalePagesLocked(now) && pageSessions.Count == 0) return true;
                if (pageSessions.Count > 0)
                {
                    RefreshLastSeenLocked();
                    return false;
                }
            }
            if (lastAgentSeenUtc == DateTime.MinValue) return true;
            return (now - lastAgentSeenUtc).TotalMilliseconds > sessionStaleMs;
        }

        bool ExpireSessionIfStaleLocked()
        {
            if (!IsSessionStaleLocked()) return false;
            appReady = false;
            pageSessions.Clear();
            return true;
        }

        bool AppReadyLocked()
        {
            ExpireSessionIfStaleLocked();
            return appReady;
        }

        void TouchSessionLocked()
        {
            TouchSessionLocked(DefaultPageId, "");
        }

        void TouchSessionLocked(string pageId)
        {
            TouchSessionLocked(pageId, "");
        }

        void TouchSessionLocked(string pageId, string lastEvent)
        {
            if (externalServerMode) return;
            string pid = NormalizePageId(pageId);
            var ps = new PageSession();
            ps.LastSeenUtc = DateTime.UtcNow;
            ps.LastEvent = lastEvent ?? "";
            pageSessions[pid] = ps;
            RefreshLastSeenLocked();
        }

        /// <summary>Native WebView2 window state: minimized pages may throttle JS timers, so session stays ready while minimized.</summary>
        public void SetAppWindowMinimized(bool minimized)
        {
            bool changed = false;
            lock (gate)
            {
                if (appWindowMinimized == minimized) return;
                appWindowMinimized = minimized;
                changed = true;
                if (!minimized && pageSessions.Count > 0)
                {
                    DateTime now = DateTime.UtcNow;
                    foreach (var kv in pageSessions)
                    {
                        if (kv.Value != null) kv.Value.LastSeenUtc = now;
                    }
                    RefreshLastSeenLocked();
                }
            }
            if (changed)
            {
                if (minimized) log.Info("Application window minimized; backup session kept alive despite WebView2 timer throttling.");
                else log.Info("Application window restored; backup session grace refreshed.");
                Notify();
            }
        }

        public void MarkExternalServerMode(string message)
        {
            string msg = string.IsNullOrEmpty(message)
                ? "Backup nije dostupan u režimu postojećeg servera (npr. x.bat)."
                : message;
            lock (gate)
            {
                externalServerMode = true;
                externalServerReason = msg;
                appReady = false;
                lastAgentSeenUtc = DateTime.MinValue;
                pageSessions.Clear();
            }
            if (Archive != null) Archive.MarkExternalMode(msg);
            log.Warn("Backup unavailable: " + msg);
            Notify();
        }

        public void ClearExternalServerMode()
        {
            bool changed = false;
            lock (gate)
            {
                if (!externalServerMode) return;
                externalServerMode = false;
                externalServerReason = "";
                changed = true;
            }
            if (changed)
            {
                if (Archive != null) Archive.ClearExternalMode();
                log.Info("Backup API available again (launcher-owned local server).");
                Notify();
            }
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
                pageSessions.Clear();
                id = currentRequestId ?? "";
            }
            string why = string.IsNullOrEmpty(reason) ? "Aplikacija više nije dostupna." : reason;
            if (Archive != null) Archive.NotifyAppUnavailable();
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
            if (Archive != null) Archive.AppendSettingsLocked(o);
            FileUtil.WriteAllTextAtomic(settingsPath, MiniJson.Stringify(o));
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
                string invalidated = MiniJson.GetString(o, "autoInvalidatedBeforeUtc", "") ?? "";
                autoInvalidatedBeforeUtc = ParseUtc(invalidated, DateTime.MinValue);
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
                    StateBackup snap = CaptureStateLocked();
                    try
                    {
                        lastAttemptStatus = "failed";
                        lastError = "Prethodni backup je prekinut (launcher je zatvoren u toku backup-a).";
                        nextAutoRetryUtc = DateTime.UtcNow;
                        AddRecordLocked(NewRecordLocked("failed", lastAttemptKind, lastAttemptTrigger, "", 0, "", 0, 0, 0, true, lastError));
                        SaveStateLocked();
                        log.Warn("Previous backup was interrupted; stale temporary files are cleaned on start.");
                    }
                    catch (Exception se)
                    {
                        RestoreStateLocked(snap);
                        log.Warn("Interrupted backup state could not be persisted: " + se.Message);
                    }
                }
            }
            catch (Exception e) { log.Warn("Backup state could not be read: " + e.Message); }
        }

        void SaveStateLocked()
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
            o["autoInvalidatedBeforeUtc"] = autoInvalidatedBeforeUtc == DateTime.MinValue ? "" : autoInvalidatedBeforeUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
            o["records"] = records;
            if (Archive != null) Archive.AppendStateLocked(o);
            FileUtil.WriteAllTextAtomic(statePath, MiniJson.Stringify(o));
        }

        class StateBackup
        {
            public string lastSuccessDate, lastSuccessAtUtc, lastSuccessPath, lastSuccessKind, lastSuccessName;
            public long lastSuccessSize;
            public string lastAutoSuccessDate, lastAutoSuccessAtUtc, lastAutoSuccessPath, lastAutoSuccessName;
            public long lastAutoSuccessSize;
            public string lastAttemptAtUtc, lastAttemptStatus, lastAttemptTrigger, lastAttemptKind, lastError;
            public long lastAttemptSize;
            public DateTime nextAutoRetryUtc, autoInvalidatedBeforeUtc;
            public List<Dictionary<string, object>> records;
        }

        StateBackup CaptureStateLocked()
        {
            return new StateBackup
            {
                lastSuccessDate = lastSuccessDate, lastSuccessAtUtc = lastSuccessAtUtc, lastSuccessPath = lastSuccessPath,
                lastSuccessKind = lastSuccessKind, lastSuccessName = lastSuccessName, lastSuccessSize = lastSuccessSize,
                lastAutoSuccessDate = lastAutoSuccessDate, lastAutoSuccessAtUtc = lastAutoSuccessAtUtc,
                lastAutoSuccessPath = lastAutoSuccessPath, lastAutoSuccessName = lastAutoSuccessName,
                lastAutoSuccessSize = lastAutoSuccessSize,
                lastAttemptAtUtc = lastAttemptAtUtc, lastAttemptStatus = lastAttemptStatus,
                lastAttemptTrigger = lastAttemptTrigger, lastAttemptKind = lastAttemptKind, lastError = lastError,
                lastAttemptSize = lastAttemptSize, nextAutoRetryUtc = nextAutoRetryUtc,
                autoInvalidatedBeforeUtc = autoInvalidatedBeforeUtc,
                records = new List<Dictionary<string, object>>(records)
            };
        }

        void RestoreStateLocked(StateBackup s)
        {
            if (s == null) return;
            lastSuccessDate = s.lastSuccessDate; lastSuccessAtUtc = s.lastSuccessAtUtc; lastSuccessPath = s.lastSuccessPath;
            lastSuccessKind = s.lastSuccessKind; lastSuccessName = s.lastSuccessName; lastSuccessSize = s.lastSuccessSize;
            lastAutoSuccessDate = s.lastAutoSuccessDate; lastAutoSuccessAtUtc = s.lastAutoSuccessAtUtc;
            lastAutoSuccessPath = s.lastAutoSuccessPath; lastAutoSuccessName = s.lastAutoSuccessName;
            lastAutoSuccessSize = s.lastAutoSuccessSize;
            lastAttemptAtUtc = s.lastAttemptAtUtc; lastAttemptStatus = s.lastAttemptStatus;
            lastAttemptTrigger = s.lastAttemptTrigger; lastAttemptKind = s.lastAttemptKind; lastError = s.lastError;
            lastAttemptSize = s.lastAttemptSize; nextAutoRetryUtc = s.nextAutoRetryUtc;
            autoInvalidatedBeforeUtc = s.autoInvalidatedBeforeUtc;
            records = new List<Dictionary<string, object>>(s.records ?? new List<Dictionary<string, object>>());
        }

        static string LocalDateFromUtcText(string utc)
        {
            DateTime d = ParseUtc(utc, DateTime.MinValue);
            if (d == DateTime.MinValue) return TodayLocal();
            return d.ToLocalTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        }

        void ApplySuccessStateLocked(string kind, string trigger, string fileName, string filePath, long size, string sha256,
            int kvEntries, int photoRecords, int photoCount, bool photosIncluded, string createdAtUtc)
        {
            string today = LocalDateFromUtcText(createdAtUtc);
            lastAttemptAtUtc = UtcNowText();
            lastAttemptStatus = "success";
            lastAttemptTrigger = trigger ?? "";
            lastAttemptKind = kind ?? "";
            lastError = "";
            lastAttemptSize = size;
            nextAutoRetryUtc = DateTime.MinValue;
            if (kind == "auto" || kind == "manual")
            {
                lastSuccessDate = today;
                lastSuccessAtUtc = createdAtUtc;
                lastSuccessPath = filePath;
                lastSuccessName = fileName;
                lastSuccessKind = kind;
                lastSuccessSize = size;
            }
            if (kind == "auto")
            {
                lastAutoSuccessDate = today;
                lastAutoSuccessAtUtc = createdAtUtc;
                lastAutoSuccessPath = filePath;
                lastAutoSuccessName = fileName;
                lastAutoSuccessSize = size;
            }
            try { AddRecordLocked(NewRecordLocked("success", kind, trigger, fileName, size, sha256, kvEntries, photoRecords, photoCount, photosIncluded, "")); } catch { }
        }

        void TryDeleteJournal()
        {
            try { if (File.Exists(journalPath)) File.Delete(journalPath); } catch (Exception e) { log.Warn("Backup journal could not be removed: " + e.Message); }
        }

        void ArchiveInvalidJournal()
        {
            try
            {
                if (!File.Exists(journalPath)) return;
                string bad = journalPath + ".invalid-" + DateTime.UtcNow.ToString("yyyyMMddHHmmssfff", CultureInfo.InvariantCulture);
                File.Move(journalPath, bad);
                log.Warn("Invalid backup journal preserved as " + Path.GetFileName(bad));
            }
            catch { TryDeleteJournal(); }
        }

        void WriteJournalLocked(string id, string finalName, string finalPath, string kind, string trigger, bool includePhotos,
            string sha256, int kvEntries, int photoRecords, int photoCount, long size, string createdAtUtc, string localDate)
        {
            var o = new Dictionary<string, object>();
            o["id"] = id ?? "";
            o["finalName"] = finalName ?? "";
            o["finalPath"] = finalPath ?? "";
            o["kind"] = kind ?? "";
            o["trigger"] = trigger ?? "";
            o["includePhotos"] = includePhotos;
            o["sha256"] = sha256 ?? "";
            o["kvEntries"] = (long)kvEntries;
            o["photoRecords"] = (long)photoRecords;
            o["photoCount"] = (long)photoCount;
            o["size"] = size;
            o["createdAtUtc"] = createdAtUtc ?? "";
            o["localDate"] = localDate ?? "";
            try { FileUtil.WriteAllTextAtomic(journalPath, MiniJson.Stringify(o)); }
            catch (Exception e) { throw new BackupPersistenceException("Dnevnik backup-a nije moguće sačuvati: " + e.Message, e); }
        }

        void RecoverUploadJournal()
        {
            if (!File.Exists(journalPath)) return;
            lock (gate)
            {
                try
                {
                    Dictionary<string, object> j;
                    try { j = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(journalPath, Encoding.UTF8))); }
                    catch (Exception e)
                    {
                        log.Warn("Backup crash journal is unreadable: " + e.Message);
                        ArchiveInvalidJournal();
                        return;
                    }
                    if (j == null) { ArchiveInvalidJournal(); return; }
                    string finalPath = MiniJson.GetString(j, "finalPath", "") ?? "";
                    string finalName = MiniJson.GetString(j, "finalName", "") ?? "";
                    string kind = NormalizeKind(MiniJson.GetString(j, "kind", "manual"));
                    string trigger = MiniJson.GetString(j, "trigger", "api") ?? "api";
                    bool includePhotos = MiniJson.GetBool(j, "includePhotos", true);
                    string sha = MiniJson.GetString(j, "sha256", "") ?? "";
                    string createdAtUtc = MiniJson.GetString(j, "createdAtUtc", "") ?? "";
                    if (string.IsNullOrEmpty(finalPath) || string.IsNullOrEmpty(finalName))
                    {
                        log.Warn("Backup crash journal has incomplete file identity.");
                        ArchiveInvalidJournal();
                        return;
                    }
                    try
                    {
                        string fullFinal = Path.GetFullPath(finalPath);
                        if (!string.Equals(Path.GetFileName(fullFinal), finalName, StringComparison.OrdinalIgnoreCase)
                            || !finalName.StartsWith("Ekspertiza-", StringComparison.OrdinalIgnoreCase)
                            || !finalName.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                        {
                            log.Warn("Backup crash journal points to an invalid archive target.");
                            ArchiveInvalidJournal();
                            return;
                        }
                        finalPath = fullFinal;
                    }
                    catch
                    {
                        log.Warn("Backup crash journal archive path is invalid.");
                        ArchiveInvalidJournal();
                        return;
                    }
                    if (!File.Exists(finalPath))
                    {
                        log.Warn("Backup crash journal found but final archive is missing: " + finalName);
                        TryDeleteJournal();
                        return;
                    }
                    if (string.Equals(lastSuccessPath, finalPath, StringComparison.OrdinalIgnoreCase)
                        && string.Equals(lastSuccessName, finalName, StringComparison.OrdinalIgnoreCase))
                    {
                        log.Info("Backup crash journal already reflected in state; cleaning journal.");
                        TryDeleteJournal();
                        return;
                    }
                    DateTime journalTime = ParseUtc(createdAtUtc, DateTime.MinValue);
                    DateTime stateTime = ParseUtc(lastSuccessAtUtc, DateTime.MinValue);
                    if (journalTime != DateTime.MinValue && stateTime > journalTime)
                    {
                        log.Warn("Stale backup crash journal ignored because state already has a newer success; removing uncommitted archive.");
                        if (!string.Equals(lastSuccessPath, finalPath, StringComparison.OrdinalIgnoreCase)) TryDelete(finalPath);
                        ArchiveInvalidJournal();
                        RequestFilesRefresh(true);
                        return;
                    }
                    int kv, pr, pc;
                    string verr;
                    if (!ValidateSnapshotFile(finalPath, includePhotos, out kv, out pr, out pc, out verr))
                    {
                        log.Error("Backup crash journal final archive failed validation: " + finalName + " (" + verr + "); removing uncommitted archive.");
                        TryDelete(finalPath);
                        ArchiveInvalidJournal();
                        RequestFilesRefresh(true);
                        return;
                    }
                    string actualSha = FileUtil.Sha256File(finalPath);
                    if (!string.IsNullOrEmpty(sha) && !string.Equals(actualSha, sha, StringComparison.OrdinalIgnoreCase))
                    {
                        log.Error("Backup crash journal final archive SHA-256 mismatch: " + finalName + "; removing uncommitted archive.");
                        TryDelete(finalPath);
                        ArchiveInvalidJournal();
                        RequestFilesRefresh(true);
                        return;
                    }
                    long size = new FileInfo(finalPath).Length;
                    StateBackup snap = CaptureStateLocked();
                    try
                    {
                        ApplySuccessStateLocked(kind, trigger, finalName, finalPath, size, actualSha, kv, pr, pc, includePhotos, createdAtUtc);
                        SaveStateLocked();
                    }
                    catch (Exception ex)
                    {
                        RestoreStateLocked(snap);
                        log.Warn("Recovered backup state could not be saved: " + ex.Message);
                        return;
                    }
                    log.Info("Recovered completed backup from crash journal: kind=" + kind + ", file=" + finalName + ", size=" + size + ", sha256=" + actualSha);
                    TryDeleteJournal();
                    RequestFilesRefresh(true);
                }
                catch (Exception e)
                {
                    log.Warn("Backup crash journal recovery failed: " + e.Message);
                }
            }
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
            return ListBackupsFromDirectory(EffectiveDirectory());
        }

        List<BackupFileEntry> ListBackupsFromDirectory(string dir)
        {
            var list = new List<BackupFileEntry>();
            try
            {
                if (listDelayMs > 0) Thread.Sleep(listDelayMs); // test/diagnostic hook for slow/unavailable folders
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return list;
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

        public void RequestFilesRefresh(bool force)
        {
            string dir;
            lock (gate) dir = ResolveDirectory(settings.Directory);
            lock (filesGate)
            {
                DateTime now = DateTime.UtcNow;
                bool fresh = !force && string.Equals(filesCachedDir, dir, StringComparison.OrdinalIgnoreCase)
                    && filesCachedUtc != DateTime.MinValue
                    && (now - filesCachedUtc).TotalMilliseconds < 1000;
                if (fresh) return;
                if (filesRefreshRunning != 0)
                {
                    filesRefreshPending = true;
                    return;
                }
                filesRefreshRunning = 1;
                filesRefreshPending = false;
            }
            Task.Run(delegate { RefreshFilesWorker(); });
        }

        void RefreshFilesWorker()
        {
            try
            {
                while (true)
                {
                    string dir;
                    lock (gate) dir = ResolveDirectory(settings.Directory);
                    List<BackupFileEntry> list = ListBackupsFromDirectory(dir);
                    bool again = false;
                    lock (filesGate)
                    {
                        cachedFiles = list;
                        filesCachedDir = dir;
                        filesCachedUtc = DateTime.UtcNow;
                        if (filesRefreshPending)
                        {
                            filesRefreshPending = false;
                            again = true;
                        }
                        else
                        {
                            filesRefreshRunning = 0;
                            Monitor.PulseAll(filesGate);
                        }
                    }
                    if (!again) return;
                }
            }
            catch (Exception e)
            {
                lock (filesGate)
                {
                    filesRefreshRunning = 0;
                    filesRefreshPending = false;
                    Monitor.PulseAll(filesGate);
                }
                log.Warn("Backup file refresh failed: " + e.Message);
            }
        }

        public void WaitForFilesRefresh(int timeoutMs = 5000)
        {
            DateTime end = DateTime.UtcNow.AddMilliseconds(Math.Max(100, timeoutMs));
            lock (filesGate)
            {
                while (filesRefreshRunning != 0)
                {
                    int left = (int)Math.Max(1.0, (end - DateTime.UtcNow).TotalMilliseconds);
                    if (left <= 1) break;
                    Monitor.Wait(filesGate, Math.Min(left, 100));
                }
            }
        }

        List<BackupFileEntry> CachedFilesSnapshot(string currentDir)
        {
            RequestFilesRefresh(false);
            lock (filesGate)
            {
                if (!string.Equals(filesCachedDir, currentDir, StringComparison.OrdinalIgnoreCase)) return new List<BackupFileEntry>();
                return new List<BackupFileEntry>(cachedFiles);
            }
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
            bool ready, isRunning, minimized, external;
            string externalMsg;
            int activePages;
            BackupSettings s;
            string sd, sat, sname, spath, skind, sad, snameAuto, aat, astatus, atrigger, akind, err, dir, retryText;
            string sessionState, lastSeenText;
            long ssize, autoSize;
            List<BackupFileEntry> files;
            lock (gate)
            {
                s = settings.Clone();
                dir = ResolveDirectory(s.Directory);
                if (IsSessionStaleLocked()) appReady = false;
                ready = appReady; isRunning = running;
                minimized = appWindowMinimized;
                external = externalServerMode;
                externalMsg = externalServerReason ?? "";
                activePages = pageSessions.Count;
                sessionState = ready ? "active" : (lastAgentSeenUtc == DateTime.MinValue ? "unavailable" : "expired");
                lastSeenText = lastAgentSeenUtc == DateTime.MinValue ? "" : lastAgentSeenUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                sd = lastSuccessDate; sat = lastSuccessAtUtc; sname = lastSuccessName; spath = lastSuccessPath;
                skind = lastSuccessKind; ssize = lastSuccessSize;
                sad = lastAutoSuccessDate; snameAuto = lastAutoSuccessName; autoSize = lastAutoSuccessSize;
                aat = lastAttemptAtUtc; astatus = lastAttemptStatus; atrigger = lastAttemptTrigger; akind = lastAttemptKind; err = lastError;
                retryText = nextAutoRetryUtc == DateTime.MinValue ? "" : nextAutoRetryUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                files = CachedFilesSnapshot(dir);
            }
            u.Settings = s; u.Running = isRunning; u.AppReady = ready; u.AppSessionState = sessionState; u.LastAgentSeenUtc = lastSeenText; u.DirectoryPath = dir;
            u.ExternalServerMode = external;
            u.ExternalServerMessage = externalMsg;
            u.BackupAvailable = !external;
            u.ActivePages = activePages;
            u.WindowMinimized = minimized;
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
            u.Files = files ?? new List<BackupFileEntry>();
            u.BackupCount = u.Files.Count;
            u.BackupCountText = u.BackupCount.ToString(CultureInfo.InvariantCulture);
            string today = TodayLocal();
            u.NextRetryAtUtc = retryText;
            DateTime retryAt = ParseUtc(retryText, DateTime.MinValue);
            if (external) u.NextExpectedText = externalMsg;
            else if (!s.Enabled) u.NextExpectedText = "Automatski backup je isključen";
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
            RequestFilesRefresh(true);
            WaitForFilesRefresh(Math.Max(5000, listDelayMs + 5000));
            BackupUiStatus u = GetUiStatus();
            var o = new Dictionary<string, object>();
            o["ok"] = true;
            o["running"] = u.Running;
            o["appReady"] = u.AppReady;
            o["appSession"] = u.AppSessionState ?? "unavailable";
            o["backupAvailable"] = u.BackupAvailable;
            o["externalServerMode"] = u.ExternalServerMode;
            o["externalServerMessage"] = u.ExternalServerMessage ?? "";
            o["activePages"] = (long)u.ActivePages;
            o["windowMinimized"] = u.WindowMinimized;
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
            // Disabling automatic backup must work even when the old/current backup folder is unavailable or read-only.
            if (updated.Enabled) EnsureWritableDirectory(updated.Directory);
            lock (gate)
            {
                BackupSettings previous = settings;
                settings = updated;
                try { SaveSettingsLocked(); }
                catch (Exception e)
                {
                    settings = previous;
                    throw new BackupPersistenceException("Podešavanja backup-a nije moguće sačuvati: " + e.Message, e);
                }
            }
            log.Info("Backup settings updated: enabled=" + BoolText(updated.Enabled) + ", dir=" + updated.Directory
                + ", keep=" + updated.Keep + ", includePhotos=" + BoolText(updated.IncludePhotos)
                + ", autoRotate=" + BoolText(updated.AutoRotate));
            RequestFilesRefresh(true);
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
                bool enabled, ready, run, external;
                string today = TodayLocal();
                bool dateChanged = false;
                bool sessionExpired = false;
                if (archiveV54Mode) return; // v5.4 archive scheduler owns scheduled backups
                DateTime retryAt;
                string autoDate, lastErr;
                lock (gate)
                {
                    sessionExpired = ExpireSessionIfStaleLocked();
                    external = externalServerMode;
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
                if (external || !enabled || !ready || run) return;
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
            if (archiveV54Mode) return Skip("archive_v54", "Automatski backup je preuzeo v5.4 arhivski servis.", "auto", trigger);
            bool external;
            string externalMsg;
            lock (gate) { external = externalServerMode; externalMsg = externalServerReason ?? ""; }
            if (external)
                return Skip("external_server_mode", string.IsNullOrEmpty(externalMsg) ? "Backup nije dostupan u režimu postojećeg servera (npr. x.bat)." : externalMsg, "auto", trigger);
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
                string persistError = null;
                try
                {
                    var fi = new FileInfo(existing);
                    lock (gate)
                    {
                        if (lastAutoSuccessDate != today || running)
                        {
                            StateBackup snap = CaptureStateLocked();
                            try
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
                            catch (Exception se)
                            {
                                RestoreStateLocked(snap);
                                persistError = "Status backup-a nije moguće sačuvati: " + se.Message;
                            }
                        }
                    }
                    if (persistError != null)
                    {
                        log.Warn("Existing daily backup state could not be saved: " + persistError);
                        Notify();
                        return new BackupRunResult { Ok = false, Code = "state_save_failed", Message = persistError, Kind = "auto", Trigger = trigger, PhotosIncluded = s.IncludePhotos };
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
                DateTime invalidatedBefore;
                lock (gate) invalidatedBefore = autoInvalidatedBeforeUtc;
                string pattern = "Ekspertiza-auto-" + localDate + "_*.json";
                var candidates = new List<FileInfo>();
                foreach (string f in Directory.GetFiles(d, pattern))
                {
                    try
                    {
                        var fi = new FileInfo(f);
                        if (fi.Length <= 0) continue;
                        if (!fi.Name.StartsWith("Ekspertiza-auto-" + localDate + "_", StringComparison.OrdinalIgnoreCase)) continue;
                        if (invalidatedBefore != DateTime.MinValue && fi.LastWriteTimeUtc <= invalidatedBefore) continue;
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
            if (archiveV54Mode && Archive != null && (kind == "manual" || kind == "safety"))
                return await Archive.RequestManualBackupAsync(kind, trigger, true);
            string dir, requestId = "";
            TaskCompletionSource<BackupRunResult> tcs = null;
            BackupRunResult earlyFail = null;
            string startUtc = UtcNowText();
            lock (gate)
            {
                if (externalServerMode)
                    return new BackupRunResult { Ok = false, Code = "external_server_mode", Message = string.IsNullOrEmpty(externalServerReason) ? "Backup nije dostupan u režimu postojećeg servera (npr. x.bat)." : externalServerReason, Kind = kind, Trigger = trigger, PhotosIncluded = includePhotos };
                if (running) return Busy("Backup je već u toku.", kind, trigger);
                if (!AppReadyLocked()) return new BackupRunResult { Ok = false, Code = "app_not_ready", Message = "Aplikacija trenutno nije dostupna za bezbedan izvoz podataka. Otvorite Ekspertizu i pokušajte ponovo.", Kind = kind, Trigger = trigger, PhotosIncluded = includePhotos };
                dir = ResolveDirectory(settings.Directory);
                StateBackup snap = CaptureStateLocked();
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
                    try
                    {
                        lastAttemptAtUtc = startUtc;
                        lastAttemptStatus = "failed";
                        lastAttemptTrigger = trigger;
                        lastAttemptKind = kind;
                        lastError = msg;
                        lastAttemptSize = 0;
                        if (kind == "auto") nextAutoRetryUtc = DateTime.UtcNow.AddSeconds(retrySeconds);
                        AddRecordLocked(NewRecordLocked("failed", kind, trigger, "", 0, "", 0, 0, 0, includePhotos, msg));
                        SaveStateLocked();
                    }
                    catch (Exception se)
                    {
                        RestoreStateLocked(snap);
                        log.Warn("Backup failure state could not be saved: " + se.Message);
                        msg = "Status backup-a nije moguće sačuvati: " + se.Message;
                        code = "state_save_failed";
                    }
                    earlyFail = new BackupRunResult { Ok = false, Code = code, Message = msg, Kind = kind, Trigger = trigger, PhotosIncluded = includePhotos };
                }
                if (earlyFail == null)
                {
                    StateBackup startSnap = CaptureStateLocked();
                    try
                    {
                        requestId = Guid.NewGuid().ToString("N");
                        currentRequestId = requestId;
                        currentKind = kind;
                        currentTrigger = trigger;
                        currentIncludePhotos = includePhotos;
                        activeDir = dir;
                        running = true;
                        uploadInProgress = false;
                        uploadDeadlineUtc = DateTime.MinValue;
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
                    }
                    catch (Exception se)
                    {
                        RestoreStateLocked(startSnap);
                        running = false;
                        uploadInProgress = false;
                        uploadDeadlineUtc = DateTime.MinValue;
                        pending = null;
                        activeTcs = null;
                        currentRequestId = "";
                        currentKind = "";
                        currentTrigger = "";
                        requestId = "";
                        log.Warn("Backup start state could not be saved: " + se.Message);
                        earlyFail = new BackupRunResult { Ok = false, Code = "state_save_failed", Message = "Status backup-a nije moguće sačuvati: " + se.Message, Kind = kind, Trigger = trigger, PhotosIncluded = includePhotos };
                    }
                }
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
                bool up = false, expired = false, uploadTimedOut = false;
                lock (gate)
                {
                    if (running && currentRequestId == requestId)
                    {
                        if (uploadInProgress)
                        {
                            if (uploadDeadlineUtc != DateTime.MinValue && DateTime.UtcNow >= uploadDeadlineUtc)
                                uploadTimedOut = true;
                        }
                        else
                        {
                            if (IsSessionStaleLocked()) { appReady = false; expired = true; }
                            else if (!appReady) expired = true;
                        }
                    }
                    up = running && currentRequestId == requestId && uploadInProgress;
                }
                if (uploadTimedOut)
                {
                    FailActiveIfCurrent(requestId, "upload_timeout", UploadTimeoutMessage());
                    break;
                }
                if (expired)
                {
                    DeferActiveIfCurrent(requestId, "Aplikacija više nije dostupna; backup je odložen do sledeće dostupne sesije.");
                    break;
                }
                if (up) { waited = 0; interval = 200; continue; }
                if (waited >= timeoutMs)
                {
                    FailActiveIfCurrent(requestId, "timeout", "Aplikacija nije završila backup na vreme.");
                    break;
                }
                waited += interval;
                interval = 500;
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
            bool persistenceFailed = false;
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
                StateBackup snap = CaptureStateLocked();
                try
                {
                    lastAttemptAtUtc = UtcNowText();
                    lastAttemptStatus = "deferred";
                    lastAttemptTrigger = currentTrigger;
                    lastAttemptKind = currentKind;
                    lastError = "";
                    lastAttemptSize = 0;
                    nextAutoRetryUtc = DateTime.MinValue;
                    AddRecordLocked(NewRecordLocked("deferred", currentKind, currentTrigger, "", 0, "", 0, 0, 0, currentIncludePhotos, ""));
                    SaveStateLocked();
                }
                catch (Exception e)
                {
                    RestoreStateLocked(snap);
                    persistenceFailed = true;
                    log.Warn("Backup defer state could not be saved: " + e.Message);
                    res = new BackupRunResult
                    {
                        Ok = false, Skipped = false, Code = "state_save_failed",
                        Message = "Status backup-a nije moguće sačuvati: " + e.Message,
                        Id = currentRequestId, Kind = currentKind, Trigger = currentTrigger, PhotosIncluded = currentIncludePhotos
                    };
                }
                tcs = activeTcs;
                running = false;
                uploadInProgress = false;
                uploadDeadlineUtc = DateTime.MinValue;
                pending = null;
                activeTcs = null;
                currentRequestId = "";
                currentKind = "";
                currentTrigger = "";
            }
            if (res != null)
            {
                if (persistenceFailed) log.Warn("Backup could not be deferred cleanly: " + res.Message);
                else log.Info("Backup deferred: " + res.Message);
                if (tcs != null) tcs.TrySetResult(res);
                Notify();
            }
        }

        BackupRunResult FailActiveIfCurrent(string id, string code, string message)
        {
            TaskCompletionSource<BackupRunResult> tcs = null;
            BackupRunResult res = null;
            bool notify = false;
            bool persistenceFailed = false;
            lock (gate)
            {
                if (!running || currentRequestId != id) return null;
                res = new BackupRunResult { Ok = false, Code = code ?? "backup_failed", Message = message ?? "Backup nije uspeo.", Id = currentRequestId, Kind = currentKind, Trigger = currentTrigger, PhotosIncluded = currentIncludePhotos };
                StateBackup snap = CaptureStateLocked();
                try
                {
                    lastAttemptAtUtc = UtcNowText();
                    lastAttemptStatus = "failed";
                    lastAttemptTrigger = currentTrigger;
                    lastAttemptKind = currentKind;
                    lastError = res.Message;
                    lastAttemptSize = 0;
                    if (currentKind == "auto") nextAutoRetryUtc = DateTime.UtcNow.AddSeconds(retrySeconds);
                    AddRecordLocked(NewRecordLocked("failed", currentKind, currentTrigger, "", 0, "", 0, 0, 0, currentIncludePhotos, res.Message));
                    SaveStateLocked();
                }
                catch (Exception se)
                {
                    RestoreStateLocked(snap);
                    persistenceFailed = true;
                    log.Warn("Backup failure state could not be saved: " + se.Message);
                    res = new BackupRunResult
                    {
                        Ok = false, Code = "state_save_failed",
                        Message = "Status backup-a nije moguće sačuvati: " + se.Message,
                        Id = currentRequestId, Kind = currentKind, Trigger = currentTrigger, PhotosIncluded = currentIncludePhotos
                    };
                }
                tcs = activeTcs;
                running = false;
                uploadInProgress = false;
                uploadDeadlineUtc = DateTime.MinValue;
                pending = null;
                activeTcs = null;
                currentRequestId = "";
                currentKind = "";
                currentTrigger = "";
                notify = true;
            }
            if (notify && res != null)
            {
                if (persistenceFailed) log.Warn("Backup failed and state could not be saved [" + res.Code + "]: " + res.Message);
                else log.Warn("Backup failed [" + res.Code + "]: " + res.Message);
                if (tcs != null) tcs.TrySetResult(res);
                Notify();
            }
            return res;
        }

        void FinishActiveSuccessLocked(string id, string fileName, string filePath, long size, string sha256,
            int kvEntries, int photoRecords, int photoCount, bool photosIncluded, string createdAtUtc,
            out TaskCompletionSource<BackupRunResult> tcs, out BackupRunResult result)
        {
            tcs = null;
            result = null;
            if (!running || currentRequestId != id) return;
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
            StateBackup snapshot = CaptureStateLocked();
            try
            {
                ApplySuccessStateLocked(currentKind, currentTrigger, fileName, filePath, size, sha256, kvEntries, photoRecords, photoCount, photosIncluded, createdAtUtc);
                SaveStateLocked();
            }
            catch (Exception e)
            {
                RestoreStateLocked(snapshot);
                throw new BackupPersistenceException("Status backup-a nije moguće sačuvati: " + e.Message, e);
            }
            if (currentKind == "auto" && settings.AutoRotate)
                RotateAutoLocked(activeDir, filePath, settings.Keep);
            TryDeleteJournal();
            RequestFilesRefresh(true);
            tcs = activeTcs;
            running = false;
            uploadInProgress = false;
            uploadDeadlineUtc = DateTime.MinValue;
            pending = null;
            activeTcs = null;
            currentRequestId = "";
            currentKind = "";
            currentTrigger = "";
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
                if (action == "restored" && method == "POST") { HandleRestored(req); return true; }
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
            string pageId = PageIdFromRequest(req, body);
            int pages;
            lock (gate)
            {
                TouchSessionLocked(pageId, "ready");
                pages = pageSessions.Count;
            }
            if (Archive != null) Archive.NotifyAppReady(pageId);
            log.Info("Backup agent ready (page=" + pageId + ", activePages=" + pages.ToString(CultureInfo.InvariantCulture) + ").");
            var res = OkDictionary();
            res["pageId"] = pageId;
            res["activePages"] = (long)pages;
            WriteJson(req, 200, res);
            Notify();
            QueueCheck("app-ready");
        }

        void HandleHeartbeat(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req, MaxSmallBodyBytes);
            if (body == null) return;
            string pageId = PageIdFromRequest(req, body);
            bool becameReady;
            int pages;
            lock (gate)
            {
                becameReady = !AppReadyLocked();
                TouchSessionLocked(pageId, "heartbeat");
                pages = pageSessions.Count;
            }
            if (Archive != null) Archive.NotifyAppReady(pageId);
            var res = OkDictionary();
            res["appReady"] = true;
            res["pageId"] = pageId;
            res["activePages"] = (long)pages;
            WriteJson(req, 200, res);
            if (becameReady)
            {
                log.Info("Backup agent heartbeat received; application session ready (page=" + pageId + ").");
                Notify();
                QueueCheck("app-ready");
            }
        }

        void HandleUnavailable(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req, MaxSmallBodyBytes);
            if (body == null) return;
            string pageId = PageIdFromRequest(req, body);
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
            bool lastClosed = false;
            int remainingPages = 0;
            lock (gate)
            {
                pageSessions.Remove(pageId);
                DateTime now = DateTime.UtcNow;
                if (!appWindowMinimized) RemoveStalePagesLocked(now);
                remainingPages = pageSessions.Count;
                if (remainingPages == 0)
                {
                    lastClosed = true;
                }
                else
                {
                    RefreshLastSeenLocked();
                }
            }
            if (lastClosed)
            {
                if (Archive != null) Archive.NotifyAppUnavailable();
                MarkAppUnavailable(reason);
            }
            else
            {
                log.Info("Backup agent page closed (page=" + pageId + "); " + remainingPages.ToString(CultureInfo.InvariantCulture) + " other page session(s) remain active.");
                Notify();
            }
            WriteJson(req, 200, OkDictionary());
        }

        void HandleNext(MigrationRequest req)
        {
            bool becameReady = false;
            Dictionary<string, object> requestObj = null;
            bool isRunning;
            string pageId = PageIdFromRequest(req, null);
            lock (gate)
            {
                becameReady = !AppReadyLocked();
                TouchSessionLocked(pageId, "next");
                if (running && pending != null && !uploadInProgress)
                {
                    bool canClaim = string.IsNullOrEmpty(pending.ClaimedPageId)
                        || string.Equals(pending.ClaimedPageId, pageId, StringComparison.Ordinal);
                    if (!canClaim)
                    {
                        PageSession claimSession;
                        if (!pageSessions.TryGetValue(pending.ClaimedPageId, out claimSession) || claimSession == null
                            || (!appWindowMinimized && (DateTime.UtcNow - claimSession.LastSeenUtc).TotalMilliseconds > sessionStaleMs))
                        {
                            pending.ClaimedPageId = pageId;
                            canClaim = true;
                        }
                    }
                    else if (string.IsNullOrEmpty(pending.ClaimedPageId))
                    {
                        pending.ClaimedPageId = pageId;
                    }
                    if (canClaim)
                    {
                        requestObj = new Dictionary<string, object>();
                        requestObj["id"] = pending.Id;
                        requestObj["kind"] = pending.Kind;
                        requestObj["trigger"] = pending.Trigger;
                        requestObj["includePhotos"] = pending.IncludePhotos;
                        requestObj["requestedAtUtc"] = pending.RequestedAtUtc;
                    }
                }
                isRunning = running;
            }
            if (Archive != null) Archive.NotifyAppReady(pageId);
            var res = OkDictionary();
            res["request"] = requestObj;
            res["running"] = isRunning;
            res["pageId"] = pageId;
            if (Archive != null)
            {
                Dictionary<string, object> ar = Archive.TakePendingRequest(pageId);
                res["archiveRequest"] = ar;
                res["archiveV54"] = true;
            }
            WriteJson(req, 200, res);
            if (becameReady)
            {
                log.Info("Backup agent connected via /next; application ready (page=" + pageId + ").");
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
            catch (BackupPersistenceException e)
            {
                log.Warn("Backup settings could not be saved: " + e.Message);
                WriteJson(req, 500, ErrorObject("settings_save_failed", e.Message));
                return;
            }
            catch (Exception e)
            {
                WriteJson(req, 409, ErrorObject("invalid-settings", e.Message));
                return;
            }
            WriteJson(req, 200, SettingsResponse());
        }

        void HandleRestored(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req, MaxSmallBodyBytes);
            if (body == null) return;
            string deferId = "";
            string failure = "";
            string invalidatedText = "";
            lock (gate)
            {
                StateBackup snap = CaptureStateLocked();
                bool saved = false;
                try
                {
                    lastAutoSuccessDate = "";
                    lastAutoSuccessAtUtc = "";
                    lastAutoSuccessPath = "";
                    lastAutoSuccessName = "";
                    lastAutoSuccessSize = 0;
                    nextAutoRetryUtc = DateTime.MinValue;
                    autoInvalidatedBeforeUtc = DateTime.UtcNow;
                    DateTime invNow = autoInvalidatedBeforeUtc;
                    invalidatedText = invNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                    if (running && !string.IsNullOrEmpty(currentRequestId)) deferId = currentRequestId;
                    SaveStateLocked();
                    saved = true;
                }
                catch (Exception e)
                {
                    RestoreStateLocked(snap);
                    failure = "Status backup-a nije moguće sačuvati: " + e.Message;
                    deferId = "";
                    invalidatedText = "";
                }
                if (saved && !string.IsNullOrEmpty(deferId))
                    DeferActiveIfCurrent(deferId, "Podaci su vraćeni iz backup-a; prethodni backup zahtev je odložen.");
            }
            if (!string.IsNullOrEmpty(failure))
            {
                log.Warn("Backup state could not be invalidated after restore: " + failure);
                WriteJson(req, 500, ErrorObject("state_save_failed", failure));
                return;
            }
            log.Info("Daily automatic backup state invalidated after data restore.");
            Notify();
            RequestFilesRefresh(true);
            var res = OkDictionary();
            res["invalidated"] = true;
            res["autoInvalidatedBeforeUtc"] = invalidatedText;
            WriteJson(req, 200, res);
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
                    WriteJson(req, BackupErrorHttpStatus(done == null ? "" : done.Code), err);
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
            int status = (r.Busy || r.Code == "app_unavailable" || r.Code == "app_not_ready") ? 409 : BackupErrorHttpStatus(r.Code);
            WriteJson(req, status, errObj);
        }

        static int BackupErrorHttpStatus(string code)
        {
            if (code == "disk_full") return 507;
            if (code == "upload_timeout") return 408;
            return 500;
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
            BackupRunResult failed = FailActiveIfCurrent(id, "app_error", msg);
            if (failed != null && failed.Code == "state_save_failed")
            {
                WriteJson(req, 500, ErrorObject("state_save_failed", failed.Message));
                return;
            }
            if (Archive != null && archiveV54Mode) Archive.FailPendingRequest(id, msg);
            WriteJson(req, 200, OkDictionary());
        }

        void HandleUpload(MigrationRequest req)
        {
            string id = QueryParam(req.Query, "id");
            string dir = "";
            string activeId = "";
            string rejectCode = "", rejectMessage = "";
            DateTime deadlineUtc = DateTime.MinValue;
            lock (gate)
            {
                if (!running || string.IsNullOrEmpty(currentRequestId)) { rejectCode = "no-active-request"; rejectMessage = "Nema aktivnog backup zahteva."; }
                else if (string.IsNullOrEmpty(id) || !string.Equals(id, currentRequestId, StringComparison.Ordinal)) { rejectCode = "wrong-request"; rejectMessage = "ID backup zahteva se ne poklapa."; }
                else if (uploadInProgress) { rejectCode = "upload-in-progress"; rejectMessage = "Backup prenos je vec u toku."; }
                else if (!AppReadyLocked()) { rejectCode = "app_not_ready"; rejectMessage = "Aplikacija nije spremna."; }
                else
                {
                    uploadInProgress = true;
                    activeId = currentRequestId;
                    dir = activeDir;
                    deadlineUtc = DateTime.UtcNow.AddMilliseconds(uploadTimeoutMs);
                    uploadDeadlineUtc = deadlineUtc;
                    TouchSessionLocked(PageIdFromRequest(req, null), "upload");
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
            bool journalWritten = false;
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
                CheckUploadActive(activeId, deadlineUtc);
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
                using (var sha = SHA256.Create())
                using (var fs = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    int initial = Math.Min(req.InitialBodyLength, (int)Math.Min(length, int.MaxValue));
                    if (initial > 0)
                    {
                        CheckUploadActive(activeId, deadlineUtc);
                        fs.Write(req.InitialBody, req.InitialBodyOffset, initial);
                        sha.TransformBlock(req.InitialBody, req.InitialBodyOffset, initial, null, 0);
                    }
                    total = initial;
                    byte[] buf = new byte[65536];
                    while (total < length)
                    {
                        CheckUploadActive(activeId, deadlineUtc);
                        int want = (int)Math.Min(buf.Length, length - total);
                        int readTimeout = UploadReadTimeoutMs(activeId, deadlineUtc);
                        try { if (req.Stream.CanTimeout) req.Stream.ReadTimeout = readTimeout; } catch { }
                        int n;
                        try { n = req.Stream.Read(buf, 0, want); }
                        catch (Exception readEx)
                        {
                            if (readEx is OperationAbortedException) throw;
                            CheckUploadActive(activeId, deadlineUtc);
                            throw;
                        }
                        if (n <= 0) throw new IOException("Prenos backup-a je prekinut.");
                        CheckUploadActive(activeId, deadlineUtc);
                        fs.Write(buf, 0, n);
                        sha.TransformBlock(buf, 0, n, null, 0);
                        total += n;
                    }
                    sha.TransformFinalBlock(new byte[0], 0, 0);
                    hash = sha.Hash;
                    fs.Flush(true);
                }
                CheckUploadActive(activeId, deadlineUtc);
                string shaHex = ToHex(hash);
                CleanupStalePartsExcept(dir, tmp);

                if (validationDelayMs > 0) WaitWithCancel(activeId, validationDelayMs, deadlineUtc);
                CheckUploadActive(activeId, deadlineUtc);
                bool requestIncludePhotos;
                lock (gate)
                {
                    CheckUploadActiveLocked(activeId, deadlineUtc);
                    requestIncludePhotos = currentIncludePhotos;
                }
                int kvEntries, photoRecords, photoCount;
                string validationError;
                if (!ValidateSnapshotFile(tmp, requestIncludePhotos, out kvEntries, out photoRecords, out photoCount, out validationError,
                    delegate { CheckUploadActive(activeId, deadlineUtc); }))
                    throw new InvalidOperationException("invalid_backup: " + validationError);
                CheckUploadActive(activeId, deadlineUtc);

                if (finalizeDelayMs > 0) WaitWithCancel(activeId, finalizeDelayMs, deadlineUtc);
                TaskCompletionSource<BackupRunResult> tcs = null;
                BackupRunResult result = null;
                string finalName = null;
                long size = 0;
                lock (gate)
                {
                    CheckUploadActiveLocked(activeId, deadlineUtc);
                    string kind = currentKind;
                    bool photosForFinal = currentIncludePhotos;
                    DateTime nowLocal = DateTime.Now;
                    string createdAtUtc = UtcNowText();
                    finalName = UniqueBackupName(dir, KindPrefix(kind), nowLocal);
                    string finalPath = Path.Combine(dir, finalName);
                    WriteJournalLocked(activeId, finalName, finalPath, kind, currentTrigger, photosForFinal, shaHex,
                        kvEntries, photoRecords, photoCount, total, createdAtUtc, LocalDateFromUtcText(createdAtUtc));
                    journalWritten = true;
                    CheckUploadActiveLocked(activeId, deadlineUtc);
                    FoundationMove(tmp, finalPath);
                    tmp = null;
                    movedFinalPath = finalPath;
                    if (crashAfterMove) Environment.Exit(86);
                    CheckUploadActiveLocked(activeId, deadlineUtc);
                    size = new FileInfo(finalPath).Length;
                    FinishActiveSuccessLocked(activeId, finalName, finalPath, size, shaHex, kvEntries, photoRecords, photoCount, photosForFinal, createdAtUtc, out tcs, out result);
                    if (result == null)
                    {
                        TryDelete(finalPath);
                        movedFinalPath = null;
                        if (journalWritten) { TryDeleteJournal(); journalWritten = false; }
                        throw new OperationAbortedException("backup_canceled", "Backup zahtev je otkazan pre zavrsetka.");
                    }
                }
                handedToSuccess = true;
                movedFinalPath = null;
                journalWritten = false;
                log.Info("Backup saved: kind=" + result.Kind + ", file=" + finalName + ", size=" + size + ", sha256=" + shaHex
                    + ", kv=" + kvEntries + ", photoRecords=" + photoRecords + ", photos=" + photoCount);
                if (tcs != null) tcs.TrySetResult(result);
                Notify();
                WriteJson(req, 200, result.ToDictionary());
            }
            catch (OperationAbortedException oae)
            {
                if (!string.IsNullOrEmpty(tmp)) TryDelete(tmp);
                if (!handedToSuccess && !string.IsNullOrEmpty(movedFinalPath)) { TryDelete(movedFinalPath); movedFinalPath = null; }
                if (!handedToSuccess && journalWritten) { TryDeleteJournal(); journalWritten = false; }
                if (!handedToSuccess)
                {
                    if (oae.Code == "upload_timeout")
                        FailActiveIfCurrent(activeId, "upload_timeout", oae.Message);
                    else
                    {
                        bool stillActive;
                        lock (gate) stillActive = running && string.Equals(currentRequestId, activeId, StringComparison.Ordinal);
                        if (stillActive) DeferActiveIfCurrent(activeId, oae.Message);
                    }
                }
                DrainRequestBody(req, 16L * 1024 * 1024, 600);
                try { WriteJson(req, oae.Status, ErrorObject(oae.Code, oae.Message)); } catch { }
            }
            catch (Exception e)
            {
                if (!string.IsNullOrEmpty(tmp)) TryDelete(tmp);
                if (!handedToSuccess && !string.IsNullOrEmpty(movedFinalPath)) { TryDelete(movedFinalPath); movedFinalPath = null; }
                if (!handedToSuccess && journalWritten) { TryDeleteJournal(); journalWritten = false; }
                string msg = FriendlyUploadError(e);
                string code = ClassifyUploadError(e);
                if (!handedToSuccess)
                {
                    bool stillActive;
                    lock (gate) stillActive = running && string.Equals(currentRequestId, activeId, StringComparison.Ordinal);
                    if (stillActive)
                    {
                        BackupRunResult failed = FailActiveIfCurrent(activeId, code, msg);
                        if (failed != null && failed.Code == "state_save_failed")
                        {
                            code = failed.Code;
                            msg = failed.Message;
                        }
                    }
                    log.Warn("Backup upload failed [" + code + "]: " + msg);
                    DrainRequestBody(req, 16L * 1024 * 1024, 600);
                    int status = code == "disk_full" ? 507 : (code == "too_large" ? 413 : (code == "invalid_backup" || code == "content_type" || code == "content_length" || code == "chunked_unsupported" ? 400 : 500));
                    try { WriteJson(req, status, ErrorObject(code, msg)); } catch { }
                }
            }
        }

        static void DrainRequestBody(MigrationRequest req, long maxBytes, int maxMs = 1000)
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
                DateTime end = DateTime.UtcNow.AddMilliseconds(Math.Max(50, maxMs));
                byte[] buf = new byte[16384];
                while (remaining > 0)
                {
                    int leftMs = (int)(end - DateTime.UtcNow).TotalMilliseconds;
                    if (leftMs <= 0) break;
                    try { if (req.Stream != null && req.Stream.CanTimeout) req.Stream.ReadTimeout = Math.Max(1, Math.Min(leftMs, 250)); } catch { }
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
            if (e is BackupPersistenceException) return "state_save_failed";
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
            if (e is BackupPersistenceException) return m;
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
            return ValidateSnapshotFile(path, includePhotos, out kvEntries, out photoRecords, out photoCount, out error, null);
        }

        static bool ValidateSnapshotFile(string path, bool? includePhotos, out int kvEntries, out int photoRecords, out int photoCount, out string error, Action checkCancel)
        {
            kvEntries = 0;
            photoRecords = 0;
            photoCount = 0;
            error = "";
            try
            {
                var v = new SnapshotStreamValidator(path, checkCancel);
                v.ParseDocument();
                if (!v.IsObject) { error = "Backup nije JSON objekat."; return false; }
                if (!v.FormatOk) { error = "Nepoznat format backup-a (očekivano „ekspertiza-backup“)."; return false; }
                if (!v.VersionPresent) { error = "Nedostaje verzija backup formata."; return false; }
                if (v.VersionValue != 5L) { error = "Nepodržana verzija backup formata."; return false; }
                if (v.PhotosIncludedPresent)
                {
                    if (!v.PhotosIncludedIsBool) { error = "Polje photosIncluded nije logička vrednost."; return false; }
                    if (includePhotos == true && !v.PhotosIncludedValue) { error = "Backup ne sadrži fotografije i priloge (photosIncluded nije true)."; return false; }
                    if (includePhotos == false && v.PhotosIncludedValue) { error = "Backup sadrži fotografije suprotno izabranoj opciji."; return false; }
                }
                else if (includePhotos == true)
                {
                    error = "Backup ne sadrži fotografije i priloge (photosIncluded nije true).";
                    return false;
                }
                if (!v.KvPresent) { error = "Nedostaje niz kv zapisa."; return false; }
                if (!v.KvIsArray) { error = "Polje kv nije niz."; return false; }
                if (v.KvError != null) { error = v.KvError; return false; }
                if (v.KvEntries == 0) { error = "Backup nema nijedan kv zapis."; return false; }
                if (!v.PhotosPresent) { error = "Nedostaje niz fotografija."; return false; }
                if (!v.PhotosIsArray) { error = "Polje photos nije niz."; return false; }
                if (v.PhotosError != null) { error = v.PhotosError; return false; }
                kvEntries = v.KvEntries;
                photoRecords = v.PhotoRecords;
                photoCount = v.PhotoCount;
                return true;
            }
            catch (OperationAbortedException) { throw; }
            catch (Exception e) { error = "Backup nije čitljiv JSON: " + e.Message; return false; }
        }

        sealed class SnapshotStreamValidator
        {
            readonly string path;
            readonly Action checkCancel;
            StreamReader reader;
            readonly char[] buffer = new char[32768];
            int pos = 0, len = 0;
            bool eof = false;

            public bool IsObject = false;
            public bool FormatOk = false;
            public bool VersionPresent = false;
            public long VersionValue = 0;
            public bool PhotosIncludedPresent = false;
            public bool PhotosIncludedIsBool = false;
            public bool PhotosIncludedValue = false;
            public bool KvPresent = false;
            public bool KvIsArray = false;
            public int KvEntries = 0;
            public string KvError = null;
            public bool PhotosPresent = false;
            public bool PhotosIsArray = false;
            public int PhotoRecords = 0;
            public int PhotoCount = 0;
            public string PhotosError = null;

            sealed class NumberValue
            {
                public bool IsLong;
                public long LongValue;
                public double DoubleValue;
                public long EffectiveLong { get { return IsLong ? LongValue : (long)DoubleValue; } }
            }

            public SnapshotStreamValidator(string filePath, Action cancelCheck)
            {
                path = filePath;
                checkCancel = cancelCheck;
            }

            void CheckCancel()
            {
                if (checkCancel != null) checkCancel();
            }

            void Fill()
            {
                if (eof) { len = 0; pos = 0; return; }
                CheckCancel();
                pos = 0;
                len = reader.Read(buffer, 0, buffer.Length);
                if (len <= 0) { len = 0; eof = true; }
            }

            int PeekChar()
            {
                if (pos >= len)
                {
                    Fill();
                    if (len <= 0) return -1;
                }
                return buffer[pos];
            }

            char ReadChar(string eofMessage)
            {
                if (pos >= len)
                {
                    Fill();
                    if (len <= 0) throw new FormatException(eofMessage);
                }
                return buffer[pos++];
            }

            char ReadChar()
            {
                return ReadChar("Neocekivani kraj JSON-a.");
            }

            static bool IsDigit(int c)
            {
                return c >= '0' && c <= '9';
            }

            void SkipWs()
            {
                while (true)
                {
                    int p = PeekChar();
                    if (p == ' ' || p == '\t' || p == '\r' || p == '\n') { pos++; continue; }
                    return;
                }
            }

            static int HexValue(char c)
            {
                if (c >= '0' && c <= '9') return c - '0';
                if (c >= 'a' && c <= 'f') return c - 'a' + 10;
                if (c >= 'A' && c <= 'F') return c - 'A' + 10;
                return -1;
            }

            string ReadStringCaptured(int captureLimit, out bool truncated, out bool nonEmpty)
            {
                if (ReadChar() != '"') throw new FormatException("Ocekivan string.");
                StringBuilder sb = captureLimit > 0 ? new StringBuilder(Math.Min(captureLimit, 32)) : null;
                bool trunc = false;
                int count = 0;
                while (true)
                {
                    char c = ReadChar("Nezavrsen JSON string.");
                    if (c == '"') break;
                    char decoded;
                    if (c == '\\')
                    {
                        char e = ReadChar("Nezavrsen JSON string.");
                        switch (e)
                        {
                            case '"': decoded = '"'; break;
                            case '\\': decoded = '\\'; break;
                            case '/': decoded = '/'; break;
                            case 'b': decoded = '\b'; break;
                            case 'f': decoded = '\f'; break;
                            case 'n': decoded = '\n'; break;
                            case 'r': decoded = '\r'; break;
                            case 't': decoded = '\t'; break;
                            case 'u':
                                int code = 0;
                                for (int i = 0; i < 4; i++)
                                {
                                    char h = ReadChar("Nezavrsen JSON string.");
                                    int hv = HexValue(h);
                                    if (hv < 0) throw new FormatException("Neispravan \\u escape.");
                                    code = (code << 4) | hv;
                                }
                                decoded = (char)code;
                                break;
                            default: throw new FormatException("Nepoznat escape u stringu.");
                        }
                    }
                    else if (c < 0x20)
                    {
                        throw new FormatException("Kontrolni karakter u JSON stringu.");
                    }
                    else decoded = c;
                    count++;
                    if (sb != null)
                    {
                        if (count <= captureLimit) sb.Append(decoded);
                        else trunc = true;
                    }
                }
                truncated = trunc;
                nonEmpty = count > 0;
                return sb == null ? null : sb.ToString();
            }

            void AppendNumberChar(StringBuilder sb, char c)
            {
                if (sb.Length >= 255) throw new FormatException("Neispravan broj u JSON-u.");
                sb.Append(c);
            }

            NumberValue ReadNumber()
            {
                StringBuilder sb = new StringBuilder(24);
                char first = ReadChar();
                if (first != '-' && !(first >= '0' && first <= '9')) throw new FormatException("Neocekivani JSON karakter.");
                AppendNumberChar(sb, first);
                while (IsDigit(PeekChar())) AppendNumberChar(sb, ReadChar());
                bool isFloat = false;
                if (PeekChar() == '.')
                {
                    isFloat = true;
                    AppendNumberChar(sb, ReadChar());
                    while (IsDigit(PeekChar())) AppendNumberChar(sb, ReadChar());
                }
                int ep = PeekChar();
                if (ep == 'e' || ep == 'E')
                {
                    isFloat = true;
                    AppendNumberChar(sb, ReadChar());
                    int sp = PeekChar();
                    if (sp == '+' || sp == '-') AppendNumberChar(sb, ReadChar());
                    while (IsDigit(PeekChar())) AppendNumberChar(sb, ReadChar());
                }
                string token = sb.ToString();
                NumberValue n = new NumberValue();
                if (!isFloat)
                {
                    long l;
                    if (long.TryParse(token, NumberStyles.Integer, CultureInfo.InvariantCulture, out l))
                    {
                        n.IsLong = true;
                        n.LongValue = l;
                        return n;
                    }
                }
                double d;
                if (!double.TryParse(token, NumberStyles.Float, CultureInfo.InvariantCulture, out d))
                    throw new FormatException("Neispravan broj u JSON-u.");
                n.IsLong = false;
                n.DoubleValue = d;
                return n;
            }

            void ExpectLiteral(string literal)
            {
                for (int i = 0; i < literal.Length; i++)
                {
                    char c = ReadChar();
                    if (c != literal[i]) throw new FormatException("Neocekivani JSON karakter.");
                }
            }

            void SkipValue(int depth)
            {
                if (depth > 256) throw new FormatException("Previse ugnjezdenih JSON struktura.");
                SkipWs();
                int p = PeekChar();
                if (p < 0) throw new FormatException("Neocekivani kraj JSON-a.");
                char c = (char)p;
                if (c == '{')
                {
                    ReadChar();
                    SkipWs();
                    if (PeekChar() == '}') { ReadChar(); return; }
                    while (true)
                    {
                        SkipWs();
                        if (PeekChar() != '"') throw new FormatException("Ocekivan naziv polja u JSON objektu.");
                        bool tr, ne;
                        ReadStringCaptured(0, out tr, out ne);
                        SkipWs();
                        if (PeekChar() != ':') throw new FormatException("Ocekivano ':' u JSON objektu.");
                        ReadChar();
                        SkipValue(depth + 1);
                        SkipWs();
                        int d = PeekChar();
                        if (d < 0) throw new FormatException("Nezatvoren JSON objekat.");
                        if (d == ',') { ReadChar(); continue; }
                        if (d == '}') { ReadChar(); return; }
                        throw new FormatException("Ocekivano ',' ili '}' u JSON objektu.");
                    }
                }
                if (c == '[')
                {
                    ReadChar();
                    SkipWs();
                    if (PeekChar() == ']') { ReadChar(); return; }
                    while (true)
                    {
                        SkipValue(depth + 1);
                        SkipWs();
                        int d = PeekChar();
                        if (d < 0) throw new FormatException("Nezatvoren JSON niz.");
                        if (d == ',') { ReadChar(); continue; }
                        if (d == ']') { ReadChar(); return; }
                        throw new FormatException("Ocekivano ',' ili ']' u JSON nizu.");
                    }
                }
                if (c == '"')
                {
                    bool tr, ne;
                    ReadStringCaptured(0, out tr, out ne);
                    return;
                }
                if (c == 't') { ExpectLiteral("true"); return; }
                if (c == 'f') { ExpectLiteral("false"); return; }
                if (c == 'n') { ExpectLiteral("null"); return; }
                if (c == '-' || (c >= '0' && c <= '9')) { ReadNumber(); return; }
                throw new FormatException("Neocekivani JSON karakter.");
            }

            public void ParseDocument()
            {
                CheckCancel();
                using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 32768, FileOptions.SequentialScan))
                using (reader = new StreamReader(fs, Encoding.UTF8, true, 32768))
                {
                    SkipWs();
                    int p = PeekChar();
                    if (p < 0) throw new FormatException("Neocekivani kraj JSON-a.");
                    if (p == '{')
                    {
                        IsObject = true;
                        ParseTopObject();
                    }
                    else
                    {
                        IsObject = false;
                        SkipValue(0);
                    }
                    SkipWs();
                    if (PeekChar() >= 0) throw new FormatException("Neocekivani sadrzaj posle JSON vrednosti.");
                }
            }

            void ParseTopObject()
            {
                ReadChar();
                SkipWs();
                if (PeekChar() == '}') { ReadChar(); return; }
                while (true)
                {
                    SkipWs();
                    if (PeekChar() != '"') throw new FormatException("Ocekivan naziv polja u JSON objektu.");
                    bool ktr, kne;
                    string key = ReadStringCaptured(64, out ktr, out kne);
                    bool known = !ktr && key != null;
                    SkipWs();
                    if (PeekChar() != ':') throw new FormatException("Ocekivano ':' u JSON objektu.");
                    ReadChar();
                    if (known && key == "format") ParseFormatField();
                    else if (known && key == "version") ParseVersionField();
                    else if (known && key == "photosIncluded") ParsePhotosIncludedField();
                    else if (known && key == "kv") ParseKvField();
                    else if (known && key == "photos") ParsePhotosField();
                    else SkipValue(1);
                    SkipWs();
                    int d = PeekChar();
                    if (d < 0) throw new FormatException("Nezatvoren JSON objekat.");
                    if (d == ',') { ReadChar(); continue; }
                    if (d == '}') { ReadChar(); return; }
                    throw new FormatException("Ocekivano ',' ili '}' u JSON objektu.");
                }
            }

            void ParseFormatField()
            {
                FormatOk = false;
                SkipWs();
                if (PeekChar() == '"')
                {
                    bool tr, ne;
                    string s = ReadStringCaptured(32, out tr, out ne);
                    FormatOk = !tr && string.Equals(s, "ekspertiza-backup", StringComparison.Ordinal);
                }
                else SkipValue(1);
            }

            void ParseVersionField()
            {
                VersionPresent = true;
                VersionValue = 0;
                SkipWs();
                int p = PeekChar();
                if (p == '-' || (p >= '0' && p <= '9'))
                {
                    NumberValue n = ReadNumber();
                    VersionValue = n.EffectiveLong;
                }
                else SkipValue(1);
            }

            void ParsePhotosIncludedField()
            {
                PhotosIncludedPresent = true;
                PhotosIncludedIsBool = false;
                PhotosIncludedValue = false;
                SkipWs();
                int p = PeekChar();
                if (p == 't')
                {
                    ExpectLiteral("true");
                    PhotosIncludedIsBool = true;
                    PhotosIncludedValue = true;
                }
                else if (p == 'f')
                {
                    ExpectLiteral("false");
                    PhotosIncludedIsBool = true;
                    PhotosIncludedValue = false;
                }
                else SkipValue(1);
            }

            void ParseKvField()
            {
                KvPresent = true;
                KvIsArray = false;
                KvEntries = 0;
                KvError = null;
                SkipWs();
                if (PeekChar() == '[')
                {
                    KvIsArray = true;
                    ParseKvArray();
                }
                else SkipValue(1);
            }

            void ParseKvArray()
            {
                ReadChar();
                SkipWs();
                if (PeekChar() == ']') { ReadChar(); return; }
                while (true)
                {
                    SkipWs();
                    if (PeekChar() == '{') ParseKvItem();
                    else
                    {
                        SkipValue(1);
                        if (KvError == null) KvError = "Neispravan kv zapis u backup-u.";
                    }
                    SkipWs();
                    int d = PeekChar();
                    if (d < 0) throw new FormatException("Nezatvoren JSON niz.");
                    if (d == ',') { ReadChar(); continue; }
                    if (d == ']') { ReadChar(); return; }
                    throw new FormatException("Ocekivano ',' ili ']' u JSON nizu.");
                }
            }

            void ParseKvItem()
            {
                ReadChar();
                bool keyPresent = false, keyIsString = false, keyNonEmpty = false, valuePresent = false;
                SkipWs();
                if (PeekChar() == '}') ReadChar();
                else
                {
                    while (true)
                    {
                        SkipWs();
                        if (PeekChar() != '"') throw new FormatException("Ocekivan naziv polja u JSON objektu.");
                        bool ftr, fne;
                        string field = ReadStringCaptured(32, out ftr, out fne);
                        bool known = !ftr && field != null;
                        SkipWs();
                        if (PeekChar() != ':') throw new FormatException("Ocekivano ':' u JSON objektu.");
                        ReadChar();
                        if (known && field == "key")
                        {
                            keyPresent = true;
                            keyIsString = false;
                            keyNonEmpty = false;
                            SkipWs();
                            if (PeekChar() == '"')
                            {
                                bool tr2, ne2;
                                ReadStringCaptured(0, out tr2, out ne2);
                                keyIsString = true;
                                keyNonEmpty = ne2;
                            }
                            else SkipValue(2);
                        }
                        else if (known && field == "value")
                        {
                            valuePresent = true;
                            SkipValue(2);
                        }
                        else SkipValue(2);
                        SkipWs();
                        int d = PeekChar();
                        if (d < 0) throw new FormatException("Nezatvoren JSON objekat.");
                        if (d == ',') { ReadChar(); continue; }
                        if (d == '}') { ReadChar(); break; }
                        throw new FormatException("Ocekivano ',' ili '}' u JSON objektu.");
                    }
                }
                string itemError = null;
                if (!keyPresent || !keyIsString || !keyNonEmpty) itemError = "Kv zapis nema ispravan ključ.";
                else if (!valuePresent) itemError = "Kv zapis nema vrednost.";
                if (itemError != null)
                {
                    if (KvError == null) KvError = itemError;
                }
                else KvEntries++;
            }

            void ParsePhotosField()
            {
                PhotosPresent = true;
                PhotosIsArray = false;
                PhotoRecords = 0;
                PhotoCount = 0;
                PhotosError = null;
                SkipWs();
                if (PeekChar() == '[')
                {
                    PhotosIsArray = true;
                    ParsePhotosArray();
                }
                else SkipValue(1);
            }

            void ParsePhotosArray()
            {
                ReadChar();
                SkipWs();
                if (PeekChar() == ']') { ReadChar(); return; }
                while (true)
                {
                    SkipWs();
                    if (PeekChar() == '{') ParsePhotoRecord();
                    else
                    {
                        SkipValue(1);
                        if (PhotosError == null) PhotosError = "Neispravan zapis fotografija u backup-u.";
                    }
                    SkipWs();
                    int d = PeekChar();
                    if (d < 0) throw new FormatException("Nezatvoren JSON niz.");
                    if (d == ',') { ReadChar(); continue; }
                    if (d == ']') { ReadChar(); return; }
                    throw new FormatException("Ocekivano ',' ili ']' u JSON nizu.");
                }
            }

            void ParsePhotoRecord()
            {
                ReadChar();
                bool keyPresent = false, keyIsString = false, keyNonEmpty = false;
                bool photosPresent = false, photosIsArray = false;
                int recordPhotoCount = 0;
                string recordPhotosError = null;
                SkipWs();
                if (PeekChar() == '}') ReadChar();
                else
                {
                    while (true)
                    {
                        SkipWs();
                        if (PeekChar() != '"') throw new FormatException("Ocekivan naziv polja u JSON objektu.");
                        bool ftr, fne;
                        string field = ReadStringCaptured(32, out ftr, out fne);
                        bool known = !ftr && field != null;
                        SkipWs();
                        if (PeekChar() != ':') throw new FormatException("Ocekivano ':' u JSON objektu.");
                        ReadChar();
                        if (known && field == "key")
                        {
                            keyPresent = true;
                            keyIsString = false;
                            keyNonEmpty = false;
                            SkipWs();
                            if (PeekChar() == '"')
                            {
                                bool tr2, ne2;
                                ReadStringCaptured(0, out tr2, out ne2);
                                keyIsString = true;
                                keyNonEmpty = ne2;
                            }
                            else SkipValue(2);
                        }
                        else if (known && field == "photos")
                        {
                            photosPresent = true;
                            photosIsArray = false;
                            recordPhotoCount = 0;
                            recordPhotosError = null;
                            SkipWs();
                            if (PeekChar() == '[')
                            {
                                photosIsArray = true;
                                recordPhotoCount = ParsePhotoList(ref recordPhotosError);
                            }
                            else SkipValue(2);
                        }
                        else SkipValue(2);
                        SkipWs();
                        int d = PeekChar();
                        if (d < 0) throw new FormatException("Nezatvoren JSON objekat.");
                        if (d == ',') { ReadChar(); continue; }
                        if (d == '}') { ReadChar(); break; }
                        throw new FormatException("Ocekivano ',' ili '}' u JSON objektu.");
                    }
                }
                string recError = null;
                if (!keyPresent || !keyIsString || !keyNonEmpty) recError = "Zapis fotografija nema ispravan ključ.";
                else if (!photosPresent || !photosIsArray) recError = "Zapis fotografija nema niz photos.";
                else if (recordPhotosError != null) recError = recordPhotosError;
                if (recError != null)
                {
                    if (PhotosError == null) PhotosError = recError;
                }
                else
                {
                    PhotoRecords++;
                    PhotoCount += recordPhotoCount;
                }
            }

            int ParsePhotoList(ref string listError)
            {
                ReadChar();
                int count = 0;
                SkipWs();
                if (PeekChar() == ']') { ReadChar(); return count; }
                while (true)
                {
                    SkipWs();
                    if (PeekChar() == '{')
                    {
                        bool ok;
                        int one = ParsePhotoItem(out ok);
                        if (ok) count += one;
                        else if (listError == null) listError = "Fotografija nema podatke slike.";
                    }
                    else
                    {
                        SkipValue(2);
                        if (listError == null) listError = "Neispravna stavka fotografije.";
                    }
                    SkipWs();
                    int d = PeekChar();
                    if (d < 0) throw new FormatException("Nezatvoren JSON niz.");
                    if (d == ',') { ReadChar(); continue; }
                    if (d == ']') { ReadChar(); return count; }
                    throw new FormatException("Ocekivano ',' ili ']' u JSON nizu.");
                }
            }

            int ParsePhotoItem(out bool ok)
            {
                ReadChar();
                bool dPresent = false, dIsString = false, dNonEmpty = false;
                SkipWs();
                if (PeekChar() == '}') ReadChar();
                else
                {
                    while (true)
                    {
                        SkipWs();
                        if (PeekChar() != '"') throw new FormatException("Ocekivan naziv polja u JSON objektu.");
                        bool ftr, fne;
                        string field = ReadStringCaptured(32, out ftr, out fne);
                        bool known = !ftr && field != null;
                        SkipWs();
                        if (PeekChar() != ':') throw new FormatException("Ocekivano ':' u JSON objektu.");
                        ReadChar();
                        if (known && field == "d")
                        {
                            dPresent = true;
                            dIsString = false;
                            dNonEmpty = false;
                            SkipWs();
                            if (PeekChar() == '"')
                            {
                                bool tr2, ne2;
                                ReadStringCaptured(0, out tr2, out ne2);
                                dIsString = true;
                                dNonEmpty = ne2;
                            }
                            else SkipValue(3);
                        }
                        else SkipValue(3);
                        SkipWs();
                        int d = PeekChar();
                        if (d < 0) throw new FormatException("Nezatvoren JSON objekat.");
                        if (d == ',') { ReadChar(); continue; }
                        if (d == '}') { ReadChar(); break; }
                        throw new FormatException("Ocekivano ',' ili '}' u JSON objektu.");
                    }
                }
                ok = dPresent && dIsString && dNonEmpty;
                return ok ? 1 : 0;
            }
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
            string reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 403 ? "Forbidden" : status == 404 ? "Not Found" : status == 408 ? "Request Timeout" : status == 409 ? "Conflict" : status == 413 ? "Payload Too Large" : status == 415 ? "Unsupported Media Type" : status == 500 ? "Internal Server Error" : status == 507 ? "Insufficient Storage" : "Error";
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
