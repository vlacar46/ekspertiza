using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace EkspertizaLauncher
{
    internal class StagedUpdate
    {
        public UpdateManifest Manifest;
        public string StageDir;
        public string PackagePath;
        public string FilesDir;
        public string SignatureBase64;
    }

    internal class UpdateCheckResult
    {
        public AppVersionInfo Installed;
        public UpdateManifest Manifest;
        public bool UpdateAvailable;
        public bool UpToDate;
        public bool Older;
        public bool CanInstall;
        public StagedUpdate Staged;
        public string Message = "";
    }

    internal class InstallOutcome
    {
        public string FromVersion = "";
        public string ToVersion = "";
        public string BackupDir = "";
        public StagedUpdate Staged;
        public bool Installed;
    }

    internal class InstallState
    {
        public string Phase = "";
        public string FromVersion = "";
        public string ToVersion = "";
        public string AppRoot = "";
        public string BackupDir = "";
        public string OldDir = "";
        public string NewDir = "";
        public string StartedAt = "";
    }

    internal class UpdateService
    {
        readonly LauncherConfig cfg;
        readonly string appRoot;
        readonly string stateDir;
        readonly Logger log;
        readonly string updatesDir;
        readonly string stagingRoot;
        readonly string backupsRoot;
        readonly string progressPath;
        readonly string lastCheckPath;
        readonly string lastInstallPath;

        static readonly HashSet<string> AllowedExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".html", ".htm", ".css", ".js", ".json", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".ttf", ".woff", ".woff2", ".txt", ".md"
        };
        static readonly string[] RequiredFiles = { "index.html", "version.json", "js/app.js", "js/storage.js", "sw.js", "style.css" };

        public UpdateService(LauncherConfig config, string appRootPath, string stateDirPath, Logger logger)
        {
            cfg = config; appRoot = Path.GetFullPath(appRootPath).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            stateDir = Path.GetFullPath(stateDirPath);
            log = logger;
            updatesDir = Path.Combine(stateDir, "updates");
            stagingRoot = Path.Combine(updatesDir, "staging");
            backupsRoot = Path.Combine(updatesDir, "backups");
            progressPath = Path.Combine(updatesDir, "install-progress.json");
            lastCheckPath = Path.Combine(updatesDir, "last-check.json");
            lastInstallPath = Path.Combine(updatesDir, "last-install.json");
        }

        public string AppRoot { get { return appRoot; } }
        public string StateDir { get { return stateDir; } }

        static string NowIso() { return DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture); }
        static string Stamp() { return DateTime.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture); }
        static string SafeVersion(string v) { return Regex.Replace(v ?? "", "[^0-9A-Za-z._-]", "_"); }

        void EnsureAppRootExists()
        {
            if (!Directory.Exists(appRoot) || !File.Exists(Path.Combine(appRoot, "index.html")))
                throw new LauncherException("app-not-found", "Aplikacija nije pronađena u folderu: " + appRoot);
        }

        void EnsureSafeAppRootForUpdate()
        {
            EnsureAppRootExists();
            if (Directory.Exists(Path.Combine(appRoot, "tests")) || File.Exists(Path.Combine(appRoot, "x.bat")) || File.Exists(Path.Combine(appRoot, "EkspertizaLauncher.exe")))
                throw new LauncherException("unsafe-app-root", "Ažuriranje je odbijeno: folder aplikacije izgleda kao razvojni koren projekta, a ne izolovani instalacioni folder (app).");
        }

        string LoadPublicKey()
        {
            try
            {
                string xml = cfg.GetPublicKeyXml();
                if (string.IsNullOrWhiteSpace(xml) || xml.IndexOf("<RSAKeyValue", StringComparison.OrdinalIgnoreCase) < 0)
                    throw new Exception("javni ključ nije RSA XML");
                return xml;
            }
            catch (Exception e) { throw new LauncherException("key-error", "Trusted public key nije dostupan/ispravan: " + e.Message); }
        }

        public UpdateCheckResult CheckForUpdates(bool downloadIfAvailable, bool allowDowngrade = false, Action<string> progress = null)
        {
            if (!string.IsNullOrEmpty(cfg.ConfigError)) throw new LauncherException("config-error", cfg.ConfigError);
            if (string.IsNullOrEmpty(cfg.UpdateManifestUrl)) throw new LauncherException("update-source-missing", "Izvorna adresa ažuriranja (UpdateManifestUrl) nije podešena u launcher konfiguraciji.");
            Uri manifestUri;
            if (!Uri.TryCreate(cfg.UpdateManifestUrl, UriKind.Absolute, out manifestUri) || (manifestUri.Scheme != Uri.UriSchemeHttp && manifestUri.Scheme != Uri.UriSchemeHttps))
                throw new LauncherException("config-error", "UpdateManifestUrl nije ispravna http/https adresa.");
            var installed = AppVersionInfo.ReadFromFile(appRoot);
            string installedVersion = installed.Found ? installed.Version : "0.0.0";
            if (!installed.Found) log.Warn("Instalirana verzija nije pročitana iz version.json (" + installed.Error + "); tretira se kao 0.0.0.");
            var result = new UpdateCheckResult { Installed = installed, Message = "" };
            try
            {
                if (progress != null) progress("Provera ažuriranja...");
                int timeout = cfg.HttpTimeoutSeconds * 1000;
                byte[] manifestBytes = HttpUtil.GetBytes(cfg.UpdateManifestUrl, timeout, 256 * 1024);
                byte[] sigBytes = HttpUtil.GetBytes(cfg.UpdateManifestUrl + ".sig", timeout, 32 * 1024);
                string sigBase64;
                try { sigBase64 = Encoding.ASCII.GetString(sigBytes).Trim(); }
                catch { sigBase64 = ""; }
                string pub = LoadPublicKey();
                if (!CryptoVerifier.VerifyManifestSignature(manifestBytes, sigBase64, pub))
                    throw new LauncherException("signature-invalid", "Potpis manifesta ažuriranja nije ispravan (nepouzdan ili izmenjen manifest).");
                var manifest = ManifestValidator.ParseAndValidate(manifestBytes);
                result.Manifest = manifest;
                int cmp = SemVer.Compare(manifest.Version, installedVersion);
                result.UpdateAvailable = cmp > 0;
                result.UpToDate = cmp == 0;
                result.Older = cmp < 0;
                result.CanInstall = cmp > 0 || (allowDowngrade && cmp != 0);
                if (cmp > 0) result.Message = "Dostupna je nova verzija " + manifest.Version + " (instalirana " + installedVersion + ").";
                else if (cmp == 0) result.Message = "Aplikacija je ažurna (verzija " + manifest.Version + ").";
                else result.Message = allowDowngrade ? "Manifest nudi stariju verziju " + manifest.Version + " (eksplicitno dozvoljen rollback)." : "Manifest nudi stariju verziju " + manifest.Version + " od instalirane " + installedVersion + "; starije verzije nisu dozvoljene.";
                if (result.CanInstall && downloadIfAvailable)
                {
                    result.Staged = StageUpdate(manifest, sigBase64, progress);
                    result.Message = result.Staged != null ? "Verzija " + manifest.Version + " je preuzeta i verifikovana." : result.Message;
                }
                WriteLastCheck(new Dictionary<string, object> {
                    { "checkedAtUtc", NowIso() }, { "manifestVersion", manifest.Version }, { "installedVersion", installedVersion },
                    { "updateAvailable", result.UpdateAvailable }, { "older", result.Older }, { "ok", true }, { "code", "" }
                });
                log.Info("Update check: installed=" + installedVersion + ", manifest=" + manifest.Version + ", available=" + result.UpdateAvailable + ", older=" + result.Older);
                return result;
            }
            catch (LauncherException e)
            {
                WriteLastCheck(new Dictionary<string, object> {
                    { "checkedAtUtc", NowIso() }, { "installedVersion", installedVersion }, { "ok", false }, { "code", e.Code }, { "message", e.Message }
                });
                log.Warn("Update check failed [" + e.Code + "]: " + e.Message);
                throw;
            }
        }

        void WriteLastCheck(Dictionary<string, object> o)
        {
            try { FileUtil.WriteAllTextAtomic(lastCheckPath, MiniJson.Stringify(o)); } catch { }
        }

        void EnsureFreeSpace(string forPath, long requiredBytes, string purpose)
        {
            try
            {
                string root = Path.GetPathRoot(Path.GetFullPath(forPath));
                var drive = new DriveInfo(root);
                long free = drive.AvailableFreeSpace;
                if (free < requiredBytes)
                {
                    long needMb = (requiredBytes + 1048575) / 1048576;
                    long freeMb = free / 1048576;
                    throw new LauncherException("insufficient-space", "Nema dovoljno prostora na disku za " + purpose + " (potrebno ~" + needMb + " MB, slobodno " + freeMb + " MB).");
                }
            }
            catch (LauncherException) { throw; }
            catch (Exception e) { log.Warn("Provera slobodnog prostora nije uspela: " + e.Message); }
        }

        public StagedUpdate StageUpdate(UpdateManifest manifest, string sigBase64, Action<string> progress = null)
        {
            if (manifest.PackageSize <= 0 || manifest.PackageSize > cfg.MaxPackageBytes)
                throw new LauncherException("manifest-invalid", "Paket je veći od dozvoljenog maksimuma (deklarisano " + manifest.PackageSize + " B, maximum " + cfg.MaxPackageBytes + " B).");
            long need = cfg.MinFreeSpaceReserveBytes + manifest.PackageSize * 3L;
            EnsureFreeSpace(stateDir, need, "preuzimanje i pripremu paketa");
            string stageDir = Path.Combine(stagingRoot, SafeVersion(manifest.Version));
            try
            {
                if (Directory.Exists(stageDir)) Directory.Delete(stageDir, true);
                Directory.CreateDirectory(stageDir);
                string packagePath = Path.Combine(stageDir, manifest.PackageFilename);
                if (progress != null) progress("Preuzimanje paketa " + manifest.Version + "...");
                long lastReported = 0;
                HttpUtil.DownloadToFileWithSha256(manifest.PackageUrl, packagePath, manifest.PackageSize, cfg.MaxPackageBytes, manifest.PackageSha256, cfg.HttpTimeoutSeconds * 1000,
                    delegate(long done, long total) {
                        if (progress != null && (done == total || done - Interlocked.Read(ref lastReported) > 512 * 1024))
                        {
                            Interlocked.Exchange(ref lastReported, done * 2);
                            progress("Preuzimanje... " + (total > 0 ? (done * 100 / total) + "%" : done + " B"));
                        }
                    });
                string actualSha = FileUtil.Sha256File(packagePath);
                if (!string.Equals(actualSha, manifest.PackageSha256, StringComparison.OrdinalIgnoreCase))
                    throw new LauncherException("sha256-mismatch", "SHA-256 paketa se ne poklapa sa manifestom.");
                File.WriteAllBytes(Path.Combine(stageDir, "manifest.json"), manifest.RawBytes);
                File.WriteAllText(Path.Combine(stageDir, "manifest.json.sig"), sigBase64 ?? "", Encoding.ASCII);
                string filesDir = Path.Combine(stageDir, "files");
                if (progress != null) progress("Provera i raspakivanje paketa...");
                ValidateAndExtractZip(packagePath, filesDir, manifest);
                log.Info("Staged update " + manifest.Version + " in " + stageDir + " (sha256 " + actualSha + ")");
                return new StagedUpdate { Manifest = manifest, StageDir = stageDir, PackagePath = packagePath, FilesDir = filesDir, SignatureBase64 = sigBase64 };
            }
            catch (Exception e)
            {
                try { if (Directory.Exists(stageDir)) Directory.Delete(stageDir, true); } catch { }
                if (e is LauncherException) { log.Warn("Stage update failed [" + ((LauncherException)e).Code + "]: " + e.Message); throw; }
                log.Warn("Stage update failed: " + e.Message);
                throw new LauncherException("stage-failed", "Priprema ažuriranja nije uspela: " + e.Message);
            }
        }

        void ValidateAndExtractZip(string packagePath, string filesDir, UpdateManifest manifest)
        {
            if (Directory.Exists(filesDir)) Directory.Delete(filesDir, true);
            Directory.CreateDirectory(filesDir);
            string filesRoot = Path.GetFullPath(filesDir);
            string filesPrefix = filesRoot.EndsWith(Path.DirectorySeparatorChar.ToString()) ? filesRoot : filesRoot + Path.DirectorySeparatorChar;
            int entries = 0; long totalUncompressed = 0;
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            try
            {
                using (var fs = new FileStream(packagePath, FileMode.Open, FileAccess.Read, FileShare.Read))
                using (var zip = new ZipArchive(fs, ZipArchiveMode.Read))
                {
                    foreach (ZipArchiveEntry entry in zip.Entries)
                    {
                        entries++;
                        if (entries > 5000) throw new LauncherException("archive-invalid", "Arhiva sadrži previše fajlova.");
                        string name = (entry.FullName ?? "").Replace('\\', '/');
                        if (name.Length == 0) continue;
                        bool isDir = name.EndsWith("/");
                        string clean = name.TrimEnd('/');
                        if (clean.Length == 0) continue;
                        if (clean.StartsWith("/") || clean.IndexOf(':') >= 0 || clean.IndexOf('\0') >= 0 || clean.Length > 240)
                            throw new LauncherException("archive-invalid", "Neispravna putanja u arhivi: " + name);
                        string[] segs = clean.Split('/');
                        foreach (string seg in segs)
                        {
                            if (seg.Length == 0 || seg == "." || seg == ".." || seg.StartsWith("."))
                                throw new LauncherException("archive-invalid", "Nedozvoljena putanja u arhivi: " + name);
                        }
                        string low = clean.ToLowerInvariant();
                        if (low.StartsWith("tests/") || low.StartsWith("launcher/") || low.StartsWith("launcher-state/") || low.StartsWith("__macosx/") || low.StartsWith("dist/"))
                            throw new LauncherException("archive-invalid", "Neočekivana putanja u arhivi: " + name);
                        if (!seen.Add(clean)) throw new LauncherException("archive-invalid", "Duplicirana putanja u arhivi: " + name);
                        if (isDir) { Directory.CreateDirectory(Path.Combine(filesRoot, clean.Replace('/', Path.DirectorySeparatorChar))); continue; }
                        string ext = Path.GetExtension(clean);
                        if (string.IsNullOrEmpty(ext) || !AllowedExtensions.Contains(ext))
                            throw new LauncherException("archive-invalid", "Nedozvoljen tip fajla u paketu: " + name);
                        if (entry.Length < 0 || entry.Length > 120L * 1024 * 1024)
                            throw new LauncherException("archive-invalid", "Fajl u arhivi je prevelik: " + name);
                        totalUncompressed += entry.Length;
                        if (totalUncompressed > 500L * 1024 * 1024)
                            throw new LauncherException("archive-invalid", "Raspakovani sadržaj arhive je prevelik.");
                        string target = Path.GetFullPath(Path.Combine(filesRoot, clean.Replace('/', Path.DirectorySeparatorChar)));
                        if (!target.StartsWith(filesPrefix, StringComparison.OrdinalIgnoreCase))
                            throw new LauncherException("archive-invalid", "Putanja u arhivi izlazi van dozvoljenog foldera: " + name);
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        using (var input = entry.Open())
                        using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                        {
                            byte[] buf = new byte[65536]; long written = 0; int n;
                            while ((n = input.Read(buf, 0, buf.Length)) > 0)
                            {
                                written += n;
                                if (written > entry.Length) throw new LauncherException("archive-invalid", "Neočekivani sadržaj u arhivi: " + name);
                                output.Write(buf, 0, n);
                            }
                            if (written != entry.Length) throw new LauncherException("archive-invalid", "Nepotpun fajl u arhivi: " + name);
                        }
                    }
                }
            }
            catch (LauncherException) { throw; }
            catch (Exception e) { throw new LauncherException("archive-invalid", "Arhiva paketa je neispravna ili oštećena: " + e.Message); }
            VerifyInstalledFiles(filesRoot, manifest.Version, true);
        }

        void VerifyInstalledFiles(string root, string expectedVersion, bool checkManifestMatch)
        {
            foreach (string rel in RequiredFiles)
            {
                string p = Path.Combine(root, rel.Replace('/', Path.DirectorySeparatorChar));
                if (!File.Exists(p) || new FileInfo(p).Length == 0)
                    throw new LauncherException("verify-failed", "Kritični fajl nedostaje ili je prazan: " + rel);
            }
            var vi = AppVersionInfo.ReadFromFile(root);
            if (!vi.Found) throw new LauncherException("verify-failed", "version.json u paketu nije ispravan: " + vi.Error);
            if (!string.Equals(vi.Version, expectedVersion, StringComparison.Ordinal))
                throw new LauncherException("verify-failed", "Verzija u version.json (" + vi.Version + ") se ne poklapa sa manifestom (" + expectedVersion + ").");
            string index = File.ReadAllText(Path.Combine(root, "index.html"), Encoding.UTF8);
            var matches = Regex.Matches(index, "(?:src|href)\\s*=\\s*[\"']([^\"']+)[\"']", RegexOptions.IgnoreCase);
            foreach (Match m in matches)
            {
                string r = m.Groups[1].Value.Trim();
                if (r.Length == 0 || r.StartsWith("#") || r.StartsWith("data:") || r.StartsWith("javascript:") || r.StartsWith("mailto:")) continue;
                if (r.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || r.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || r.StartsWith("//")) continue;
                int cut = r.IndexOfAny(new[] { '?', '#' }); if (cut >= 0) r = r.Substring(0, cut);
                if (r.StartsWith("/")) r = r.TrimStart('/');
                string target = Path.GetFullPath(Path.Combine(root, r.Replace('/', Path.DirectorySeparatorChar)));
                string rootPrefix = root.EndsWith(Path.DirectorySeparatorChar.ToString()) ? root : root + Path.DirectorySeparatorChar;
                if (!target.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase) && !target.Equals(root, StringComparison.OrdinalIgnoreCase))
                    throw new LauncherException("verify-failed", "index.html referencira putanju van aplikacije: " + r);
                if (!File.Exists(target)) throw new LauncherException("verify-failed", "index.html referencira fajl koji ne postoji u paketu: " + r);
            }
            if (checkManifestMatch && !vi.Found) throw new LauncherException("verify-failed", "Verzija u paketu nije pročitana.");
        }

        public bool IsPortFree(int port)
        {
            try
            {
                var l = new TcpListener(IPAddress.Loopback, port);
                try { l.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ExclusiveAddressUse, true); } catch { }
                l.Start();
                l.Stop();
                return true;
            }
            catch { return false; }
        }

        string CreateInitialBackup(string fromVersion, string kind)
        {
            string backupId = Stamp() + "-v" + SafeVersion(fromVersion) + "-" + Guid.NewGuid().ToString("N").Substring(0, 6);
            string backupDir = Path.Combine(backupsRoot, backupId);
            string tmp = backupDir + ".tmp";
            try
            {
                if (Directory.Exists(tmp)) Directory.Delete(tmp, true);
                Directory.CreateDirectory(tmp);
                FileUtil.CopyDirectory(appRoot, Path.Combine(tmp, "files"));
                var meta = new Dictionary<string, object> {
                    { "kind", kind ?? "pre-update" }, { "version", fromVersion }, { "createdAtUtc", NowIso() },
                    { "sourceAppRoot", appRoot }, { "backupId", backupId }
                };
                File.WriteAllText(Path.Combine(tmp, "backup-meta.json"), MiniJson.Stringify(meta), LauncherInfo.Utf8NoBom);
                if (Directory.Exists(backupDir)) Directory.Delete(backupDir, true);
                Directory.Move(tmp, backupDir);
                log.Info("Backup created: " + backupDir + " (version " + fromVersion + ")");
                return backupDir;
            }
            catch (Exception e)
            {
                FileUtil.SafeDeleteDirectory(tmp);
                throw new LauncherException("backup-failed", "Nije napravljena rezervna kopija trenutne verzije: " + e.Message);
            }
        }

        void PruneBackups(int keep)
        {
            try
            {
                if (!Directory.Exists(backupsRoot)) return;
                var dirs = Directory.GetDirectories(backupsRoot).Where(d => File.Exists(Path.Combine(d, "backup-meta.json")))
                    .Select(d => new { Path = d, Time = File.GetLastWriteTimeUtc(Path.Combine(d, "backup-meta.json")) })
                    .OrderByDescending(x => x.Time).ToList();
                for (int i = keep; i < dirs.Count; i++) FileUtil.SafeDeleteDirectory(dirs[i].Path);
            }
            catch (Exception e) { log.Warn("Prune backups failed: " + e.Message); }
        }

        void WriteProgress(InstallState st)
        {
            var o = new Dictionary<string, object> {
                { "phase", st.Phase }, { "fromVersion", st.FromVersion }, { "toVersion", st.ToVersion },
                { "appRoot", st.AppRoot }, { "backupDir", st.BackupDir }, { "oldDir", st.OldDir }, { "newDir", st.NewDir }, { "startedAt", st.StartedAt }
            };
            FileUtil.WriteAllTextAtomic(progressPath, MiniJson.Stringify(o));
        }

        InstallState ReadProgress()
        {
            if (!File.Exists(progressPath)) return null;
            try
            {
                var o = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(progressPath, Encoding.UTF8)));
                if (o == null) return null;
                var st = new InstallState {
                    Phase = MiniJson.GetString(o, "phase", ""), FromVersion = MiniJson.GetString(o, "fromVersion", ""),
                    ToVersion = MiniJson.GetString(o, "toVersion", ""), AppRoot = MiniJson.GetString(o, "appRoot", ""),
                    BackupDir = MiniJson.GetString(o, "backupDir", ""), OldDir = MiniJson.GetString(o, "oldDir", ""),
                    NewDir = MiniJson.GetString(o, "newDir", ""), StartedAt = MiniJson.GetString(o, "startedAt", "")
                };
                return st;
            }
            catch (Exception e) { log.Error("Neispravan install-progress.json: " + e.Message); return null; }
        }

        void DeleteProgress() { try { if (File.Exists(progressPath)) File.Delete(progressPath); } catch { } }

        void WriteLastInstall(Dictionary<string, object> o)
        {
            try { FileUtil.WriteAllTextAtomic(lastInstallPath, MiniJson.Stringify(o)); } catch { }
        }

        bool IsNewVersionReady(string root, string version)
        {
            try
            {
                var vi = AppVersionInfo.ReadFromFile(root);
                if (!vi.Found || !string.Equals(vi.Version, version, StringComparison.Ordinal)) return false;
                VerifyInstalledFiles(root, version, false);
                return true;
            }
            catch { return false; }
        }

        void RestoreBackupCopy(string backupDir, string targetAppRoot)
        {
            string files = Path.Combine(backupDir, "files");
            if (!Directory.Exists(files)) throw new LauncherException("rollback-failed", "Backup folder ne sadrži kopiju fajlova.");
            string parent = Path.GetDirectoryName(targetAppRoot);
            string restoreNew = Path.Combine(parent, ".ekspertiza-restore-" + Guid.NewGuid().ToString("N"));
            string failedDir = Path.Combine(parent, ".ekspertiza-failed-" + Guid.NewGuid().ToString("N"));
            FileUtil.CopyDirectory(files, restoreNew);
            if (Directory.Exists(targetAppRoot)) Directory.Move(targetAppRoot, failedDir);
            try { Directory.Move(restoreNew, targetAppRoot); }
            catch
            {
                try { if (!Directory.Exists(targetAppRoot) && Directory.Exists(failedDir)) Directory.Move(failedDir, targetAppRoot); } catch { }
                FileUtil.SafeDeleteDirectory(restoreNew);
                throw;
            }
            FileUtil.SafeDeleteDirectory(failedDir);
        }

        void RollbackState(InstallState st)
        {
            log.Warn("Rolling back installation from phase " + st.Phase + " (oldDir=" + st.OldDir + ", backupDir=" + st.BackupDir + ")");
            bool restored = false;
            try
            {
                if (!string.IsNullOrEmpty(st.OldDir) && Directory.Exists(st.OldDir))
                {
                    if (Directory.Exists(appRoot))
                    {
                        string failed = Path.Combine(Path.GetDirectoryName(appRoot), ".ekspertiza-failed-" + Guid.NewGuid().ToString("N"));
                        try { Directory.Move(appRoot, failed); } catch { FileUtil.SafeDeleteDirectory(appRoot); }
                        Directory.Move(st.OldDir, appRoot);
                        FileUtil.SafeDeleteDirectory(failed);
                    }
                    else Directory.Move(st.OldDir, appRoot);
                    restored = Directory.Exists(appRoot) && File.Exists(Path.Combine(appRoot, "index.html"));
                }
            }
            catch (Exception e) { log.Error("Rollback oldDir failed: " + e.Message); }
            if (!restored && !string.IsNullOrEmpty(st.BackupDir) && Directory.Exists(st.BackupDir))
            {
                try { RestoreBackupCopy(st.BackupDir, appRoot); restored = Directory.Exists(appRoot) && File.Exists(Path.Combine(appRoot, "index.html")); }
                catch (Exception e) { log.Error("Rollback from backup failed: " + e.Message); }
            }
            if (!string.IsNullOrEmpty(st.NewDir)) FileUtil.SafeDeleteDirectory(st.NewDir);
            if (!restored) log.Error("CRITICAL: rollback nije uspeo; backup je u " + st.BackupDir);
            else log.Info("Rollback completed; restored application in " + appRoot);
        }

        public bool RecoverInterruptedInstall()
        {
            bool changed = false;
            InstallState st = ReadProgress();
            if (st != null)
            {
                changed = true;
                log.Warn("Pronađena prekinuta instalacija (phase=" + st.Phase + ", to=" + st.ToVersion + "); pokrećem oporavak.");
                if (string.Equals(st.Phase, "staged", StringComparison.OrdinalIgnoreCase))
                {
                    if (!string.IsNullOrEmpty(st.NewDir)) FileUtil.SafeDeleteDirectory(st.NewDir);
                    log.Info("Prekinuta instalacija je bila pre zamene fajlova; aplikacija je netaknuta.");
                }
                else if ((string.Equals(st.Phase, "new-moved", StringComparison.OrdinalIgnoreCase) || string.Equals(st.Phase, "verified", StringComparison.OrdinalIgnoreCase))
                    && IsNewVersionReady(appRoot, st.ToVersion))
                {
                    if (!string.IsNullOrEmpty(st.OldDir)) FileUtil.SafeDeleteDirectory(st.OldDir);
                    if (!string.IsNullOrEmpty(st.NewDir)) FileUtil.SafeDeleteDirectory(st.NewDir);
                    WriteLastInstall(new Dictionary<string, object> { { "result", "recovered-completed" }, { "fromVersion", st.FromVersion }, { "toVersion", st.ToVersion }, { "completedAtUtc", NowIso() } });
                    log.Info("Prekinuta instalacija je dovršena: verzija " + st.ToVersion + " je ispravna i aktivna.");
                }
                else
                {
                    RollbackState(st);
                    WriteLastInstall(new Dictionary<string, object> { { "result", "recovered-rollback" }, { "fromVersion", st.FromVersion }, { "toVersion", st.ToVersion }, { "completedAtUtc", NowIso() } });
                    log.Info("Prekinuta instalacija je vraćena na prethodnu verziju " + st.FromVersion + ".");
                }
                DeleteProgress();
            }
            // Last-resort: app root missing, but a sibling old dir exists (crash before progress write).
            if (!File.Exists(Path.Combine(appRoot, "index.html")))
            {
                try
                {
                    string parent = Path.GetDirectoryName(appRoot);
                    var olds = Directory.GetDirectories(parent, ".ekspertiza-old-*").OrderByDescending(d => Directory.GetLastWriteTimeUtc(d)).ToList();
                    foreach (string old in olds)
                    {
                        if (File.Exists(Path.Combine(old, "index.html")))
                        {
                            log.Warn("App root nedostaje; vraćam najnoviji sačuvani stari folder: " + old);
                            if (Directory.Exists(appRoot)) FileUtil.SafeDeleteDirectory(appRoot);
                            Directory.Move(old, appRoot);
                            changed = true;
                            break;
                        }
                    }
                }
                catch (Exception e) { log.Error("Last-resort recovery failed: " + e.Message); }
            }
            return changed;
        }

        public InstallOutcome InstallLatest(bool allowDowngrade, Action<string> progress, Func<bool> healthCheck, string simulateFailure = null, string simulateCrash = null)
        {
            RecoverInterruptedInstall();
            var check = CheckForUpdates(true, allowDowngrade, progress);
            if (check.Older && !allowDowngrade) throw new LauncherException("downgrade-blocked", "Instalacija starije verzije nije dozvoljena bez eksplicitnog odobrenja.");
            if (!check.CanInstall)
            {
                if (check.UpToDate) throw new LauncherException("no-update", "Aplikacija je već ažurna (verzija " + check.Manifest.Version + ").");
                throw new LauncherException("no-update", check.Message);
            }
            return InstallStaged(check.Staged, allowDowngrade, progress, healthCheck, simulateFailure, simulateCrash);
        }

        public InstallOutcome InstallStaged(StagedUpdate staged, bool allowDowngrade, Action<string> progress, Func<bool> healthCheck, string simulateFailure = null, string simulateCrash = null)
        {
            if (staged == null || staged.Manifest == null || string.IsNullOrEmpty(staged.FilesDir) || !Directory.Exists(staged.FilesDir) || !File.Exists(staged.PackagePath))
                throw new LauncherException("stage-missing", "Pripremljeni paket ažuriranja nije pronađen.");
            RecoverInterruptedInstall();
            EnsureSafeAppRootForUpdate();
            var manifest = staged.Manifest;
            // Re-verify authenticity and staged bytes immediately before touching application files.
            string pub = LoadPublicKey();
            if (!CryptoVerifier.VerifyManifestSignature(manifest.RawBytes, staged.SignatureBase64, pub))
                throw new LauncherException("signature-invalid", "Potpis manifesta nije ispravan pre instalacije.");
            string actualSha = FileUtil.Sha256File(staged.PackagePath);
            if (!string.Equals(actualSha, manifest.PackageSha256, StringComparison.OrdinalIgnoreCase))
                throw new LauncherException("sha256-mismatch", "Pripremljeni paket više ne odgovara SHA-256 iz manifesta.");
            VerifyInstalledFiles(staged.FilesDir, manifest.Version, true);
            var installed = AppVersionInfo.ReadFromFile(appRoot);
            string fromVersion = installed.Found ? installed.Version : "0.0.0";
            int cmp = installed.Found ? SemVer.Compare(manifest.Version, installed.Version) : 1;
            if (installed.Found && cmp == 0) throw new LauncherException("already-installed", "Verzija " + manifest.Version + " je već instalirana.");
            if (installed.Found && cmp < 0 && !allowDowngrade) throw new LauncherException("downgrade-blocked", "Instalacija starije verzije (" + manifest.Version + " < " + installed.Version + ") nije dozvoljena.");
            if (!IsPortFree(cfg.Port))
                throw new LauncherException("port-in-use", "Aplikacija je pokrenuta na portu " + cfg.Port + ". Zatvorite prozor/kartice aplikacije pre instalacije ažuriranja.");

            long appSize = FileUtil.DirectorySize(appRoot);
            EnsureFreeSpace(appRoot, appSize * 2L + cfg.MinFreeSpaceReserveBytes, "backup i zamenu aplikacije");
            EnsureFreeSpace(stateDir, appSize + cfg.MinFreeSpaceReserveBytes, "backup aplikacije");

            if (progress != null) progress("Pravljenje rezervne kopije trenutne verzije...");
            DateTime started = DateTime.UtcNow;
            string parent = Path.GetDirectoryName(appRoot);
            string stamp = Stamp();
            string oldDir = Path.Combine(parent, ".ekspertiza-old-" + stamp + "-" + Guid.NewGuid().ToString("N").Substring(0, 6));
            string newDir = Path.Combine(parent, ".ekspertiza-new-" + stamp + "-" + Guid.NewGuid().ToString("N").Substring(0, 6));
            var st = new InstallState { FromVersion = fromVersion, ToVersion = manifest.Version, AppRoot = appRoot, OldDir = oldDir, NewDir = newDir, StartedAt = started.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture) };
            bool swapped = false;
            try
            {
                st.BackupDir = CreateInitialBackup(fromVersion, "pre-update");
                st.Phase = "backup-created";
                WriteProgress(st);
                if (progress != null) progress("Priprema nove verzije...");
                FileUtil.CopyDirectory(staged.FilesDir, newDir);
                VerifyInstalledFiles(newDir, manifest.Version, true);
                st.Phase = "staged"; WriteProgress(st);
                if (simulateCrash == "staged") { log.Warn("TEST simulate crash at staged"); Environment.Exit(99); }
                if (simulateFailure == "after-backup") throw new LauncherException("install-failed", "Simulirana greška instalacije posle backup-a.");

                Directory.Move(appRoot, oldDir);
                swapped = true;
                st.Phase = "old-moved"; WriteProgress(st);
                if (simulateCrash == "old-moved") { log.Warn("TEST simulate crash at old-moved"); Environment.Exit(99); }
                if (simulateFailure == "after-old-move") throw new LauncherException("install-failed", "Simulirana greška instalacije posle premeštanja stare verzije.");

                Directory.Move(newDir, appRoot);
                st.Phase = "new-moved"; WriteProgress(st);
                if (simulateCrash == "new-moved") { log.Warn("TEST simulate crash at new-moved"); Environment.Exit(99); }
                if (simulateFailure == "after-swap") throw new LauncherException("install-failed", "Simulirana greška instalacije posle zamene fajlova.");

                VerifyInstalledFiles(appRoot, manifest.Version, true);
                st.Phase = "verified"; WriteProgress(st);
                if (simulateCrash == "verified") { log.Warn("TEST simulate crash at verified"); Environment.Exit(99); }
                if (simulateFailure == "after-verify") throw new LauncherException("install-failed", "Simulirana greška instalacije posle provere fajlova.");

                if (healthCheck != null)
                {
                    if (progress != null) progress("Provera pokretanja nove verzije...");
                    bool ok = false;
                    try { ok = healthCheck(); } catch (Exception e) { log.Warn("Health check exception: " + e.Message); ok = false; }
                    if (!ok) throw new LauncherException("startup-verify-failed", "Nova verzija nije prošla proveru pokretanja (HTTP provera).");
                }

                // Success: remove old files, keep backup for manual rollback, cleanup staging.
                FileUtil.SafeDeleteDirectory(oldDir);
                FileUtil.SafeDeleteDirectory(newDir);
                WriteLastInstall(new Dictionary<string, object> {
                    { "result", "installed" }, { "fromVersion", fromVersion }, { "toVersion", manifest.Version }, { "backupDir", st.BackupDir }, { "completedAtUtc", NowIso() }
                });
                DeleteProgress();
                PruneBackups(3);
                if (!string.IsNullOrEmpty(staged.StageDir)) FileUtil.SafeDeleteDirectory(staged.StageDir);
                log.Info("Update installed successfully: " + fromVersion + " -> " + manifest.Version + " (backup " + st.BackupDir + ")");
                return new InstallOutcome { FromVersion = fromVersion, ToVersion = manifest.Version, BackupDir = st.BackupDir, Staged = staged, Installed = true };
            }
            catch (Exception e)
            {
                bool rollbackNeeded = swapped || Directory.Exists(oldDir) || !File.Exists(Path.Combine(appRoot, "index.html"));
                if (rollbackNeeded) RollbackState(st);
                else
                {
                    FileUtil.SafeDeleteDirectory(newDir);
                    if (!string.IsNullOrEmpty(st.BackupDir) && Directory.Exists(st.BackupDir)) FileUtil.SafeDeleteDirectory(st.BackupDir);
                    if (!string.IsNullOrEmpty(st.NewDir)) FileUtil.SafeDeleteDirectory(st.NewDir);
                    if (!string.IsNullOrEmpty(st.OldDir)) FileUtil.SafeDeleteDirectory(st.OldDir);
                }
                FileUtil.SafeDeleteDirectory(newDir);
                DeleteProgress();
                WriteLastInstall(new Dictionary<string, object> {
                    { "result", "failed-rollback" }, { "fromVersion", fromVersion }, { "toVersion", manifest.Version }, { "error", e.Message }, { "completedAtUtc", NowIso() }
                });
                log.Error("Update installation failed and was rolled back: " + e.Message);
                if (e is LauncherException) throw new LauncherException(((LauncherException)e).Code, e.Message + " Prethodna verzija je vraćena.");
                throw new LauncherException("install-failed", "Instalacija nije uspela; prethodna verzija je vraćena. " + e.Message);
            }
        }

        public InstallOutcome RollbackLatest(Action<string> progress = null)
        {
            RecoverInterruptedInstall();
            EnsureSafeAppRootForUpdate();
            if (!Directory.Exists(backupsRoot)) throw new LauncherException("no-backup", "Nema sačuvanih rezervnih kopija za rollback.");
            var candidates = new List<KeyValuePair<string, Dictionary<string, object>>>();
            foreach (string d in Directory.GetDirectories(backupsRoot))
            {
                string metaPath = Path.Combine(d, "backup-meta.json");
                if (!File.Exists(metaPath) || !Directory.Exists(Path.Combine(d, "files"))) continue;
                try
                {
                    var meta = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(metaPath, Encoding.UTF8)));
                    if (meta == null) continue;
                    string src = MiniJson.GetString(meta, "sourceAppRoot", "");
                    if (!string.IsNullOrEmpty(src) && !string.Equals(Path.GetFullPath(src).TrimEnd('\\', '/'), appRoot, StringComparison.OrdinalIgnoreCase)) continue;
                    candidates.Add(new KeyValuePair<string, Dictionary<string, object>>(d, meta));
                }
                catch { }
            }
            if (candidates.Count == 0) throw new LauncherException("no-backup", "Nema rezervne kopije za ovaj folder aplikacije.");
            var pick = candidates.OrderByDescending(x => File.GetLastWriteTimeUtc(Path.Combine(x.Key, "backup-meta.json"))).First();
            string backupDir = pick.Key; var bmeta = pick.Value;
            string targetVersion = MiniJson.GetString(bmeta, "version", "");
            var installed = AppVersionInfo.ReadFromFile(appRoot);
            string fromVersion = installed.Found ? installed.Version : "0.0.0";
            string parent = Path.GetDirectoryName(appRoot);
            string newDir = Path.Combine(parent, ".ekspertiza-new-" + Stamp() + "-" + Guid.NewGuid().ToString("N").Substring(0, 6));
            string oldDir = Path.Combine(parent, ".ekspertiza-old-" + Stamp() + "-" + Guid.NewGuid().ToString("N").Substring(0, 6));
            if (progress != null) progress("Vraćanje prethodne verzije " + targetVersion + "...");
            try
            {
                FileUtil.CopyDirectory(Path.Combine(backupDir, "files"), newDir);
                if (!string.IsNullOrEmpty(targetVersion)) VerifyInstalledFiles(newDir, targetVersion, false);
                bool swapped = false;
                try
                {
                    Directory.Move(appRoot, oldDir); swapped = true;
                    Directory.Move(newDir, appRoot);
                    if (!string.IsNullOrEmpty(targetVersion)) VerifyInstalledFiles(appRoot, targetVersion, false);
                    FileUtil.SafeDeleteDirectory(oldDir);
                    WriteLastInstall(new Dictionary<string, object> {
                        { "result", "rolled-back" }, { "fromVersion", fromVersion }, { "toVersion", targetVersion }, { "backupDir", backupDir }, { "completedAtUtc", NowIso() }
                    });
                    log.Info("Manual rollback completed: " + fromVersion + " -> " + targetVersion + " from " + backupDir);
                    return new InstallOutcome { FromVersion = fromVersion, ToVersion = targetVersion, BackupDir = backupDir, Installed = true };
                }
                catch
                {
                    if (swapped)
                    {
                        try { if (Directory.Exists(appRoot)) FileUtil.SafeDeleteDirectory(appRoot); Directory.Move(oldDir, appRoot); } catch (Exception re) { log.Error("Manual rollback restore failed: " + re.Message); }
                    }
                    throw;
                }
            }
            catch (Exception e)
            {
                FileUtil.SafeDeleteDirectory(newDir);
                if (e is LauncherException) throw;
                throw new LauncherException("rollback-failed", "Rollback nije uspeo: " + e.Message);
            }
        }

        public bool HasBackupForApp()
        {
            try
            {
                if (!Directory.Exists(backupsRoot)) return false;
                foreach (string d in Directory.GetDirectories(backupsRoot))
                {
                    string metaPath = Path.Combine(d, "backup-meta.json");
                    if (!File.Exists(metaPath) || !Directory.Exists(Path.Combine(d, "files"))) continue;
                    var meta = MiniJson.AsObject(MiniJson.Parse(File.ReadAllText(metaPath, Encoding.UTF8)));
                    string src = MiniJson.GetString(meta, "sourceAppRoot", "");
                    if (string.IsNullOrEmpty(src) || string.Equals(Path.GetFullPath(src).TrimEnd('\\', '/'), appRoot, StringComparison.OrdinalIgnoreCase)) return true;
                }
            }
            catch { }
            return false;
        }
    }
}
