using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace EkspertizaLauncher
{
    internal class MigrationRequest
    {
        public string Method;
        public string Path;
        public string Query;
        public Dictionary<string, string> Headers;
        public byte[] InitialBody;
        public int InitialBodyOffset;
        public int InitialBodyLength;
        public NetworkStream Stream;
    }

    internal interface ILocalHttpHandler
    {
        bool TryHandle(MigrationRequest request);
    }

    /// <summary>
    /// Local, loopback-only bridge used once when moving from the external browser origin to the WebView2 profile.
    /// Source browser page only reads its IndexedDB and uploads a complete snapshot; WebView2 page verifies and imports it.
    /// </summary>
    internal class MigrationService : ILocalHttpHandler
    {
        public const long MaxUploadBytes = 512L * 1024 * 1024;
        const long MaxSmallBodyBytes = 1024 * 1024;

        readonly string stateDir, migrationDir, baseUrl;
        readonly int port;
        readonly Logger log;
        readonly string completedPath, pendingPath, pendingMetaPath;
        readonly List<string> extraRoots = new List<string>();

        public readonly string Token;
        public int LastLegacyMatchCount { get; private set; }
        public int LastRootsChecked { get; private set; }

        public MigrationService(string stateDirPath, int portNumber, Logger logger, string tokenOverride = null, List<string> extraMigrationRoots = null)
        {
            stateDir = Path.GetFullPath(stateDirPath);
            port = portNumber;
            log = logger;
            if (extraMigrationRoots != null)
            {
                foreach (string raw in extraMigrationRoots)
                {
                    try
                    {
                        string p = (raw ?? "").Trim();
                        if (p.Length == 0) continue;
                        p = Path.GetFullPath(p);
                        if (Directory.Exists(p) && !extraRoots.Contains(p)) extraRoots.Add(p);
                    }
                    catch (Exception e) { log.Warn("Custom migration root ignored: " + e.Message); }
                }
            }
            migrationDir = Path.Combine(stateDir, "migration");
            completedPath = Path.Combine(migrationDir, "completed.json");
            pendingPath = Path.Combine(migrationDir, "pending.json");
            pendingMetaPath = Path.Combine(migrationDir, "pending-meta.json");
            baseUrl = "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture);
            Token = string.IsNullOrEmpty(tokenOverride) ? GenerateToken() : tokenOverride.Trim();
            LogSanitizer.RegisterSecret(Token);
            try
            {
                Directory.CreateDirectory(migrationDir);
                foreach (string f in Directory.GetFiles(migrationDir, "*.tmp-*"))
                {
                    try { File.Delete(f); } catch { }
                }
                if (File.Exists(completedPath))
                {
                    try { if (File.Exists(pendingPath)) File.Delete(pendingPath); } catch { }
                    try { if (File.Exists(pendingMetaPath)) File.Delete(pendingMetaPath); } catch { }
                }
            }
            catch (Exception e)
            {
                log.Warn("Migration directory could not be prepared: " + e.Message);
            }
        }

        public string BaseUrl { get { return baseUrl; } }
        public string SourceUrl { get { return baseUrl + "/ui/migration.html#source=" + Uri.EscapeDataString(Token); } }

        public bool IsCompleted
        {
            get
            {
                try { return File.Exists(completedPath); } catch { return false; }
            }
        }

        /// <summary>First runs without legacy data write an automatic skip marker; re-check those on later starts so a later-created legacy profile or changed migration roots can still trigger migration.</summary>
        public bool ReopenAutoSkipped()
        {
            try
            {
                if (!File.Exists(completedPath)) return false;
                var o = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(completedPath, Encoding.UTF8)));
                if (o == null) return false;
                if (!MiniJson.GetBool(o, "automatic", false)) return false;
                if (!string.Equals(MiniJson.GetString(o, "reason", ""), "no-legacy-browser-data", StringComparison.OrdinalIgnoreCase)) return false;
                File.Delete(completedPath);
                log.Info("Migration auto-skip re-opened to re-check legacy browser data.");
                return true;
            }
            catch (Exception e) { log.Warn("Migration auto-skip re-check failed: " + e.Message); return false; }
        }

        public static List<string> FindLegacyOriginsInRoots(IEnumerable<string> roots, int port, out int rootsChecked)
        {
            var hits = new List<string>();
            rootsChecked = 0;
            string portText = port.ToString(CultureInfo.InvariantCulture);
            string[] needles = new string[] { "127.0.0.1_" + portText, "localhost_" + portText };
            foreach (string root in roots)
            {
                try
                {
                    if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) continue;
                    rootsChecked++;
                    var profiles = new List<string>();
                    if (Directory.Exists(Path.Combine(root, "IndexedDB"))) profiles.Add(root);
                    foreach (string sub in Directory.GetDirectories(root))
                    {
                        try { if (Directory.Exists(Path.Combine(sub, "IndexedDB"))) profiles.Add(sub); }
                        catch { }
                    }
                    foreach (string profile in profiles)
                    {
                        try
                        {
                            string idb = Path.Combine(profile, "IndexedDB");
                            foreach (string origin in Directory.GetDirectories(idb))
                            {
                                string n = Path.GetFileName(origin).ToLowerInvariant();
                                foreach (string needle in needles)
                                {
                                    if (n.IndexOf(needle.ToLowerInvariant(), StringComparison.Ordinal) >= 0)
                                    {
                                        if (!hits.Contains(origin)) hits.Add(origin);
                                        break;
                                    }
                                }
                            }
                        }
                        catch { }
                    }
                }
                catch { }
            }
            return hits;
        }

        /// <summary>Checks standard and explicitly configured Chromium user-data roots for an existing local app IndexedDB origin.</summary>
        public bool HasLegacyBrowserData()
        {
            LastLegacyMatchCount = 0;
            LastRootsChecked = 0;
            try
            {
                var roots = new List<string>();
                string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (!string.IsNullOrEmpty(local))
                {
                    roots.Add(Path.Combine(local, "Microsoft", "Edge", "User Data"));
                    roots.Add(Path.Combine(local, "Google", "Chrome", "User Data"));
                    roots.Add(Path.Combine(local, "Chromium", "User Data"));
                    roots.Add(Path.Combine(local, "BraveSoftware", "Brave-Browser", "User Data"));
                }
                foreach (string extra in extraRoots) if (!roots.Contains(extra)) roots.Add(extra);
                int checkedRoots;
                var hits = FindLegacyOriginsInRoots(roots, port, out checkedRoots);
                LastRootsChecked = checkedRoots;
                LastLegacyMatchCount = hits.Count;
                return hits.Count > 0;
            }
            catch { }
            return false;
        }

        public void MarkCompletedAutomatically(string reason = "no-legacy-browser-data")
        {
            try
            {
                Directory.CreateDirectory(migrationDir);
                var o = new Dictionary<string, object>();
                o["completedAtUtc"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                o["skipped"] = true;
                o["automatic"] = true;
                o["reason"] = reason;
                FileUtil.WriteAllTextAtomic(completedPath, MiniJson.Stringify(o) + Environment.NewLine);
                log.Info("Migration auto-skipped: " + reason + ".");
            }
            catch (Exception e) { log.Warn("Migration auto-skip failed: " + e.Message); }
        }

        public static string GenerateToken()
        {
            byte[] bytes = new byte[32];
            using (var rng = new RNGCryptoServiceProvider()) rng.GetBytes(bytes);
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes) sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
            return sb.ToString();
        }

        public bool TryHandle(MigrationRequest req)
        {
            if (req == null || string.IsNullOrEmpty(req.Path)) return false;
            if (!req.Path.StartsWith("/api/migration/", StringComparison.OrdinalIgnoreCase)) return false;

            try
            {
                if (!HostAllowed(req))
                {
                    WriteJson(req, 403, ErrorObject("forbidden-host", "Nedozvoljen lokalni Host."));
                    return true;
                }
                if (!TokenValid(req))
                {
                    WriteJson(req, 403, ErrorObject("forbidden-token", "Nedozvoljena migraciona sesija."));
                    return true;
                }

                string action = req.Path.Substring("/api/migration/".Length).Trim('/').ToLowerInvariant();
                if (action == "status" && req.Method == "GET")
                {
                    WriteJson(req, 200, StatusObject());
                    return true;
                }
                if (action == "upload" && req.Method == "POST")
                {
                    HandleUpload(req);
                    return true;
                }
                if (action == "download" && req.Method == "GET")
                {
                    HandleDownload(req);
                    return true;
                }
                if (action == "complete" && req.Method == "POST")
                {
                    HandleComplete(req);
                    return true;
                }
                if (action == "open-source" && req.Method == "POST")
                {
                    HandleOpenSource(req);
                    return true;
                }

                WriteJson(req, 404, ErrorObject("unknown-route", "Nepoznata migraciona ruta."));
                return true;
            }
            catch (Exception e)
            {
                log.Error("Migration API failed: " + e.Message);
                try { WriteJson(req, 500, ErrorObject("migration-error", "Lokalni prenos podataka nije uspeo.")); } catch { }
                return true;
            }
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
            if (req.Headers == null || !req.Headers.TryGetValue("X-Migration-Token", out supplied) || supplied == null) return false;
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

        Dictionary<string, object> StatusObject()
        {
            var o = new Dictionary<string, object>();
            o["ok"] = true;
            o["completed"] = IsCompleted;
            o["pending"] = File.Exists(pendingPath);
            o["uploadedAtUtc"] = "";
            o["pendingBytes"] = 0L;
            o["pendingSha256"] = "";
            if (File.Exists(pendingMetaPath))
            {
                try
                {
                    var m = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(pendingMetaPath, Encoding.UTF8)));
                    if (m != null)
                    {
                        o["uploadedAtUtc"] = MiniJson.GetString(m, "uploadedAtUtc", "") ?? "";
                        o["pendingBytes"] = MiniJson.GetLong(m, "size", 0L);
                        o["pendingSha256"] = MiniJson.GetString(m, "sha256", "") ?? "";
                    }
                }
                catch { }
            }
            return o;
        }

        void HandleUpload(MigrationRequest req)
        {
            if (IsCompleted)
            {
                WriteJson(req, 409, ErrorObject("already-completed", "Prenos podataka je već završen."));
                return;
            }
            string contentType;
            if (!req.Headers.TryGetValue("Content-Type", out contentType) || contentType == null
                || contentType.IndexOf("application/json", StringComparison.OrdinalIgnoreCase) < 0)
            {
                WriteJson(req, 415, ErrorObject("content-type", "Očekuje se application/json."));
                return;
            }
            if (req.Headers.ContainsKey("Transfer-Encoding"))
            {
                WriteJson(req, 400, ErrorObject("chunked-unsupported", "Chunked prenos nije podržan za migraciju."));
                return;
            }
            long length;
            string lengthText;
            if (!req.Headers.TryGetValue("Content-Length", out lengthText) || !long.TryParse(lengthText, NumberStyles.Integer, CultureInfo.InvariantCulture, out length) || length <= 0)
            {
                WriteJson(req, 400, ErrorObject("content-length", "Nedostaje ispravna Content-Length vrednost."));
                return;
            }
            if (length > MaxUploadBytes)
            {
                WriteJson(req, 413, ErrorObject("too-large", "Podaci za prenos su veći od dozvoljenog maksimuma."));
                return;
            }

            string tmp = Path.Combine(migrationDir, "pending.tmp-" + Guid.NewGuid().ToString("N"));
            try
            {
                int initial = Math.Min(req.InitialBodyLength, (int)Math.Min(length, int.MaxValue));
                byte[] hash;
                using (var sha = SHA256.Create())
                using (var fs = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    if (initial > 0)
                    {
                        fs.Write(req.InitialBody, req.InitialBodyOffset, initial);
                        sha.TransformBlock(req.InitialBody, req.InitialBodyOffset, initial, null, 0);
                    }
                    long total = initial;
                    byte[] buf = new byte[65536];
                    while (total < length)
                    {
                        int want = (int)Math.Min(buf.Length, length - total);
                        int n = req.Stream.Read(buf, 0, want);
                        if (n <= 0) throw new IOException("Neočekivan prekid prenosa podataka.");
                        fs.Write(buf, 0, n);
                        sha.TransformBlock(buf, 0, n, null, 0);
                        total += n;
                    }
                    sha.TransformFinalBlock(new byte[0], 0, 0);
                    hash = sha.Hash;
                    fs.Flush(true);
                }
                string hex = ToHex(hash);
                TryDelete(pendingPath);
                TryDelete(pendingMetaPath);
                File.Move(tmp, pendingPath);
                var meta = new Dictionary<string, object>();
                meta["size"] = length;
                meta["sha256"] = hex;
                meta["uploadedAtUtc"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                FileUtil.WriteAllTextAtomic(pendingMetaPath, MiniJson.Stringify(meta));
                log.Info("Migration snapshot uploaded (" + length + " bytes, sha256 " + hex + ").");
                var res = new Dictionary<string, object>();
                res["ok"] = true;
                res["size"] = length;
                res["sha256"] = hex;
                WriteJson(req, 200, res);
            }
            catch (Exception e)
            {
                TryDelete(tmp);
                log.Warn("Migration upload failed: " + e.Message);
                WriteJson(req, 500, ErrorObject("upload-failed", "Prenos podataka iz pregledača nije uspeo: " + e.Message));
            }
        }

        void HandleDownload(MigrationRequest req)
        {
            if (!File.Exists(pendingPath))
            {
                WriteJson(req, 404, ErrorObject("no-pending", "Nema spremnih podataka za prenos."));
                return;
            }
            long length;
            try { length = new FileInfo(pendingPath).Length; }
            catch (Exception e) { WriteJson(req, 500, ErrorObject("download-failed", e.Message)); return; }
            string headers = "HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " +
                length.ToString(CultureInfo.InvariantCulture) + "\r\nCache-Control: no-store\r\nPragma: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
            byte[] hb = Encoding.ASCII.GetBytes(headers);
            req.Stream.Write(hb, 0, hb.Length);
            using (var fs = new FileStream(pendingPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                byte[] buf = new byte[65536];
                int n;
                while ((n = fs.Read(buf, 0, buf.Length)) > 0) req.Stream.Write(buf, 0, n);
            }
            req.Stream.Flush();
        }

        void HandleComplete(MigrationRequest req)
        {
            byte[] body = ReadSmallBody(req, MaxSmallBodyBytes);
            if (body == null) return;
            Dictionary<string, object> o;
            try { o = MiniJson.AsObject(MiniJson.Parse(Encoding.UTF8.GetString(body))); }
            catch { WriteJson(req, 400, ErrorObject("invalid-json", "Neispravan JSON.")); return; }
            if (o == null) { WriteJson(req, 400, ErrorObject("invalid-json", "Očekuje se JSON objekat.")); return; }

            bool skipped = MiniJson.GetBool(o, "skipped", false);
            bool manual = MiniJson.GetBool(o, "manual", false);
            string sourceSha = MiniJson.GetString(o, "sourceSha256", "") ?? "";
            string pendingSha = PendingSha256();

            if (!skipped && !manual && !string.IsNullOrEmpty(sourceSha) && !string.IsNullOrEmpty(pendingSha)
                && !FixedTimeEquals(sourceSha.ToLowerInvariant(), pendingSha.ToLowerInvariant()))
            {
                WriteJson(req, 409, ErrorObject("hash-mismatch", "Kontrolni hash prenosa se ne poklapa."));
                return;
            }

            var done = new Dictionary<string, object>();
            done["completedAtUtc"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
            done["skipped"] = skipped;
            done["manual"] = manual;
            if (o.ContainsKey("summary") && o["summary"] != null) done["summary"] = o["summary"];
            if (!string.IsNullOrEmpty(sourceSha)) done["sourceSha256"] = sourceSha;

            FileUtil.WriteAllTextAtomic(completedPath, MiniJson.Stringify(done));
            if (!skipped && !manual)
            {
                TryDelete(pendingPath);
                TryDelete(pendingMetaPath);
            }
            log.Info("Migration completed (skipped=" + (skipped ? "true" : "false") + ", manual=" + (manual ? "true" : "false") + ").");
            var res = new Dictionary<string, object>();
            res["ok"] = true;
            res["completed"] = true;
            WriteJson(req, 200, res);
        }

        string PendingSha256()
        {
            try
            {
                if (!File.Exists(pendingMetaPath)) return "";
                var m = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(pendingMetaPath, Encoding.UTF8)));
                return MiniJson.GetString(m, "sha256", "") ?? "";
            }
            catch { return ""; }
        }

        void HandleOpenSource(MigrationRequest req)
        {
            if (IsCompleted)
            {
                WriteJson(req, 409, ErrorObject("already-completed", "Prenos podataka je već završen."));
                return;
            }
            try
            {
                Process.Start(new ProcessStartInfo(SourceUrl) { UseShellExecute = true });
                log.Info("Opened default browser for migration source.");
                var res = new Dictionary<string, object>();
                res["ok"] = true;
                WriteJson(req, 200, res);
            }
            catch (Exception e)
            {
                log.Warn("Could not open default browser for migration: " + e.Message);
                WriteJson(req, 500, ErrorObject("browser-failed", "Nije moguće otvoriti podrazumevani pregledač."));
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
            if (length > max)
            {
                WriteJson(req, 413, ErrorObject("too-large", "Telo zahteva je preveliko."));
                return null;
            }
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
            string reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 403 ? "Forbidden" : status == 404 ? "Not Found" : status == 409 ? "Conflict" : status == 413 ? "Payload Too Large" : status == 415 ? "Unsupported Media Type" : "Error";
            string headers = "HTTP/1.1 " + status.ToString(CultureInfo.InvariantCulture) + " " + reason + "\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " +
                body.Length.ToString(CultureInfo.InvariantCulture) + "\r\nCache-Control: no-store\r\nPragma: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
            byte[] hb = Encoding.ASCII.GetBytes(headers);
            req.Stream.Write(hb, 0, hb.Length);
            if (req.Method != "HEAD") req.Stream.Write(body, 0, body.Length);
            req.Stream.Flush();
        }

        static string ToHex(byte[] bytes)
        {
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes) sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
            return sb.ToString();
        }

        static void TryDelete(string path)
        {
            try { if (File.Exists(path)) File.Delete(path); } catch { }
        }
    }
}
