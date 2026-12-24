using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;

namespace EkspertizaLauncher
{
    /// <summary>
    /// Creates the per-user Desktop shortcut on first launcher start. Uses the real Windows Desktop known folder
    /// (DesktopDirectory), so redirected OneDrive/roaming Desktops are respected. The shortcut is built under a unique
    /// temporary .lnk name and published with a non-overwriting move, so an existing shortcut is never replaced.
    /// </summary>
    internal static class DesktopShortcut
    {
        public const string ShortcutName = "Ekspertiza.lnk";
        const string TempPrefix = "Ekspertiza.tmp-";

        public static bool EnsureCreated(string exePath, string exeDir, string desktopDirOverride, Logger log)
        {
            return EnsureCreated(exePath, exeDir, desktopDirOverride, log, 0);
        }

        public static bool EnsureCreated(string exePath, string exeDir, string desktopDirOverride, Logger log, int testDelayMs)
        {
            string tempPath = null;
            try
            {
                string desktopDir;
                if (!string.IsNullOrEmpty(desktopDirOverride)) desktopDir = Path.GetFullPath(desktopDirOverride);
                else desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                if (string.IsNullOrEmpty(desktopDir))
                {
                    log.Error("Desktop shortcut creation failed: Windows Desktop folder is not available.");
                    return false;
                }

                string shortcutPath = Path.Combine(desktopDir, ShortcutName);
                if (File.Exists(shortcutPath))
                {
                    log.Info("Desktop shortcut already exists; left untouched: " + shortcutPath);
                    return true;
                }

                string canonicalIconPath = Path.Combine(exeDir, "app", "icon.ico");
                string iconPath = ResolveIconPath(exeDir, canonicalIconPath, log);

                // Unique temporary .lnk in the same Desktop folder; final publication is a non-overwriting move.
                tempPath = Path.Combine(desktopDir, TempPrefix + Guid.NewGuid().ToString("N") + ".lnk");
                SaveShortcut(tempPath, exePath, exeDir, iconPath);

                if (testDelayMs > 0) Thread.Sleep(Math.Min(testDelayMs, 10000));

                try
                {
                    File.Move(tempPath, shortcutPath);
                    tempPath = null;
                    log.Info("Desktop shortcut created: " + shortcutPath + " -> " + exePath);
                    return true;
                }
                catch (IOException)
                {
                    if (File.Exists(shortcutPath))
                    {
                        log.Info("Desktop shortcut already exists; left untouched: " + shortcutPath);
                        return true;
                    }
                    throw;
                }
                catch (UnauthorizedAccessException)
                {
                    if (File.Exists(shortcutPath))
                    {
                        log.Info("Desktop shortcut already exists; left untouched: " + shortcutPath);
                        return true;
                    }
                    throw;
                }
            }
            catch (Exception e)
            {
                log.Error("Desktop shortcut creation failed: " + e.Message);
                return false;
            }
            finally
            {
                if (!string.IsNullOrEmpty(tempPath))
                {
                    try { if (File.Exists(tempPath)) File.Delete(tempPath); } catch { }
                }
            }
        }

        internal static string ResolveIconPathForWindow(string exeDir, Logger log)
        {
            return ResolveIconPath(exeDir, Path.Combine(exeDir, "app", "icon.ico"), log);
        }

        static string ResolveIconPath(string exeDir, string canonicalIconPath, Logger log)
        {
            try
            {
                if (File.Exists(canonicalIconPath)) return canonicalIconPath;
                string projectRoot = FindProjectRoot(exeDir);
                if (!string.IsNullOrEmpty(projectRoot))
                {
                    string developmentIconPath = Path.Combine(projectRoot, "icon.ico");
                    if (File.Exists(developmentIconPath)) return developmentIconPath;
                }
            }
            catch { }
            log.Warn("Desktop shortcut icon is missing (default icon will be used): " + canonicalIconPath);
            return canonicalIconPath;
        }

        static string FindProjectRoot(string exeDir)
        {
            DirectoryInfo dir = new DirectoryInfo(exeDir);
            for (int depth = 0; depth < 4 && dir != null; depth++)
            {
                if (File.Exists(Path.Combine(dir.FullName, "index.html"))) return dir.FullName;
                dir = dir.Parent;
            }
            return null;
        }

        static void SaveShortcut(string shortcutPath, string exePath, string exeDir, string iconPath)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) throw new InvalidOperationException("WScript.Shell COM object is not available.");

            object shell = null;
            object shortcut = null;
            try
            {
                shell = Activator.CreateInstance(shellType);
                shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
                Type shortcutType = shortcut.GetType();
                shortcutType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { exePath });
                shortcutType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { exeDir });
                shortcutType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconPath + ",0" });
                shortcutType.InvokeMember("Arguments", BindingFlags.SetProperty, null, shortcut, new object[] { "" });
                shortcutType.InvokeMember("WindowStyle", BindingFlags.SetProperty, null, shortcut, new object[] { 1 });
                shortcutType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "Ekspertiza" });
                shortcutType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
            }
            finally
            {
                if (shortcut != null) { try { Marshal.FinalReleaseComObject(shortcut); } catch { } }
                if (shell != null) { try { Marshal.FinalReleaseComObject(shell); } catch { } }
            }

            if (!File.Exists(shortcutPath)) throw new IOException("Temporary shortcut file was not created: " + shortcutPath);
        }
    }
}
