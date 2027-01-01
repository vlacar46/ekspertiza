using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Net;
using System.Net.Cache;
using System.Net.Security;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace EkspertizaLauncher
{
    internal static class LauncherInfo
    {
        public const string LauncherVersion = "5.4.1";
        public static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

        public static void InitTls()
        {
            try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12; } catch {}
            try { ServicePointManager.Expect100Continue = false; } catch {}
        }
    }

    /// <summary>
    /// Central scrubber for everything written by the launcher logger.
    /// Removes registered session secrets, URL fragments/queries (including camera/backup/migration
    /// tokens), token-bearing headers/JSON fields and line breaks before a log line reaches disk.
    /// </summary>
    internal static class LogSanitizer
    {
        static readonly object SecretGate = new object();
        static readonly HashSet<string> Secrets = new HashSet<string>(StringComparer.Ordinal);
        static readonly Regex UrlRegex = new Regex(@"(?i)\bhttps?://[^\s""'<>]+", RegexOptions.Compiled);
        static readonly Regex UrlParamRegex = new Regex(@"(?i)(?<pre>[?&#;])(?<key>(?:camera|backup|migration|target|token|access[_-]?token|refresh[_-]?token|adapter[_-]?token|bridge[_-]?token)[A-Za-z0-9_-]*=)(?<val>[^&#\s""'<>]+)", RegexOptions.Compiled);
        static readonly Regex HeaderRegex = new Regex(@"(?i)(?<key>\b(?:x-backup-token|x-camera-token|x-migration-token|authorization)\b\s*:\s*)(?<val>[^\r\n]+)", RegexOptions.Compiled);
        static readonly Regex JsonRegex = new Regex(@"(?i)(?<key>""(?:camera|backup|migration|target|token|access[_-]?token|refresh[_-]?token|adapter[_-]?token|bridge[_-]?token)[A-Za-z0-9_-]*""\s*:\s*)(?<val>""(?:[^""\\]|\\.)*""|'[^']*'|[^\s,}]+)", RegexOptions.Compiled);
        static readonly Regex PlainTokenRegex = new Regex(@"(?i)(?<pre>(?:^|[\s(\[{,;]))(?<key>(?:backup|camera|migration|target|token|access[_-]?token|refresh[_-]?token|adapter[_-]?token|bridge[_-]?token)[A-Za-z0-9_-]*=)(?<val>[^\s&,;}\]" + "\"" + @"']+)", RegexOptions.Compiled);
        static readonly Regex BearerRegex = new Regex(@"(?i)\b(Bearer)\s+[A-Za-z0-9._~+/=-]+", RegexOptions.Compiled);

        public static void RegisterSecret(string secret)
        {
            if (string.IsNullOrEmpty(secret)) return;
            string s = secret.Trim();
            if (s.Length < 4) return;
            lock (SecretGate)
            {
                Secrets.Add(s);
                try
                {
                    string encoded = Uri.EscapeDataString(s);
                    if (!string.IsNullOrEmpty(encoded) && !string.Equals(encoded, s, StringComparison.Ordinal)) Secrets.Add(encoded);
                }
                catch { }
            }
        }

        /// <summary>Safe representation of a URL for logs: no userinfo, query string or fragment.</summary>
        public static string SafeUrl(string url)
        {
            if (string.IsNullOrEmpty(url)) return "";
            string raw = url.Trim();
            try
            {
                Uri u;
                if (Uri.TryCreate(raw, UriKind.Absolute, out u))
                {
                    if (string.Equals(u.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
                        || string.Equals(u.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
                    {
                        string authority = u.Host;
                        if (!u.IsDefaultPort) authority += ":" + u.Port.ToString(CultureInfo.InvariantCulture);
                        string path = string.IsNullOrEmpty(u.AbsolutePath) ? "/" : u.AbsolutePath;
                        return u.Scheme.ToLowerInvariant() + "://" + authority + path;
                    }
                    // Other schemes: drop query/fragment and userinfo-like credentials.
                    int cut = raw.IndexOfAny(new[] { '?', '#' });
                    if (cut >= 0) raw = raw.Substring(0, cut);
                }
            }
            catch { }
            return SanitizeCore(raw, false);
        }

        /// <summary>Sanitize arbitrary log/exception text.</summary>
        public static string Sanitize(string message)
        {
            if (string.IsNullOrEmpty(message)) return "";
            return SanitizeCore(message, true);
        }

        static string SanitizeCore(string message, bool replaceUrls)
        {
            if (string.IsNullOrEmpty(message)) return "";
            string s = message;
            lock (SecretGate)
            {
                foreach (string secret in Secrets)
                {
                    if (!string.IsNullOrEmpty(secret) && s.IndexOf(secret, StringComparison.Ordinal) >= 0)
                        s = s.Replace(secret, "[redacted]");
                }
            }
            if (replaceUrls)
            {
                s = UrlRegex.Replace(s, delegate(Match m)
                {
                    string raw = m.Value;
                    string trailing = "";
                    while (raw.Length > 0 && ".,;:)]}".IndexOf(raw[raw.Length - 1]) >= 0)
                    {
                        trailing = raw[raw.Length - 1] + trailing;
                        raw = raw.Substring(0, raw.Length - 1);
                    }
                    return SafeUrl(raw) + trailing;
                });
            }
            s = UrlParamRegex.Replace(s, delegate(Match m) { return m.Groups["pre"].Value + m.Groups["key"].Value + "[redacted]"; });
            s = HeaderRegex.Replace(s, delegate(Match m) { return m.Groups["key"].Value + "[redacted]"; });
            s = JsonRegex.Replace(s, delegate(Match m)
            {
                string val = m.Groups["val"].Value;
                bool quoted = val.Length >= 2 && ((val[0] == '"' && val[val.Length - 1] == '"') || (val[0] == '\'' && val[val.Length - 1] == '\''));
                return m.Groups["key"].Value + (quoted ? "\"[redacted]\"" : "[redacted]");
            });
            s = PlainTokenRegex.Replace(s, delegate(Match m) { return m.Groups["pre"].Value + m.Groups["key"].Value + "[redacted]"; });
            s = BearerRegex.Replace(s, "$1 [redacted]");
            // One log entry must stay on one line (prevents log injection via app/error messages).
            s = s.Replace("\r\n", " ").Replace('\r', ' ').Replace('\n', ' ');
            return s;
        }
    }

    internal static class LauncherIpc
    {
        public static string PipeName(string stateDir)
        {
            try
            {
                string norm = Path.GetFullPath(stateDir ?? "").TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar).ToLowerInvariant();
                using (var sha = SHA256.Create())
                {
                    byte[] h = sha.ComputeHash(Encoding.UTF8.GetBytes(norm));
                    return "EkspertizaLauncher-" + FileUtil.ToHex(h).Substring(0, 24);
                }
            }
            catch { return "EkspertizaLauncher-default"; }
        }

        public static bool TrySend(string stateDir, string message, int timeoutMs)
        {
            try
            {
                using (var client = new NamedPipeClientStream(".", PipeName(stateDir), PipeDirection.Out))
                {
                    client.Connect(Math.Max(100, timeoutMs));
                    using (var sw = new StreamWriter(client, new UTF8Encoding(false)))
                    {
                        sw.WriteLine(string.IsNullOrEmpty(message) ? "open-app" : message);
                        sw.Flush();
                    }
                }
                return true;
            }
            catch { return false; }
        }
    }

    internal class Logger
    {
        readonly object gate = new object();
        public readonly string FilePath;
        public Logger(string stateDir)
        {
            try
            {
                Directory.CreateDirectory(stateDir);
                FilePath = Path.Combine(Path.Combine(stateDir, "logs"), "launcher.log");
                Directory.CreateDirectory(Path.GetDirectoryName(FilePath));
            }
            catch { FilePath = null; }
        }
        public void Info(string msg) { Write("INFO", msg); }
        public void Warn(string msg) { Write("WARN", msg); }
        public void Error(string msg) { Write("ERROR", msg); }
        void Write(string level, string msg)
        {
            string safe = LogSanitizer.Sanitize(msg);
            string line = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture) + " [" + level + "] " + safe + Environment.NewLine;
            lock (gate)
            {
                try
                {
                    if (!string.IsNullOrEmpty(FilePath))
                    {
                        Directory.CreateDirectory(Path.GetDirectoryName(FilePath));
                        File.AppendAllText(FilePath, line, LauncherInfo.Utf8NoBom);
                    }
                }
                catch { }
            }
        }
    }

    internal static class FileUtil
    {
        public static string Sha256File(string path)
        {
            using (var sha = SHA256.Create())
            using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                byte[] hash = sha.ComputeHash(fs);
                return ToHex(hash);
            }
        }
        public static string ToHex(byte[] bytes)
        {
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (byte b in bytes) sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
            return sb.ToString();
        }
        public static void CopyDirectory(string source, string dest)
        {
            if (!Directory.Exists(source)) throw new DirectoryNotFoundException("Folder ne postoji: " + source);
            Directory.CreateDirectory(dest);
            foreach (string dir in Directory.GetDirectories(source, "*", SearchOption.AllDirectories))
            {
                string rel = dir.Substring(source.Length).TrimStart(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                Directory.CreateDirectory(Path.Combine(dest, rel));
            }
            foreach (string file in Directory.GetFiles(source, "*", SearchOption.AllDirectories))
            {
                string rel = file.Substring(source.Length).TrimStart(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                string target = Path.Combine(dest, rel);
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                File.Copy(file, target, true);
            }
        }
        public static long DirectorySize(string path)
        {
            if (!Directory.Exists(path)) return 0;
            long total = 0;
            foreach (string f in Directory.GetFiles(path, "*", SearchOption.AllDirectories))
            {
                try { total += new FileInfo(f).Length; } catch { }
            }
            return total;
        }
        public static void WriteAllTextAtomic(string path, string text)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            string tmp = path + ".tmp-" + Guid.NewGuid().ToString("N");
            bool committed = false;
            try
            {
                using (var fs = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                using (var sw = new StreamWriter(fs, LauncherInfo.Utf8NoBom))
                {
                    sw.Write(text ?? "");
                    sw.Flush();
                    fs.Flush(true);
                }
                if (File.Exists(path))
                {
                    // Atomic replace keeps the old file intact if anything fails before commit.
                    File.Replace(tmp, path, null);
                }
                else
                {
                    File.Move(tmp, path);
                }
                committed = true;
            }
            finally
            {
                if (!committed)
                {
                    try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
                }
            }
        }
        public static void SafeDeleteDirectory(string path)
        {
            try { if (Directory.Exists(path)) Directory.Delete(path, true); } catch { }
        }
        public static string NormalizeRelativePath(string p)
        {
            if (p == null) return "";
            return p.Replace('\\', '/').TrimStart('/');
        }
    }

    internal static class CryptoVerifier
    {
        public static bool VerifyManifestSignature(byte[] manifestBytes, string signatureBase64, string publicKeyXml)
        {
            try
            {
                byte[] sig = Convert.FromBase64String((signatureBase64 ?? "").Trim());
                if (sig.Length == 0) return false;
                using (var rsa = new RSACryptoServiceProvider())
                {
                    rsa.PersistKeyInCsp = false;
                    rsa.FromXmlString(publicKeyXml);
                    return rsa.VerifyData(manifestBytes, CryptoConfig.MapNameToOID("SHA256"), sig);
                }
            }
            catch { return false; }
        }
    }

    internal static class HttpUtil
    {
        static HttpWebRequest Create(string url, int timeoutMs, long maxBytes)
        {
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
                throw new LauncherException("bad-url", "Neispravna URL adresa: " + url);
            var req = (HttpWebRequest)WebRequest.Create(uri);
            req.Method = "GET";
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.AllowAutoRedirect = true;
            req.MaximumAutomaticRedirections = 5;
            req.UserAgent = "EkspertizaLauncher/" + LauncherInfo.LauncherVersion;
            req.CachePolicy = new HttpRequestCachePolicy(HttpRequestCacheLevel.NoCacheNoStore);
            if (uri.IsLoopback) req.Proxy = null;
            return req;
        }

        public static byte[] GetBytes(string url, int timeoutMs, long maxBytes)
        {
            try
            {
                var req = Create(url, timeoutMs, maxBytes);
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    if (resp.StatusCode != HttpStatusCode.OK) throw new LauncherException("http-error", "HTTP " + (int)resp.StatusCode + " za " + url);
                    long len = resp.ContentLength;
                    if (len > maxBytes) throw new LauncherException("too-large", "Odgovor je preveliki (" + len + " bajtova).");
                    using (Stream s = resp.GetResponseStream())
                    using (var ms = new MemoryStream())
                    {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = s.Read(buf, 0, buf.Length)) > 0)
                        {
                            if (ms.Length + n > maxBytes) throw new LauncherException("too-large", "Odgovor prelazi dozvoljenu veličinu.");
                            ms.Write(buf, 0, n);
                        }
                        return ms.ToArray();
                    }
                }
            }
            catch (LauncherException) { throw; }
            catch (WebException e)
            {
                string detail = e.Message;
                try { if (e.Response != null) detail = "HTTP " + (int)((HttpWebResponse)e.Response).StatusCode + " (" + e.Status + ")"; } catch { }
                throw new LauncherException("network-error", "Mrežna greška za " + url + ": " + detail);
            }
            catch (Exception e) { throw new LauncherException("network-error", "Mrežna greška za " + url + ": " + e.Message); }
        }

        public static string DownloadToFileWithSha256(string url, string destPath, long expectedSize, long maxAllowedBytes, string expectedSha256, int timeoutMs, Action<long, long> progress)
        {
            if (expectedSize <= 0) throw new LauncherException("size-mismatch", "Deklarisana veličina paketa nije ispravna.");
            if (maxAllowedBytes <= 0 || expectedSize > maxAllowedBytes)
                throw new LauncherException("size-mismatch", "Paket prelazi dozvoljenu veličinu.");
            long hardLimit = Math.Min(expectedSize, maxAllowedBytes);
            string part = destPath + ".part";
            Directory.CreateDirectory(Path.GetDirectoryName(destPath));
            if (File.Exists(part)) File.Delete(part);
            try
            {
                var req = Create(url, timeoutMs, hardLimit + 1);
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    if (resp.StatusCode != HttpStatusCode.OK) throw new LauncherException("http-error", "HTTP " + (int)resp.StatusCode + " za paket.");
                    long total = 0;
                    using (var sha = SHA256.Create())
                    using (Stream input = resp.GetResponseStream())
                    using (var output = new FileStream(part, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = input.Read(buf, 0, buf.Length)) > 0)
                        {
                            total += n;
                            if (total > maxAllowedBytes) throw new LauncherException("size-mismatch", "Preuzeti paket je veći od dozvoljene veličine.");
                            if (total > expectedSize) throw new LauncherException("size-mismatch", "Preuzeti paket je veći od deklarisanog.");
                            if (total > hardLimit) throw new LauncherException("size-mismatch", "Preuzeti paket je veći od dozvoljene veličine.");
                            output.Write(buf, 0, n);
                            sha.TransformBlock(buf, 0, n, null, 0);
                            if (progress != null) progress(total, expectedSize);
                        }
                        sha.TransformFinalBlock(new byte[0], 0, 0);
                        if (total != expectedSize) throw new LauncherException("size-mismatch", "Preuzeti paket je nepotpun (" + total + "/" + expectedSize + " bajtova).");
                        string actual = FileUtil.ToHex(sha.Hash);
                        if (!string.Equals(actual, expectedSha256, StringComparison.OrdinalIgnoreCase))
                            throw new LauncherException("sha256-mismatch", "SHA-256 paketa se ne poklapa sa manifestom.");
                    }
                    if (File.Exists(destPath)) File.Delete(destPath);
                    File.Move(part, destPath);
                    return expectedSha256.ToLowerInvariant();
                }
            }
            catch (LauncherException)
            {
                try { if (File.Exists(part)) File.Delete(part); } catch { }
                throw;
            }
            catch (WebException e)
            {
                try { if (File.Exists(part)) File.Delete(part); } catch { }
                throw new LauncherException("download-failed", "Preuzimanje nije uspelo: " + e.Message);
            }
            catch (IOException e)
            {
                try { if (File.Exists(part)) File.Delete(part); } catch { }
                throw new LauncherException("download-failed", "Preuzimanje nije uspelo: " + e.Message);
            }
            catch (Exception e)
            {
                try { if (File.Exists(part)) File.Delete(part); } catch { }
                throw new LauncherException("download-failed", "Preuzimanje nije uspelo: " + e.Message);
            }
        }

        public static bool ProbeSuccess(string url, int timeoutMs, out string body, out string error)
        {
            body = null; error = null;
            try
            {
                var req = Create(url, timeoutMs, 4 * 1024 * 1024);
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    if (resp.StatusCode != HttpStatusCode.OK) { error = "HTTP " + (int)resp.StatusCode; return false; }
                    using (var s = resp.GetResponseStream())
                    using (var ms = new MemoryStream())
                    {
                        byte[] buf = new byte[8192]; int n;
                        while ((n = s.Read(buf, 0, buf.Length)) > 0 && ms.Length < 4 * 1024 * 1024) ms.Write(buf, 0, n);
                        body = Encoding.UTF8.GetString(ms.ToArray());
                    }
                    return true;
                }
            }
            catch (WebException e)
            {
                error = e.Status.ToString();
                return false;
            }
            catch (Exception e) { error = e.Message; return false; }
        }
    }
}
