using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace EkspertizaLauncher
{
    /// <summary>
    /// v5.4.0 compressed archive/backup service (.ekpz container, manifest schema 1, streaming ZIP/Deflate).
    /// Phase 1 implementation: container primitives, manifest, verification, streaming entry API, index/audit.
    /// </summary>
    internal class ArchiveService : ILocalHttpHandler, IDisposable
    {
        public const long MaxEntryUncompressed = 256L * 1024 * 1024;
        public const long MaxTotalUncompressed = 16L * 1024 * 1024 * 1024;
        public const long MaxArchiveFileSize = 8L * 1024 * 1024 * 1024;
        public const long MaxManifestUncompressed = 64L * 1024 * 1024;
        public const int MaxEntries = 50000;
        public const int MaxJsonDepth = 256;
        public const int MaxJsonNumberLen = 255;
        public const int MaxPathLen = 512;
        public const int MaxEntryRatio = 1000;
        public const int MaxTotalRatio = 300;
        public const long MaxBodySmall = 64L * 1024;
        const long FreeSpaceReserveBytes = 128L * 1024 * 1024;
        const string AllowedPathPattern = @"^(archive-manifest\.json|payload/format\.json|payload/(?:orders|kv|photos)/[0-9]{4,9}\.json)$";
        static readonly Regex AllowedPath = new Regex(AllowedPathPattern, RegexOptions.CultureInvariant | RegexOptions.Compiled);
        static readonly HashSet<string> AllowedTypes = new HashSet<string>(StringComparer.Ordinal)
        {
            "format", "kv-entry", "kv-array-chunk", "kv-object-chunk", "photo-batch", "photo-part",
            "order-shard", "photo-entry"
        };

        readonly string stateDir, portBaseUrl;
        readonly int port;
        readonly string indexDirPath, indexPath, auditPath, settingsPath, statePath;
        readonly LauncherConfig cfg;
        readonly Dictionary<string, string> opt;
        readonly Logger log;
        readonly BackupService backup;
        readonly object gate = new object();
        readonly Dictionary<string, ArchiveOperation> operations = new Dictionary<string, ArchiveOperation>(StringComparer.Ordinal);
        string activeOperationId = "";
        readonly object indexGate = new object();
        readonly object auditGate = new object();
        readonly string defaultBackupDir;
        readonly long freeReserveBytes;
        readonly Timer timer;
        bool disposed;
        // v5.4 scheduler/settings/state (P2)
        readonly string backupStatePath;
        readonly string opJournalPath;
        readonly bool fixedNowSet;
        readonly DateTime fixedNowLocal;
        readonly int retrySeconds;
        readonly int backupTimeoutMs;
        readonly Dictionary<string, ArchiveCategorySettings> categories = new Dictionary<string, ArchiveCategorySettings>(StringComparer.Ordinal);
        readonly Dictionary<string, ArchiveCategoryState> categoryState = new Dictionary<string, ArchiveCategoryState>(StringComparer.Ordinal);
        long retentionYears = 5;
        bool retentionPermanent = false;
        bool stateLoaded = false;
        string rolloverLastPreviewedYear = "", rolloverLastCompletedYear = "", rolloverDeclinedYear = "";
        PendingBackup pendingBackup = null;
        readonly Dictionary<string, Dictionary<string, object>> importedItems = new Dictionary<string, Dictionary<string, object>>(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string, RestoreSession> restoreSessions = new Dictionary<string, RestoreSession>(StringComparer.Ordinal);
        readonly object restoreGate = new object();
        // Scheduling state used from P2 onward.
        volatile bool appReady;
        string lastAppPage = "";
        volatile bool externalMode = false;
        string externalReason = "";

        public readonly string Token;
        public event Action Changed;

        public ArchiveService(string stateDirPath, LauncherConfig config, Dictionary<string, string> options, Logger logger, BackupService backupService)
        {
            stateDir = Path.GetFullPath(stateDirPath);
            cfg = config ?? new LauncherConfig();
            opt = options ?? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            log = logger;
            backup = backupService;
            Token = backup != null && !string.IsNullOrEmpty(backup.Token) ? backup.Token : (opt.ContainsKey("backup-token") ? opt["backup-token"] : MigrationService.GenerateToken());
            LogSanitizer.RegisterSecret(Token);
            port = cfg.Port;
            portBaseUrl = "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture);
            indexDirPath = stateDir;
            indexPath = Path.Combine(stateDir, "archive-index.json");
            auditPath = Path.Combine(stateDir, "archive-audit.jsonl");
            settingsPath = Path.Combine(stateDir, "backup-settings.json");
            statePath = Path.Combine(stateDir, "archive-state.json");
            defaultBackupDir = ResolveConfiguredBackupDir();
            long reserve = 0;
            string rv;
            if (opt.TryGetValue("archive-free-reserve-bytes", out rv)) { long.TryParse(rv, NumberStyles.Integer, CultureInfo.InvariantCulture, out reserve); reserve = Math.Max(0, reserve); }
            else
            {
                int rmb = ParseIntOpt(opt, "archive-free-reserve-mb", 0);
                reserve = rmb > 0 ? rmb * 1024L * 1024L : FreeSpaceReserveBytes;
            }
            freeReserveBytes = reserve;
            backupStatePath = Path.Combine(stateDir, "backup-state.json");
            opJournalPath = Path.Combine(stateDir, "archive-op-journal.json");
            try { CleanupStaleParts(CurrentBackupDir()); } catch { }
            try { RecoverOpJournal(); } catch { }
            try { if (File.Exists(indexPath)) LoadIndex(); } catch { }
            string nowOpt;
            if (opt.TryGetValue("archive-now", out nowOpt) && !string.IsNullOrEmpty(nowOpt))
            {
                DateTime parsedNow;
                if (DateTime.TryParse(nowOpt.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out parsedNow))
                { fixedNowSet = true; fixedNowLocal = DateTime.SpecifyKind(parsedNow, DateTimeKind.Local); }
            }
            int rs = ParseIntOpt(opt, "archive-retry-seconds", ParseIntOpt(opt, "backup-retry-seconds", 120));
            retrySeconds = rs < 0 ? 0 : rs;
            int bto = ParseIntOpt(opt, "backup-timeout-seconds", 120);
            backupTimeoutMs = Math.Max(5000, bto * 1000);
            InitCategoryDefaults();
            LoadV54Settings();
            LoadV54State();
            int tick = ParseIntOpt(opt, "archive-tick-ms", 10000);
            if (tick < 50) tick = 50;
            timer = new Timer(SchedulerTick, null, 1000, Math.Min(3600000, tick));
        }

        DateTime NowLocal()
        {
            return fixedNowSet ? fixedNowLocal : DateTime.Now;
        }

        string CurrentBackupDir()
        {
            try { if (backup != null) return backup.EffectiveDirectory(); } catch { }
            return defaultBackupDir;
        }

        void InitCategoryDefaults()
        {
            categories.Clear();
            categories["daily"] = new ArchiveCategorySettings { Enabled = true, Keep = 30, IncludePhotos = false };
            categories["weekly"] = new ArchiveCategorySettings { Enabled = true, Keep = 4, IncludePhotos = true };
            categories["monthly"] = new ArchiveCategorySettings { Enabled = true, Keep = 12, IncludePhotos = true };
            categories["annual"] = new ArchiveCategorySettings { Enabled = true, Keep = 5, IncludePhotos = true };
            categoryState.Clear();
            foreach (string c in new string[] { "daily", "weekly", "monthly", "annual" })
                categoryState[c] = new ArchiveCategoryState();
        }

        Dictionary<string, object> CategoriesToDict()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            foreach (string c in new string[] { "daily", "weekly", "monthly", "annual" })
            {
                ArchiveCategorySettings s = categories[c];
                Dictionary<string, object> co = new Dictionary<string, object>();
                co["enabled"] = s.Enabled;
                if (c == "annual") co["keepYears"] = retentionYears; else co["keep"] = (long)s.Keep;
                co["includePhotos"] = s.IncludePhotos;
                d[c] = co;
            }
            return d;
        }

        void LoadV54Settings()
        {
            try
            {
                // Map legacy keep when categories are not yet present (v5.3 -> v5.4 migration).
                BackupSettings legacy = backup != null ? backup.GetSettings() : new BackupSettings();
                int legacyKeep = legacy != null ? Math.Max(1, Math.Min(1000, legacy.Keep)) : 30;
                categories["daily"].Keep = legacyKeep;
                if (!File.Exists(settingsPath)) return;
                Dictionary<string, object> o = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(settingsPath, Encoding.UTF8)));
                if (o == null) return;
                Dictionary<string, object> cobj = MiniJson.AsObject(o.ContainsKey("categories") ? o["categories"] : null);
                if (cobj != null)
                {
                    foreach (string c in new string[] { "daily", "weekly", "monthly", "annual" })
                    {
                        Dictionary<string, object> co = MiniJson.AsObject(cobj.ContainsKey(c) ? cobj[c] : null);
                        if (co == null) continue;
                        ArchiveCategorySettings s = categories[c];
                        if (co.ContainsKey("enabled")) s.Enabled = MiniJson.GetBool(co, "enabled", s.Enabled);
                        long keep = MiniJson.GetLong(co, c == "annual" ? "keepYears" : "keep", 0);
                        if (keep > 0 && c != "annual") s.Keep = (int)Math.Max(1L, Math.Min(1000L, keep));
                        if (c == "annual" && keep > 0) retentionYears = Math.Max(1L, Math.Min(100L, keep));
                    }
                }
                Dictionary<string, object> robj = MiniJson.AsObject(o.ContainsKey("retention") ? o["retention"] : null);
                if (robj != null)
                {
                    long y = MiniJson.GetLong(robj, "years", 0);
                    if (y > 0) retentionYears = Math.Max(1L, Math.Min(100L, y));
                    retentionPermanent = MiniJson.GetBool(robj, "permanent", false);
                }
                categories["annual"].Keep = (int)retentionYears;
            }
            catch (Exception e) { if (log != null) log.Warn("v5.4 archive settings could not be read: " + e.Message); }
        }

        void LoadV54State()
        {
            try
            {
                if (!File.Exists(backupStatePath)) { stateLoaded = true; return; }
                Dictionary<string, object> o = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(backupStatePath, Encoding.UTF8)));
                if (o == null) { stateLoaded = true; return; }
                Dictionary<string, object> cats = MiniJson.AsObject(o.ContainsKey("categories") ? o["categories"] : null);
                if (cats != null)
                {
                    foreach (string c in new string[] { "daily", "weekly", "monthly", "annual" })
                    {
                        Dictionary<string, object> co = MiniJson.AsObject(cats.ContainsKey(c) ? cats[c] : null);
                        if (co == null) continue;
                        ArchiveCategoryState st = categoryState[c];
                        st.LastSlot = MiniJson.GetString(co, "lastSlot", "") ?? "";
                        st.LastSuccessAtUtc = MiniJson.GetString(co, "lastSuccessAtUtc", "") ?? "";
                        st.LastFileName = MiniJson.GetString(co, "lastFileName", "") ?? "";
                        st.LastArchiveSha256 = MiniJson.GetString(co, "lastArchiveSha256", "") ?? "";
                        List<object> ms = MiniJson.AsArray(co.ContainsKey("missedSlots") ? co["missedSlots"] : null);
                        st.MissedSlots = ms != null ? new List<object>(ms) : new List<object>();
                    }
                }
                Dictionary<string, object> roll = MiniJson.AsObject(o.ContainsKey("rollover") ? o["rollover"] : null);
                if (roll != null)
                {
                    long py = MiniJson.GetLong(roll, "lastPreviewedYear", 0);
                    long cy = MiniJson.GetLong(roll, "lastCompletedYear", 0);
                    long dy = MiniJson.GetLong(roll, "declinedYear", 0);
                    rolloverLastPreviewedYear = py > 0 ? py.ToString(CultureInfo.InvariantCulture) : "";
                    rolloverLastCompletedYear = cy > 0 ? cy.ToString(CultureInfo.InvariantCulture) : "";
                    rolloverDeclinedYear = dy > 0 ? dy.ToString(CultureInfo.InvariantCulture) : "";
                }
            }
            catch (Exception e) { if (log != null) log.Warn("v5.4 archive state could not be read: " + e.Message); }
            stateLoaded = true;
        }

        internal void AppendSettingsLocked(Dictionary<string, object> o)
        {
            if (o == null || !ArchiveV54Enabled) return;
            lock (gate)
            {
                // Keep legacy keep in sync with daily category keep.
                try { if (backup != null) categories["daily"].Keep = Math.Max(1, Math.Min(1000, backup.GetSettings().Keep)); } catch { }
                categories["annual"].Keep = (int)retentionYears;
                o["categories"] = CategoriesToDict();
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["years"] = retentionYears;
                r["permanent"] = retentionPermanent;
                o["retention"] = r;
            }
        }

        internal void AppendStateLocked(Dictionary<string, object> o)
        {
            if (o == null || !ArchiveV54Enabled) return;
            lock (gate)
            {
                Dictionary<string, object> cats = new Dictionary<string, object>();
                foreach (string c in new string[] { "daily", "weekly", "monthly", "annual" })
                {
                    ArchiveCategoryState st = categoryState[c];
                    Dictionary<string, object> co = new Dictionary<string, object>();
                    co["lastSlot"] = st.LastSlot ?? "";
                    co["lastSuccessAtUtc"] = st.LastSuccessAtUtc ?? "";
                    co["lastFileName"] = st.LastFileName ?? "";
                    co["lastArchiveSha256"] = st.LastArchiveSha256 ?? "";
                    co["missedSlots"] = st.MissedSlots != null ? new List<object>(st.MissedSlots) : new List<object>();
                    cats[c] = co;
                }
                o["categories"] = cats;
                Dictionary<string, object> roll = new Dictionary<string, object>();
                roll["lastPreviewedYear"] = string.IsNullOrEmpty(rolloverLastPreviewedYear) ? null : (object)ParseYearObject(rolloverLastPreviewedYear);
                roll["lastCompletedYear"] = string.IsNullOrEmpty(rolloverLastCompletedYear) ? null : (object)ParseYearObject(rolloverLastCompletedYear);
                roll["declinedYear"] = string.IsNullOrEmpty(rolloverDeclinedYear) ? null : (object)ParseYearObject(rolloverDeclinedYear);
                o["rollover"] = roll;
            }
        }

        static object ParseYearObject(string s)
        {
            long y;
            return !string.IsNullOrEmpty(s) && long.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out y) && y > 0 ? (object)y : null;
        }

        void WriteOpJournal(ArchiveOperation op, string phase)
        {
            if (op == null || op.Scope != "annual-archive") return;
            try
            {
                Dictionary<string, object> j = new Dictionary<string, object>();
                j["operationId"] = op.Id; j["op"] = "rollover"; j["scope"] = op.Scope; j["year"] = op.Year;
                j["planHash"] = op.PlanHash ?? ""; j["tempPath"] = op.TempPath ?? ""; j["finalPath"] = op.FinalPath ?? "";
                j["finalName"] = op.FinalName ?? ""; j["archivePart"] = (long)Math.Max(1, op.ArchivePart); j["phase"] = phase ?? "";
                j["createdAt"] = op.CreatedAt ?? "";
                FileUtil.WriteAllTextAtomic(opJournalPath, ArchiveJson.Stringify(j));
            }
            catch (Exception e) { try { if (log != null) log.Warn("Archive operation journal write failed: " + e.Message); } catch { } }
        }

        void DeleteOpJournal()
        {
            try { if (File.Exists(opJournalPath)) File.Delete(opJournalPath); } catch { }
        }

        void RecoverOpJournal()
        {
            if (!File.Exists(opJournalPath)) return;
            try
            {
                Dictionary<string, object> j = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(opJournalPath, Encoding.UTF8)));
                if (j == null) { DeleteOpJournal(); return; }
                string phase = MiniJson.GetString(j, "phase", "");
                string temp = MiniJson.GetString(j, "tempPath", "");
                string final = MiniJson.GetString(j, "finalPath", "");
                if (phase == "committed")
                {
                    if (string.IsNullOrEmpty(final) || !File.Exists(final)) DeleteOpJournal();
                    // else keep committed journal for app receipt/recovery; next operation overwrites it
                    return;
                }
                if (!string.IsNullOrEmpty(temp) && File.Exists(temp)) { try { File.Delete(temp); } catch { } }
                Dictionary<string, object> ev = new Dictionary<string, object>();
                ev["operationId"] = MiniJson.GetString(j, "operationId", ""); ev["year"] = MiniJson.GetLong(j, "year", 0); ev["phase"] = phase;
                AuditScheduler("operation-abandoned", ev);
                DeleteOpJournal();
            }
            catch { DeleteOpJournal(); }
        }

        Dictionary<string, object> V54SettingsResponse()
        {
            BackupSettings legacy = backup != null ? backup.GetSettings() : new BackupSettings();
            Dictionary<string, object> o = new Dictionary<string, object>();
            o["enabled"] = legacy != null ? legacy.Enabled : true;
            o["directory"] = CurrentBackupDir();
            o["categories"] = CategoriesToDict();
            Dictionary<string, object> r = new Dictionary<string, object>();
            r["years"] = retentionYears;
            r["permanent"] = retentionPermanent;
            o["retention"] = r;
            return o;
        }

        public bool ArchiveV54Enabled { get { return cfg.ArchiveV54 || opt.ContainsKey("archive-v54") || opt.ContainsKey("archive-dir"); } }
        public string BackupDirectory { get { return defaultBackupDir; } }
        public bool AppReady { get { return appReady; } }

        // ---------------- helpers ----------------
        static int ParseIntOpt(Dictionary<string, string> o, string key, int fallback)
        {
            string v;
            if (o == null || !o.TryGetValue(key, out v) || string.IsNullOrEmpty(v)) return fallback;
            int n;
            return int.TryParse(v.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out n) ? n : fallback;
        }

        string ResolveConfiguredBackupDir()
        {
            string v;
            if (opt.TryGetValue("archive-dir", out v) && !string.IsNullOrEmpty(v)) return Path.GetFullPath(Environment.ExpandEnvironmentVariables(v.Trim()));
            if (opt.TryGetValue("backup-dir", out v) && !string.IsNullOrEmpty(v)) return Path.GetFullPath(Environment.ExpandEnvironmentVariables(v.Trim()));
            if (!string.IsNullOrEmpty(cfg.BackupDirectory)) return Path.GetFullPath(Environment.ExpandEnvironmentVariables(cfg.BackupDirectory.Trim()));
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "EkspertizaBackups");
        }

        static string UtcNowText() { return DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture); }
        static DateTimeOffset ParseZipTime(string iso)
        {
            DateTimeOffset d;
            if (!string.IsNullOrEmpty(iso) && DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out d)) return d.ToUniversalTime();
            return new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
        }
        static string FormatSize(long n)
        {
            if (n <= 0) return "0 B";
            if (n < 1024) return n.ToString(CultureInfo.InvariantCulture) + " B";
            if (n < 1024L * 1024L) return (n / 1024.0).ToString("0.0", CultureInfo.InvariantCulture) + " KB";
            if (n < 1024L * 1024L * 1024L) return (n / (1024.0 * 1024.0)).ToString("0.0", CultureInfo.InvariantCulture) + " MB";
            return (n / (1024.0 * 1024.0 * 1024.0)).ToString("0.00", CultureInfo.InvariantCulture) + " GB";
        }
        static string ToHex(byte[] h)
        {
            StringBuilder sb = new StringBuilder(h.Length * 2);
            for (int i = 0; i < h.Length; i++) sb.Append(h[i].ToString("x2", CultureInfo.InvariantCulture));
            return sb.ToString();
        }
        static bool FixedTimeEquals(string a, string b)
        {
            if (a == null || b == null) return false;
            byte[] x = Encoding.UTF8.GetBytes(a), y = Encoding.UTF8.GetBytes(b);
            if (x.Length != y.Length) return false;
            int d = 0; for (int i = 0; i < x.Length; i++) d |= x[i] ^ y[i];
            return d == 0;
        }
        bool HostAllowed(MigrationRequest req)
        {
            string host;
            if (req.Headers == null || !req.Headers.TryGetValue("Host", out host) || string.IsNullOrEmpty(host)) return false;
            if (!string.Equals(host.Trim(), "127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture), StringComparison.OrdinalIgnoreCase)) return false;
            string origin;
            if (req.Headers.TryGetValue("Origin", out origin) && !string.IsNullOrEmpty(origin) && !string.Equals(origin.Trim(), portBaseUrl, StringComparison.OrdinalIgnoreCase)) return false;
            return true;
        }
        bool TokenValid(MigrationRequest req)
        {
            string supplied;
            if (req.Headers == null || !req.Headers.TryGetValue("X-Backup-Token", out supplied) || string.IsNullOrEmpty(supplied)) return false;
            return FixedTimeEquals(supplied.Trim(), Token);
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
        void Notify() { var h = Changed; if (h == null) return; foreach (Action d in h.GetInvocationList()) { try { d(); } catch { } } }

        // ---------------- HTTP ----------------
        public bool TryHandle(MigrationRequest req)
        {
            if (req == null || string.IsNullOrEmpty(req.Path) || !req.Path.StartsWith("/api/archive/", StringComparison.OrdinalIgnoreCase)) return false;
            try
            {
                if (externalMode)
                {
                    WriteJson(req, 503, ErrorObject("external_server_mode", string.IsNullOrEmpty(externalReason) ? "Arhive nisu dostupne u rezimu postojeceg servera." : externalReason));
                    return true;
                }
                if (!ArchiveV54Enabled)
                {
                    WriteJson(req, 404, ErrorObject("archive_disabled", "Arhivski API nije aktivan."));
                    return true;
                }
                if (!HostAllowed(req)) { WriteJson(req, 403, ErrorObject("forbidden-host", "Nedozvoljen lokalni Host.")); return true; }
                if (!TokenValid(req)) { WriteJson(req, 403, ErrorObject("forbidden-token", "Nedozvoljena backup sesija.")); return true; }
                string action = req.Path.Substring("/api/archive/".Length).Trim('/').ToLowerInvariant();
                string method = (req.Method ?? "").ToUpperInvariant();
                if (action == "begin" && method == "POST") { HandleBegin(req); return true; }
                if (action == "entry" && method == "POST") { HandleEntry(req); return true; }
                if (action == "meta" && method == "POST") { HandleMeta(req); return true; }
                if (action == "finish" && method == "POST") { HandleFinish(req); return true; }
                if (action == "cancel" && method == "POST") { HandleCancel(req); return true; }
                if (action == "list" && method == "GET") { HandleList(req); return true; }
                if (action == "manifest" && method == "GET") { HandleManifest(req); return true; }
                if (action == "verify" && (method == "POST" || method == "GET")) { HandleVerify(req); return true; }
                if (action == "operation" && method == "GET") { HandleOperation(req); return true; }
                if (action == "getentry" && method == "GET") { HandleGetEntry(req); return true; }
                if (action == "status" && method == "GET") { HandleStatus(req); return true; }
                if (action == "settings" && method == "GET") { WriteJson(req, 200, OkWithSettings()); return true; }
                if (action == "settings" && method == "POST") { HandleSettingsV54(req); return true; }
                if (action == "rollover-status" && method == "GET") { HandleRolloverStatus(req); return true; }
                if (action == "rollover-complete" && method == "POST") { HandleRolloverComplete(req); return true; }
                if (action == "rollover-declined" && method == "POST") { HandleRolloverDeclined(req); return true; }
                if (action == "restore/verify" && method == "POST") { HandleRestoreVerify(req); return true; }
                if (action == "restore/entry" && method == "GET") { HandleRestoreEntry(req); return true; }
                if (action == "restore/event" && method == "POST") { HandleRestoreEvent(req); return true; }
                if (action == "import-file" && method == "POST") { HandleImportFile(req); return true; }
                if (action == "expiry-report" && method == "GET") { HandleExpiryReport(req); return true; }
                if (action == "export" && method == "GET") { HandleExport(req); return true; }
                if (action == "delete" && method == "POST") { HandleDelete(req); return true; }
                WriteJson(req, 404, ErrorObject("not-found", "Nepoznata arhivska ruta."));
            }
            catch (Exception e)
            {
                log.Warn("Archive API error: " + e.Message);
                try { WriteJson(req, 500, ErrorObject("archive-api-error", e.Message)); } catch { }
            }
            return true;
        }

        static byte[] ReadBody(MigrationRequest req, long max)
        {
            long length = 0; string lt;
            if (req.Headers != null && req.Headers.TryGetValue("Content-Length", out lt))
            {
                if (!long.TryParse(lt, NumberStyles.Integer, CultureInfo.InvariantCulture, out length) || length < 0) throw new InvalidOperationException("content_length");
            }
            else if (req.InitialBodyLength > 0) length = req.InitialBodyLength;
            if (length > max) throw new InvalidOperationException("too_large");
            using (MemoryStream ms = new MemoryStream())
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
                    ms.Write(buf, 0, n); total += n;
                }
                if (total != length) throw new InvalidOperationException("incomplete_body");
                return ms.ToArray();
            }
        }

        byte[] ReadSmallBody(MigrationRequest req)
        {
            try { return ReadBody(req, MaxBodySmall); }
            catch (Exception e)
            {
                string m = e.Message ?? "";
                if (m == "too_large") WriteJson(req, 413, ErrorObject("too-large", "Telo zahteva je preveliko."));
                else WriteJson(req, 400, ErrorObject("invalid-body", "Neispravno telo zahteva."));
                return null;
            }
        }

        static Dictionary<string, object> ParseObject(byte[] body)
        {
            if (body == null || body.Length == 0) return new Dictionary<string, object>();
            object v = MiniJson.Parse(Encoding.UTF8.GetString(body));
            Dictionary<string, object> o = v as Dictionary<string, object>;
            if (o == null) throw new FormatException("Ocekuje se JSON objekat.");
            return o;
        }

        void HandleBegin(MigrationRequest req) { ProcessBegin(req); }
        internal Dictionary<string, object> ProcessBegin(MigrationRequest req)
        {
            byte[] body = req == null ? new byte[0] : ReadSmallBody(req);
            if (req != null && body == null) return null;
            Dictionary<string, object> o;
            try { o = ParseObject(body); }
            catch (Exception) { if (req != null) WriteJson(req, 400, ErrorObject("invalid-json", "Neispravan JSON.")); return null; }
            string scope = MiniJson.GetString(o, "scope", "full-backup");
            if (scope != "full-backup" && scope != "annual-archive") { if (req != null) WriteJson(req, 400, ErrorObject("invalid_scope", "Nepoznat scope.")); return null; }
            string kind = MiniJson.GetString(o, "kind", scope == "annual-archive" ? "annual-archive" : "backup");
            string category = MiniJson.GetString(o, "category", scope == "annual-archive" ? "annual-archive" : "manual");
            string slot = MiniJson.GetString(o, "slot", null);
            bool photos = MiniJson.GetBool(o, "photosIncluded", category != "daily");
            long year = MiniJson.GetLong(o, "year", 0);
            int part = (int)MiniJson.GetLong(o, "archivePart", 1);
            string planHash = MiniJson.GetString(o, "planHash", "");
            if (scope == "annual-archive")
            {
                if (year < 1990 || year > 2200) year = DateTime.Now.Year;
                if (part < 1) part = 1;
            }
            string dir = CurrentBackupDir();
            if (scope == "annual-archive")
            {
                dir = Path.Combine(dir, "Archives", year.ToString(CultureInfo.InvariantCulture));
                if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
                string baseName = "Ekspertiza-archive-" + year.ToString(CultureInfo.InvariantCulture);
                string finalName;
                if (part <= 1) finalName = baseName + ".ekpz"; else finalName = baseName + "-p" + part.ToString("00", CultureInfo.InvariantCulture) + ".ekpz";
                // auto-avoid overwrite: next free part when not explicitly free
                while (File.Exists(Path.Combine(dir, finalName)))
                {
                    part++;
                    finalName = baseName + "-p" + part.ToString("00", CultureInfo.InvariantCulture) + ".ekpz";
                }
                return StartOperation(req, o, scope, kind, category, slot, year, part, photos, planHash, dir, finalName);
            }
            if (category == "annual" && (year < 1990 || year > 2200)) year = NowLocal().Year;
            if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
            string stamp = !string.IsNullOrEmpty(slot) ? slot : NowLocal().ToString("yyyy-MM-dd_HHmmss", CultureInfo.InvariantCulture);
            string name = "Ekspertiza-" + category + "-" + stamp + ".ekpz";
            int n = 2;
            while (File.Exists(Path.Combine(dir, name)))
                name = "Ekspertiza-" + category + "-" + stamp + "-" + (n++).ToString(CultureInfo.InvariantCulture) + ".ekpz";
            return StartOperation(req, o, scope, kind, category, slot, year, 0, photos, planHash, dir, name);
        }

        Dictionary<string, object> StartOperation(MigrationRequest req, Dictionary<string, object> o, string scope, string kind, string category, string slot, long year, int part, bool photos, string planHash, string dir, string finalName)
        {
            try
            {
                Directory.CreateDirectory(dir);
                long free = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(dir))).AvailableFreeSpace;
                if (free < freeReserveBytes) throw new IOException("disk_full: Nema dovoljno slobodnog prostora na disku za arhivu (rezerva " + FormatSize(freeReserveBytes) + ", slobodno " + FormatSize(free) + ").");
            }
            catch (IOException e)
            {
                string code = e.Message.StartsWith("disk_full") ? "disk_full" : "directory_error";
                if (req != null) WriteJson(req, code == "disk_full" ? 507 : 500, ErrorObject(code, e.Message));
                return null;
            }
            catch (Exception e)
            {
                if (req != null) WriteJson(req, 409, ErrorObject("directory_error", e.Message));
                return null;
            }
            lock (gate)
            {
                if (!string.IsNullOrEmpty(activeOperationId)) { if (req != null) WriteJson(req, 409, ErrorObject("busy", "Druga arhivska operacija je u toku.")); return null; }
                string opId = Guid.NewGuid().ToString("N");
                string finalPath = Path.Combine(dir, finalName);
                string tempPath = Path.Combine(dir, ".ekspertiza-archive-" + opId + ".part");
                try
                {
                    ArchiveOperation op = new ArchiveOperation();
                    op.Id = opId; op.Scope = scope; op.Kind = kind; op.Category = category; op.Slot = slot ?? ""; op.Year = year; op.ArchivePart = part;
                    op.PhotosIncluded = photos; op.PlanHash = planHash ?? ""; op.Dir = dir; op.FinalName = finalName; op.FinalPath = finalPath; op.TempPath = tempPath;
                    string suppliedCreatedAt = MiniJson.GetString(o, "createdAt", "");
                    op.CreatedAt = string.IsNullOrEmpty(suppliedCreatedAt) ? UtcNowText() : suppliedCreatedAt; op.Phase = "writing";
                    op.AppVersion = MiniJson.GetString(o, "appVersion", LauncherInfo.LauncherVersion);
                    op.Retention = BuildRetention(o, scope, category, year);
                    op.RequestId = MiniJson.GetString(o, "requestId", "") ?? "";
                    if (!string.IsNullOrEmpty(op.RequestId))
                    {
                        if (pendingBackup == null || !string.Equals(pendingBackup.Id, op.RequestId, StringComparison.Ordinal))
                            throw new InvalidOperationException("Nepoznat zahtev za backup (requestId).");
                    }
                    op.Writer = new ZipStreamWriter(tempPath, ParseZipTime(op.CreatedAt));
                    operations[opId] = op;
                    activeOperationId = opId;
                    if (op.Scope == "annual-archive") WriteOpJournal(op, "writing");
                    if (!string.IsNullOrEmpty(op.RequestId))
                    {
                        pendingBackup.OperationId = opId;
                        pendingBackup.Status = "running";
                        pendingBackup.StartedAtUtc = UtcNowText();
                    }
                }
                catch (Exception e)
                {
                    try { if (File.Exists(tempPath)) File.Delete(tempPath); } catch { }
                    if (req != null) WriteJson(req, 409, ErrorObject("begin_failed", e.Message));
                    return null;
                }
                var res = OkDictionary();
                res["operationId"] = opId;
                res["fileName"] = finalName;
                res["archivePart"] = (long)(scope == "annual-archive" ? part : 0);
                res["scope"] = scope;
                res["category"] = category;
                res["slot"] = slot ?? "";
                res["year"] = year;
                res["directory"] = dir;
                if (req != null) WriteJson(req, 200, res);
                return res;
            }
        }

        Dictionary<string, object> BuildRetention(Dictionary<string, object> o, string scope, string category, long year)
        {
            Dictionary<string, object> src = o != null && o.ContainsKey("retention") ? MiniJson.AsObject(o["retention"]) : null;
            bool permanent = src != null && MiniJson.GetBool(src, "permanent", false);
            long years = src != null ? MiniJson.GetLong(src, "years", 0) : 0;
            if (src == null)
            {
                if (scope == "annual-archive" || category == "annual") { years = retentionYears; permanent = retentionPermanent; }
                else if (category == "manual" || category == "safety") { years = 0; permanent = true; }
                else { years = 0; permanent = false; }
            }
            string expires = null;
            if (!permanent && years > 0 && year > 0)
            {
                try
                {
                    DateTime exp = new DateTime((int)(year + years + 1), 1, 1, 0, 0, 0, DateTimeKind.Local);
                    expires = exp.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                }
                catch { expires = null; }
            }
            Dictionary<string, object> r = new Dictionary<string, object>();
            r["years"] = years > 0 ? (object)years : null;
            r["permanent"] = permanent;
            r["expiresAt"] = string.IsNullOrEmpty(expires) ? null : (object)expires;
            return r;
        }

        void HandleMeta(MigrationRequest req) { ProcessMeta(req); }
        internal Dictionary<string, object> ProcessMeta(MigrationRequest req)
        {
            string opId = QueryParam(req.Query, "operationId");
            string name = (QueryParam(req.Query, "name") ?? "").Trim().ToLowerInvariant();
            if (name != "orders" && name != "orders-index" && name != "counts" && name != "kv" && name != "photos" && name != "order-shards" && name != "payload")
            {
                WriteJson(req, 400, ErrorObject("invalid_meta", "Nepoznato meta polje.")); return null;
            }
            byte[] body = ReadBody(req, MaxManifestUncompressed);
            object parsed;
            try { parsed = MiniJson.Parse(Encoding.UTF8.GetString(body)); if (parsed == null && body.Length > 0) throw new FormatException(); }
            catch (Exception) { WriteJson(req, 400, ErrorObject("invalid-json", "Neispravan meta JSON.")); return null; }
            if (parsed == null) parsed = new Dictionary<string, object>();
            lock (gate)
            {
                ArchiveOperation op;
                if (!GetActive(req, opId, out op)) return null;
                if (op.Finishing) { WriteJson(req, 409, ErrorObject("finishing", "Arhiva se zavrsava; meta vise nije moguce menjati.")); return null; }
                op.Meta[name] = parsed;
                var res = OkDictionary(); res["name"] = name; res["operationId"] = op.Id;
                WriteJson(req, 200, res); return res;
            }
        }

        bool GetActive(MigrationRequest req, string opId, out ArchiveOperation op)
        {
            op = null;
            if (string.IsNullOrEmpty(opId) || !operations.TryGetValue(opId, out op) || op.Canceled)
            {
                if (req != null) WriteJson(req, 409, ErrorObject("no-active-operation", "Nema aktivne arhivske operacije za dati ID."));
                return false;
            }
            return true;
        }

        void HandleEntry(MigrationRequest req) { ProcessEntry(req); }
        internal Dictionary<string, object> ProcessEntry(MigrationRequest req)
        {
            string opId = QueryParam(req.Query, "operationId");
            string path = QueryParam(req.Query, "path");
            string type = QueryParam(req.Query, "type");
            string methodHint = QueryParam(req.Query, "method");
            if (string.IsNullOrEmpty(type) && req.Headers != null && req.Headers.ContainsKey("X-Archive-Type")) type = req.Headers["X-Archive-Type"];
            if (string.IsNullOrEmpty(type)) type = InferType(path);
            ArchiveOperation op;
            lock (gate) { if (!GetActive(req, opId, out op)) return null; }            try { ValidateEntryPath(path); }
            catch (Exception ex) { WriteJson(req, 400, ErrorObject("invalid_path", ex.Message)); return null; }
            if (!AllowedTypes.Contains(type)) { WriteJson(req, 400, ErrorObject("invalid_type", "Nepoznat tip arhivskog entry-ja.")); return null; }
            long length; string lt;
            if (req.Headers == null || !req.Headers.TryGetValue("Content-Length", out lt) || !long.TryParse(lt, NumberStyles.Integer, CultureInfo.InvariantCulture, out length) || length < 0)
            {
                WriteJson(req, 400, ErrorObject("content_length", "Nedostaje ispravna Content-Length vrednost.")); return null;
            }
            if (req.Headers.ContainsKey("Transfer-Encoding")) { WriteJson(req, 400, ErrorObject("chunked_unsupported", "Chunked prenos nije podrzan.")); return null; }
            if (length > MaxEntryUncompressed) { WriteJson(req, 413, ErrorObject("too_large", "Entry prelazi dozvoljenu velicinu.")); return null; }
            bool store = false;
            lock (gate)
            {
                if (!GetActive(req, opId, out op)) return null;
                if (op.Finishing) { WriteJson(req, 409, ErrorObject("finishing", "Arhiva se zavrsava; novi entry nije dozvoljen.")); return null; }
                if (op.InFlight > 0) { WriteJson(req, 409, ErrorObject("entry_busy", "Drugi entry se trenutno pise.")); return null; }
                if (op.Entries.Exists(delegate(ArchiveEntryInfo x) { return string.Equals(x.Path, path, StringComparison.OrdinalIgnoreCase); }) || op.ReservedPaths.Contains(path))
                { WriteJson(req, 409, ErrorObject("duplicate_entry", "Entry sa tom putanjom vec postoji.")); return null; }
                if (op.Entries.Count + op.ReservedPaths.Count >= MaxEntries) { WriteJson(req, 409, ErrorObject("too_many_entries", "Prekoracen maksimalan broj entry-ja.")); return null; }
                if (op.TotalUncompressed + op.ReservedBytes + length > MaxTotalUncompressed) { WriteJson(req, 413, ErrorObject("too_large", "Ukupan sadrzaj arhive prelazi limit.")); return null; }
                if (path == "archive-manifest.json") { WriteJson(req, 400, ErrorObject("reserved_path", "archive-manifest.json pise launcher.")); return null; }
                store = !string.IsNullOrEmpty(methodHint) && string.Equals(methodHint.Trim(), "store", StringComparison.OrdinalIgnoreCase);
                if (!store && req.Headers != null && req.Headers.ContainsKey("X-Archive-Method") && string.Equals(req.Headers["X-Archive-Method"].Trim(), "store", StringComparison.OrdinalIgnoreCase)) store = true;
                op.InFlight = 1; op.ReservedPaths.Add(path); op.ReservedBytes += length;
            }
            Dictionary<string, object> result = WriteEntryToCreateArchive(req, op, path, type, length, store);
            lock (gate)
            {
                op.InFlight = 0; op.ReservedPaths.Remove(path); op.ReservedBytes = Math.Max(0, op.ReservedBytes - length);
                if (result == null || op.Canceled)
                {
                    string rid = op.RequestId ?? "";
                    AbortOperation(op, "entry_failed");
                    FailPendingLocked(rid, "Pisanje arhivskog zapisa nije uspelo.", "entry_failed", op.Canceled);
                }
            }
            return result;
        }

        const long AutoFallbackMaxBytes = 1024 * 1024;

        byte[] ReadRequestBytesExact(MigrationRequest req, ArchiveOperation op, long length)
        {
            byte[] raw = new byte[(int)length];
            int off = 0;
            int initial = Math.Min(req.InitialBodyLength, (int)length);
            if (initial > 0) { Array.Copy(req.InitialBody, req.InitialBodyOffset, raw, 0, initial); off = initial; }
            while (off < raw.Length)
            {
                lock (gate) { if (op.Canceled) throw new OperationCanceledException(); }
                int n = req.Stream.Read(raw, off, raw.Length - off);
                if (n <= 0) throw new IOException("Prenos entry-ja je prekinut.");
                off += n;
            }
            return raw;
        }
        static long DeflateProbeLength(byte[] raw)
        {
            using (MemoryStream cms = new MemoryStream())
            {
                using (DeflateStream ds = new DeflateStream(cms, CompressionLevel.Optimal, true)) ds.Write(raw, 0, raw.Length);
                return cms.Length;
            }
        }

        Dictionary<string, object> WriteEntryToCreateArchive(MigrationRequest req, ArchiveOperation op, string path, string type, long length, bool store)
        {
            try
            {
                ArchiveEntryInfo info = new ArchiveEntryInfo();
                if (!store && length <= AutoFallbackMaxBytes)
                {
                    // Bounded-memory fallback: small entries are probed so Deflate expansion falls back to Store (CMP-03).
                    byte[] raw = ReadRequestBytesExact(req, op, length);
                    long defLen = DeflateProbeLength(raw);
                    bool useStore = defLen >= raw.Length;
                    using (Stream es = op.Writer.BeginEntryStream(path, useStore, ParseZipTime(op.CreatedAt))) es.Write(raw, 0, raw.Length);
                    ZipStreamWriter.WrittenEntry we = op.Writer.FindEntry(path);
                    info.Path = path; info.Type = type; info.Size = length; info.Sha256 = Sha256Hex(raw);
                    info.RequestedMethod = useStore ? "store" : "deflate"; info.CompressedSize = we != null ? we.CompressedSize : 0; info.Method = info.RequestedMethod;
                }
                else
                {
                    byte[] buf = new byte[65536];
                    long total = 0;
                    using (SHA256 sha = SHA256.Create())
                    {
                        using (Stream es = op.Writer.BeginEntryStream(path, store, ParseZipTime(op.CreatedAt)))
                        {
                            int initial = Math.Min(req.InitialBodyLength, (int)Math.Min(length, int.MaxValue));
                            if (initial > 0)
                            {
                                if (initial > MaxEntryUncompressed) throw new InvalidOperationException("too_large");
                                es.Write(req.InitialBody, req.InitialBodyOffset, initial);
                                sha.TransformBlock(req.InitialBody, req.InitialBodyOffset, initial, null, 0);
                                total = initial;
                            }
                            while (total < length)
                            {
                                lock (gate) { if (op.Canceled) throw new OperationCanceledException(); }
                                int want = (int)Math.Min(buf.Length, length - total);
                                int n = req.Stream.Read(buf, 0, want);
                                if (n <= 0) throw new IOException("Prenos entry-ja je prekinut.");
                                total += n;
                                if (total > MaxEntryUncompressed) throw new InvalidOperationException("too_large");
                                es.Write(buf, 0, n);
                                sha.TransformBlock(buf, 0, n, null, 0);
                            }
                            sha.TransformFinalBlock(new byte[0], 0, 0);
                        }
                        ZipStreamWriter.WrittenEntry we = op.Writer.FindEntry(path);
                        info.Path = path; info.Type = type; info.Size = length; info.Sha256 = ToHex(sha.Hash);
                        info.RequestedMethod = store ? "store" : "deflate"; info.CompressedSize = we != null ? we.CompressedSize : 0; info.Method = info.RequestedMethod;
                    }
                }
                op.Entries.Add(info);
                op.TotalUncompressed += length;
                var res = OkDictionary();
                res["path"] = path; res["sha256"] = info.Sha256; res["size"] = length; res["type"] = type; res["method"] = info.Method; res["compressedSize"] = info.CompressedSize;
                WriteJson(req, 200, res);
                return res;
            }
            catch (Exception e)
            {
                WriteJson(req, e is InvalidOperationException && e.Message == "too_large" ? 413 : 409, ErrorObject(e is InvalidOperationException && e.Message == "too_large" ? "too_large" : "entry_failed", e.Message));
                return null;
            }
        }

        static string InferType(string path)
        {
            if (path == "payload/format.json") return "format";
            if (path.StartsWith("payload/orders/", StringComparison.Ordinal)) return "order-shard";
            if (path.StartsWith("payload/photos/", StringComparison.Ordinal)) return "photo-entry";
            return "kv-entry";
        }

        static void ValidateEntryPath(string path)
        {
            if (string.IsNullOrEmpty(path) || path.Length > MaxPathLen) throw new ArgumentException("Neispravna putanja entry-ja.");
            if (path.IndexOf('\\') >= 0 || path.IndexOf(':') >= 0 || path.IndexOf("..", StringComparison.Ordinal) >= 0 || path.IndexOf('\0') >= 0 || path.StartsWith("/", StringComparison.Ordinal))
                throw new ArgumentException("Nedozvoljena putanja entry-ja.");
            if (!AllowedPath.IsMatch(path)) throw new ArgumentException("Putanja nije u allowlisti.");
        }

        void HandleFinish(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req);
            if (body == null) return;
            string opId = "";
            try { opId = MiniJson.GetString(ParseObject(body), "operationId", ""); } catch { }
            if (string.IsNullOrEmpty(opId)) opId = QueryParam(req.Query, "operationId");
            Dictionary<string, object> result = ProcessFinish(req, opId);
            if (req != null && result != null && !result.ContainsKey("_alreadyWritten")) WriteJson(req, 200, result);
        }

        internal Dictionary<string, object> ProcessFinish(MigrationRequest req, string opId)
        {
            ArchiveOperation op;
            lock (gate)
            {
                if (!GetActive(null, opId, out op))
                {
                    if (req != null) WriteJson(req, 409, ErrorObject("no-active-operation", "Nema aktivne arhivske operacije za dati ID."));
                    return null;
                }
                if (op.Finishing || op.InFlight > 0)
                {
                    if (req != null) WriteJson(req, 409, ErrorObject("busy", "Arhivska operacija je zauzeta; sacekajte da se tekuci korak zavrsi."));
                    return null;
                }
                if (!op.Entries.Exists(delegate(ArchiveEntryInfo x) { return x.Path == "payload/format.json"; }))
                {
                    string rid = op.RequestId ?? "";
                    AbortOperation(op, "missing_format");
                    FailPendingLocked(rid, "Arhiva mora sadrzati payload/format.json.", "missing_format", false);
                    if (req != null) WriteJson(req, 400, ErrorObject("missing_format", "Arhiva mora sadrzati payload/format.json."));
                    return null;
                }
                op.Finishing = true;
                op.Phase = "verifying";
                if (op.Scope == "annual-archive") WriteOpJournal(op, "verifying");
            }
            try
            {
                // Build manifest from recorded entries (writer tracks sizes/methods), append manifest and finish central directory.
                Dictionary<string, object> manifest = BuildManifest(op);
                string manifestJson = ArchiveJson.Stringify(manifest);
                byte[] manifestBytes = Encoding.UTF8.GetBytes(manifestJson);
                if (manifestBytes.Length > MaxManifestUncompressed) throw new InvalidOperationException("Manifest je prevelik.");
                string manifestSha = Sha256Hex(manifestBytes);
                op.Writer.Finish(manifestBytes, ParseZipTime(op.CreatedAt));
                op.Writer = null;
                // Verify full temp before final rename
                ArchiveVerifyResult vr = VerifyArchiveFile(op.TempPath, null, true, delegate { if (op.Canceled) throw new OperationCanceledException(); });
                if (!vr.Valid) throw new InvalidOperationException("Verifikacija nije prosla: " + string.Join("; ", vr.Errors.ToArray()));
                Dictionary<string, object> finishRes = null;
                PendingBackup completedManual = null;
                bool scheduledBackup = false;
                lock (gate)
                {
                    if (op.Canceled) throw new OperationCanceledException();
                    op.Phase = "committing";
                    // Atomic move without overwrite
                    if (File.Exists(op.FinalPath)) throw new IOException("Odredisni arhivski fajl vec postoji.");
                    File.Move(op.TempPath, op.FinalPath);
                    op.MovedPath = op.FinalPath;
                    long size = new FileInfo(op.FinalPath).Length;
                    string archiveSha = FileUtil.Sha256File(op.FinalPath);
                    Dictionary<string, object> indexEntry = new Dictionary<string, object>();
                    indexEntry["fileId"] = op.Id;
                    indexEntry["archiveId"] = op.Id;
                    indexEntry["fileName"] = op.FinalName;
                    indexEntry["relativePath"] = MakeRelativePath(op.FinalPath, op.Dir);
                    indexEntry["filePath"] = op.FinalPath;
                    indexEntry["scope"] = op.Scope;
                    indexEntry["kind"] = op.Kind;
                    indexEntry["category"] = op.Category;
                    indexEntry["slot"] = op.Slot;
                    indexEntry["year"] = op.Year;
                    indexEntry["archivePart"] = (long)op.ArchivePart;
                    indexEntry["createdAt"] = op.CreatedAt;
                    indexEntry["size"] = size;
                    indexEntry["archiveSha256"] = archiveSha;
                    indexEntry["manifestSha256"] = manifestSha;
                    indexEntry["counts"] = manifest.ContainsKey("counts") ? manifest["counts"] : new Dictionary<string, object>();
                    indexEntry["retention"] = op.Retention;
                    indexEntry["status"] = "active";
                    indexEntry["photosIncluded"] = op.PhotosIncluded;
                    indexEntry["planHash"] = op.PlanHash;
                    indexEntry["requestId"] = op.RequestId ?? "";
                    indexEntry["restoredKeys"] = new List<object>();
                    if (op.Scope == "annual-archive")
                    {
                        List<object> oks = new List<object>();
                        List<object> morders = MiniJson.AsArray(manifest.ContainsKey("orders") ? manifest["orders"] : null);
                        if (morders != null)
                        {
                            for (int oi = 0; oi < morders.Count; oi++)
                            {
                                Dictionary<string, object> mo = morders[oi] as Dictionary<string, object>;
                                if (mo != null) oks.Add(MiniJson.GetString(mo, "key", ""));
                            }
                        }
                        indexEntry["orderKeys"] = oks;
                    }
                    indexEntry["rawBytes"] = SumRaw(op.Entries);
                    lock (indexGate)
                    {
                        List<object> list = op.Scope == "annual-archive" ? LoadIndexList("archives") : LoadIndexList("backups");
                        list.Add(indexEntry);
                        SaveIndexList(op.Scope == "annual-archive" ? "archives" : "backups", list);
                    }
                    op.Indexed = true;
                    op.Phase = "done";
                    if (op.Scope == "annual-archive") WriteOpJournal(op, "committed");
                    AppendAudit(Event("archive-created", op, size, archiveSha, manifestSha, manifest.ContainsKey("counts") ? manifest["counts"] : null));
                    // v5.4 scheduled/manual/safety backup completion (state + rotation only after validated archive is indexed).
                    if (op.Scope == "full-backup" && op.Kind == "backup")
                    {
                        if (op.Category == "daily" || op.Category == "weekly" || op.Category == "monthly" || op.Category == "annual")
                        {
                            ArchiveCategoryState st = categoryState[op.Category];
                            st.LastSlot = op.Slot;
                            st.LastSuccessAtUtc = op.CreatedAt;
                            st.LastFileName = op.FinalName;
                            st.LastArchiveSha256 = archiveSha;
                            scheduledBackup = true;
                            if (op.Category == "daily" || op.Category == "weekly" || op.Category == "monthly")
                            {
                                try { RotateCategoryLocked(op.Category, op.Id, op.Dir); }
                                catch (Exception re) { log.Warn("Rotation failed for " + op.Category + ": " + re.Message); }
                            }
                        }
                        if (pendingBackup != null && (string.Equals(pendingBackup.Id, op.RequestId, StringComparison.Ordinal) || string.Equals(pendingBackup.OperationId, op.Id, StringComparison.Ordinal)))
                        {
                            if (pendingBackup.IsManual) completedManual = pendingBackup;
                            pendingBackup = null;
                        }
                    }
                    var res = OkDictionary();
                    res["fileName"] = op.FinalName;
                    res["filePath"] = op.FinalPath;
                    res["relativePath"] = indexEntry["relativePath"];
                    res["fileId"] = op.Id;
                    res["archiveId"] = op.Id;
                    res["scope"] = op.Scope;
                    res["kind"] = op.Kind;
                    res["category"] = op.Category;
                    res["slot"] = op.Slot;
                    res["year"] = op.Year;
                    if (op.Scope == "annual-archive") res["archivePart"] = (long)Math.Max(1, op.ArchivePart);
                    res["size"] = size;
                    res["archiveSha256"] = archiveSha;
                    res["manifestSha256"] = manifestSha;
                    res["counts"] = indexEntry["counts"];
                    res["photosIncluded"] = op.PhotosIncluded;
                    res["retention"] = op.Retention;
                    op.MovedPath = null;
                    operations.Remove(op.Id); if (activeOperationId == op.Id) activeOperationId = "";
                    finishRes = res;
                }
                if (finishRes != null)
                {
                    Dictionary<string, object> counts = finishRes.ContainsKey("counts") ? finishRes["counts"] as Dictionary<string, object> : null;
                    if (scheduledBackup || completedManual != null)
                    {
                        string stateKind = scheduledBackup ? "auto" : op.Category;
                        string stateTrigger = completedManual != null ? (completedManual.Trigger ?? "manual") : "schedule";
                        try
                        {
                            if (backup != null)
                                backup.RecordArchiveBackup(stateKind, stateTrigger, op.FinalName, op.FinalPath, Convert.ToInt64(finishRes["size"], CultureInfo.InvariantCulture),
                                    Convert.ToString(finishRes["archiveSha256"], CultureInfo.InvariantCulture), (int)(counts != null ? MiniJson.GetLong(counts, "kvEntries", 0) : 0),
                                    (int)(counts != null ? MiniJson.GetLong(counts, "photoRecords", 0) : 0), (int)(counts != null ? MiniJson.GetLong(counts, "photos", 0) : 0),
                                    op.PhotosIncluded, op.CreatedAt);
                        }
                        catch (Exception pe) { log.Warn("Backup state could not be saved after archive: " + pe.Message); }
                    }
                    if (completedManual != null && completedManual.ManualTcs != null)
                    {
                        BackupRunResult br = new BackupRunResult();
                        br.Ok = true; br.Id = completedManual.Id; br.Kind = op.Category; br.Trigger = completedManual.Trigger; br.FileName = op.FinalName; br.FilePath = op.FinalPath;
                        br.Size = Convert.ToInt64(finishRes["size"], CultureInfo.InvariantCulture); br.Sha256 = Convert.ToString(finishRes["archiveSha256"], CultureInfo.InvariantCulture);
                        br.CreatedAtUtc = op.CreatedAt; br.PhotosIncluded = op.PhotosIncluded;
                        if (counts != null)
                        { br.KvEntries = (int)MiniJson.GetLong(counts, "kvEntries", 0); br.PhotoRecords = (int)MiniJson.GetLong(counts, "photoRecords", 0); br.PhotoCount = (int)MiniJson.GetLong(counts, "photos", 0); }
                        completedManual.ManualTcs.TrySetResult(br);
                    }
                    Notify();
                    return finishRes;
                }
                return null;
            }
            catch (Exception e)
            {
                log.Warn("Archive finish failed: " + e.Message);
                string rid = op.RequestId ?? "";
                AbortOperation(op, "finish_failed");
                FailPendingLocked(rid, e.Message, e is OperationCanceledException ? "canceled" : "finish_failed", false);
                if (req != null) WriteJson(req, 409, ErrorObject("finish_failed", e.Message));
                return null;
            }
        }

        string MakeRelativePath(string fullPath, string rootDir)
        {
            try
            {
                string baseDir = string.IsNullOrEmpty(rootDir) ? CurrentBackupDir() : rootDir;
                string root = Path.GetFullPath(baseDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
                string full = Path.GetFullPath(fullPath);
                if (full.StartsWith(root, StringComparison.OrdinalIgnoreCase)) return full.Substring(root.Length).Replace('\\', '/');
            }
            catch { }
            return Path.GetFileName(fullPath);
        }

        static long SumRaw(List<ArchiveEntryInfo> entries)
        {
            long n = 0; for (int i = 0; i < entries.Count; i++) n += entries[i].Size; return n;
        }

        static string Sha256Hex(byte[] b)
        {
            using (SHA256 sha = SHA256.Create()) return ToHex(sha.ComputeHash(b));
        }

        Dictionary<string, object> BuildManifest(ArchiveOperation op)
        {
            Dictionary<string, object> manifest = new Dictionary<string, object>();
            manifest["format"] = "ekspertiza-archive";
            manifest["schema"] = 1L;
            Dictionary<string, object> container = new Dictionary<string, object>();
            container["type"] = "zip";
            container["methods"] = new List<object> { "deflate", "store" };
            manifest["container"] = container;
            manifest["scope"] = op.Scope;
            manifest["kind"] = op.Kind;
            manifest["category"] = op.Category;
            manifest["slot"] = string.IsNullOrEmpty(op.Slot) ? null : (object)op.Slot;
            manifest["year"] = op.Year > 0 ? (object)op.Year : null;
            if (op.Scope == "annual-archive") manifest["archivePart"] = (long)Math.Max(1, op.ArchivePart);
            manifest["createdAt"] = op.CreatedAt;
            manifest["appVersion"] = op.AppVersion ?? LauncherInfo.LauncherVersion;
            manifest["launcherVersion"] = LauncherInfo.LauncherVersion;
            Dictionary<string, object> src = new Dictionary<string, object>();
            src["snapshotFormat"] = "ekspertiza-backup";
            src["snapshotVersion"] = 5L;
            src["photosIncluded"] = op.PhotosIncluded;
            manifest["source"] = src;
            Dictionary<string, object> comp = new Dictionary<string, object>();
            comp["entryMethod"] = "deflate-or-store";
            comp["deflateLevel"] = 6L;
            manifest["compression"] = comp;
            // entries sorted by path
            List<ArchiveEntryInfo> sorted = new List<ArchiveEntryInfo>(op.Entries);
            sorted.Sort(delegate(ArchiveEntryInfo a, ArchiveEntryInfo b) { return StringComparer.Ordinal.Compare(a.Path, b.Path); });
            List<object> entries = new List<object>();
            long rawSum = 0, compSum = 0;
            for (int i = 0; i < sorted.Count; i++)
            {
                ArchiveEntryInfo e = sorted[i];
                Dictionary<string, object> eo = new Dictionary<string, object>();
                eo["path"] = e.Path;
                eo["type"] = e.Type;
                eo["size"] = e.Size;
                eo["compressedSize"] = e.CompressedSize;
                eo["method"] = string.IsNullOrEmpty(e.Method) ? (string.IsNullOrEmpty(e.RequestedMethod) ? "deflate" : e.RequestedMethod) : e.Method;
                eo["sha256"] = e.Sha256;
                entries.Add(eo);
                rawSum += e.Size; compSum += e.CompressedSize;
            }
            Dictionary<string, object> counts = new Dictionary<string, object>();
            Dictionary<string, object> supplied = null;
            object suppliedObj;
            if (op.Meta.TryGetValue("counts", out suppliedObj)) supplied = suppliedObj as Dictionary<string, object>;
            counts["orders"] = supplied != null ? MiniJson.GetLong(supplied, "orders", 0) : 0L;
            counts["historySnapshots"] = supplied != null ? MiniJson.GetLong(supplied, "historySnapshots", 0) : 0L;
            counts["kvEntries"] = supplied != null ? MiniJson.GetLong(supplied, "kvEntries", 0) : 0L;
            counts["photoRecords"] = supplied != null ? MiniJson.GetLong(supplied, "photoRecords", 0) : 0L;
            counts["photos"] = supplied != null ? MiniJson.GetLong(supplied, "photos", 0) : 0L;
            counts["entries"] = (long)sorted.Count;
            manifest["counts"] = counts;
            manifest["retention"] = op.Retention;
            if (op.Scope == "full-backup")
            {
                if (op.Meta.ContainsKey("kv")) manifest["kv"] = op.Meta["kv"];
                else manifest["kv"] = new List<object>();
                if (op.Meta.ContainsKey("photos"))
                    manifest["photos"] = op.Meta["photos"];
                else
                {
                    Dictionary<string, object> ph = new Dictionary<string, object>();
                    ph["included"] = op.PhotosIncluded; ph["batches"] = new List<object>();
                    manifest["photos"] = ph;
                }
            }
            else
            {
                if (op.Meta.ContainsKey("orders")) manifest["orders"] = op.Meta["orders"];
                else if (op.Meta.ContainsKey("orders-index")) manifest["orders"] = op.Meta["orders-index"];
                else manifest["orders"] = new List<object>();
                if (op.Meta.ContainsKey("order-shards")) manifest["orderShards"] = op.Meta["order-shards"];
                else manifest["orderShards"] = new List<object>();
            }
            Dictionary<string, Dictionary<string, object>> infoMap = new Dictionary<string, Dictionary<string, object>>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < entries.Count; i++)
            {
                Dictionary<string, object> eo = (Dictionary<string, object>)entries[i];
                infoMap[MiniJson.GetString(eo, "path", "")] = eo;
            }
            manifest["entries"] = entries;
            if (op.Scope == "full-backup")
            {
                manifest["kv"] = EnrichKvMeta(op.Meta.ContainsKey("kv") ? op.Meta["kv"] : new List<object>(), infoMap);
                manifest["photos"] = EnrichPhotosMeta(op.Meta.ContainsKey("photos") ? op.Meta["photos"] : null, infoMap, op.PhotosIncluded);
            }
            else
            {
                if (op.Meta.ContainsKey("orders")) manifest["orders"] = op.Meta["orders"];
                else if (op.Meta.ContainsKey("orders-index")) manifest["orders"] = op.Meta["orders-index"];
                else manifest["orders"] = new List<object>();
                manifest["orderShards"] = EnrichRefList(op.Meta.ContainsKey("order-shards") ? op.Meta["order-shards"] : new List<object>(), infoMap);
            }
            Dictionary<string, object> integrity = new Dictionary<string, object>();
            integrity["payloadSha256"] = ComputePayloadSha(entries);
            manifest["integrity"] = integrity;
            return manifest;
        }

        static Dictionary<string, object> WithEntryInfo(Dictionary<string, object> src, Dictionary<string, Dictionary<string, object>> infoMap)
        {
            Dictionary<string, object> o = new Dictionary<string, object>();
            if (src != null) foreach (KeyValuePair<string, object> kv in src) o[kv.Key] = kv.Value;
            string path = MiniJson.GetString(o, "path", "");
            Dictionary<string, object> info;
            if (!string.IsNullOrEmpty(path) && infoMap.TryGetValue(path, out info))
            {
                o["sha256"] = MiniJson.GetString(info, "sha256", "");
                o["size"] = MiniJson.GetLong(info, "size", 0);
                o["compressedSize"] = MiniJson.GetLong(info, "compressedSize", 0);
                o["method"] = MiniJson.GetString(info, "method", "deflate");
            }
            return o;
        }

        static List<object> EnrichRefList(object raw, Dictionary<string, Dictionary<string, object>> infoMap)
        {
            List<object> outList = new List<object>();
            List<object> src = MiniJson.AsArray(raw);
            if (src == null) return outList;
            for (int i = 0; i < src.Count; i++)
            {
                Dictionary<string, object> r = src[i] as Dictionary<string, object>;
                if (r != null) outList.Add(WithEntryInfo(r, infoMap));
            }
            return outList;
        }

        static List<object> EnrichKvMeta(object raw, Dictionary<string, Dictionary<string, object>> infoMap)
        {
            List<object> outList = new List<object>();
            List<object> sections = MiniJson.AsArray(raw);
            if (sections == null) return outList;
            for (int i = 0; i < sections.Count; i++)
            {
                Dictionary<string, object> sec = sections[i] as Dictionary<string, object>;
                if (sec == null) continue;
                Dictionary<string, object> so = new Dictionary<string, object>();
                so["key"] = MiniJson.GetString(sec, "key", "");
                so["mode"] = MiniJson.GetString(sec, "mode", "entry");
                so["chunks"] = EnrichRefList(sec.ContainsKey("chunks") ? sec["chunks"] : new List<object>(), infoMap);
                outList.Add(so);
            }
            return outList;
        }

        static Dictionary<string, object> EnrichPhotosMeta(object raw, Dictionary<string, Dictionary<string, object>> infoMap, bool included)
        {
            Dictionary<string, object> src = MiniJson.AsObject(raw);
            Dictionary<string, object> o = new Dictionary<string, object>();
            o["included"] = src != null && src.ContainsKey("included") ? MiniJson.GetBool(src, "included", included) : included;
            o["batches"] = o["included"].Equals(true) ? EnrichRefList(src != null && src.ContainsKey("batches") ? src["batches"] : new List<object>(), infoMap) : new List<object>();
            return o;
        }

        static string ComputePayloadSha(List<object> entries)
        {
            List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
            for (int i = 0; i < entries.Count; i++) list.Add((Dictionary<string, object>)entries[i]);
            list.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b) { return StringComparer.Ordinal.Compare(MiniJson.GetString(a, "path", ""), MiniJson.GetString(b, "path", "")); });
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < list.Count; i++)
            {
                Dictionary<string, object> e = list[i];
                sb.Append(MiniJson.GetString(e, "path", "")).Append('\n');
                sb.Append(MiniJson.GetString(e, "sha256", "")).Append('\n');
                sb.Append(MiniJson.GetLong(e, "size", 0).ToString(CultureInfo.InvariantCulture)).Append('\n');
                sb.Append(MiniJson.GetLong(e, "compressedSize", 0).ToString(CultureInfo.InvariantCulture)).Append('\n');
                sb.Append(MiniJson.GetString(e, "method", "")).Append('\n');
            }
            using (SHA256 sha = SHA256.Create()) return ToHex(sha.ComputeHash(Encoding.UTF8.GetBytes(sb.ToString())));
        }

        void AbortOperation(ArchiveOperation op, string reason)
        {
            if (op == null) return;
            op.Canceled = true;
            try { if (op.Writer != null) { ZipStreamWriter w = op.Writer; op.Writer = null; w.Dispose(); } } catch { }
            try { if (!string.IsNullOrEmpty(op.TempPath) && File.Exists(op.TempPath)) File.Delete(op.TempPath); } catch { }
            try { if (!op.Indexed && !string.IsNullOrEmpty(op.MovedPath) && File.Exists(op.MovedPath)) File.Delete(op.MovedPath); } catch { }
            lock (gate) { operations.Remove(op.Id); if (activeOperationId == op.Id) activeOperationId = ""; }
            if (op.Scope == "annual-archive" && !op.Indexed)
            {
                try
                {
                    if (File.Exists(opJournalPath))
                    {
                        Dictionary<string, object> j = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(opJournalPath, Encoding.UTF8)));
                        if (j != null && string.Equals(MiniJson.GetString(j, "operationId", ""), op.Id, StringComparison.Ordinal)) DeleteOpJournal();
                    }
                }
                catch { }
            }
            if (!op.Indexed && op.Scope == "annual-archive" && !string.IsNullOrEmpty(op.FinalName)) { try { AppendAudit(Event("archive-create-failed", op, 0, "", "", null)); } catch { } }
        }

        void HandleCancel(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req); if (body == null) return;
            string opId = "";
            try { opId = MiniJson.GetString(ParseObject(body), "operationId", ""); } catch { }
            if (string.IsNullOrEmpty(opId)) opId = QueryParam(req.Query, "operationId");
            ArchiveOperation op;
            lock (gate)
            {
                if (string.IsNullOrEmpty(opId) || !operations.TryGetValue(opId, out op)) { WriteJson(req, 409, ErrorObject("no-active-operation", "Nema aktivne operacije.")); return; }
                if (op.Phase == "committing" || op.Indexed) { WriteJson(req, 409, ErrorObject("not_cancellable", "Arhiva se vec upisuje; otkazivanje vise nije moguce.")); return; }
                op.Canceled = true;
                string rid = op.RequestId ?? "";
                if (op.InFlight == 0 && !op.Finishing) AbortOperation(op, "canceled");
                if (!string.IsNullOrEmpty(rid)) FailPendingLocked(rid, "Arhivska operacija je otkazana.", "canceled", true);
            }
            try { AppendAudit(Event("archive-canceled", op, 0, "", "", null)); } catch { }
            var res = OkDictionary(); res["canceled"] = true; res["operationId"] = opId;
            WriteJson(req, 200, res);
            Notify();
        }

        void HandleOperation(MigrationRequest req)
        {
            var res = OkDictionary();
            lock (gate)
            {
                ArchiveOperation op = null;
                if (!string.IsNullOrEmpty(activeOperationId)) operations.TryGetValue(activeOperationId, out op);
                res["active"] = op != null;
                if (op != null)
                {
                    res["operationId"] = op.Id; res["op"] = op.Scope; res["category"] = op.Category; res["phase"] = op.Phase;
                    res["processedBytes"] = op.TotalUncompressed + op.ReservedBytes; res["cancellable"] = op.Phase != "committing";
                }
            }
            WriteJson(req, 200, res);
        }

        void HandleRolloverStatus(MigrationRequest req)
        {
            string yearText = QueryParam(req.Query, "year");
            string planHash = QueryParam(req.Query, "planHash");
            long year = 0; long.TryParse(yearText, NumberStyles.Integer, CultureInfo.InvariantCulture, out year);
            Dictionary<string, object> found = null;
            List<object> list = LoadIndexList("archives");
            for (int i = list.Count - 1; i >= 0; i--)
            {
                Dictionary<string, object> it = list[i] as Dictionary<string, object>;
                if (it == null) continue;
                if (MiniJson.GetString(it, "scope", "") != "annual-archive") continue;
                if (year > 0 && MiniJson.GetLong(it, "year", 0) != year) continue;
                if (!string.IsNullOrEmpty(planHash) && MiniJson.GetString(it, "planHash", "") != planHash) continue;
                found = it; break;
            }
            Dictionary<string, object> res = OkDictionary();
            res["archive"] = null; res["valid"] = false;
            if (found != null)
            {
                string path = MiniJson.GetString(found, "filePath", "");
                if (!string.IsNullOrEmpty(path) && File.Exists(path))
                {
                    ArchiveVerifyResult vr = VerifyArchiveFile(path, found, true, null);
                    if (vr.Valid) { res["archive"] = found; res["valid"] = true; }
                    else { res["errors"] = ToObjectList(vr.Errors); }
                }
            }
            WriteJson(req, 200, res);
        }

        void HandleRolloverComplete(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req);
            if (body == null) return;
            Dictionary<string, object> o;
            try { o = ParseObject(body); }
            catch (Exception) { WriteJson(req, 400, ErrorObject("invalid-json", "Neispravan JSON.")); return; }
            long year = MiniJson.GetLong(o, "year", 0);
            string archiveId = MiniJson.GetString(o, "archiveId", "");
            lock (gate)
            {
                if (year > 0)
                {
                    long prev = 0; long.TryParse(rolloverLastCompletedYear, NumberStyles.Integer, CultureInfo.InvariantCulture, out prev);
                    if (year > prev) rolloverLastCompletedYear = year.ToString(CultureInfo.InvariantCulture);
                }
                DeleteOpJournal();
            }
            PersistV54State();
            Dictionary<string, object> ev = new Dictionary<string, object>();
            ev["year"] = year; ev["archiveId"] = archiveId ?? "";
            AuditScheduler("rollover-completed", ev);
            WriteJson(req, 200, OkDictionary());
        }

        void HandleRolloverDeclined(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req);
            if (body == null) return;
            Dictionary<string, object> o;
            try { o = ParseObject(body); }
            catch (Exception) { WriteJson(req, 400, ErrorObject("invalid-json", "Nesipravan JSON.")); return; }
            long year = MiniJson.GetLong(o, "year", 0);
            string planHash = MiniJson.GetString(o, "planHash", "");
            lock (gate)
            {
                if (year > 0) { rolloverLastPreviewedYear = year.ToString(CultureInfo.InvariantCulture); rolloverDeclinedYear = year.ToString(CultureInfo.InvariantCulture); }
            }
            PersistV54State();
            Dictionary<string, object> ev = new Dictionary<string, object>();
            ev["year"] = year; ev["planHash"] = planHash ?? "";
            AuditScheduler("rollover-declined", ev);
            WriteJson(req, 200, OkDictionary());
        }

        Dictionary<string, object> FindAnyItem(string fileId)
        {
            Dictionary<string, object> it = FindIndexItem(fileId);
            if (it != null) return it;
            lock (restoreGate)
            {
                Dictionary<string, object> imp;
                if (!string.IsNullOrEmpty(fileId) && importedItems.TryGetValue(fileId, out imp)) return imp;
            }
            return null;
        }

        void HandleRestoreVerify(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req);
            if (body == null) return;
            Dictionary<string, object> o;
            try { o = ParseObject(body); }
            catch (Exception) { WriteJson(req, 400, ErrorObject("invalid-json", "Nesipravan JSON.")); return; }
            List<string> ids = new List<string>();
            string single = MiniJson.GetString(o, "fileId", "");
            if (!string.IsNullOrEmpty(single)) ids.Add(single);
            List<object> arr = MiniJson.AsArray(o.ContainsKey("fileIds") ? o["fileIds"] : null);
            if (arr != null) for (int i = 0; i < arr.Count; i++) { string s = arr[i] as string; if (!string.IsNullOrEmpty(s) && !ids.Contains(s)) ids.Add(s); }
            if (ids.Count == 0) { WriteJson(req, 400, ErrorObject("missing_file", "Nedostaje fileId/fileIds.")); return; }
            if (ids.Count > 64) { WriteJson(req, 400, ErrorObject("too_many_files", "Previse arhivskih fajlova.")); return; }
            List<object> files = new List<object>();
            bool allValid = true;
            List<string> errors = new List<string>();
            for (int i = 0; i < ids.Count; i++)
            {
                Dictionary<string, object> item = FindAnyItem(ids[i]);
                if (item == null) { allValid = false; errors.Add("Nepoznat fileId: " + ids[i]); continue; }
                string path = MiniJson.GetString(item, "filePath", "");
                ArchiveVerifyResult vr = VerifyArchiveFile(path, item, true, null);
                if (!vr.Valid) { allValid = false; errors.AddRange(vr.Errors); }
                Dictionary<string, object> fo = new Dictionary<string, object>();
                fo["fileId"] = ids[i]; fo["fileName"] = MiniJson.GetString(item, "fileName", ""); fo["scope"] = MiniJson.GetString(item, "scope", "");
                fo["category"] = MiniJson.GetString(item, "category", ""); fo["year"] = MiniJson.GetLong(item, "year", 0); fo["archivePart"] = MiniJson.GetLong(item, "archivePart", 0);
                fo["valid"] = vr.Valid; fo["errors"] = ToObjectList(vr.Errors); fo["photosIncluded"] = MiniJson.GetBool(item, "photosIncluded", false);
                fo["counts"] = item.ContainsKey("counts") ? item["counts"] : new Dictionary<string, object>();
                fo["size"] = MiniJson.GetLong(item, "size", 0); fo["archiveSha256"] = MiniJson.GetString(item, "archiveSha256", "");
                fo["manifestSha256"] = MiniJson.GetString(item, "manifestSha256", "");
                files.Add(fo);
            }
            if (!allValid) { var bad = OkDictionary(); bad["ok"] = false; bad["valid"] = false; bad["errors"] = ToObjectList(errors); WriteJson(req, 409, bad); return; }
            string restoreId = Guid.NewGuid().ToString("N");
            RestoreSession session = new RestoreSession();
            session.Id = restoreId; session.FileIds = new HashSet<string>(ids, StringComparer.OrdinalIgnoreCase); session.ExpiresUtc = DateTime.UtcNow.AddMinutes(15);
            lock (restoreGate)
            {
                DateTime now = DateTime.UtcNow;
                List<string> expired = new List<string>();
                foreach (KeyValuePair<string, RestoreSession> kv in restoreSessions) if (kv.Value.ExpiresUtc <= now) expired.Add(kv.Key);
                for (int i = 0; i < expired.Count; i++) restoreSessions.Remove(expired[i]);
                while (restoreSessions.Count >= 32) { string first = null; foreach (string k in restoreSessions.Keys) { first = k; break; } if (first == null) break; restoreSessions.Remove(first); }
                restoreSessions[restoreId] = session;
            }
            var res = OkDictionary();
            res["restoreId"] = restoreId; res["files"] = files; res["expiresAtUtc"] = session.ExpiresUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
            WriteJson(req, 200, res);
        }

        void HandleRestoreEntry(MigrationRequest req)
        {
            string restoreId = QueryParam(req.Query, "restoreId");
            string fileId = QueryParam(req.Query, "fileId");
            string path = QueryParam(req.Query, "path");
            try { ValidateEntryPath(path); } catch (Exception e) { WriteJson(req, 400, ErrorObject("invalid_path", e.Message)); return; }
            RestoreSession session = null;
            lock (restoreGate)
            {
                if (!string.IsNullOrEmpty(restoreId) && restoreSessions.TryGetValue(restoreId, out session))
                {
                    if (session.ExpiresUtc <= DateTime.UtcNow) { restoreSessions.Remove(restoreId); session = null; }
                    else if (!session.FileIds.Contains(fileId ?? "")) { WriteJson(req, 403, ErrorObject("forbidden_file", "Fajl nije deo ove restore sesije.")); return; }
                }
            }
            if (session == null) { WriteJson(req, 403, ErrorObject("invalid_restore_session", "Restore sesija nije validna ili je istekla.")); return; }
            Dictionary<string, object> item = FindAnyItem(fileId);
            if (item == null) { WriteJson(req, 404, ErrorObject("not-found", "Fajl nije pronadjen.")); return; }
            string file = MiniJson.GetString(item, "filePath", "");
            if (!File.Exists(file)) { WriteJson(req, 404, ErrorObject("missing_file", "Fajl ne postoji.")); return; }
            try
            {
                using (FileStream fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read))
                using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Read, false))
                {
                    ZipArchiveEntry ze = zip.GetEntry(path);
                    if (ze == null) { WriteJson(req, 404, ErrorObject("missing_entry", "Entry ne postoji.")); return; }
                    if (ze.Length > MaxEntryUncompressed) { WriteJson(req, 413, ErrorObject("too_large", "Entry prelazi limit.")); return; }
                    string headers = "HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + ze.Length.ToString(CultureInfo.InvariantCulture)
                        + "\r\nCache-Control: no-store\r\nPragma: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
                    byte[] hb = Encoding.ASCII.GetBytes(headers);
                    req.Stream.Write(hb, 0, hb.Length);
                    byte[] buf = new byte[65536];
                    long total = 0;
                    using (Stream es = ze.Open())
                    {
                        int n;
                        while ((n = es.Read(buf, 0, buf.Length)) > 0)
                        {
                            total += n;
                            if (total > MaxEntryUncompressed || total > ze.Length) break;
                            req.Stream.Write(buf, 0, n);
                        }
                    }
                    req.Stream.Flush();
                }
            }
            catch (Exception ex)
            {
                try { WriteJson(req, 409, ErrorObject("entry_stream_failed", ex.Message)); } catch { }
            }
        }

        void HandleRestoreEvent(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req);
            if (body == null) return;
            Dictionary<string, object> o;
            try { o = ParseObject(body); }
            catch (Exception) { WriteJson(req, 400, ErrorObject("invalid-json", "Nesipravan JSON.")); return; }
            Dictionary<string, object> ev = new Dictionary<string, object>();
            string name = MiniJson.GetString(o, "event", "restore-event");
            if (name.Length > 80) name = name.Substring(0, 80);
            ev["event"] = name;
            ev["mode"] = MiniJson.GetString(o, "mode", "");
            ev["fileId"] = MiniJson.GetString(o, "fileId", "");
            ev["archiveId"] = MiniJson.GetString(o, "archiveId", "");
            ev["key"] = MiniJson.GetString(o, "key", "");
            ev["year"] = MiniJson.GetLong(o, "year", 0);
            ev["applied"] = MiniJson.GetLong(o, "applied", 0);
            ev["skipped"] = MiniJson.GetLong(o, "skipped", 0);
            ev["safe"] = MiniJson.GetString(o, "safe", "");
            ev["ok"] = MiniJson.GetBool(o, "ok", true);
            ev["message"] = MiniJson.GetString(o, "message", "");
            if (ev["message"].ToString().Length > 500) ev["message"] = ev["message"].ToString().Substring(0, 500);
            try { AppendAudit(ev); } catch (Exception e) { WriteJson(req, 500, ErrorObject("audit_failed", e.Message)); return; }
            WriteJson(req, 200, OkDictionary());
        }

        void HandleImportFile(MigrationRequest req)
        {
            string ct = "";
            try { if (req.Headers != null && req.Headers.ContainsKey("Content-Length")) ct = req.Headers["Content-Length"]; } catch { }
            long length = 0;
            if (!long.TryParse(ct, NumberStyles.Integer, CultureInfo.InvariantCulture, out length) || length <= 0 || length > MaxArchiveFileSize)
            { WriteJson(req, 413, ErrorObject("invalid_size", "Neispravna ili prevelika velicina fajla.")); return; }
            string dir = Path.Combine(stateDir, "imports");
            Directory.CreateDirectory(dir);
            string fileId = "imp-" + Guid.NewGuid().ToString("N");
            string temp = Path.Combine(dir, ".import-" + fileId + ".part");
            string finalPath = Path.Combine(dir, "import-" + fileId + ".ekpz");
            try
            {
                long total = 0;
                using (FileStream fs = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    int initial = req.InitialBodyLength;
                    if (initial > 0) { fs.Write(req.InitialBody, req.InitialBodyOffset, initial); total += initial; }
                    byte[] buf = new byte[65536];
                    while (total < length)
                    {
                        int want = (int)Math.Min(buf.Length, length - total);
                        int n = req.Stream.Read(buf, 0, want);
                        if (n <= 0) throw new IOException("Prenos fajla je prekinut.");
                        fs.Write(buf, 0, n); total += n;
                    }
                    fs.Flush(true);
                }
                File.Move(temp, finalPath);
                ArchiveVerifyResult vr = VerifyArchiveFile(finalPath, null, true, null);
                if (!vr.Valid) { try { File.Delete(finalPath); } catch { } WriteJson(req, 409, ErrorObject("invalid_archive", string.Join("; ", vr.Errors.ToArray()))); return; }
                Dictionary<string, object> manifest;
                using (FileStream fs = new FileStream(finalPath, FileMode.Open, FileAccess.Read, FileShare.Read))
                using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Read, false))
                {
                    ZipArchiveEntry me = zip.GetEntry("archive-manifest.json");
                    byte[] mb = ReadEntryBounded(me, MaxManifestUncompressed, null);
                    manifest = MiniJson.AsObject(MiniJson.Parse(Encoding.UTF8.GetString(mb)));
                }
                Dictionary<string, object> item = new Dictionary<string, object>();
                item["fileId"] = fileId; item["archiveId"] = fileId; item["fileName"] = Path.GetFileName(finalPath);
                item["relativePath"] = "imports/" + Path.GetFileName(finalPath); item["filePath"] = finalPath;
                string scope = MiniJson.GetString(manifest, "scope", ""); string kind = MiniJson.GetString(manifest, "kind", "");
                item["scope"] = scope; item["kind"] = kind; item["category"] = MiniJson.GetString(manifest, "category", "");
                item["slot"] = MiniJson.GetString(manifest, "slot", ""); item["year"] = MiniJson.GetLong(manifest, "year", 0);
                item["archivePart"] = MiniJson.GetLong(manifest, "archivePart", 0); item["createdAt"] = MiniJson.GetString(manifest, "createdAt", "");
                long fsize = new FileInfo(finalPath).Length; item["size"] = fsize;
                item["archiveSha256"] = FileUtil.Sha256File(finalPath);
                using (FileStream fs = new FileStream(finalPath, FileMode.Open, FileAccess.Read, FileShare.Read))
                using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Read, false))
                {
                    ZipArchiveEntry me = zip.GetEntry("archive-manifest.json");
                    byte[] mb = ReadEntryBounded(me, MaxManifestUncompressed, null);
                    item["manifestSha256"] = Sha256Hex(mb);
                }
                Dictionary<string, object> counts = MiniJson.AsObject(manifest.ContainsKey("counts") ? manifest["counts"] : null);
                item["counts"] = counts ?? new Dictionary<string, object>();
                Dictionary<string, object> ret = MiniJson.AsObject(manifest.ContainsKey("retention") ? manifest["retention"] : null);
                item["retention"] = ret ?? new Dictionary<string, object>();
                Dictionary<string, object> src = MiniJson.AsObject(manifest.ContainsKey("source") ? manifest["source"] : null);
                item["photosIncluded"] = src != null && MiniJson.GetBool(src, "photosIncluded", false);
                item["status"] = "active"; item["imported"] = true;
                lock (restoreGate) importedItems[fileId] = item;
                Dictionary<string, object> ev = new Dictionary<string, object>();
                ev["fileId"] = fileId; ev["fileName"] = item["fileName"]; ev["size"] = fsize; ev["scope"] = scope;
                AuditScheduler("archive-imported", ev);
                var res = OkDictionary();
                foreach (KeyValuePair<string, object> kv in item) res[kv.Key] = kv.Value;
                WriteJson(req, 200, res);
            }
            catch (Exception e)
            {
                try { if (File.Exists(temp)) File.Delete(temp); } catch { }
                try { if (File.Exists(finalPath) && !importedItems.ContainsKey(fileId)) File.Delete(finalPath); } catch { }
                WriteJson(req, 409, ErrorObject("import_failed", e.Message));
            }
        }

        static string ComputeStatusForItem(Dictionary<string, object> item, bool verifyFile)
        {
            string path = MiniJson.GetString(item, "filePath", "");
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return "missing";
            Dictionary<string, object> ret = MiniJson.AsObject(item.ContainsKey("retention") ? item["retention"] : null);
            bool permanent = ret != null && MiniJson.GetBool(ret, "permanent", false);
            if (verifyFile)
            {
                // lightweight validation happens in caller (needs instance); caller overrides corrupt
            }
            if (permanent) return "permanent";
            string exp = ret == null ? "" : MiniJson.GetString(ret, "expiresAt", "");
            if (!string.IsNullOrEmpty(exp))
            {
                DateTimeOffset dto;
                if (DateTimeOffset.TryParse(exp, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out dto) && dto.UtcDateTime <= DateTime.UtcNow) return "expired";
            }
            return "active";
        }

        void UpdateIndexStatusForItem(Dictionary<string, object> item, string status)
        {
            if (item == null) return;
            string id = MiniJson.GetString(item, "fileId", "");
            if (string.IsNullOrEmpty(id)) id = MiniJson.GetString(item, "archiveId", "");
            lock (indexGate)
            {
                foreach (string listName in new string[] { "archives", "backups" })
                {
                    List<object> list = LoadIndexList(listName);
                    bool changed = false;
                    for (int i = 0; i < list.Count; i++)
                    {
                        Dictionary<string, object> it = list[i] as Dictionary<string, object>;
                        if (it == null) continue;
                        if (MiniJson.GetString(it, "fileId", "") == id || MiniJson.GetString(it, "archiveId", "") == id)
                        { if (MiniJson.GetString(it, "status", "") != status) { it["status"] = status; changed = true; } }
                    }
                    if (changed) { try { SaveIndexList(listName, list); } catch { } }
                }
            }
        }

        Dictionary<string, object> SummarizeExpiryItem(Dictionary<string, object> it)
        {
            Dictionary<string, object> o = new Dictionary<string, object>();
            o["fileId"] = MiniJson.GetString(it, "fileId", ""); o["archiveId"] = MiniJson.GetString(it, "archiveId", "");
            o["fileName"] = MiniJson.GetString(it, "fileName", ""); o["scope"] = MiniJson.GetString(it, "scope", "");
            o["category"] = MiniJson.GetString(it, "category", ""); o["year"] = MiniJson.GetLong(it, "year", 0);
            o["archivePart"] = MiniJson.GetLong(it, "archivePart", 0); o["size"] = MiniJson.GetLong(it, "size", 0);
            o["createdAt"] = MiniJson.GetString(it, "createdAt", ""); o["archiveSha256"] = MiniJson.GetString(it, "archiveSha256", "");
            o["status"] = MiniJson.GetString(it, "status", ""); o["retention"] = it.ContainsKey("retention") ? it["retention"] : null;
            o["filePath"] = MiniJson.GetString(it, "filePath", ""); o["relativePath"] = MiniJson.GetString(it, "relativePath", "");
            o["counts"] = it.ContainsKey("counts") ? it["counts"] : new Dictionary<string, object>();
            return o;
        }

        void HandleExpiryReport(MigrationRequest req)
        {
            bool verify = QueryParam(req.Query, "verify") == "1" || string.Equals(QueryParam(req.Query, "verify"), "true", StringComparison.OrdinalIgnoreCase);
            List<object> resultItems = new List<object>();
            List<object> expired = new List<object>(), permanent = new List<object>(), missing = new List<object>(), corrupt = new List<object>();
            lock (indexGate)
            {
                foreach (string listName in new string[] { "archives", "backups" })
                {
                    List<object> list = LoadIndexList(listName);
                    bool changed = false;
                    for (int i = 0; i < list.Count; i++)
                    {
                        Dictionary<string, object> it = list[i] as Dictionary<string, object>;
                        if (it == null) continue;
                        string path = MiniJson.GetString(it, "filePath", "");
                        string status;
                        ArchiveVerifyResult vr = null;
                        if (string.IsNullOrEmpty(path) || !File.Exists(path)) status = "missing";
                        else if (verify)
                        {
                            vr = VerifyArchiveFile(path, it, true, null);
                            if (!vr.Valid) status = "corrupt";
                            else status = ComputeStatusForItem(it, false);
                        }
                        else
                        {
                            string cur = MiniJson.GetString(it, "status", "active");
                            if (cur == "corrupt" || cur == "missing") status = cur;
                            else status = ComputeStatusForItem(it, false);
                        }
                        if (MiniJson.GetString(it, "status", "") != status) { it["status"] = status; changed = true; }
                        Dictionary<string, object> sum = SummarizeExpiryItem(it);
                        resultItems.Add(sum);
                        if (status == "expired") expired.Add(sum);
                        else if (status == "permanent") permanent.Add(sum);
                        else if (status == "missing") missing.Add(sum);
                        else if (status == "corrupt") corrupt.Add(sum);
                    }
                    if (changed) { try { SaveIndexList(listName, list); } catch { } }
                }
            }
            var res = OkDictionary();
            res["nowUtc"] = UtcNowText();
            res["items"] = resultItems;
            res["expired"] = expired; res["permanent"] = permanent; res["missing"] = missing; res["corrupt"] = corrupt;
            res["expiredCount"] = (long)expired.Count; res["missingCount"] = (long)missing.Count; res["corruptCount"] = (long)corrupt.Count; res["permanentCount"] = (long)permanent.Count;
            WriteJson(req, 200, res);
        }

        void HandleExport(MigrationRequest req)
        {
            string fileId = QueryParam(req.Query, "fileId");
            Dictionary<string, object> item = FindAnyItem(fileId);
            if (item == null) { WriteJson(req, 404, ErrorObject("not-found", "Arhivski zapis nije pronadjen.")); return; }
            string path = MiniJson.GetString(item, "filePath", "");
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) { WriteJson(req, 404, ErrorObject("missing_file", "Fajl ne postoji.")); return; }
            string fileName = MiniJson.GetString(item, "fileName", Path.GetFileName(path));
            long len = new FileInfo(path).Length;
            string headers = "HTTP/1.1 200 OK\r\nContent-Type: application/zip\r\nContent-Disposition: attachment; filename=\"" + fileName.Replace("\"", "") + "\"\r\nContent-Length: " + len.ToString(CultureInfo.InvariantCulture)
                + "\r\nCache-Control: no-store\r\nPragma: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
            byte[] hb = Encoding.ASCII.GetBytes(headers);
            req.Stream.Write(hb, 0, hb.Length);
            using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                byte[] buf = new byte[65536];
                int n;
                while ((n = fs.Read(buf, 0, buf.Length)) > 0) req.Stream.Write(buf, 0, n);
            }
            req.Stream.Flush();
            Dictionary<string, object> ev = new Dictionary<string, object>();
            ev["fileId"] = fileId; ev["fileName"] = fileName; ev["size"] = len; ev["archiveSha256"] = MiniJson.GetString(item, "archiveSha256", "");
            AuditScheduler("archive-exported", ev);
        }

        void HandleDelete(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req);
            if (body == null) return;
            Dictionary<string, object> o;
            try { o = ParseObject(body); }
            catch (Exception) { WriteJson(req, 400, ErrorObject("invalid-json", "Nesipravan JSON.")); return; }
            string fileId = MiniJson.GetString(o, "fileId", "");
            bool confirmed = MiniJson.GetBool(o, "confirmed", false);
            bool permanentConfirmed = MiniJson.GetBool(o, "permanentConfirmed", false);
            if (string.IsNullOrEmpty(fileId)) { WriteJson(req, 400, ErrorObject("missing_file", "Nedostaje fileId.")); return; }
            if (!confirmed) { WriteJson(req, 400, ErrorObject("confirmation_required", "Brisanje zahteva eksplicitnu potvrdu.")); return; }
            Dictionary<string, object> item = null;
            string foundList = null;
            List<object> list = null;
            lock (indexGate)
            {
                foreach (string ln in new string[] { "archives", "backups" })
                {
                    List<object> l = LoadIndexList(ln);
                    for (int i = 0; i < l.Count; i++)
                    {
                        Dictionary<string, object> it = l[i] as Dictionary<string, object>;
                        if (it == null) continue;
                        if (MiniJson.GetString(it, "fileId", "") == fileId || MiniJson.GetString(it, "archiveId", "") == fileId) { item = it; foundList = ln; list = l; break; }
                    }
                    if (item != null) break;
                }
            }
            if (item == null) { WriteJson(req, 404, ErrorObject("not-found", "Arhivski zapis nije pronadjen.")); return; }
            string fileName = MiniJson.GetString(item, "fileName", "");
            Dictionary<string, object> ret = MiniJson.AsObject(item.ContainsKey("retention") ? item["retention"] : null);
            bool permanent = ret != null && MiniJson.GetBool(ret, "permanent", false);
            if (permanent && !permanentConfirmed) { WriteJson(req, 400, ErrorObject("permanent_confirmation_required", "Brisanje permanent arhive zahteva posebnu eksplicitnu potvrdu.")); return; }
            string path = MiniJson.GetString(item, "filePath", "");
            Dictionary<string, object> requested = new Dictionary<string, object>();
            requested["fileId"] = fileId; requested["fileName"] = fileName; requested["permanent"] = permanent;
            AuditScheduler("expired-delete-requested", requested);
            if (string.IsNullOrEmpty(path) || !File.Exists(path))
            {
                Dictionary<string, object> failEv = new Dictionary<string, object>();
                failEv["fileId"] = fileId; failEv["fileName"] = fileName; failEv["error"] = "Fajl ne postoji.";
                AuditScheduler("expired-delete-failed", failEv);
                WriteJson(req, 409, ErrorObject("missing_file", "Fajl ne postoji na disku."));
                return;
            }
            try { File.Delete(path); }
            catch (Exception e)
            {
                Dictionary<string, object> failEv = new Dictionary<string, object>();
                failEv["fileId"] = fileId; failEv["fileName"] = fileName; failEv["error"] = e.Message;
                AuditScheduler("expired-delete-failed", failEv);
                WriteJson(req, 409, ErrorObject("delete_failed", e.Message));
                return;
            }
            lock (indexGate)
            {
                item["status"] = "deleted";
                list.Remove(item);
                try { SaveIndexList(foundList, list); } catch (Exception e) { log.Warn("Delete index save failed: " + e.Message); }
            }
            if (File.Exists(path)) { WriteJson(req, 409, ErrorObject("delete_failed", "Fajl nije moguce obrisati.")); return; }
            Dictionary<string, object> ev = new Dictionary<string, object>();
            ev["fileId"] = fileId; ev["fileName"] = fileName; ev["permanent"] = permanent;
            AuditScheduler("expired-delete-confirmed", ev);
            var res = OkDictionary(); res["deleted"] = true; res["fileId"] = fileId; res["fileName"] = fileName;
            WriteJson(req, 200, res);
        }

        void HandleStatus(MigrationRequest req) { WriteJson(req, 200, ProcessStatus()); }

        Dictionary<string, object> OkWithSettings()
        {
            Dictionary<string, object> o = OkDictionary();
            foreach (KeyValuePair<string, object> kv in V54SettingsResponse()) o[kv.Key] = kv.Value;
            return o;
        }

        void HandleSettingsV54(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req);
            if (body == null) return;
            Dictionary<string, object> o;
            try { o = ParseObject(body); }
            catch (Exception) { WriteJson(req, 400, ErrorObject("invalid-json", "Neispravan JSON.")); return; }
            bool hasLegacy = o.ContainsKey("enabled") || o.ContainsKey("directory") || o.ContainsKey("keep") || o.ContainsKey("includePhotos") || o.ContainsKey("autoRotate");
            Dictionary<string, object> cobj = MiniJson.AsObject(o.ContainsKey("categories") ? o["categories"] : null);
            Dictionary<string, object> robj = MiniJson.AsObject(o.ContainsKey("retention") ? o["retention"] : null);
            string validationError = null;
            lock (gate)
            {
                if (cobj != null)
                {
                    foreach (string c in new string[] { "daily", "weekly", "monthly", "annual" })
                    {
                        Dictionary<string, object> co = MiniJson.AsObject(cobj.ContainsKey(c) ? cobj[c] : null);
                        if (co == null) continue;
                        if (co.ContainsKey("enabled")) categories[c].Enabled = MiniJson.GetBool(co, "enabled", categories[c].Enabled);
                        if (c != "annual" && co.ContainsKey("keep"))
                        {
                            long k = MiniJson.GetLong(co, "keep", categories[c].Keep);
                            if (k < 1 || k > 1000) validationError = "keep mora biti 1..1000 za " + c;
                            else categories[c].Keep = (int)k;
                        }
                        if (c == "annual" && co.ContainsKey("keepYears"))
                        {
                            long ky = MiniJson.GetLong(co, "keepYears", retentionYears);
                            if (ky < 1 || ky > 100) validationError = "keepYears mora biti 1..100";
                            else retentionYears = ky;
                        }
                    }
                }
                if (robj != null)
                {
                    if (robj.ContainsKey("years"))
                    {
                        long y = MiniJson.GetLong(robj, "years", retentionYears);
                        if (y < 1 || y > 100) validationError = "retention.years mora biti 1..100";
                        else retentionYears = y;
                    }
                    if (robj.ContainsKey("permanent")) retentionPermanent = MiniJson.GetBool(robj, "permanent", retentionPermanent);
                }
            }
            if (validationError != null) { WriteJson(req, 400, ErrorObject("invalid_settings", validationError)); return; }
            try
            {
                BackupSettings ns = backup != null ? backup.GetSettings().Clone() : new BackupSettings();
                if (cobj != null) ns.Keep = categories["daily"].Keep;
                if (o.ContainsKey("enabled")) ns.Enabled = MiniJson.GetBool(o, "enabled", ns.Enabled);
                if (o.ContainsKey("directory")) ns.Directory = MiniJson.GetString(o, "directory", ns.Directory) ?? ns.Directory;
                if (o.ContainsKey("keep")) { long k = MiniJson.GetLong(o, "keep", ns.Keep); if (k >= 1 && k <= 1000) { ns.Keep = (int)k; lock (gate) categories["daily"].Keep = (int)k; } }
                if (backup != null) backup.UpdateSettings(ns);
            }
            catch (Exception e) { WriteJson(req, 409, ErrorObject("settings_save_failed", e.Message)); return; }
            WriteJson(req, 200, OkWithSettings());
            Notify();
        }

        internal Dictionary<string, object> ProcessStatus()
        {
            Dictionary<string, object> res = OkDictionary();
            BackupSettings legacy = backup != null ? backup.GetSettings() : new BackupSettings();
            DateTime now = NowLocal();
            string dir = CurrentBackupDir();
            res["enabled"] = legacy.Enabled;
            res["directory"] = dir;
            res["categories"] = CategoriesToDict();
            Dictionary<string, object> ret = new Dictionary<string, object>();
            ret["years"] = retentionYears; ret["permanent"] = retentionPermanent;
            res["retention"] = ret;
            res["nowLocal"] = now.ToString("yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture);
            Dictionary<string, object> slots = new Dictionary<string, object>();
            slots["daily"] = DailySlot(now); slots["weekly"] = WeeklySlot(now); slots["monthly"] = MonthlySlot(now); slots["annual"] = AnnualSlot(now);
            res["currentSlots"] = slots;
            Dictionary<string, object> app = new Dictionary<string, object>();
            bool sessionReady = appReady && backup != null && backup.AppSessionReady;
            bool extMode = externalMode;
            app["ready"] = sessionReady;
            app["external"] = extMode;
            res["app"] = app;
            lock (gate)
            {
                Dictionary<string, object> state = new Dictionary<string, object>();
                foreach (string c in new string[] { "daily", "weekly", "monthly", "annual" })
                {
                    ArchiveCategoryState st = categoryState[c];
                    Dictionary<string, object> co = new Dictionary<string, object>();
                    co["lastSlot"] = st.LastSlot ?? "";
                    co["lastSuccessAtUtc"] = st.LastSuccessAtUtc ?? "";
                    co["lastFileName"] = st.LastFileName ?? "";
                    co["lastArchiveSha256"] = st.LastArchiveSha256 ?? "";
                    co["missedSlots"] = st.MissedSlots != null ? new List<object>(st.MissedSlots) : new List<object>();
                    state[c] = co;
                }
                res["state"] = state;
                res["pending"] = pendingBackup != null ? (object)pendingBackup.ToRequestWithStatus() : null;
                ArchiveOperation op = null;
                if (!string.IsNullOrEmpty(activeOperationId)) operations.TryGetValue(activeOperationId, out op);
                if (op != null)
                {
                    Dictionary<string, object> ao = new Dictionary<string, object>();
                    ao["operationId"] = op.Id; ao["scope"] = op.Scope; ao["category"] = op.Category; ao["phase"] = op.Phase;
                    ao["processedBytes"] = op.TotalUncompressed + op.ReservedBytes; ao["cancellable"] = op.Phase != "committing";
                    res["activeOperation"] = ao;
                }
                else res["activeOperation"] = null;
            }
            int backups = 0, archives = 0, daily = 0, weekly = 0, monthly = 0, annual = 0, manual = 0, safety = 0;
            int expCount = 0, expMissing = 0, expCorrupt = 0, expPermanent = 0;
            lock (indexGate)
            {
                List<object> bl = LoadIndexList("backups");
                List<object> al = LoadIndexList("archives");
                backups = bl.Count; archives = al.Count;
                foreach (List<object> allList in new List<object>[] { bl, al })
                {
                    for (int i = 0; i < allList.Count; i++)
                    {
                        Dictionary<string, object> it = allList[i] as Dictionary<string, object>;
                        if (it == null) continue;
                        string cur = MiniJson.GetString(it, "status", "active");
                        string eff = (cur == "corrupt" || cur == "missing") ? cur : ComputeStatusForItem(it, false);
                        if (eff == "expired") expCount++; else if (eff == "missing") expMissing++; else if (eff == "corrupt") expCorrupt++; else if (eff == "permanent") expPermanent++;
                    }
                }
                for (int i = 0; i < bl.Count; i++)
                {
                    Dictionary<string, object> it = bl[i] as Dictionary<string, object>;
                    if (it == null) continue;
                    string cat = MiniJson.GetString(it, "category", "");
                    if (cat == "daily") daily++; else if (cat == "weekly") weekly++; else if (cat == "monthly") monthly++; else if (cat == "annual") annual++; else if (cat == "manual") manual++; else if (cat == "safety") safety++;
                }
            }
            Dictionary<string, object> expCounts = new Dictionary<string, object>();
            expCounts["expired"] = (long)expCount; expCounts["missing"] = (long)expMissing; expCounts["corrupt"] = (long)expCorrupt; expCounts["permanent"] = (long)expPermanent;
            res["expiryCounts"] = expCounts;
            Dictionary<string, object> cnt = new Dictionary<string, object>();
            cnt["backups"] = (long)backups; cnt["archives"] = (long)archives; cnt["daily"] = (long)daily; cnt["weekly"] = (long)weekly; cnt["monthly"] = (long)monthly;
            cnt["annual"] = (long)annual; cnt["manual"] = (long)manual; cnt["safety"] = (long)safety;
            res["counts"] = cnt;
            try { long free = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(dir))).AvailableFreeSpace; res["freeBytes"] = free; res["freeText"] = FormatSize(free); } catch { res["freeBytes"] = 0L; res["freeText"] = ""; }
            return res;
        }

        void HandleList(MigrationRequest req)
        {
            var res = OkDictionary();
            res["ok"] = true;
            lock (indexGate)
            {
                List<object> archives = LoadIndexList("archives");
                List<object> backups = LoadIndexList("backups");
                res["archives"] = archives;
                res["backups"] = backups;
                res["archiveCount"] = (long)archives.Count;
                res["backupCount"] = (long)backups.Count;
                res["directory"] = defaultBackupDir;
            }
            WriteJson(req, 200, res);
        }

        void HandleManifest(MigrationRequest req)
        {
            string fileId = QueryParam(req.Query, "fileId");
            Dictionary<string, object> item = FindAnyItem(fileId);
            if (item == null) { WriteJson(req, 404, ErrorObject("not-found", "Arhivski zapis nije pronadjen.")); return; }
            try
            {
                Dictionary<string, object> manifest = ReadManifest(item);
                var res = OkDictionary(); res["fileId"] = fileId; res["manifest"] = manifest; res["item"] = item;
                WriteJson(req, 200, res);
            }
            catch (Exception e) { WriteJson(req, 409, ErrorObject("manifest_error", e.Message)); }
        }

        void HandleVerify(MigrationRequest req)
        {
            string fileId = QueryParam(req.Query, "fileId");
            if (string.IsNullOrEmpty(fileId) && req.Method == "POST")
            {
                byte[] body = ReadSmallBody(req);
                if (body == null) return;
                try { fileId = MiniJson.GetString(ParseObject(body), "fileId", ""); } catch { }
            }
            Dictionary<string, object> item = FindAnyItem(fileId);
            if (item == null) { WriteJson(req, 404, ErrorObject("not-found", "Arhivski zapis nije pronadjen.")); return; }
            string path = MiniJson.GetString(item, "filePath", "");
            if (string.IsNullOrEmpty(path) || !File.Exists(path))
            {
                if (item != null) { item["status"] = "missing"; UpdateIndexStatusForItem(item, "missing"); }
                var nf = OkDictionary(); nf["valid"] = false; nf["fileId"] = fileId; nf["errors"] = new List<object> { "Fajl ne postoji." };
                WriteJson(req, 200, nf); return;
            }
            ArchiveVerifyResult vr = VerifyArchiveFile(path, item, true, null);
            if (item != null)
            {
                string ns = vr.Valid ? ComputeStatusForItem(item, false) : "corrupt";
                item["status"] = ns;
                UpdateIndexStatusForItem(item, ns);
            }
            var res = OkDictionary();
            res["valid"] = vr.Valid;
            res["fileId"] = fileId;
            res["errors"] = ToObjectList(vr.Errors);
            res["warnings"] = ToObjectList(vr.Warnings);
            res["counts"] = vr.Counts;
            res["rawBytes"] = vr.RawBytes;
            res["compressedBytes"] = vr.CompressedBytes;
            try { AppendAudit(VerifyEvent("archive-verified", item, vr.Valid)); } catch { }
            WriteJson(req, 200, res);
        }

        void HandleGetEntry(MigrationRequest req)
        {
            // P4 restore stream endpoint; requires launcher-validated restoreId later. P1: direct indexed file entry (authenticated token).
            string fileId = QueryParam(req.Query, "fileId");
            string path = QueryParam(req.Query, "path");
            Dictionary<string, object> item = FindAnyItem(fileId);
            if (item == null) { WriteJson(req, 404, ErrorObject("not-found", "Arhivski zapis nije pronadjen.")); return; }
            try { ValidateEntryPath(path); } catch (Exception e) { WriteJson(req, 400, ErrorObject("invalid_path", e.Message)); return; }
            string file = MiniJson.GetString(item, "filePath", "");
            if (!File.Exists(file)) { WriteJson(req, 404, ErrorObject("missing_file", "Fajl ne postoji.")); return; }
            try
            {
                using (FileStream fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read))
                using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Read, false))
                {
                    ZipArchiveEntry e = zip.GetEntry(path);
                    if (e == null) { WriteJson(req, 404, ErrorObject("missing_entry", "Entry ne postoji.")); return; }
                    if (e.Length > MaxEntryUncompressed) { WriteJson(req, 413, ErrorObject("too_large", "Entry prelazi limit.")); return; }
                    byte[] data = new byte[e.Length];
                    using (Stream s = e.Open())
                    {
                        int off = 0, n;
                        while (off < data.Length && (n = s.Read(data, off, data.Length - off)) > 0) off += n;
                        if (off != data.Length) throw new IOException("Entry je nepotpun.");
                    }
                    WriteRaw(req, 200, "application/json; charset=utf-8", data);
                }
            }
            catch (Exception ex) { WriteJson(req, 500, ErrorObject("entry_read_failed", ex.Message)); }
        }

        // ---------------- index/audit ----------------
        List<object> LoadIndexList(string name)
        {
            lock (indexGate)
            {
                try
                {
                    if (!File.Exists(indexPath)) return new List<object>();
                    Dictionary<string, object> idx = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(indexPath, Encoding.UTF8)));
                    if (idx == null) return new List<object>();
                    List<object> arr = MiniJson.AsArray(idx.ContainsKey(name) ? idx[name] : null);
                    return arr == null ? new List<object>() : new List<object>(arr);
                }
                catch { return new List<object>(); }
            }
        }
        void LoadIndex()
        {
            lock (indexGate)
            {
                if (!File.Exists(indexPath)) return;
                MiniJson.Parse(File.ReadAllText(indexPath, Encoding.UTF8));
            }
        }
        void SaveIndexList(string name, List<object> list)
        {
            lock (indexGate)
            {
                Dictionary<string, object> idx = new Dictionary<string, object>();
                try
                {
                    if (File.Exists(indexPath)) idx = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(indexPath, Encoding.UTF8))) ?? new Dictionary<string, object>();
                }
                catch { idx = new Dictionary<string, object>(); }
                idx["schema"] = 1L;
                idx["updatedAt"] = UtcNowText();
                idx[name] = list;
                if (!idx.ContainsKey("archives")) idx["archives"] = new List<object>();
                if (!idx.ContainsKey("backups")) idx["backups"] = new List<object>();
                FileUtil.WriteAllTextAtomic(indexPath, MiniJson.Stringify(idx));
            }
        }
        Dictionary<string, object> FindIndexItem(string fileId)
        {
            if (string.IsNullOrEmpty(fileId)) return null;
            lock (indexGate)
            {
                string[] lists = new string[] { "archives", "backups" };
                for (int li = 0; li < lists.Length; li++)
                {
                    List<object> arr = LoadIndexList(lists[li]);
                    for (int i = 0; i < arr.Count; i++)
                    {
                        Dictionary<string, object> it = arr[i] as Dictionary<string, object>;
                        if (it != null && (MiniJson.GetString(it, "fileId", "") == fileId || MiniJson.GetString(it, "archiveId", "") == fileId)) return it;
                    }
                }
            }
            return null;
        }

        Dictionary<string, object> Event(string name, ArchiveOperation op, long size, string archiveSha, string manifestSha, object counts)
        {
            Dictionary<string, object> e = new Dictionary<string, object>();
            e["atUtc"] = UtcNowText(); e["event"] = name;
            if (op != null)
            {
                e["fileId"] = op.Id; e["fileName"] = op.FinalName; e["scope"] = op.Scope; e["category"] = op.Category;
                if (op.Year > 0) e["year"] = op.Year;
                if (op.ArchivePart > 0) e["archivePart"] = (long)op.ArchivePart;
            }
            if (size > 0) e["size"] = size;
            if (!string.IsNullOrEmpty(archiveSha)) e["archiveSha256"] = archiveSha;
            if (!string.IsNullOrEmpty(manifestSha)) e["manifestSha256"] = manifestSha;
            if (counts != null) e["counts"] = counts;
            return e;
        }
        Dictionary<string, object> VerifyEvent(string name, Dictionary<string, object> item, bool valid)
        {
            Dictionary<string, object> e = new Dictionary<string, object>();
            e["atUtc"] = UtcNowText(); e["event"] = name;
            e["fileId"] = MiniJson.GetString(item, "fileId", ""); e["fileName"] = MiniJson.GetString(item, "fileName", "");
            e["valid"] = valid;
            e["archiveSha256"] = MiniJson.GetString(item, "archiveSha256", "");
            return e;
        }

        internal void AppendAudit(Dictionary<string, object> entry)
        {
            // Audit failure must not be silently ignored for destructive operations; callers propagate exceptions.
            lock (auditGate)
            {
                string line = ArchiveJson.Stringify(entry) + "\n";
                byte[] bytes = Encoding.UTF8.GetBytes(line);
                using (FileStream fs = new FileStream(auditPath, FileMode.Append, FileAccess.Write, FileShare.Read))
                {
                    fs.Write(bytes, 0, bytes.Length);
                    fs.Flush(true);
                }
            }
        }

        // ---------------- verification ----------------
        internal class ArchiveVerifyResult
        {
            public bool Valid = true;
            public List<string> Errors = new List<string>();
            public List<string> Warnings = new List<string>();
            public Dictionary<string, object> Counts = new Dictionary<string, object>();
            public long RawBytes;
            public long CompressedBytes;
        }

        ArchiveVerifyResult VerifyArchiveFile(string path, Dictionary<string, object> indexItem, bool deep, Action cancelCheck)
        {
            ArchiveVerifyResult result = new ArchiveVerifyResult();
            try
            {
                if (!File.Exists(path)) { result.Errors.Add("Fajl ne postoji."); result.Valid = false; return result; }
                long fileLen = new FileInfo(path).Length;
                if (fileLen <= 0) { result.Errors.Add("Fajl je prazan."); result.Valid = false; return result; }
                if (fileLen > MaxArchiveFileSize) { result.Errors.Add("Fajl prelazi maksimalnu velicinu."); result.Valid = false; return result; }
                List<ZipCentralEntry> central; List<string> rawErrors;
                if (!ZipRawInspector.Inspect(path, out central, out rawErrors)) { result.Errors.AddRange(rawErrors); result.Valid = false; return result; }
                for (int i = 0; i < rawErrors.Count; i++) result.Errors.Add(rawErrors[i]);
                if (central.Count > MaxEntries) result.Errors.Add("Previse entry-ja u arhivi.");
                ZipCentralEntry manifestCe = null;
                HashSet<string> names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 0; i < central.Count; i++)
                {
                    ZipCentralEntry ce = central[i];
                    if (!names.Add(ce.Name)) result.Errors.Add("Dupliciran entry: " + ce.Name);
                    if (ce.Name == "archive-manifest.json") manifestCe = ce;
                    result.CompressedBytes += ce.CompressedSize;
                }
                if (manifestCe == null) { result.Errors.Add("Nedostaje archive-manifest.json."); result.Valid = false; return result; }
                if (manifestCe.UncompressedSize > MaxManifestUncompressed) { result.Errors.Add("Manifest je prevelik."); result.Valid = false; return result; }
                Dictionary<string, object> manifest;
                byte[] manifestBytes;
                using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
                using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Read, false))
                {
                    ZipArchiveEntry me = zip.GetEntry("archive-manifest.json");
                    if (me == null) { result.Errors.Add("Nedostaje archive-manifest.json."); result.Valid = false; return result; }
                    manifestBytes = ReadEntryBounded(me, MaxManifestUncompressed, null);
                    Dictionary<string, object> manifestObj;
                    string manifestErr;
                    if (!TryParseJsonStrict(manifestBytes, out manifestObj, out manifestErr)) { result.Errors.Add("Manifest nije validan JSON: " + manifestErr); result.Valid = false; return result; }
                    manifest = manifestObj;
                    string manifestSha = Sha256Hex(manifestBytes);
                    if (indexItem != null)
                    {
                        string exp = MiniJson.GetString(indexItem, "manifestSha256", "");
                        if (!string.IsNullOrEmpty(exp) && !string.Equals(exp, manifestSha, StringComparison.OrdinalIgnoreCase)) result.Errors.Add("manifestSha256 se ne poklapa sa indeksom.");
                    }
                    if (MiniJson.GetString(manifest, "format", "") != "ekspertiza-archive") result.Errors.Add("Nepoznat format manifesta.");
                    if (MiniJson.GetLong(manifest, "schema", 0) != 1) result.Errors.Add("Nepodrzana schema manifesta.");
                    string scope = MiniJson.GetString(manifest, "scope", "");
                    if (scope != "full-backup" && scope != "annual-archive") result.Errors.Add("Nepoznat scope manifesta.");
                    string kind = MiniJson.GetString(manifest, "kind", "");
                    if ((scope == "full-backup" && kind != "backup") || (scope == "annual-archive" && kind != "annual-archive")) result.Errors.Add("Kind ne odgovara scope-u.");
                    string category = MiniJson.GetString(manifest, "category", null);
                    if (category != "daily" && category != "weekly" && category != "monthly" && category != "annual" && category != "manual" && category != "safety" && category != "annual-archive")
                        result.Errors.Add("Nepoznata kategorija.");
                    Dictionary<string, object> src = MiniJson.AsObject(manifest.ContainsKey("source") ? manifest["source"] : null);
                    if (src == null || MiniJson.GetString(src, "snapshotFormat", "") != "ekspertiza-backup" || MiniJson.GetLong(src, "snapshotVersion", 0) != 5L)
                        result.Errors.Add("Nepodrzan source u manifestu.");
                    Dictionary<string, object> counts = MiniJson.AsObject(manifest.ContainsKey("counts") ? manifest["counts"] : null);
                    if (counts == null) result.Errors.Add("Nedostaje counts.");
                    List<object> entries = MiniJson.AsArray(manifest.ContainsKey("entries") ? manifest["entries"] : null);
                    if (entries == null) { result.Errors.Add("Nedostaje entries."); result.Valid = false; return result; }
                    Dictionary<string, Dictionary<string, object>> entryMap = new Dictionary<string, Dictionary<string, object>>(StringComparer.OrdinalIgnoreCase);
                    long rawSum = 0, compSum = 0;
                    string prevPath = null;
                    for (int i = 0; i < entries.Count; i++)
                    {
                        Dictionary<string, object> eo = entries[i] as Dictionary<string, object>;
                        if (eo == null) { result.Errors.Add("Neispravan entries zapis."); continue; }
                        string p = MiniJson.GetString(eo, "path", "");
                        if (string.IsNullOrEmpty(p) || !AllowedPath.IsMatch(p)) { result.Errors.Add("Nedozvoljena putanja u manifestu: " + p); continue; }
                        if (entryMap.ContainsKey(p)) { result.Errors.Add("Duplicirana putanja u manifestu: " + p); continue; }
                        if (prevPath != null && StringComparer.Ordinal.Compare(prevPath, p) >= 0) result.Errors.Add("Manifest entries nisu sortirani po putanji: " + p);
                        prevPath = p;
                        entryMap[p] = eo;
                        long sz = MiniJson.GetLong(eo, "size", -1), csz = MiniJson.GetLong(eo, "compressedSize", -1);
                        string m = MiniJson.GetString(eo, "method", "");
                        if (sz < 0 || csz < 0 || (m != "deflate" && m != "store")) result.Errors.Add("Neispravne velicine/metoda za " + p);
                        rawSum += Math.Max(0, sz); compSum += Math.Max(0, csz);
                    }
                    for (int i = 0; i < central.Count; i++)
                    {
                        ZipCentralEntry ce = central[i];
                        if (ce.Name == "archive-manifest.json") continue;
                        if (!entryMap.ContainsKey(ce.Name)) result.Errors.Add("Entry u ZIP-u nije naveden u manifestu: " + ce.Name);
                    }
                    foreach (KeyValuePair<string, Dictionary<string, object>> kv in entryMap)
                    {
                        bool found = false;
                        for (int i = 0; i < central.Count; i++) if (string.Equals(central[i].Name, kv.Key, StringComparison.OrdinalIgnoreCase)) { found = true; break; }
                        if (!found) result.Errors.Add("Entry iz manifesta nedostaje u ZIP-u: " + kv.Key);
                    }
                    if (!entryMap.ContainsKey("payload/format.json")) result.Errors.Add("Nedostaje payload/format.json.");
                    // payloadSha256
                    Dictionary<string, object> integrity = MiniJson.AsObject(manifest.ContainsKey("integrity") ? manifest["integrity"] : null);
                    string expectedPayloadSha = integrity == null ? "" : MiniJson.GetString(integrity, "payloadSha256", "");
                    string actualPayloadSha = ComputePayloadSha(entries);
                    if (!string.Equals(expectedPayloadSha, actualPayloadSha, StringComparison.OrdinalIgnoreCase)) result.Errors.Add("payloadSha256 se ne poklapa.");
                    // Validate each entry streaming
                    for (int i = 0; i < central.Count; i++)
                    {
                        ZipCentralEntry ce = central[i];
                        if (ce.Name == "archive-manifest.json") continue;
                        if (cancelCheck != null) cancelCheck();
                        Dictionary<string, object> eo;
                        if (!entryMap.TryGetValue(ce.Name, out eo)) continue;
                        string expectedSha = MiniJson.GetString(eo, "sha256", "");
                        long expectedSize = MiniJson.GetLong(eo, "size", -1);
                        long expectedComp = MiniJson.GetLong(eo, "compressedSize", -1);
                        string expectedMethod = MiniJson.GetString(eo, "method", "");
                        string actualMethod = ce.Method == 0 ? "store" : (ce.Method == 8 ? "deflate" : "invalid");
                        if (expectedMethod != actualMethod) result.Errors.Add("Metoda se ne poklapa za " + ce.Name);
                        if (ce.CompressedSize != expectedComp) result.Errors.Add("CompressedSize se ne poklapa za " + ce.Name);
                        if (ce.UncompressedSize != expectedSize) result.Errors.Add("Size se ne poklapa za " + ce.Name);
                        ZipArchiveEntry ze = zip.GetEntry(ce.Name);
                        if (ze == null) { result.Errors.Add("Entry nije citljiv: " + ce.Name); continue; }
                        byte[] buf = new byte[65536];
                        long total = 0;
                        string actualSha;
                        using (SHA256 sha = SHA256.Create())
                        using (Stream es = ze.Open())
                        {
                            int n;
                            while ((n = es.Read(buf, 0, buf.Length)) > 0)
                            {
                                if (cancelCheck != null) cancelCheck();
                                total += n;
                                if (total > MaxEntryUncompressed || total > MaxTotalUncompressed) { result.Errors.Add("Entry prelazi limit: " + ce.Name); break; }
                                sha.TransformBlock(buf, 0, n, null, 0);
                            }
                            sha.TransformFinalBlock(new byte[0], 0, 0);
                            actualSha = ToHex(sha.Hash);
                        }
                        if (total != expectedSize) result.Errors.Add("Stvarna velicina se ne poklapa za " + ce.Name);
                        if (!string.Equals(actualSha, expectedSha, StringComparison.OrdinalIgnoreCase)) result.Errors.Add("SHA-256 se ne poklapa za " + ce.Name);
                        if (deep && ce.Name.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!ValidateJsonEntry(ze, ce.Name, null)) result.Errors.Add("Neispravan JSON entry: " + ce.Name);
                        }
                    }
                    if (deep)
                    {
                        ValidateSemantics(zip, manifest, entries, entryMap, result, cancelCheck);
                    }
                    result.RawBytes = rawSum;
                    result.CompressedBytes = compSum;
                    result.Counts = counts ?? new Dictionary<string, object>();
                    if (indexItem != null)
                    {
                        string expArchiveSha = MiniJson.GetString(indexItem, "archiveSha256", "");
                        if (!string.IsNullOrEmpty(expArchiveSha))
                        {
                            string actualFileSha = FileUtil.Sha256File(path);
                            if (!string.Equals(expArchiveSha, actualFileSha, StringComparison.OrdinalIgnoreCase)) result.Errors.Add("archiveSha256 se ne poklapa sa indeksom.");
                        }
                    }
                }
            }
            catch (Exception e)
            {
                result.Errors.Add("Verifikacija nije uspela: " + e.Message);
            }
            result.Valid = result.Errors.Count == 0;
            return result;
        }

        static bool TryParseJsonStrict(byte[] bytes, out Dictionary<string, object> obj, out string error)
        {
            obj = null; error = null;
            try
            {
                if (bytes == null) { error = "Prazan JSON."; return false; }
                string text = new UTF8Encoding(false, true).GetString(bytes);
                if (text.Length > 0 && text[0] == '\uFEFF') { error = "JSON ne sme imati BOM."; return false; }
                using (StringReader sr = new StringReader(text))
                    if (!StreamingJsonSyntax.Validate(sr, MaxJsonDepth, MaxJsonNumberLen, null)) { error = "Neispravan JSON (sintaksa, dubina, broj ili duplikat polja)."; return false; }
                object parsed = MiniJson.Parse(text);
                obj = parsed as Dictionary<string, object>;
                if (obj == null) { error = "JSON nije objekat."; return false; }
                return true;
            }
            catch (Exception e) { error = e.Message; obj = null; return false; }
        }

        bool TryReadEntryObject(ZipArchive zip, string path, Action cancel, out Dictionary<string, object> obj, out string error)
        {
            obj = null; error = null;
            try
            {
                ZipArchiveEntry ze = zip.GetEntry(path);
                if (ze == null) { error = "Entry ne postoji: " + path; return false; }
                byte[] bytes = ReadEntryBounded(ze, MaxEntryUncompressed, cancel);
                return TryParseJsonStrict(bytes, out obj, out error);
            }
            catch (Exception e) { error = e.Message; return false; }
        }

        static bool Has(Dictionary<string, object> o, string key) { return o != null && o.ContainsKey(key); }
        static bool IsStringValue(object v) { return v is string; }
        static bool IsIntegerValue(object v) { return v is long || v is int; }

        void ValidateSemantics(ZipArchive zip, Dictionary<string, object> manifest, List<object> entries, Dictionary<string, Dictionary<string, object>> entryMap, ArchiveVerifyResult result, Action cancel)
        {
            Action<string> err = delegate(string m) { result.Errors.Add(m); };
            string scope = MiniJson.GetString(manifest, "scope", "");
            string kind = MiniJson.GetString(manifest, "kind", "");
            string category = MiniJson.GetString(manifest, "category", "");
            Dictionary<string, object> counts = MiniJson.AsObject(Has(manifest, "counts") ? manifest["counts"] : null);
            if (counts == null) { err("Nedostaje counts."); return; }
            if (MiniJson.GetString(manifest, "appVersion", "") == "" || MiniJson.GetString(manifest, "launcherVersion", "") == "") err("Nedostaje appVersion/launcherVersion.");
            if (MiniJson.GetString(manifest, "createdAt", "") == "" || !Regex.IsMatch(MiniJson.GetString(manifest, "createdAt", ""), @"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")) err("Nesipravan createdAt.");
            Dictionary<string, object> container = MiniJson.AsObject(Has(manifest, "container") ? manifest["container"] : null);
            if (container == null || MiniJson.GetString(container, "type", "") != "zip") err("Nedostaje/neispravan container.");
            else
            {
                List<object> methods = MiniJson.AsArray(Has(container, "methods") ? container["methods"] : null);
                if (methods == null || !methods.Contains("deflate") || !methods.Contains("store")) err("container.methods mora sadrzati deflate i store.");
            }
            Dictionary<string, object> comp = MiniJson.AsObject(Has(manifest, "compression") ? manifest["compression"] : null);
            if (comp == null || MiniJson.GetString(comp, "entryMethod", "") != "deflate-or-store" || !IsIntegerValue(Has(comp, "deflateLevel") ? comp["deflateLevel"] : null)) err("Nedostaje/neispravan compression.");
            Dictionary<string, object> src = MiniJson.AsObject(Has(manifest, "source") ? manifest["source"] : null);
            if (src == null || MiniJson.GetString(src, "snapshotFormat", "") != "ekspertiza-backup" || MiniJson.GetLong(src, "snapshotVersion", 0) != 5L || !(Has(src, "photosIncluded") && src["photosIncluded"] is bool)) err("Nedostaje/neispravan source.");
            Dictionary<string, object> retention = MiniJson.AsObject(Has(manifest, "retention") ? manifest["retention"] : null);
            if (retention == null || !Has(retention, "years") || !Has(retention, "permanent") || !(retention["permanent"] is bool) || !Has(retention, "expiresAt")) err("Nedostaje/neispravan retention.");
            if ((scope == "annual-archive" || category == "annual") && retention != null)
            {
                long ry = MiniJson.GetLong(retention, "years", 0);
                bool perm = MiniJson.GetBool(retention, "permanent", false);
                bool yearOk = Has(manifest, "year") && IsIntegerValue(manifest["year"]);
                if (!yearOk) err("Nedostaje year za annual zapis.");
                if (!perm && (ry <= 0 || !IsStringValue(Has(retention, "expiresAt") ? retention["expiresAt"] : null))) err("Annual zapis bez permanent mora imati years>0 i expiresAt.");
            }
            if ((category == "manual" || category == "safety") && scope == "full-backup" && retention != null)
            {
                if (!MiniJson.GetBool(retention, "permanent", false) || MiniJson.GetLong(retention, "years", 0) != 0 || !(retention.ContainsKey("expiresAt") && retention["expiresAt"] == null)) err("Manual/safety retention mora biti permanent bez expiry.");
            }
            if (scope == "full-backup" || category == "daily" || category == "weekly" || category == "monthly")
            {
                if (scope == "full-backup" && retention != null && category != "manual" && category != "safety" && category != "annual")
                {
                    if (MiniJson.GetBool(retention, "permanent", false) || MiniJson.GetLong(retention, "years", 0) != 0 || !(retention.ContainsKey("expiresAt") && retention["expiresAt"] == null)) err("daily/weekly/monthly retention ne sme imati expiry.");
                }
            }
            List<object> declaredEntries = MiniJson.AsArray(Has(manifest, "entries") ? manifest["entries"] : null);
            if (declaredEntries == null) { err("Nedostaje entries."); return; }
            if (MiniJson.GetLong(counts, "entries", -1) != declaredEntries.Count) err("counts.entries se ne poklapa sa manifest.entries.");
            string[] cntKeys = new string[] { "orders", "historySnapshots", "kvEntries", "photoRecords", "photos", "entries" };
            for (int i = 0; i < cntKeys.Length; i++)
            {
                if (!Has(counts, cntKeys[i]) || !IsIntegerValue(counts[cntKeys[i]]) || MiniJson.GetLong(counts, cntKeys[i], -1) < 0) err("counts." + cntKeys[i] + " mora biti nenegativan ceo broj.");
            }
            // Type/path consistency for every entry
            for (int i = 0; i < declaredEntries.Count; i++)
            {
                Dictionary<string, object> eo = declaredEntries[i] as Dictionary<string, object>;
                if (eo == null) { err("Neispravan entries zapis."); continue; }
                string p = MiniJson.GetString(eo, "path", "");
                string t = MiniJson.GetString(eo, "type", "");
                if (p == "payload/format.json") { if (t != "format") err("payload/format.json mora biti type format."); }
                else if (p.StartsWith("payload/kv/", StringComparison.Ordinal)) { if (t != "kv-entry" && t != "kv-array-chunk" && t != "kv-object-chunk") err("Nepravilan tip kv entry-ja: " + p); }
                else if (p.StartsWith("payload/photos/", StringComparison.Ordinal)) { if (t != "photo-batch" && t != "photo-part" && t != "photo-entry") err("Nepravilan tip photo entry-ja: " + p); }
                else if (p.StartsWith("payload/orders/", StringComparison.Ordinal)) { if (t != "order-shard") err("Nepravilan tip order shard-a: " + p); }
                else if (p == "payload/format.json") { err("Nepoznat tip."); }
            }
            // Parse and validate payload/format.json
            Dictionary<string, object> fmt = null; string ferr;
            if (!TryReadEntryObject(zip, "payload/format.json", cancel, out fmt, out ferr)) { err("payload/format.json nije citljiv: " + ferr); return; }
            if (MiniJson.GetString(fmt, "format", "") != "ekspertiza-payload" || MiniJson.GetLong(fmt, "schema", 0) != 1L) err("payload/format.json nije validan.");
            if (MiniJson.GetString(fmt, "scope", "") != scope) err("payload/format.json scope se ne poklapa sa manifestom.");
            Dictionary<string, object> fsrc = MiniJson.AsObject(Has(fmt, "source") ? fmt["source"] : null);
            bool fPhotos = fsrc != null && MiniJson.GetBool(fsrc, "photosIncluded", false);
            if (fsrc == null || MiniJson.GetString(fsrc, "snapshotFormat", "") != "ekspertiza-backup" || MiniJson.GetLong(fsrc, "snapshotVersion", 0) != 5L) err("payload/format.json source nije validan.");
            if (src != null && fsrc != null && fPhotos != MiniJson.GetBool(src, "photosIncluded", false)) err("photosIncluded se ne poklapa izmedju formata i manifesta.");
            object fyear = Has(fmt, "year") ? fmt["year"] : null;
            object myear = Has(manifest, "year") ? manifest["year"] : null;
            if (fyear == null && myear == null) { }
            else if (fyear != null && myear != null && IsIntegerValue(fyear) && IsIntegerValue(myear) && Convert.ToInt64(fyear, CultureInfo.InvariantCulture) == Convert.ToInt64(myear, CultureInfo.InvariantCulture)) { }
            else err("year se ne poklapa izmedju formata i manifesta.");
            if (category == "daily" && fPhotos) err("daily backup mora imati photosIncluded=false.");
            if (category == "annual" && scope == "full-backup" && !fPhotos) err("annual backup mora sadrzati fotografije.");
            HashSet<string> referenced = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            referenced.Add("payload/format.json");
            if (scope == "full-backup") ValidateFullBackupSemantics(zip, manifest, counts, fmt, entryMap, referenced, result, cancel);
            else ValidateAnnualSemantics(zip, manifest, counts, fmt, entryMap, referenced, result, cancel);
            // Every payload entry must be referenced by format + kv/photos/orderShards/photoEntries
            foreach (KeyValuePair<string, Dictionary<string, object>> kv in entryMap)
            {
                if (!referenced.Contains(kv.Key)) err("Payload entry nije referenciran u manifestu: " + kv.Key);
            }
        }

        void ValidateFullBackupSemantics(ZipArchive zip, Dictionary<string, object> manifest, Dictionary<string, object> counts, Dictionary<string, object> fmt, Dictionary<string, Dictionary<string, object>> entryMap, HashSet<string> referenced, ArchiveVerifyResult result, Action cancel)
        {
            Action<string> err = delegate(string m) { result.Errors.Add(m); };
            List<object> kvList = MiniJson.AsArray(Has(manifest, "kv") ? manifest["kv"] : null);
            if (kvList == null) { err("full-backup manifest nema kv listu."); kvList = new List<object>(); }
            HashSet<string> kvKeys = new HashSet<string>(StringComparer.Ordinal);
            long histSum = 0, ordersSum = 0;
            for (int i = 0; i < kvList.Count; i++)
            {
                Dictionary<string, object> sec = kvList[i] as Dictionary<string, object>;
                if (sec == null) { err("Neispravna kv sekcija."); continue; }
                string key = MiniJson.GetString(sec, "key", "");
                string mode = MiniJson.GetString(sec, "mode", "");
                if (string.IsNullOrEmpty(key) || !kvKeys.Add(key)) err("Neispravan ili dupliciran kv kljuc: " + key);
                if (mode != "entry" && mode != "array" && mode != "object") { err("Nepoznat kv mode za " + key); continue; }
                List<object> chunks = MiniJson.AsArray(Has(sec, "chunks") ? sec["chunks"] : null);
                if (chunks == null || chunks.Count == 0) { err("kv sekcija bez chunkova: " + key); continue; }
                if (mode == "entry" && chunks.Count != 1) err("entry mode mora imati tacno jedan chunk: " + key);
                string expectedType = mode == "entry" ? "kv-entry" : (mode == "array" ? "kv-array-chunk" : "kv-object-chunk");
                for (int ci = 0; ci < chunks.Count; ci++)
                {
                    Dictionary<string, object> ch = chunks[ci] as Dictionary<string, object>;
                    string cp = ch == null ? "" : MiniJson.GetString(ch, "path", "");
                    if (string.IsNullOrEmpty(cp) || !cp.StartsWith("payload/kv/", StringComparison.Ordinal)) { err("kv chunk path neispravan: " + cp); continue; }
                    if (!referenced.Add(cp)) err("kv chunk putanja referencirana vise puta: " + cp);
                    Dictionary<string, object> eo;
                    if (!entryMap.TryGetValue(cp, out eo)) { err("kv chunk nije u entries: " + cp); continue; }
                    if (MiniJson.GetString(eo, "type", "") != expectedType) err("kv chunk tip se ne poklapa za " + cp);
                    Dictionary<string, object> chunkObj; string perr;
                    if (!TryReadEntryObject(zip, cp, cancel, out chunkObj, out perr)) { err("kv chunk nije validan JSON: " + cp + ": " + perr); continue; }
                    string expectedKind = mode == "entry" ? "entry" : (mode == "array" ? "array-chunk" : "object-chunk");
                    if (MiniJson.GetString(chunkObj, "kind", "") != expectedKind) err("kv chunk kind se ne poklapa: " + cp);
                    if (MiniJson.GetString(chunkObj, "key", "") != key) err("kv chunk key se ne poklapa: " + cp);
                    if (mode == "entry")
                    {
                        if (!Has(chunkObj, "value")) err("kv entry chunk nema value: " + cp);
                    }
                    else
                    {
                        List<object> items = MiniJson.AsArray(Has(chunkObj, "items") ? chunkObj["items"] : null);
                        if (items == null) { err("kv chunk items nije niz: " + cp); continue; }
                        if (mode == "object")
                        {
                            for (int ii = 0; ii < items.Count; ii++)
                            {
                                List<object> pair = items[ii] as List<object>;
                                if (pair == null || pair.Count != 2 || !(pair[0] is string)) { err("kv object chunk par nije [key,value]: " + cp); break; }
                            }
                        }
                        if (key == "istorija_ekspertiza") histSum += items.Count;
                        if (key == "nalozi") ordersSum += items.Count;
                    }
                }
            }
            if (MiniJson.GetLong(counts, "kvEntries", -1) != kvList.Count) err("counts.kvEntries se ne poklapa.");
            if (MiniJson.GetLong(counts, "historySnapshots", -1) != histSum) err("counts.historySnapshots se ne poklapa.");
            if (MiniJson.GetLong(counts, "orders", -1) != ordersSum) err("counts.orders se ne poklapa.");
            Dictionary<string, object> photos = MiniJson.AsObject(Has(manifest, "photos") ? manifest["photos"] : null);
            if (photos == null) { err("full-backup manifest nema photos sekciju."); return; }
            bool included = MiniJson.GetBool(photos, "included", false);
            Dictionary<string, object> fmtSrc = MiniJson.AsObject(Has(fmt, "source") ? fmt["source"] : null);
            bool fPhotos = fmtSrc != null && MiniJson.GetBool(fmtSrc, "photosIncluded", false);
            if (included != fPhotos) err("manifest.photos.included se ne poklapa sa format.source.");
            List<object> batches = MiniJson.AsArray(Has(photos, "batches") ? photos["batches"] : null);
            if (batches == null) { err("manifest.photos.batches mora biti niz."); batches = new List<object>(); }
            long photoRecords = 0, photoCount = 0;
            if (!included)
            {
                if (batches.Count != 0) err("photosIncluded=false ali batches nije prazan.");
                foreach (string p in entryMap.Keys) if (p.StartsWith("payload/photos/", StringComparison.Ordinal)) err("photosIncluded=false ali postoji photo entry: " + p);
            }
            else
            {
                Dictionary<string, Dictionary<int, int>> partDefs = new Dictionary<string, Dictionary<int, int>>(StringComparer.Ordinal);
                Dictionary<string, List<int>> partSeen = new Dictionary<string, List<int>>(StringComparer.Ordinal);
                for (int i = 0; i < batches.Count; i++)
                {
                    Dictionary<string, object> b = batches[i] as Dictionary<string, object>;
                    string bp = b == null ? "" : MiniJson.GetString(b, "path", "");
                    if (string.IsNullOrEmpty(bp) || !bp.StartsWith("payload/photos/", StringComparison.Ordinal)) { err("photo batch path neispravan: " + bp); continue; }
                    if (!referenced.Add(bp)) err("photo batch putanja referencirana vise puta: " + bp);
                    Dictionary<string, object> eo;
                    if (!entryMap.TryGetValue(bp, out eo)) { err("photo batch nije u entries: " + bp); continue; }
                    string et = MiniJson.GetString(eo, "type", "");
                    Dictionary<string, object> ch; string perr;
                    if (!TryReadEntryObject(zip, bp, cancel, out ch, out perr)) { err("photo chunk nije validan JSON: " + bp + ": " + perr); continue; }
                    string ck = MiniJson.GetString(ch, "kind", "");
                    if (ck == "photo-batch")
                    {
                        if (et != "photo-batch") err("photo-batch tip se ne poklapa: " + bp);
                        List<object> recs = MiniJson.AsArray(Has(ch, "records") ? ch["records"] : null);
                        if (recs == null) { err("photo-batch nema records: " + bp); continue; }
                        for (int r = 0; r < recs.Count; r++)
                        {
                            Dictionary<string, object> rec = recs[r] as Dictionary<string, object>;
                            if (rec == null || !(Has(rec, "key") && rec["key"] is string) || MiniJson.GetString(rec, "key", "") == "") { err("photo-batch record bez key: " + bp); continue; }
                            List<object> ph = MiniJson.AsArray(Has(rec, "photos") ? rec["photos"] : null);
                            if (ph == null) { err("photo-batch record bez photos niza: " + bp); continue; }
                            photoRecords++; photoCount += ph.Count;
                        }
                    }
                    else if (ck == "photo-part")
                    {
                        if (et != "photo-part") err("photo-part tip se ne poklapa: " + bp);
                        string pk = MiniJson.GetString(ch, "key", "");
                        long part = MiniJson.GetLong(ch, "part", 0), parts = MiniJson.GetLong(ch, "parts", 0);
                        List<object> ph = MiniJson.AsArray(Has(ch, "photos") ? ch["photos"] : null);
                        if (string.IsNullOrEmpty(pk) || ph == null || part < 1 || parts < part || parts > 100000) { err("photo-part nije validan: " + bp); continue; }
                        Dictionary<int, int> defs; if (!partDefs.TryGetValue(pk, out defs)) { defs = new Dictionary<int, int>(); partDefs[pk] = defs; }
                        if (defs.ContainsKey((int)part)) { err("dupliciran photo-part: " + pk + " #" + part); continue; }
                        defs[(int)part] = (int)parts;
                        List<int> seen; if (!partSeen.TryGetValue(pk, out seen)) { seen = new List<int>(); partSeen[pk] = seen; }
                        seen.Add((int)part);
                        photoCount += ph.Count;
                    }
                    else err("Nepoznat photo chunk kind: " + ck);
                }
                foreach (KeyValuePair<string, Dictionary<int, int>> pl in partDefs)
                {
                    photoRecords++;
                    int expectedParts = 0; foreach (KeyValuePair<int, int> d in pl.Value) { expectedParts = d.Value; break; }
                    if (pl.Value.Count != expectedParts) err("photo-part broj delova se ne poklapa za " + pl.Key);
                    for (int pi = 1; pi <= expectedParts; pi++) if (!pl.Value.ContainsKey(pi)) err("Nedostaje photo-part " + pi + " za " + pl.Key);
                    foreach (KeyValuePair<int, int> d in pl.Value) if (d.Value != expectedParts) err("photo-part parts polje nije konzistentno za " + pl.Key);
                }
            }
            if (MiniJson.GetLong(counts, "photoRecords", -1) != photoRecords) err("counts.photoRecords se ne poklapa.");
            if (MiniJson.GetLong(counts, "photos", -1) != photoCount) err("counts.photos se ne poklapa.");
        }

        void ValidateAnnualSemantics(ZipArchive zip, Dictionary<string, object> manifest, Dictionary<string, object> counts, Dictionary<string, object> fmt, Dictionary<string, Dictionary<string, object>> entryMap, HashSet<string> referenced, ArchiveVerifyResult result, Action cancel)
        {
            Action<string> err = delegate(string m) { result.Errors.Add(m); };
            List<object> orders = MiniJson.AsArray(Has(manifest, "orders") ? manifest["orders"] : null);
            List<object> shards = MiniJson.AsArray(Has(manifest, "orderShards") ? manifest["orderShards"] : null);
            if (orders == null) { err("annual manifest nema orders listu."); orders = new List<object>(); }
            if (shards == null) { err("annual manifest nema orderShards listu."); shards = new List<object>(); }
            Dictionary<string, Dictionary<string, object>> summaryByKey = new Dictionary<string, Dictionary<string, object>>(StringComparer.Ordinal);
            HashSet<string> summaryKeys = new HashSet<string>(StringComparer.Ordinal);
            long year = MiniJson.GetLong(manifest, "year", 0);
            for (int i = 0; i < orders.Count; i++)
            {
                Dictionary<string, object> s = orders[i] as Dictionary<string, object>;
                string key = s == null ? "" : MiniJson.GetString(s, "key", "");
                if (string.IsNullOrEmpty(key) || !Regex.IsMatch(key, @"^\d+-\d{2}$")) { err("Neispravan key u manifest.orders: " + key); continue; }
                if (!summaryKeys.Add(key)) { err("Dupliciran key u manifest.orders: " + key); continue; }
                summaryByKey[key] = s;
                if (MiniJson.GetString(s, "status", "") != "done") err("manifest.orders status nije done: " + key);
                if (MiniJson.GetLong(s, "year", -1) != year) err("manifest.orders year se ne poklapa: " + key);
                if (!Has(s, "orderYear") || !IsIntegerValue(s["orderYear"])) err("manifest.orders bez orderYear: " + key);
                if (!(Has(s, "closed") && s["closed"] is bool)) err("manifest.orders closed nije bool: " + key);
                if (!Has(s, "historySnapshots") || !Has(s, "photos") || !Has(s, "documents")) err("manifest.orders nema counts polja: " + key);
                if (!Has(s, "shard") || !(s["shard"] is string)) err("manifest.orders bez shard: " + key);
                // No PII-like extra fields in summary? prohibited comment/email/phone/address
                string[] forbiddenSuffix = new string[] { "email", "telefon", "adresa", "komentar" };
                foreach (KeyValuePair<string, object> pp in s)
                {
                    for (int fi = 0; fi < forbiddenSuffix.Length; fi++) if (pp.Key.IndexOf(forbiddenSuffix[fi], StringComparison.OrdinalIgnoreCase) >= 0) err("manifest.orders summary sadrzi zabranjeno polje: " + pp.Key);
                }
            }
            Dictionary<string, long> shardDeclared = new Dictionary<string, long>(StringComparer.Ordinal);
            long shardTotalOrders = 0;
            for (int i = 0; i < shards.Count; i++)
            {
                Dictionary<string, object> sh = shards[i] as Dictionary<string, object>;
                string sp = sh == null ? "" : MiniJson.GetString(sh, "path", "");
                if (string.IsNullOrEmpty(sp) || !sp.StartsWith("payload/orders/", StringComparison.Ordinal)) { err("orderShard path neispravan: " + sp); continue; }
                if (shardDeclared.ContainsKey(sp)) { err("Dupliciran orderShard: " + sp); continue; }
                long oc = MiniJson.GetLong(sh, "orders", -1);
                if (oc < 0) err("orderShard orders neispravan: " + sp);
                shardDeclared[sp] = oc; shardTotalOrders += Math.Max(0, oc);
                if (!referenced.Add(sp)) err("orderShard referenciran vise puta: " + sp);
                Dictionary<string, object> eo;
                if (!entryMap.TryGetValue(sp, out eo)) { err("orderShard nije u entries: " + sp); continue; }
                if (MiniJson.GetString(eo, "type", "") != "order-shard") err("orderShard entry tip se ne poklapa: " + sp);
            }
            if (MiniJson.GetLong(counts, "orders", -1) != orders.Count) err("counts.orders se ne poklapa sa manifest.orders.");
            if (shardTotalOrders != orders.Count) err("Zbir orderShards.orders se ne poklapa sa manifest.orders.");
            if (MiniJson.GetLong(counts, "kvEntries", -1) != 0) err("annual archive counts.kvEntries mora biti 0.");
            foreach (KeyValuePair<string, Dictionary<string, object>> sm in summaryByKey)
            {
                string shp = MiniJson.GetString(sm.Value, "shard", "");
                if (!shardDeclared.ContainsKey(shp)) err("manifest.orders shard ne postoji u orderShards: " + shp);
            }
            HashSet<string> seenBundleKeys = new HashSet<string>(StringComparer.Ordinal);
            long totalPhotosExpected = 0, totalRecords = 0;
            Dictionary<string, long> summaryPhotos = new Dictionary<string, long>(StringComparer.Ordinal);
            Dictionary<string, List<string>> bundlesByKey = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            foreach (KeyValuePair<string, Dictionary<string, object>> sk in summaryByKey) totalPhotosExpected += Math.Max(0, MiniJson.GetLong(sk.Value, "photos", 0));
            // Track photo external entries and reconcile after
            Dictionary<string, long> externalPhotos = new Dictionary<string, long>(StringComparer.Ordinal);
            Dictionary<string, Dictionary<int, int>> externalParts = new Dictionary<string, Dictionary<int, int>>(StringComparer.Ordinal);
            HashSet<string> externalPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (int si = 0; si < shards.Count; si++)
            {
                Dictionary<string, object> sh = shards[si] as Dictionary<string, object>;
                string sp = MiniJson.GetString(sh, "path", "");
                Dictionary<string, object> shardObj; string serr;
                if (!TryReadEntryObject(zip, sp, cancel, out shardObj, out serr)) { err("orderShard nije validan JSON: " + sp + ": " + serr); continue; }
                if (MiniJson.GetString(shardObj, "format", "") != "ekspertiza-order-shard" || MiniJson.GetLong(shardObj, "schema", 0) != 1L) { err("orderShard format/schema nije validan: " + sp); continue; }
                List<object> bundles = MiniJson.AsArray(Has(shardObj, "orders") ? shardObj["orders"] : null);
                if (bundles == null) { err("orderShard nema orders niz: " + sp); continue; }
                if (MiniJson.GetLong(sh, "orders", -1) != bundles.Count) err("orderShard.orders se ne poklapa sa sadrzajem: " + sp);
                for (int bi = 0; bi < bundles.Count; bi++)
                {
                    Dictionary<string, object> bundle = bundles[bi] as Dictionary<string, object>;
                    string key = bundle == null ? "" : MiniJson.GetString(bundle, "key", "");
                    Dictionary<string, object> summary;
                    if (bundle == null || string.IsNullOrEmpty(key) || !summaryByKey.TryGetValue(key, out summary)) { err("Order bundle nije u manifest.orders: " + key); continue; }
                    if (!seenBundleKeys.Add(key)) { err("Dupliciran order bundle: " + key); continue; }
                    if (MiniJson.GetString(summary, "shard", "") != sp) err("Order bundle shard se ne poklapa za " + key);
                    List<object> history = MiniJson.AsArray(Has(bundle, "history") ? bundle["history"] : null);
                    if (history == null) { err("Order bundle nema history niz: " + key); history = new List<object>(); }
                    if (MiniJson.GetLong(summary, "historySnapshots", -1) != history.Count) err("historySnapshots se ne poklapa za " + key);
                    for (int hi = 0; hi < history.Count; hi++)
                    {
                        Dictionary<string, object> h = history[hi] as Dictionary<string, object>;
                        if (h == null || MiniJson.GetString(h, "broj", "") != key) { err("History snapshot broj se ne poklapa sa key za " + key); break; }
                    }
                    bool closedVal = Has(bundle, "closed") && bundle["closed"] is bool && (bool)bundle["closed"];
                    if (closedVal != MiniJson.GetBool(summary, "closed", false)) err("closed se ne poklapa za " + key);
                    object bp = Has(bundle, "photos") ? bundle["photos"] : null;
                    List<object> photoEntries = MiniJson.AsArray(Has(bundle, "photoEntries") ? bundle["photoEntries"] : null);
                    if (photoEntries == null) photoEntries = new List<object>();
                    long inlinePhotos = 0;
                    if (bp != null)
                    {
                        Dictionary<string, object> pr = bp as Dictionary<string, object>;
                        if (pr == null) { err("photos record nije objekat za " + key); }
                        else
                        {
                            List<object> ip = MiniJson.AsArray(Has(pr, "photos") ? pr["photos"] : null);
                            if (ip == null) err("photos record nema photos niz za " + key); else inlinePhotos = ip.Count;
                        }
                        if (photoEntries.Count > 0) err("Order bundle ima i inline photos i photoEntries: " + key);
                    }
                    if (photoEntries.Count > 0)
                    {
                        for (int pe = 0; pe < photoEntries.Count; pe++)
                        {
                            string ep = photoEntries[pe] as string;
                            if (string.IsNullOrEmpty(ep) || !ep.StartsWith("payload/photos/", StringComparison.Ordinal)) { err("photoEntries path neispravan za " + key); continue; }
                            if (!externalPaths.Add(ep)) err("photoEntries putanja referencirana vise puta: " + ep);
                            if (!referenced.Add(ep)) err("photoEntries putanja nije referencirana jedinstveno: " + ep);
                            Dictionary<string, object> eo;
                            if (!entryMap.TryGetValue(ep, out eo) || MiniJson.GetString(eo, "type", "") != "photo-entry") err("photoEntries nije u entries kao photo-entry: " + ep);
                        }
                        bundlesByKey[key] = new List<string>();
                        for (int pe = 0; pe < photoEntries.Count; pe++) if (photoEntries[pe] is string) bundlesByKey[key].Add((string)photoEntries[pe]);
                    }
                    else
                    {
                        if (inlinePhotos != MiniJson.GetLong(summary, "photos", -1)) err("summary.photos se ne poklapa za " + key);
                        externalPhotos[key] = inlinePhotos;
                    }
                    if (bp != null || photoEntries.Count > 0) totalRecords++;
                }
            }
            if (seenBundleKeys.Count != summaryByKey.Count) err("Nisu svi manifest.orders pronadjeni u shard-ovima.");
            // External photo entries
            foreach (KeyValuePair<string, List<string>> pk in bundlesByKey)
            {
                string key = pk.Key;
                long sumPhotos = 0;
                List<int> order = new List<int>();
                for (int i = 0; i < pk.Value.Count; i++)
                {
                    string ep = pk.Value[i];
                    Dictionary<string, object> peo; string perr;
                    if (!TryReadEntryObject(zip, ep, cancel, out peo, out perr)) { err("photo-entry nije validan JSON: " + ep + ": " + perr); continue; }
                    if (MiniJson.GetString(peo, "format", "") != "ekspertiza-photo-entry" || MiniJson.GetLong(peo, "schema", 0) != 1L || MiniJson.GetString(peo, "key", "") != key) err("photo-entry format/schema/key se ne poklapa: " + ep);
                    List<object> ph = MiniJson.AsArray(Has(peo, "photos") ? peo["photos"] : null);
                    if (ph == null) { err("photo-entry nema photos niz: " + ep); continue; }
                    sumPhotos += ph.Count;
                    if (Has(peo, "part") || Has(peo, "parts"))
                    {
                        long part = MiniJson.GetLong(peo, "part", 0), parts = MiniJson.GetLong(peo, "parts", 0);
                        if (part < 1 || parts < part) err("photo-entry part/parts neispravan: " + ep);
                        else order.Add((int)part);
                        Dictionary<int, int> defs; if (!externalParts.TryGetValue(key, out defs)) { defs = new Dictionary<int, int>(); externalParts[key] = defs; }
                        if (defs.ContainsKey((int)part)) err("dupliciran photo-entry part za " + key);
                        defs[(int)part] = (int)parts;
                    }
                    else order.Add(1);
                }
                if (order.Count > 0 && externalParts.ContainsKey(key))
                {
                    int parts = 0; foreach (KeyValuePair<int, int> d in externalParts[key]) { parts = d.Value; break; }
                    if (externalParts[key].Count != parts) err("photo-entry broj delova se ne poklapa za " + key);
                    for (int pi = 1; pi <= parts; pi++) if (!externalParts[key].ContainsKey(pi)) err("Nedostaje photo-entry deo " + pi + " za " + key);
                }
                if (sumPhotos != MiniJson.GetLong(summaryByKey[key], "photos", -1)) err("summary.photos se ne poklapa za " + key + " (externi delovi).");
                externalPhotos[key] = sumPhotos;
            }
            long totalPhotos = 0; foreach (KeyValuePair<string, long> ep in externalPhotos) totalPhotos += ep.Value;
            if (MiniJson.GetLong(counts, "photos", -1) != totalPhotos) err("counts.photos se ne poklapa.");
            if (MiniJson.GetLong(counts, "photoRecords", -1) != totalRecords) err("counts.photoRecords se ne poklapa.");
            long histTotal = 0;
            foreach (KeyValuePair<string, Dictionary<string, object>> sk in summaryByKey) histTotal += Math.Max(0, MiniJson.GetLong(sk.Value, "historySnapshots", 0));
            if (MiniJson.GetLong(counts, "historySnapshots", -1) != histTotal) err("counts.historySnapshots se ne poklapa.");
        }

        bool ValidateJsonEntry(ZipArchiveEntry ze, string name, Action cancel)
        {
            try
            {
                using (Stream s = ze.Open())
                using (StreamReader sr = new StreamReader(s, new UTF8Encoding(false, true), false, 32768))
                {
                    // Generic streaming JSON syntax validator without DOM.
                    return StreamingJsonSyntax.Validate(sr, MaxJsonDepth, MaxJsonNumberLen, cancel);
                }
            }
            catch { return false; }
        }

        static byte[] ReadEntryBounded(ZipArchiveEntry e, long max, Action cancel)
        {
            if (e.Length > max) throw new InvalidOperationException("Entry prelazi dozvoljenu velicinu.");
            using (MemoryStream ms = new MemoryStream())
            using (Stream s = e.Open())
            {
                byte[] buf = new byte[32768];
                long total = 0;
                int n;
                while ((n = s.Read(buf, 0, buf.Length)) > 0)
                {
                    if (cancel != null) cancel();
                    total += n;
                    if (total > max) throw new InvalidOperationException("Entry prelazi dozvoljenu velicinu.");
                    ms.Write(buf, 0, n);
                }
                return ms.ToArray();
            }
        }

        Dictionary<string, object> ReadManifest(Dictionary<string, object> item)
        {
            string path = MiniJson.GetString(item, "filePath", "");
            using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (ZipArchive zip = new ZipArchive(fs, ZipArchiveMode.Read, false))
            {
                ZipArchiveEntry me = zip.GetEntry("archive-manifest.json");
                if (me == null) throw new InvalidOperationException("Manifest ne postoji.");
                byte[] bytes = ReadEntryBounded(me, MaxManifestUncompressed, null);
                Dictionary<string, object> manifest;
                string err;
                if (!TryParseJsonStrict(bytes, out manifest, out err)) throw new InvalidOperationException("Manifest nije validan: " + err);
                return manifest;
            }
        }

        static List<object> ToObjectList(List<string> src)
        {
            List<object> o = new List<object>();
            for (int i = 0; i < src.Count; i++) o.Add(src[i]);
            return o;
        }

        void CleanupStaleParts(string dir)
        {
            try
            {
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return;
                foreach (string f in Directory.GetFiles(dir, ".ekspertiza-archive-*.part"))
                { try { File.Delete(f); } catch { } }
                string arch = Path.Combine(dir, "Archives");
                if (Directory.Exists(arch))
                {
                    foreach (string f in Directory.GetFiles(arch, ".ekspertiza-archive-*.part", SearchOption.AllDirectories))
                    { try { File.Delete(f); } catch { } }
                }
            }
            catch { }
        }

        static int IsoWeekday(DateTime d) { int dow = (int)d.DayOfWeek; return dow == 0 ? 7 : dow; }
        static string DailySlot(DateTime local) { return local.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture); }
        static string MonthlySlot(DateTime local) { return local.ToString("yyyy-MM", CultureInfo.InvariantCulture); }
        static string AnnualSlot(DateTime local) { return local.Year.ToString("0000", CultureInfo.InvariantCulture); }
        static string WeeklySlot(DateTime local)
        {
            DateTime date = local.Date;
            DateTime thursday = date.AddDays(4 - IsoWeekday(date));
            int week = ((thursday.DayOfYear - 1) / 7) + 1;
            return thursday.Year.ToString("0000", CultureInfo.InvariantCulture) + "-W" + week.ToString("00", CultureInfo.InvariantCulture);
        }
        static string CurrentSlotFor(string category, DateTime local)
        {
            if (category == "daily") return DailySlot(local);
            if (category == "weekly") return WeeklySlot(local);
            if (category == "monthly") return MonthlySlot(local);
            if (category == "annual") return AnnualSlot(local);
            return "";
        }
        static DateTime ParseDateSlotOrMin(string s, string category)
        {
            try
            {
                if (category == "daily" && Regex.IsMatch(s ?? "", @"^\d{4}-\d{2}-\d{2}$")) return DateTime.ParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture);
                if (category == "monthly" && Regex.IsMatch(s ?? "", @"^\d{4}-\d{2}$")) return DateTime.ParseExact(s + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture);
                if (category == "annual" && Regex.IsMatch(s ?? "", @"^\d{4}$")) return new DateTime(int.Parse(s, CultureInfo.InvariantCulture), 1, 1);
                if (category == "weekly")
                {
                    Match m = Regex.Match(s ?? "", @"^(\d{4})-W(\d{2})$");
                    if (m.Success)
                    {
                        int y = int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture), w = int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
                        DateTime jan4 = new DateTime(y, 1, 4);
                        DateTime mon1 = jan4.AddDays(1 - IsoWeekday(jan4));
                        return mon1.AddDays((w - 1) * 7);
                    }
                }
            }
            catch { }
            return DateTime.MinValue;
        }
        static List<string> MissedSlotsFor(string category, string lastSlot, DateTime now)
        {
            List<string> missed = new List<string>();
            if (string.IsNullOrEmpty(lastSlot)) return missed;
            string curSlot = CurrentSlotFor(category, now);
            if (string.Equals(lastSlot, curSlot, StringComparison.Ordinal)) return missed;
            try
            {
                if (category == "daily")
                {
                    DateTime prev = ParseDateSlotOrMin(lastSlot, category);
                    DateTime cur = now.Date;
                    if (prev == DateTime.MinValue || cur <= prev) return missed;
                    int guard = 0;
                    for (DateTime d = prev.AddDays(1); d < cur && guard++ < 5000; d = d.AddDays(1)) missed.Add(DailySlot(d));
                }
                else if (category == "weekly")
                {
                    DateTime prev = ParseDateSlotOrMin(lastSlot, category);
                    DateTime curMon = now.Date.AddDays(1 - IsoWeekday(now.Date));
                    if (prev == DateTime.MinValue || curMon <= prev) return missed;
                    int guard = 0;
                    for (DateTime d = prev.AddDays(7); d < curMon && guard++ < 1000; d = d.AddDays(7)) missed.Add(WeeklySlot(d));
                }
                else if (category == "monthly")
                {
                    DateTime prev = ParseDateSlotOrMin(lastSlot, category);
                    DateTime cur = new DateTime(now.Year, now.Month, 1);
                    if (prev == DateTime.MinValue || cur <= prev) return missed;
                    int guard = 0;
                    for (DateTime d = prev.AddMonths(1); d < cur && guard++ < 500; d = d.AddMonths(1)) missed.Add(MonthlySlot(d));
                }
                else if (category == "annual")
                {
                    int prevYear; if (!int.TryParse(lastSlot, out prevYear)) return missed;
                    for (int y = prevYear + 1; y < now.Year && missed.Count < 100; y++) missed.Add(y.ToString("0000", CultureInfo.InvariantCulture));
                }
            }
            catch { }
            if (missed.Count > 100) missed = missed.GetRange(missed.Count - 100, 100);
            return missed;
        }

        void AuditScheduler(string name, Dictionary<string, object> fields)
        {
            try
            {
                Dictionary<string, object> e = fields ?? new Dictionary<string, object>();
                e["atUtc"] = UtcNowText(); e["event"] = name;
                AppendAudit(e);
            }
            catch (Exception ex) { if (log != null) log.Warn("Audit append failed (" + name + "): " + ex.Message); }
        }

        void PersistV54State()
        {
            try { if (backup != null) backup.PersistState(); }
            catch (Exception e) { if (log != null) log.Warn("v5.4 archive state could not be saved: " + e.Message); }
        }

        bool VerifyExistingSlotBackup(string category, string slot)
        {
            List<object> list = LoadIndexList("backups");
            for (int i = list.Count - 1; i >= 0; i--)
            {
                Dictionary<string, object> it = list[i] as Dictionary<string, object>;
                if (it == null) continue;
                if (MiniJson.GetString(it, "scope", "") != "full-backup" || MiniJson.GetString(it, "kind", "") != "backup") continue;
                if (MiniJson.GetString(it, "category", "") != category || MiniJson.GetString(it, "slot", "") != slot) continue;
                string path = MiniJson.GetString(it, "filePath", "");
                if (string.IsNullOrEmpty(path) || !File.Exists(path)) continue;
                ArchiveVerifyResult vr = VerifyArchiveFile(path, it, true, null);
                if (vr.Valid) return true;
                if (log != null) log.Warn("Existing backup for slot " + category + "/" + slot + " is invalid and will not be treated as complete: " + vr.Errors[0]);
            }
            return false;
        }

        void RotateCategoryLocked(string category, string newFileId, string dir)
        {
            int keep = categories[category].Keep;
            if (keep < 1) keep = 1;
            if (keep > 1000) keep = 1000;
            lock (indexGate)
            {
                List<object> backups = LoadIndexList("backups");
                List<Dictionary<string, object>> same = new List<Dictionary<string, object>>();
                for (int i = 0; i < backups.Count; i++)
                {
                    Dictionary<string, object> it = backups[i] as Dictionary<string, object>;
                    if (it == null) continue;
                    if (MiniJson.GetString(it, "scope", "") != "full-backup" || MiniJson.GetString(it, "kind", "") != "backup") continue;
                    if (MiniJson.GetString(it, "category", "") != category) continue;
                    string fp = MiniJson.GetString(it, "filePath", "");
                    try { if (string.IsNullOrEmpty(fp) || !string.Equals(Path.GetDirectoryName(Path.GetFullPath(fp)), Path.GetFullPath(dir).TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase)) continue; } catch { continue; }
                    same.Add(it);
                }
                same.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b)
                {
                    int c = StringComparer.Ordinal.Compare(MiniJson.GetString(b, "slot", ""), MiniJson.GetString(a, "slot", ""));
                    if (c != 0) return c;
                    c = StringComparer.Ordinal.Compare(MiniJson.GetString(b, "createdAt", ""), MiniJson.GetString(a, "createdAt", ""));
                    if (c != 0) return c;
                    return StringComparer.Ordinal.Compare(MiniJson.GetString(b, "fileName", ""), MiniJson.GetString(a, "fileName", ""));
                });
                if (same.Count <= keep) return;
                bool changed = false;
                for (int i = keep; i < same.Count; i++)
                {
                    Dictionary<string, object> it = same[i];
                    string id = MiniJson.GetString(it, "fileId", "");
                    if (id == newFileId) continue;
                    string fp = MiniJson.GetString(it, "filePath", "");
                    string fn = MiniJson.GetString(it, "fileName", Path.GetFileName(fp));
                    try
                    {
                        if (!string.IsNullOrEmpty(fp) && File.Exists(fp)) File.Delete(fp);
                    }
                    catch (Exception e)
                    {
                        Dictionary<string, object> fail = new Dictionary<string, object>();
                        fail["category"] = category; fail["fileId"] = id; fail["fileName"] = fn; fail["error"] = e.Message;
                        AuditScheduler("rotation-delete-failed", fail);
                        if (log != null) log.Warn("Rotation delete failed (" + fn + "): " + e.Message);
                        continue;
                    }
                    backups.Remove(it);
                    changed = true;
                    Dictionary<string, object> ev = new Dictionary<string, object>();
                    ev["category"] = category; ev["fileId"] = id; ev["fileName"] = fn; ev["slot"] = MiniJson.GetString(it, "slot", "");
                    ev["archiveSha256"] = MiniJson.GetString(it, "archiveSha256", "");
                    AuditScheduler("backup-rotated-out", ev);
                }
                if (changed)
                {
                    try { SaveIndexList("backups", backups); }
                    catch (Exception e) { if (log != null) log.Warn("Rotation index save failed: " + e.Message); }
                }
            }
        }

        void FailPendingLocked(string requestId, string message, string code, bool canceled)
        {
            if (pendingBackup == null) return;
            if (!string.IsNullOrEmpty(requestId) && !string.Equals(pendingBackup.Id, requestId, StringComparison.Ordinal) && !string.Equals(pendingBackup.OperationId, requestId, StringComparison.Ordinal)) return;
            PendingBackup p = pendingBackup;
            p.LastError = message ?? "Backup nije uspeo.";
            p.FailCount++;
            Dictionary<string, object> ev = new Dictionary<string, object>();
            ev["category"] = p.Category; ev["slot"] = p.Slot; ev["trigger"] = p.Trigger; ev["attempt"] = (long)p.FailCount; ev["error"] = p.LastError; ev["canceled"] = canceled;
            AuditScheduler("backup-failed", ev);
            if (p.IsManual)
            {
                pendingBackup = null;
                p.Status = "failed";
                if (p.ManualTcs != null)
                {
                    BackupRunResult r = new BackupRunResult();
                    r.Ok = false; r.Code = string.IsNullOrEmpty(code) ? "backup_failed" : code; r.Message = p.LastError; r.Kind = p.Category; r.Trigger = p.Trigger;
                    p.ManualTcs.TrySetResult(r);
                }
            }
            else
            {
                p.Status = "pending";
                p.ClaimedBy = ""; p.ClaimedAtUtc = ""; p.OperationId = ""; p.NextRetryUtc = DateTime.UtcNow.AddSeconds(retrySeconds);
            }
        }

        public void FailPendingRequest(string requestId, string message)
        {
            lock (gate)
            {
                if (pendingBackup == null) return;
                if (!string.IsNullOrEmpty(requestId) && !string.Equals(pendingBackup.Id, requestId, StringComparison.Ordinal)) return;
                FailPendingLocked(requestId, message, "backup_failed", false);
            }
            Notify();
        }

        public async Task<BackupRunResult> RequestManualBackupAsync(string kind, string trigger, bool includePhotos)
        {
            string cat = kind == "safety" ? "safety" : "manual";
            if (disposed) return new BackupRunResult { Ok = false, Code = "unavailable", Message = "Arhivski servis nije dostupan.", Kind = cat, Trigger = trigger, PhotosIncluded = true };
            if (externalMode || (backup != null && backup.ExternalServerMode))
                return new BackupRunResult { Ok = false, Code = "external_server_mode", Message = "Backup nije dostupan u rezimu postojeceg servera (npr. x.bat).", Kind = cat, Trigger = trigger, PhotosIncluded = true };
            if (backup != null && !backup.AppSessionReady)
                return new BackupRunResult { Ok = false, Code = "app_not_ready", Message = "Aplikacija trenutno nije dostupna za bezbedan izvoz podataka. Otvorite Ekspertizu i pokusajte ponovo.", Kind = cat, Trigger = trigger, PhotosIncluded = true };
            string dir = CurrentBackupDir();
            try
            {
                Directory.CreateDirectory(dir);
                long free = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(dir))).AvailableFreeSpace;
                if (free < freeReserveBytes)
                    return new BackupRunResult { Ok = false, Code = "disk_full", Message = "Nema dovoljno slobodnog prostora na disku za backup (rezerva " + FormatSize(freeReserveBytes) + ", slobodno " + FormatSize(free) + ").", Kind = cat, Trigger = trigger, PhotosIncluded = true };
            }
            catch (Exception e)
            {
                return new BackupRunResult { Ok = false, Code = "directory_error", Message = e.Message, Kind = cat, Trigger = trigger, PhotosIncluded = true };
            }
            PendingBackup p = null;
            lock (gate)
            {
                if (!string.IsNullOrEmpty(activeOperationId) || pendingBackup != null)
                    return new BackupRunResult { Ok = false, Code = "busy", Busy = true, Message = "Backup ili arhivska operacija je vec u toku.", Kind = cat, Trigger = trigger, PhotosIncluded = true };
                p = new PendingBackup();
                p.Id = Guid.NewGuid().ToString("N");
                p.Kind = "backup"; p.Scope = "full-backup"; p.Category = cat; p.Slot = ""; p.Trigger = string.IsNullOrEmpty(trigger) ? "manual" : trigger;
                p.PhotosIncluded = true; p.Year = 0; p.IsManual = true; p.ManualSafety = cat == "safety";
                p.CreatedAtUtc = NowLocal().ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                p.RequestedAtUtc = UtcNowText();
                p.RequestedLocal = NowLocal();
                p.AppVersion = LauncherInfo.LauncherVersion;
                p.Status = "pending";
                p.ManualTcs = new TaskCompletionSource<BackupRunResult>(TaskCreationOptions.RunContinuationsAsynchronously);
                pendingBackup = p;
            }
            try { AuditScheduler("backup-requested", new Dictionary<string, object> { { "category", cat }, { "trigger", p.Trigger }, { "requestId", p.Id } }); } catch { }
            Notify();
            Task<BackupRunResult> tcsTask = p.ManualTcs.Task;
            Task done = await Task.WhenAny(tcsTask, Task.Delay(backupTimeoutMs));
            if (done == tcsTask) return await tcsTask;
            lock (gate)
            {
                if (pendingBackup == p)
                {
                    pendingBackup = null;
                    p.Status = "timeout";
                    if (!string.IsNullOrEmpty(p.OperationId)) { ArchiveOperation op; if (operations.TryGetValue(p.OperationId, out op)) AbortOperation(op, "timeout"); }
                }
            }
            return new BackupRunResult { Ok = false, Code = "timeout", Message = "Aplikacija nije zavrsila backup na vreme.", Kind = cat, Trigger = p.Trigger, PhotosIncluded = true };
        }

        void SchedulerTick(object state)
        {
            try
            {
                if (disposed || !ArchiveV54Enabled || externalMode) return;
                BackupSettings legacy = backup != null ? backup.GetSettings() : new BackupSettings();
                bool ready = backup != null && backup.AppSessionReady;
                bool enabled = legacy != null && legacy.Enabled;
                if (!ready || !enabled) return;
                bool persist = false;
                foreach (string cat in new string[] { "daily", "weekly", "monthly", "annual" })
                {
                    bool dueCreated = false;
                    DateTime localNow = NowLocal();
                    lock (gate)
                    {
                        if (disposed || !string.IsNullOrEmpty(activeOperationId)) break;
                        if (pendingBackup != null && !pendingBackup.IsManual)
                        {
                            if (pendingBackup.NextRetryUtc != DateTime.MinValue && pendingBackup.NextRetryUtc > DateTime.UtcNow && pendingBackup.Status == "pending") break;
                            if (pendingBackup.Status == "claimed" && (DateTime.UtcNow - ParseUtcForScheduler(pendingBackup.ClaimedAtUtc)).TotalSeconds > 25)
                            { pendingBackup.Status = "pending"; pendingBackup.ClaimedBy = ""; pendingBackup.ClaimedAtUtc = ""; }
                            if (pendingBackup.Status == "running") break;
                            if (pendingBackup.Status == "claimed") break;
                            if (pendingBackup.NextRetryUtc != DateTime.MinValue && pendingBackup.NextRetryUtc > DateTime.UtcNow) break;
                            // Retry due for same slot or replace if slot changed.
                            string pendingSlot = CurrentSlotFor(pendingBackup.Category, localNow);
                            if (string.Equals(pendingBackup.Slot, pendingSlot, StringComparison.Ordinal))
                            {
                                pendingBackup.Status = "pending"; pendingBackup.ClaimedBy = ""; pendingBackup.ClaimedAtUtc = "";
                                break;
                            }
                            pendingBackup = null;
                        }
                        if (pendingBackup != null) break;
                        if (!string.IsNullOrEmpty(activeOperationId)) break;
                        if (!categories[cat].Enabled) continue;
                        string slot = CurrentSlotFor(cat, localNow);
                        if (string.IsNullOrEmpty(slot)) continue;
                        ArchiveCategoryState st = categoryState[cat];
                        if (string.Equals(st.LastSlot, slot, StringComparison.Ordinal)) continue;
                        if (VerifyExistingSlotBackup(cat, slot))
                        {
                            st.LastSlot = slot;
                            st.LastSuccessAtUtc = UtcNowText();
                            persist = true;
                            AuditScheduler("backup-slot-recovered", new Dictionary<string, object> { { "category", cat }, { "slot", slot } });
                            continue;
                        }
                        List<string> missed = MissedSlotsFor(cat, st.LastSlot, localNow);
                        if (missed.Count > 0)
                        {
                            foreach (string ms in missed) st.MissedSlots.Add(ms);
                            while (st.MissedSlots.Count > 100) st.MissedSlots.RemoveAt(0);
                            persist = true;
                            Dictionary<string, object> me = new Dictionary<string, object>();
                            me["category"] = cat; me["count"] = (long)missed.Count; me["slots"] = missed.GetRange(0, Math.Min(20, missed.Count));
                            AuditScheduler("slots-missed", me);
                        }
                        PendingBackup p = new PendingBackup();
                        p.Id = Guid.NewGuid().ToString("N");
                        p.Scope = "full-backup"; p.Kind = "backup"; p.Category = cat; p.Slot = slot; p.Trigger = "schedule";
                        p.PhotosIncluded = cat != "daily";
                        p.Year = cat == "annual" ? localNow.Year : 0;
                        p.CreatedAtUtc = localNow.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                        p.RequestedAtUtc = UtcNowText();
                        p.RequestedLocal = localNow;
                        p.AppVersion = LauncherInfo.LauncherVersion;
                        p.Status = "pending";
                        pendingBackup = p;
                        dueCreated = true;
                        Dictionary<string, object> ev = new Dictionary<string, object>();
                        ev["category"] = cat; ev["slot"] = slot; ev["requestId"] = p.Id; ev["photosIncluded"] = p.PhotosIncluded;
                        AuditScheduler("backup-scheduled", ev);
                    }
                    if (dueCreated) { Notify(); break; }
                }
                if (persist) PersistV54State();
            }
            catch (Exception e) { try { if (log != null) log.Warn("v5.4 backup scheduler tick failed: " + e.Message); } catch { } }
        }

        static DateTime ParseUtcForScheduler(string s)
        {
            DateTime d;
            if (!string.IsNullOrEmpty(s) && DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out d)) return d.ToUniversalTime();
            return DateTime.MinValue;
        }

        public bool HasActiveOperationForUi()
        {
            lock (gate) { return !string.IsNullOrEmpty(activeOperationId) && operations.ContainsKey(activeOperationId); }
        }

        public bool CancelActiveOperationForUi()
        {
            ArchiveOperation op;
            lock (gate)
            {
                if (string.IsNullOrEmpty(activeOperationId) || !operations.TryGetValue(activeOperationId, out op)) return false;
                if (op.Phase == "committing" || op.Indexed || op.Canceled) return false;
                op.Canceled = true;
                string rid = op.RequestId ?? "";
                if (op.InFlight == 0 && !op.Finishing) AbortOperation(op, "canceled");
                if (!string.IsNullOrEmpty(rid)) FailPendingLocked(rid, "Arhivska operacija je otkazana.", "canceled", true);
                try { AppendAudit(Event("archive-canceled", op, 0, "", "", null)); } catch { }
            }
            Notify();
            return true;
        }

        public void NotifyAppReady(string pageId) { lastAppPage = pageId ?? ""; if (!externalMode) appReady = true; }
        public void NotifyAppUnavailable()
        {
            appReady = false;
            lock (gate)
            {
                if (pendingBackup != null && pendingBackup.Status == "claimed") { pendingBackup.Status = "pending"; pendingBackup.ClaimedBy = ""; pendingBackup.ClaimedAtUtc = ""; }
            }
        }
        public void SetWindowMinimized(bool minimized) { }
        public void MarkExternalMode(string reason) { externalMode = true; externalReason = reason ?? ""; appReady = false; }
        public void ClearExternalMode() { externalMode = false; externalReason = ""; }
        internal Dictionary<string, object> TakePendingRequest(string pageId)
        {
            lock (gate)
            {
                if (pendingBackup == null) return null;
                PendingBackup p = pendingBackup;
                DateTime now = DateTime.UtcNow;
                if (p.Status == "running") return null;
                if (p.Status == "pending" && p.NextRetryUtc != DateTime.MinValue && p.NextRetryUtc > now) return null;
                if (p.Status == "claimed")
                {
                    DateTime claimedAt = ParseUtcForScheduler(p.ClaimedAtUtc);
                    bool expired = claimedAt == DateTime.MinValue || (now - claimedAt).TotalSeconds > 20;
                    if (!expired && (string.IsNullOrEmpty(p.ClaimedBy) || string.Equals(p.ClaimedBy, pageId, StringComparison.Ordinal))) return null;
                    if (!expired && !string.IsNullOrEmpty(p.ClaimedBy) && !string.Equals(p.ClaimedBy, pageId, StringComparison.Ordinal)) return null;
                }
                p.Status = "claimed";
                p.ClaimedBy = pageId ?? "";
                p.ClaimedAtUtc = now.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                Dictionary<string, object> r = p.ToRequest();
                r["status"] = p.Status;
                return r;
            }
        }

        // ---------------- response helpers ----------------
        static Dictionary<string, object> OkDictionary() { Dictionary<string, object> o = new Dictionary<string, object>(); o["ok"] = true; return o; }
        static Dictionary<string, object> ErrorObject(string code, string message)
        {
            Dictionary<string, object> err = new Dictionary<string, object>(); err["code"] = code; err["message"] = message ?? "";
            Dictionary<string, object> o = new Dictionary<string, object>(); o["ok"] = false; o["error"] = err; return o;
        }
        static void WriteJson(MigrationRequest req, int status, Dictionary<string, object> obj)
        {
            WriteRaw(req, status, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(MiniJson.Stringify(obj)));
        }
        static void WriteRaw(MigrationRequest req, int status, string contentType, byte[] body)
        {
            string reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 403 ? "Forbidden" : status == 404 ? "Not Found" : status == 408 ? "Request Timeout" : status == 409 ? "Conflict" : status == 413 ? "Payload Too Large" : status == 500 ? "Internal Server Error" : status == 507 ? "Insufficient Storage" : "Error";
            string headers = "HTTP/1.1 " + status.ToString(CultureInfo.InvariantCulture) + " " + reason
                + "\r\nContent-Type: " + contentType + "\r\nContent-Length: " + body.Length.ToString(CultureInfo.InvariantCulture)
                + "\r\nCache-Control: no-store\r\nPragma: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
            byte[] hb = Encoding.ASCII.GetBytes(headers);
            req.Stream.Write(hb, 0, hb.Length);
            if (req.Method != "HEAD") req.Stream.Write(body, 0, body.Length);
            req.Stream.Flush();
        }

        public void Dispose()
        {
            disposed = true;
            try { timer.Dispose(); } catch { }
            lock (gate)
            {
                foreach (KeyValuePair<string, ArchiveOperation> kv in new List<KeyValuePair<string, ArchiveOperation>>(operations))
                { try { AbortOperation(kv.Value, "dispose"); } catch { } }
                operations.Clear(); activeOperationId = "";
            }
        }

        internal class ArchiveCategorySettings
        {
            public bool Enabled = true;
            public int Keep = 30;
            public bool IncludePhotos = false;
        }
        internal class ArchiveCategoryState
        {
            public string LastSlot = "";
            public string LastSuccessAtUtc = "";
            public string LastFileName = "";
            public string LastArchiveSha256 = "";
            public List<object> MissedSlots = new List<object>();
        }
        internal class RestoreSession
        {
            public string Id = "";
            public HashSet<string> FileIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            public DateTime ExpiresUtc = DateTime.MinValue;
        }
        internal class PendingBackup
        {
            public string Id = "", Scope = "full-backup", Kind = "backup", Category = "", Slot = "", Trigger = "schedule";
            public string RequestedAtUtc = "", CreatedAtUtc = "", ClaimedBy = "", ClaimedAtUtc = "", OperationId = "", LastError = "", AppVersion = "", Status = "pending";
            public string StartedAtUtc = "";
            public bool PhotosIncluded = true, IsManual = false, ManualSafety = false;
            public long Year = 0;
            public int FailCount = 0;
            public DateTime RequestedLocal;
            public DateTime NextRetryUtc = DateTime.MinValue;
            public TaskCompletionSource<BackupRunResult> ManualTcs;
            public Dictionary<string, object> ToRequest()
            {
                Dictionary<string, object> r = new Dictionary<string, object>();
                r["id"] = Id;
                r["requestId"] = Id;
                r["engine"] = "ekpz-v54";
                r["action"] = "backup";
                r["scope"] = Scope;
                r["kind"] = Kind;
                r["category"] = Category;
                r["slot"] = string.IsNullOrEmpty(Slot) ? null : (object)Slot;
                r["photosIncluded"] = PhotosIncluded;
                r["year"] = Year > 0 ? (object)Year : null;
                r["createdAt"] = CreatedAtUtc;
                r["trigger"] = Trigger;
                r["appVersion"] = AppVersion;
                return r;
            }
            public Dictionary<string, object> ToRequestWithStatus()
            {
                Dictionary<string, object> r = ToRequest();
                r["status"] = Status;
                r["failCount"] = (long)FailCount;
                r["lastError"] = LastError ?? "";
                r["nextRetryAtUtc"] = NextRetryUtc == DateTime.MinValue ? "" : NextRetryUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                return r;
            }
        }
        internal class ArchiveOperation
        {
            public string Id, Scope, Kind, Category, Slot, PlanHash, Dir, FinalName, FinalPath, TempPath, MovedPath, CreatedAt, AppVersion, Phase, RequestId;
            public long Year, TotalUncompressed, ReservedBytes;
            public int ArchivePart, InFlight;
            public bool PhotosIncluded, Canceled, Finishing, Indexed;
            public Dictionary<string, object> Retention;
            public Dictionary<string, object> Meta = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
            public List<ArchiveEntryInfo> Entries = new List<ArchiveEntryInfo>();
            public HashSet<string> ReservedPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            public ZipStreamWriter Writer;
        }
        internal class ArchiveEntryInfo
        {
            public string Path, Type, Sha256, RequestedMethod, Method;
            public long Size, CompressedSize;
        }
    }

    internal class ArchiveJson
    {
        public static string Stringify(object value)
        {
            StringBuilder sb = new StringBuilder();
            Write(sb, value);
            return sb.ToString();
        }
        static void Write(StringBuilder sb, object v)
        {
            if (v == null) { sb.Append("null"); return; }
            string s = v as string;
            if (s != null) { WriteString(sb, s); return; }
            if (v is bool) { sb.Append(((bool)v) ? "true" : "false"); return; }
            if (v is int || v is long) { sb.Append(Convert.ToInt64(v, CultureInfo.InvariantCulture).ToString(CultureInfo.InvariantCulture)); return; }
            if (v is double) { double d = (double)v; sb.Append(double.IsNaN(d) || double.IsInfinity(d) ? "null" : d.ToString("R", CultureInfo.InvariantCulture)); return; }
            if (v is float) { sb.Append(Convert.ToDouble(v, CultureInfo.InvariantCulture).ToString("R", CultureInfo.InvariantCulture)); return; }
            IDictionary<string, object> dict = v as IDictionary<string, object>;
            if (dict != null)
            {
                sb.Append('{'); bool first = true;
                foreach (KeyValuePair<string, object> kv in dict)
                { if (!first) sb.Append(','); first = false; WriteString(sb, kv.Key); sb.Append(':'); Write(sb, kv.Value); }
                sb.Append('}'); return;
            }
            System.Collections.IEnumerable en = v as System.Collections.IEnumerable;
            if (en != null)
            {
                sb.Append('['); bool first = true;
                foreach (object item in en) { if (!first) sb.Append(','); first = false; Write(sb, item); }
                sb.Append(']'); return;
            }
            WriteString(sb, Convert.ToString(v, CultureInfo.InvariantCulture));
        }
        static void WriteString(StringBuilder sb, string s)
        {
            sb.Append('"');
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else if (char.IsSurrogate(c)) sb.Append(c);
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
        }
    }

    /// <summary>Streaming ZIP writer (STORE and Deflate, data descriptors, ZIP64 central directory). Custom writer because .NET Framework ZipArchive NoCompression still emits method 8 deflate blocks.</summary>
    internal sealed class ZipStreamWriter : IDisposable
    {
        public sealed class WrittenEntry
        {
            public string Name;
            public byte[] NameBytes;
            public bool Store;
            public int Method;
            public uint Crc;
            public long RawSize;
            public long CompressedSize;
            public long LocalOffset;
            public ushort DosTime, DosDate;
        }
        readonly FileStream fs;
        readonly List<WrittenEntry> entries = new List<WrittenEntry>();
        EntryStream current;
        bool finished;
        static readonly uint[] CrcTable = BuildCrcTable();

        public ZipStreamWriter(string path, DateTimeOffset created)
        {
            fs = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None);
        }
        static uint[] BuildCrcTable()
        {
            uint[] t = new uint[256];
            for (uint n = 0; n < 256; n++)
            {
                uint c = n;
                for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? (0xEDB88320u ^ (c >> 1)) : (c >> 1);
                t[n] = c;
            }
            return t;
        }
        static uint UpdateCrc(uint crc, byte[] buf, int off, int cnt)
        {
            uint c = crc ^ 0xFFFFFFFFu;
            for (int i = 0; i < cnt; i++) c = CrcTable[(c ^ buf[off + i]) & 0xFF] ^ (c >> 8);
            return c ^ 0xFFFFFFFFu;
        }
        static void DosTime(DateTimeOffset t, out ushort time, out ushort date)
        {
            DateTime d = t.UtcDateTime;
            int year = Math.Max(1980, Math.Min(2107, d.Year));
            date = (ushort)(((year - 1980) << 9) | (d.Month << 5) | d.Day);
            time = (ushort)((d.Hour << 11) | (d.Minute << 5) | (d.Second / 2));
        }
        public Stream BeginEntryStream(string name, bool store, DateTimeOffset time) { BeginEntry(name, store, time); return current; }
        public void BeginEntry(string name, bool store, DateTimeOffset time)
        {
            if (finished) throw new InvalidOperationException("ZIP je zavrsen.");
            if (current != null) throw new InvalidOperationException("Prethodni entry nije zavrsen.");
            byte[] nameBytes = Encoding.UTF8.GetBytes(name);
            WrittenEntry e = new WrittenEntry();
            e.Name = name; e.NameBytes = nameBytes; e.Store = store; e.Method = store ? 0 : 8;
            e.LocalOffset = fs.Position;
            DosTime(time, out e.DosTime, out e.DosDate);
            byte[] h = new byte[30];
            Write16(h, 4, 20); Write16(h, 6, 0x0808); Write16(h, 8, e.Method); Write16(h, 10, e.DosTime); Write16(h, 12, e.DosDate);
            Write32(h, 14, 0); Write32(h, 18, 0); Write32(h, 22, 0); Write16(h, 26, (ushort)nameBytes.Length); Write16(h, 28, 0);
            Write32(h, 0, 0x04034b50u);
            fs.Write(h, 0, h.Length); fs.Write(nameBytes, 0, nameBytes.Length);
            current = new EntryStream(this, e);
        }
        internal void CompleteEntry(WrittenEntry e, uint crc, long rawSize, long compressedSize, bool failed)
        {
            if (failed) { current = null; return; }
            e.Crc = crc; e.RawSize = rawSize; e.CompressedSize = compressedSize;
            if (rawSize > 0xFFFFFFFFL || compressedSize > 0xFFFFFFFFL) throw new IOException("Entry prelazi 4 GiB; nije podrzano u ZIP64 entry descriptor rezimu.");
            byte[] dd = new byte[16];
            Write32(dd, 0, 0x08074b50u); Write32(dd, 4, crc); Write32(dd, 8, (uint)compressedSize); Write32(dd, 12, (uint)rawSize);
            fs.Write(dd, 0, dd.Length);
            entries.Add(e); current = null;
        }
        public WrittenEntry FindEntry(string name)
        {
            for (int i = entries.Count - 1; i >= 0; i--) if (entries[i].Name == name) return entries[i];
            return null;
        }
        public void Finish(byte[] manifestBytes, DateTimeOffset time)
        {
            if (finished) return;
            if (current != null) throw new InvalidOperationException("Aktivan entry nije zavrsen.");
            BeginEntry("archive-manifest.json", false, time);
            current.Write(manifestBytes, 0, manifestBytes.Length);
            current.Dispose();
            long cdOffset = fs.Position;
            for (int i = 0; i < entries.Count; i++)
            {
                WrittenEntry e = entries[i];
                bool zip64Off = e.LocalOffset > 0xFFFFFFFFL;
                byte[] extra = zip64Off ? new byte[12] : new byte[0];
                if (zip64Off) { Write16(extra, 0, 1); Write16(extra, 2, 8); Write64(extra, 4, (ulong)e.LocalOffset); }
                byte[] h = new byte[46];
                Write32(h, 0, 0x02014b50u);
                Write16(h, 4, (ushort)(zip64Off ? 45 : 20));
                Write16(h, 6, (ushort)(zip64Off ? 45 : 20));
                Write16(h, 8, 0x0808); Write16(h, 10, (ushort)e.Method); Write16(h, 12, e.DosTime); Write16(h, 14, e.DosDate);
                Write32(h, 16, e.Crc); Write32(h, 20, (uint)e.CompressedSize); Write32(h, 24, (uint)e.RawSize);
                Write16(h, 28, (ushort)e.NameBytes.Length); Write16(h, 30, (ushort)extra.Length); Write16(h, 32, 0);
                Write16(h, 34, 0); Write16(h, 36, 0); Write32(h, 38, 0);
                Write32(h, 42, zip64Off ? 0xFFFFFFFFu : (uint)e.LocalOffset);
                fs.Write(h, 0, h.Length); fs.Write(e.NameBytes, 0, e.NameBytes.Length); if (extra.Length > 0) fs.Write(extra, 0, extra.Length);
            }
            long cdSize = fs.Position - cdOffset;
            long count = entries.Count;
            bool zip64 = count >= 0xFFFF || cdOffset > 0xFFFFFFFFL || cdSize > 0xFFFFFFFFL;
            if (zip64)
            {
                long z64Off = fs.Position;
                byte[] z = new byte[56];
                Write32(z, 0, 0x06064b50u); Write64(z, 4, 44); Write16(z, 12, 45); Write16(z, 14, 45);
                Write32(z, 16, 0); Write32(z, 20, 0); Write64(z, 24, (ulong)count); Write64(z, 32, (ulong)count);
                Write64(z, 40, (ulong)cdSize); Write64(z, 48, (ulong)cdOffset);
                fs.Write(z, 0, z.Length);
                byte[] loc = new byte[20];
                Write32(loc, 0, 0x07064b50u); Write32(loc, 4, 0); Write64(loc, 8, (ulong)z64Off); Write32(loc, 16, 1);
                fs.Write(loc, 0, loc.Length);
            }
            byte[] eocd = new byte[22];
            Write32(eocd, 0, 0x06054b50u); Write16(eocd, 4, 0); Write16(eocd, 6, 0);
            Write16(eocd, 8, zip64 ? (ushort)0xFFFF : (ushort)count); Write16(eocd, 10, zip64 ? (ushort)0xFFFF : (ushort)count);
            Write32(eocd, 12, zip64 ? 0xFFFFFFFFu : (uint)cdSize); Write32(eocd, 16, zip64 ? 0xFFFFFFFFu : (uint)cdOffset);
            Write16(eocd, 20, 0);
            fs.Write(eocd, 0, eocd.Length);
            fs.Flush(true);
            fs.Dispose();
            finished = true;
        }
        public void Dispose()
        {
            if (finished) return;
            finished = true;
            try { if (current != null) current.Abort(); } catch { }
            try { fs.Dispose(); } catch { }
        }
        static void Write16(byte[] b, int o, int v) { Write16(b, o, (ushort)v); }
        static void Write16(byte[] b, int o, ushort v) { b[o] = (byte)v; b[o + 1] = (byte)(v >> 8); }
        static void Write32(byte[] b, int o, uint v) { b[o] = (byte)v; b[o + 1] = (byte)(v >> 8); b[o + 2] = (byte)(v >> 16); b[o + 3] = (byte)(v >> 24); }
        static void Write64(byte[] b, int o, ulong v) { Write32(b, o, (uint)v); Write32(b, o + 4, (uint)(v >> 32)); }

        sealed class EntryStream : Stream
        {
            readonly ZipStreamWriter owner;
            readonly WrittenEntry entry;
            readonly DeflateStream deflate;
            readonly CountingStream counter;
            uint crc = 0;
            long rawSize = 0, compSize = 0;
            bool closed;
            public EntryStream(ZipStreamWriter owner, WrittenEntry entry)
            {
                this.owner = owner; this.entry = entry;
                if (!entry.Store)
                {
                    counter = new CountingStream(owner.fs);
                    deflate = new DeflateStream(counter, CompressionLevel.Optimal, true);
                }
            }
            public override bool CanRead { get { return false; } }
            public override bool CanSeek { get { return false; } }
            public override bool CanWrite { get { return true; } }
            public override long Length { get { return rawSize; } }
            public override long Position { get { return rawSize; } set { throw new NotSupportedException(); } }
            public override void Flush() { if (deflate != null) deflate.Flush(); }
            public override int Read(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
            public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
            public override void SetLength(long value) { throw new NotSupportedException(); }
            public override void Write(byte[] buffer, int offset, int count)
            {
                if (closed) throw new ObjectDisposedException("EntryStream");
                if (count <= 0) return;
                crc = UpdateCrc(crc, buffer, offset, count);
                rawSize += count;
                if (entry.Store) { owner.fs.Write(buffer, offset, count); compSize = rawSize; }
                else deflate.Write(buffer, offset, count);
            }
            protected override void Dispose(bool disposing)
            {
                if (!closed)
                {
                    closed = true;
                    try
                    {
                        if (deflate != null) { deflate.Dispose(); compSize = counter.Count; }
                        owner.CompleteEntry(entry, crc, rawSize, compSize, false);
                    }
                    catch
                    {
                        try { owner.CompleteEntry(entry, crc, rawSize, compSize, true); } catch { }
                        throw;
                    }
                }
                base.Dispose(disposing);
            }
            public void Abort() { closed = true; try { if (deflate != null) deflate.Dispose(); } catch { } }
            public override void Close() { Dispose(true); }
        }
        sealed class CountingStream : Stream
        {
            readonly Stream inner;
            public long Count;
            public CountingStream(Stream inner) { this.inner = inner; }
            public override bool CanRead { get { return false; } }
            public override bool CanSeek { get { return false; } }
            public override bool CanWrite { get { return true; } }
            public override long Length { get { return Count; } }
            public override long Position { get { return Count; } set { throw new NotSupportedException(); } }
            public override void Flush() { inner.Flush(); }
            public override int Read(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
            public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
            public override void SetLength(long value) { throw new NotSupportedException(); }
            public override void Write(byte[] buffer, int offset, int count) { if (count <= 0) return; inner.Write(buffer, offset, count); Count += count; }
        }
    }

    internal class ZipCentralEntry
    {
        public string Name;
        public int Flags;
        public int Method;
        public long CompressedSize;
        public long UncompressedSize;
        public long LocalHeaderOffset;
        public long ExternalAttributes;
    }

    internal static class ZipRawInspector
    {
        public static bool Inspect(string path, out List<ZipCentralEntry> entries, out List<string> errors)
        {
            entries = new List<ZipCentralEntry>();
            errors = new List<string>();
            try
            {
                using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
                {
                    long len = fs.Length;
                    if (len < 22) { errors.Add("ZIP je prekratak."); return false; }
                    int tailLen = (int)Math.Min(len, 22 + 65535);
                    byte[] tail = new byte[tailLen];
                    fs.Seek(len - tailLen, SeekOrigin.Begin);
                    ReadFully(fs, tail, 0, tailLen);
                    int eocd = -1;
                    for (int i = tailLen - 22; i >= 0; i--)
                    {
                        if (tail[i] == 0x50 && tail[i + 1] == 0x4b && tail[i + 2] == 0x05 && tail[i + 3] == 0x06) { eocd = i; break; }
                    }
                    if (eocd < 0) { errors.Add("Nema EOCD zapisa (ZIP nije kompletan)."); return false; }
                    long eocdPos = len - tailLen + eocd;
                    int disk = U16(tail, eocd + 4), cdDisk = U16(tail, eocd + 6);
                    if (disk != 0 || cdDisk != 0) errors.Add("Vise-diskovni ZIP nije podrzan.");
                    long totalEntries = U16(tail, eocd + 10);
                    long cdSize = U32(tail, eocd + 12), cdOffset = U32(tail, eocd + 16);
                    // ZIP64 locator immediately before EOCD
                    if (totalEntries == 0xFFFF || cdSize == 0xFFFFFFFFL || cdOffset == 0xFFFFFFFFL || eocdPos >= 20)
                    {
                        long locPos = eocdPos - 20;
                        if (locPos >= 0)
                        {
                            byte[] loc = new byte[20];
                            fs.Seek(locPos, SeekOrigin.Begin); ReadFully(fs, loc, 0, 20);
                            if (U32(loc, 0) == 0x07064b50L)
                            {
                                long z64Off = (long)U64(loc, 8);
                                if (z64Off >= 0 && z64Off + 56 <= len)
                                {
                                    byte[] z = new byte[56];
                                    fs.Seek(z64Off, SeekOrigin.Begin); ReadFully(fs, z, 0, 56);
                                    if (U32(z, 0) == 0x06064b50L)
                                    {
                                        totalEntries = (long)U64(z, 32);
                                        cdSize = (long)U64(z, 40);
                                        cdOffset = (long)U64(z, 48);
                                    }
                                }
                            }
                        }
                    }
                    if (cdOffset < 0 || cdSize < 0 || cdOffset + cdSize > len) { errors.Add("Neispravan central directory offset."); return false; }
                    if (totalEntries < 0 || totalEntries > 1000000) { errors.Add("Neispravan broj entry-ja."); return false; }
                    if (cdSize > 128L * 1024 * 1024) { errors.Add("Central directory je prevelik."); return false; }
                    byte[] cd = new byte[(int)cdSize];
                    fs.Seek(cdOffset, SeekOrigin.Begin); ReadFully(fs, cd, 0, cd.Length);
                    int pos = 0;
                    for (long idx = 0; idx < totalEntries; idx++)
                    {
                        if (pos + 46 > cd.Length || U32(cd, pos) != 0x02014b50L) { errors.Add("Neispravan central directory zapis."); return false; }
                        ZipCentralEntry e = new ZipCentralEntry();
                        e.Flags = U16(cd, pos + 8);
                        e.Method = U16(cd, pos + 10);
                        e.CompressedSize = U32(cd, pos + 20);
                        e.UncompressedSize = U32(cd, pos + 24);
                        int nameLen = U16(cd, pos + 28), extraLen = U16(cd, pos + 30), commentLen = U16(cd, pos + 32);
                        e.ExternalAttributes = U32(cd, pos + 38);
                        e.LocalHeaderOffset = U32(cd, pos + 42);
                        int p = pos + 46;
                        if (p + nameLen + extraLen + commentLen > cd.Length) { errors.Add("Entry naziv prelazi central directory."); return false; }
                        byte[] nameBytes = new byte[nameLen];
                        Array.Copy(cd, p, nameBytes, 0, nameLen);
                        try { e.Name = new UTF8Encoding(false, true).GetString(nameBytes); }
                        catch { errors.Add("Entry naziv nije validan UTF-8."); return false; }
                        // ZIP64 extra field
                        int ex = p + nameLen, exEnd = ex + extraLen;
                        while (ex + 4 <= exEnd)
                        {
                            int hid = U16(cd, ex), hsz = U16(cd, ex + 2); ex += 4;
                            if (ex + hsz > exEnd) break;
                            if (hid == 0x0001)
                            {
                                int hp = ex;
                                if (e.UncompressedSize == 0xFFFFFFFFL && hp + 8 <= ex + hsz) { e.UncompressedSize = (long)U64(cd, hp); hp += 8; }
                                if (e.CompressedSize == 0xFFFFFFFFL && hp + 8 <= ex + hsz) { e.CompressedSize = (long)U64(cd, hp); hp += 8; }
                                if (e.LocalHeaderOffset == 0xFFFFFFFFL && hp + 8 <= ex + hsz) { e.LocalHeaderOffset = (long)U64(cd, hp); hp += 8; }
                            }
                            ex += hsz;
                        }
                        // Validation rules
                        if (e.Name.Length == 0 || e.Name.Length > 512) errors.Add("Neispravan naziv entry-ja.");
                        if ((e.Flags & ~0x0808) != 0) errors.Add("Nedozvoljeni GPBF flagovi (enkripcija ili nepodrzana opcija): " + e.Name);
                        if ((e.Flags & 0x0001) != 0) errors.Add("Enkriptovani ZIP nije dozvoljen.");
                        if ((e.Flags & 0x0040) != 0) errors.Add("Strong encryption nije dozvoljena.");
                        if ((e.Flags & 0x0800) == 0) errors.Add("UTF-8 naziv flag (bit 11) nije postavljen: " + e.Name);
                        if (e.Method != 0 && e.Method != 8) errors.Add("Nedozvoljena ZIP metoda (" + e.Method + ") za " + e.Name + ".");
                        if (e.Name.EndsWith("/", StringComparison.Ordinal)) errors.Add("Directory entry nije dozvoljen: " + e.Name);
                        if (e.Name.IndexOf('\\') >= 0 || e.Name.IndexOf(':') >= 0 || e.Name.IndexOf('\0') >= 0 || e.Name.StartsWith("/", StringComparison.Ordinal) || e.Name.IndexOf("..", StringComparison.Ordinal) >= 0)
                            errors.Add("Nedozvoljena putanja u ZIP-u: " + e.Name);
                        else if (e.Name != "archive-manifest.json" && !Regex.IsMatch(e.Name, @"^payload/format\.json$|^payload/(?:orders|kv|photos)/[0-9]{4,9}\.json$"))
                            errors.Add("Entry nije u allowlisti: " + e.Name);
                        if (e.CompressedSize < 0 || e.UncompressedSize < 0) errors.Add("Neispravne velicine entry-ja: " + e.Name);
                        if (e.UncompressedSize > ArchiveService.MaxEntryUncompressed) errors.Add("Entry prelazi maksimalnu velicinu: " + e.Name);
                        if (e.Method == 8 && e.UncompressedSize >= 1024 * 1024 && (e.CompressedSize <= 0 || e.UncompressedSize / Math.Max(1, e.CompressedSize) > ArchiveService.MaxEntryRatio))
                            errors.Add("Sumnjiv kompresioni odnos (zip bomb): " + e.Name);
                        uint unixMode = (uint)((e.ExternalAttributes >> 16) & 0xFFFF);
                        if (((e.ExternalAttributes & 0x10) != 0) || ((unixMode & 0xF000) == 0x4000)) errors.Add("Directory atribut nije dozvoljen: " + e.Name);
                        if ((unixMode & 0xF000) == 0xA000) errors.Add("Symlink entry nije dozvoljen: " + e.Name);
                        entries.Add(e);
                        pos = p + nameLen + extraLen + commentLen;
                    }
                    if (pos != cd.Length) errors.Add("Neocekivani podaci u central directory-ju.");
                    long totalRaw = 0, totalComp = 0;
                    for (int i = 0; i < entries.Count; i++) { totalRaw += entries[i].UncompressedSize; totalComp += entries[i].CompressedSize; }
                    if (totalRaw > ArchiveService.MaxTotalUncompressed) errors.Add("Ukupan dekompresovani sadrzaj prelazi limit.");
                    if (entries.Count > ArchiveService.MaxEntries) errors.Add("Previse entry-ja.");
                    if (totalRaw > 64L * 1024 * 1024 && (totalComp <= 0 || totalRaw / totalComp > ArchiveService.MaxTotalRatio)) errors.Add("Ukupan kompresioni odnos je sumnjiv (zip bomb).");
                    if (len > ArchiveService.MaxArchiveFileSize) errors.Add("Arhivski fajl prelazi maksimalnu velicinu.");
                }
                return errors.Count == 0;
            }
            catch (Exception e) { errors.Add("ZIP nije citljiv: " + e.Message); return false; }
        }
        static void ReadFully(Stream s, byte[] b, int off, int len)
        {
            int total = 0;
            while (total < len) { int n = s.Read(b, off + total, len - total); if (n <= 0) throw new EndOfStreamException(); total += n; }
        }
        static int U16(byte[] b, int i) { return b[i] | (b[i + 1] << 8); }
        static long U32(byte[] b, int i) { return (uint)(b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)); }
        static ulong U64(byte[] b, int i) { return (ulong)U32(b, i) | ((ulong)U32(b, i + 4) << 32); }
    }

    /// <summary>Streaming JSON syntax validator (no DOM; bounded memory; generic payload/manifest checking).</summary>
    internal static class StreamingJsonSyntax
    {
        public static bool Validate(TextReader reader, int maxDepth, int maxNumberLen, Action cancelCheck)
        {
            try
            {
                Reader r = new Reader(reader, cancelCheck);
                r.SkipWs();
                if (!r.ParseValue(0, maxDepth, maxNumberLen)) return false;
                r.SkipWs();
                return r.Peek() < 0;
            }
            catch { return false; }
        }
        sealed class Reader
        {
            readonly TextReader r;
            readonly Action cancel;
            readonly char[] buf = new char[32768];
            int pos = 0, len = 0;
            public Reader(TextReader reader, Action c) { r = reader; cancel = c; }
            public int Peek()
            {
                if (pos >= len) { if (cancel != null) cancel(); len = r.Read(buf, 0, buf.Length); pos = 0; if (len <= 0) return -1; }
                return buf[pos];
            }
            public int Read() { int c = Peek(); if (c >= 0) pos++; return c; }
            public void SkipWs() { int c; while ((c = Peek()) >= 0 && (c == ' ' || c == '\t' || c == '\r' || c == '\n')) pos++; }
            public bool ParseValue(int depth, int maxDepth, int maxNum)
            {
                if (depth > maxDepth) return false;
                SkipWs();
                int c = Peek();
                if (c < 0) return false;
                if (c == '{') return ParseObject(depth, maxDepth, maxNum);
                if (c == '[') return ParseArray(depth, maxDepth, maxNum);
                if (c == '"') return ParseString();
                if (c == 't') return Literal("true");
                if (c == 'f') return Literal("false");
                if (c == 'n') return Literal("null");
                if (c == '-' || (c >= '0' && c <= '9')) return ParseNumber(maxNum);
                return false;
            }
            bool ParseObject(int depth, int maxDepth, int maxNum)
            {
                Read(); SkipWs();
                if (Peek() == '}') { Read(); return true; }
                HashSet<string> keys = new HashSet<string>(StringComparer.Ordinal);
                while (true)
                {
                    SkipWs();
                    if (Peek() != '"') return false;
                    string key = ParseKeyString();
                    if (key == null || !keys.Add(key)) return false;
                    SkipWs();
                    if (Read() != ':') return false;
                    if (!ParseValue(depth + 1, maxDepth, maxNum)) return false;
                    SkipWs();
                    int c = Read();
                    if (c == ',') continue;
                    if (c == '}') return true;
                    return false;
                }
            }
            bool ParseArray(int depth, int maxDepth, int maxNum)
            {
                Read(); SkipWs();
                if (Peek() == ']') { Read(); return true; }
                while (true)
                {
                    if (!ParseValue(depth + 1, maxDepth, maxNum)) return false;
                    SkipWs();
                    int c = Read();
                    if (c == ',') continue;
                    if (c == ']') return true;
                    return false;
                }
            }
            bool ParseString()
            {
                if (Read() != '"') return false;
                while (true)
                {
                    int c = Read();
                    if (c < 0) return false;
                    if (c == '"') return true;
                    if (c == '\\')
                    {
                        int e = Read();
                        if (e < 0) return false;
                        if (e == 'u')
                        {
                            for (int i = 0; i < 4; i++) { int h = Read(); if (h < 0 || !Uri.IsHexDigit((char)h)) return false; }
                        }
                        else if ("\"\\/bfnrt".IndexOf((char)e) < 0) return false;
                    }
                    else if (c < 0x20) return false;
                }
            }
            string ParseKeyString()
            {
                if (Read() != '"') return null;
                StringBuilder sb = new StringBuilder();
                while (true)
                {
                    int c = Read();
                    if (c < 0) return null;
                    if (c == '"') return sb.ToString();
                    if (c == '\\')
                    {
                        int e = Read();
                        if (e < 0) return null;
                        switch (e)
                        {
                            case '"': sb.Append('"'); break;
                            case '\\': sb.Append('\\'); break;
                            case '/': sb.Append('/'); break;
                            case 'b': sb.Append('\b'); break;
                            case 'f': sb.Append('\f'); break;
                            case 'n': sb.Append('\n'); break;
                            case 'r': sb.Append('\r'); break;
                            case 't': sb.Append('\t'); break;
                            case 'u':
                                int cp = 0;
                                for (int i = 0; i < 4; i++)
                                {
                                    int h = Read();
                                    if (h < 0 || !Uri.IsHexDigit((char)h)) return null;
                                    cp = (cp << 4) | Convert.ToInt32(((char)h).ToString(), 16);
                                }
                                sb.Append((char)cp);
                                break;
                            default: return null;
                        }
                    }
                    else if (c < 0x20) return null;
                    else sb.Append((char)c);
                }
            }
            bool ParseNumber(int maxNum)
            {
                StringBuilder sb = new StringBuilder();
                int c = Peek();
                if (c == '-') { sb.Append((char)Read()); }
                c = Peek();
                if (c == '0') { sb.Append((char)Read()); if (IsDigit(Peek())) return false; }
                else if (IsDigit(c)) { while (IsDigit(Peek())) { sb.Append((char)Read()); if (sb.Length > maxNum) return false; } }
                else return false;
                if (Peek() == '.')
                {
                    sb.Append((char)Read()); if (!IsDigit(Peek())) return false;
                    while (IsDigit(Peek())) { sb.Append((char)Read()); if (sb.Length > maxNum) return false; }
                }
                if (Peek() == 'e' || Peek() == 'E')
                {
                    sb.Append((char)Read()); int s = Peek(); if (s == '+' || s == '-') sb.Append((char)Read());
                    if (!IsDigit(Peek())) return false;
                    while (IsDigit(Peek())) { sb.Append((char)Read()); if (sb.Length > maxNum) return false; }
                }
                return true;
            }
            static bool IsDigit(int c) { return c >= '0' && c <= '9'; }
            bool Literal(string lit)
            {
                for (int i = 0; i < lit.Length; i++) if (Read() != lit[i]) return false;
                return true;
            }
        }
    }
}
