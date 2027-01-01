using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace EkspertizaLauncher
{
    internal class LauncherException : Exception
    {
        public string Code { get; private set; }
        public LauncherException(string code, string message) : base(message) { Code = code; }
    }

    internal class LauncherConfig
    {
        public string UpdateManifestUrl = "";
        public double CheckIntervalHours = 6.0;
        public int Port = 8080;
        public string TrustedPublicKeyPath = "";
        public long MinFreeSpaceReserveBytes = 256L * 1024 * 1024;
        public long MaxPackageBytes = 200L * 1024 * 1024;
        public int HttpTimeoutSeconds = 30;
        public bool AutoDownloadUpdates = true;
        // Browser is never opened automatically on startup; legacy AutoOpenBrowser=true is ignored.
        public bool AutoOpenBrowser = false;
        public bool LegacyAutoOpenBrowserIgnored = false;
        public string StateDir = "";
        public string BridgeUrl = "";
        public string BridgeDataDir = "";
        public string BackupDirectory = "";
        public bool AutoBackup = true;
        public int BackupKeep = 30;
        public bool BackupIncludePhotos = true;
        public bool BackupAutoRotate = true;
        public bool ArchiveV54 = false;
        public List<string> MigrationRoots = new List<string>();
        public string ConfigPath = "";
        public string ConfigError = "";

        const string DEFAULT_KEY_XML = TrustedPublicKey.PublicXml;

        public string GetPublicKeyXml()
        {
            if (!string.IsNullOrEmpty(TrustedPublicKeyPath))
            {
                string path = TrustedPublicKeyPath;
                if (!Path.IsPathRooted(path) && !string.IsNullOrEmpty(ConfigPath))
                    path = Path.Combine(Path.GetDirectoryName(ConfigPath), path);
                return File.ReadAllText(path, Encoding.UTF8).Trim();
            }
            return DEFAULT_KEY_XML;
        }

        public LauncherConfig Clone()
        {
            return (LauncherConfig)MemberwiseClone();
        }

        public static LauncherConfig Load(string path)
        {
            var c = new LauncherConfig();
            if (string.IsNullOrEmpty(path))
            {
                c.UpdateManifestUrl = "";
                return c;
            }
            c.ConfigPath = Path.GetFullPath(path);
            if (!File.Exists(c.ConfigPath)) return c;
            try
            {
                string text = File.ReadAllText(c.ConfigPath, Encoding.UTF8);
                var o = MiniJson.AsObject(MiniJson.Parse(text));
                if (o == null) throw new FormatException("Konfiguracija mora biti JSON objekat.");
                c.UpdateManifestUrl = (MiniJson.GetString(o, "UpdateManifestUrl", "") ?? "").Trim();
                c.CheckIntervalHours = MiniJson.GetDouble(o, "CheckIntervalHours", 6.0);
                c.Port = (int)MiniJson.GetLong(o, "Port", 8080);
                c.TrustedPublicKeyPath = MiniJson.GetString(o, "TrustedPublicKeyPath", "") ?? "";
                c.MinFreeSpaceReserveBytes = MiniJson.GetLong(o, "MinFreeSpaceReserveBytes", 256L * 1024 * 1024);
                c.MaxPackageBytes = MiniJson.GetLong(o, "MaxPackageBytes", 200L * 1024 * 1024);
                c.HttpTimeoutSeconds = (int)MiniJson.GetLong(o, "HttpTimeoutSeconds", 30);
                c.AutoDownloadUpdates = MiniJson.GetBool(o, "AutoDownloadUpdates", true);
                c.LegacyAutoOpenBrowserIgnored = MiniJson.GetBool(o, "AutoOpenBrowser", false);
                c.AutoOpenBrowser = false;
                c.StateDir = MiniJson.GetString(o, "StateDir", "") ?? "";
                c.BridgeUrl = MiniJson.GetString(o, "BridgeUrl", "") ?? "";
                c.BridgeDataDir = MiniJson.GetString(o, "BridgeDataDir", "") ?? "";
                c.BackupDirectory = MiniJson.GetString(o, "BackupDirectory", "") ?? "";
                c.AutoBackup = MiniJson.GetBool(o, "AutoBackup", true);
                c.BackupKeep = (int)MiniJson.GetLong(o, "BackupKeep", 30L);
                c.BackupIncludePhotos = MiniJson.GetBool(o, "BackupIncludePhotos", true);
                c.BackupAutoRotate = MiniJson.GetBool(o, "BackupAutoRotate", true);
                c.ArchiveV54 = MiniJson.GetBool(o, "ArchiveV54", false);
                var mr = MiniJson.AsArray(o.ContainsKey("MigrationRoots") ? o["MigrationRoots"] : null);
                if (mr != null)
                {
                    foreach (object it in mr)
                    {
                        string str = it as string;
                        if (string.IsNullOrEmpty(str)) continue;
                        str = str.Trim();
                        if (str.Length > 0) c.MigrationRoots.Add(str);
                    }
                }
                if (c.BackupKeep < 1) c.BackupKeep = 1;
                if (c.BackupKeep > 1000) c.BackupKeep = 1000;
                if (c.Port <= 0 || c.Port > 65535) throw new FormatException("Port mora biti 1-65535.");
                if (c.CheckIntervalHours <= 0) throw new FormatException("CheckIntervalHours mora biti > 0.");
                if (c.HttpTimeoutSeconds < 3 || c.HttpTimeoutSeconds > 300) c.HttpTimeoutSeconds = 30;
                if (c.MinFreeSpaceReserveBytes < 0) c.MinFreeSpaceReserveBytes = 0;
                if (c.MaxPackageBytes < 1024 * 1024) c.MaxPackageBytes = 1024 * 1024;
            }
            catch (Exception e)
            {
                c.ConfigError = "Neispravna launcher konfiguracija: " + e.Message;
            }
            return c;
        }
    }

    internal class AppVersionInfo
    {
        public string Version = "";
        public string ReleaseId = "";
        public string ReleaseDate = "";
        public string Notes = "";
        public bool Found = false;
        public string Error = "";

        public static AppVersionInfo ReadFromFile(string appRoot)
        {
            var info = new AppVersionInfo();
            string path = Path.Combine(appRoot, "version.json");
            if (!File.Exists(path)) { info.Error = "version.json nije pronađen."; return info; }
            try
            {
                var o = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(path, Encoding.UTF8)));
                if (o == null) throw new FormatException("version.json mora biti JSON objekat.");
                string v = MiniJson.GetString(o, "version", "");
                string app = MiniJson.GetString(o, "app", "");
                if (app != "ekspertiza") throw new FormatException("version.json: app mora biti \"ekspertiza\".");
                if (!SemVer.IsValid(v)) throw new FormatException("version.json: neispravna verzija.");
                info.Version = v.Trim();
                info.ReleaseId = MiniJson.GetString(o, "releaseId", "") ?? "";
                info.ReleaseDate = MiniJson.GetString(o, "releaseDate", "") ?? "";
                info.Notes = MiniJson.GetString(o, "notes", "") ?? "";
                info.Found = true;
            }
            catch (Exception e) { info.Error = e.Message; }
            return info;
        }
    }

    internal static class SemVer
    {
        static readonly Regex Re = new Regex(@"^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$", RegexOptions.CultureInvariant);
        public static bool IsValid(string s) { return !string.IsNullOrEmpty(s) && Re.IsMatch(s.Trim()); }
        public static int Compare(string a, string b)
        {
            var ma = Re.Match((a ?? "").Trim()); var mb = Re.Match((b ?? "").Trim());
            if (!ma.Success || !mb.Success) throw new ArgumentException("Neispravna semver verzija.");
            for (int i = 1; i <= 3; i++)
            {
                int va = int.Parse(ma.Groups[i].Value, CultureInfo.InvariantCulture);
                int vb = int.Parse(mb.Groups[i].Value, CultureInfo.InvariantCulture);
                if (va != vb) return va < vb ? -1 : 1;
            }
            string pa = ma.Groups[4].Success ? ma.Groups[4].Value : "";
            string pb = mb.Groups[4].Success ? mb.Groups[4].Value : "";
            if (pa.Length == 0 && pb.Length == 0) return 0;
            if (pa.Length == 0) return 1;   // release > prerelease
            if (pb.Length == 0) return -1;
            return string.CompareOrdinal(pa, pb);
        }
    }

    internal class UpdateManifest
    {
        public int Schema;
        public string App = "";
        public string Version = "";
        public string ReleaseId = "";
        public string ReleaseDate = "";
        public string Notes = "";
        public string PackageUrl = "";
        public string PackageFilename = "";
        public long PackageSize;
        public string PackageSha256 = "";
        public byte[] RawBytes;
        public string RawJson = "";
    }

    internal static class ManifestValidator
    {
        static readonly Regex ShaRe = new Regex("^[0-9a-fA-F]{64}$", RegexOptions.CultureInvariant);
        static readonly Regex DateRe = new Regex(@"^\d{4}-\d{2}-\d{2}$", RegexOptions.CultureInvariant);
        static readonly Regex SafeFilenameRe = new Regex(@"^[A-Za-z0-9._-]+\.zip$", RegexOptions.CultureInvariant);

        public static UpdateManifest ParseAndValidate(byte[] bytes)
        {
            if (bytes == null || bytes.Length == 0) throw new LauncherException("manifest-invalid", "Manifest je prazan.");
            string text;
            try { text = Encoding.UTF8.GetString(bytes); }
            catch (Exception e) { throw new LauncherException("manifest-invalid", "Manifest nije UTF-8: " + e.Message); }
            Dictionary<string, object> o;
            try { o = MiniJson.AsObject(MiniJson.Parse(text)); }
            catch (Exception e) { throw new LauncherException("manifest-invalid", "Manifest nije ispravan JSON: " + e.Message); }
            if (o == null) throw new LauncherException("manifest-invalid", "Manifest mora biti JSON objekat.");
            var m = new UpdateManifest();
            m.RawBytes = (byte[])bytes.Clone();
            m.RawJson = text;
            long schema = MiniJson.GetLong(o, "schema", -1);
            if (schema != 1) throw new LauncherException("manifest-invalid", "Nepodržana šema manifesta.");
            m.Schema = 1;
            m.App = MiniJson.GetString(o, "app", "") ?? "";
            if (m.App != "ekspertiza") throw new LauncherException("manifest-invalid", "Manifest nije za aplikaciju Ekspertiza.");
            m.Version = (MiniJson.GetString(o, "version", "") ?? "").Trim();
            if (!SemVer.IsValid(m.Version)) throw new LauncherException("manifest-invalid", "Neispravna verzija u manifestu.");
            m.ReleaseId = MiniJson.GetString(o, "releaseId", "") ?? "";
            m.ReleaseDate = MiniJson.GetString(o, "releaseDate", "") ?? "";
            DateTime dt;
            if (!DateRe.IsMatch(m.ReleaseDate) || !DateTime.TryParseExact(m.ReleaseDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out dt))
                throw new LauncherException("manifest-invalid", "Neispravan datum izdanja u manifestu.");
            m.Notes = MiniJson.GetString(o, "notes", "") ?? "";
            if (m.Notes.Length > 20000) throw new LauncherException("manifest-invalid", "Napomena izdanja je predugačka.");
            var pkg = MiniJson.AsObject(o.ContainsKey("package") ? o["package"] : null);
            if (pkg == null) throw new LauncherException("manifest-invalid", "Nedostaje package objekat u manifestu.");
            m.PackageUrl = (MiniJson.GetString(pkg, "url", "") ?? "").Trim();
            Uri u;
            if (!Uri.TryCreate(m.PackageUrl, UriKind.Absolute, out u) || (u.Scheme != Uri.UriSchemeHttp && u.Scheme != Uri.UriSchemeHttps))
                throw new LauncherException("manifest-invalid", "Neispravna URL adresa paketa u manifestu.");
            m.PackageFilename = (MiniJson.GetString(pkg, "filename", "") ?? "").Trim();
            if (!SafeFilenameRe.IsMatch(m.PackageFilename)) throw new LauncherException("manifest-invalid", "Neispravan naziv paketa u manifestu.");
            m.PackageSize = MiniJson.GetLong(pkg, "size", -1);
            if (m.PackageSize <= 0) throw new LauncherException("manifest-invalid", "Neispravna veličina paketa u manifestu.");
            m.PackageSha256 = (MiniJson.GetString(pkg, "sha256", "") ?? "").Trim().ToLowerInvariant();
            if (!ShaRe.IsMatch(m.PackageSha256)) throw new LauncherException("manifest-invalid", "Neispravan SHA-256 paketa u manifestu.");
            return m;
        }
    }
}
