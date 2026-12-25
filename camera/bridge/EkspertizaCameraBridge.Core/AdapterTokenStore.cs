using System.Security.Cryptography;
using System.Text;

namespace EkspertizaCameraBridge;

/// <summary>Loads/creates the loopback adapter token protected with DPAPI CurrentUser and stored under the Bridge data dir.</summary>
public static class AdapterTokenStore
{
    public const string FileName = "adapter.token";

    public static string LoadOrCreate(string dataDir, string? overrideToken)
    {
        if (!string.IsNullOrWhiteSpace(overrideToken))
            return overrideToken.Trim();
        Directory.CreateDirectory(dataDir);
        string path = Path.Combine(dataDir, FileName);
        try
        {
            if (File.Exists(path))
            {
                byte[] protectedBytes = File.ReadAllBytes(path);
                byte[] plain = ProtectedData.Unprotect(protectedBytes, null, DataProtectionScope.CurrentUser);
                string existing = Encoding.UTF8.GetString(plain).Trim();
                if (existing.Length >= 32) return existing;
            }
        }
        catch
        {
            // Regenerate below; an unreadable token is never trusted.
        }

        string token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        byte[] prot = ProtectedData.Protect(Encoding.UTF8.GetBytes(token), null, DataProtectionScope.CurrentUser);
        string tmp = path + ".tmp-" + Guid.NewGuid().ToString("N");
        File.WriteAllBytes(tmp, prot);
        try { BridgeIdentity.RestrictToCurrentUser(tmp); } catch { }
        File.Move(tmp, path, true);
        return token;
    }
}
