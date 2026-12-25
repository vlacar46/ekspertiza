using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;

namespace EkspertizaCameraBridge;

[SupportedOSPlatform("windows")]
public sealed class BridgeIdentity
{
    public string BridgeId { get; }
    public string DisplayName { get; }
    public X509Certificate2 ServerCertificate { get; }
    public string ServerSpkiSha256Hex { get; }

    private BridgeIdentity(string bridgeId, string displayName, X509Certificate2 cert, string pin)
    {
        BridgeId = bridgeId;
        DisplayName = displayName;
        ServerCertificate = cert;
        ServerSpkiSha256Hex = pin;
    }

    public static BridgeIdentity LoadOrCreate(BridgeOptions options)
    {
        Directory.CreateDirectory(options.DataDir);
        string idPath = Path.Combine(options.DataDir, "bridge-id.txt");
        string certPath = Path.Combine(options.DataDir, "server-cert.pfx");
        string passPath = Path.Combine(options.DataDir, "server-cert.pass.dpapi");

        string bridgeId;
        if (File.Exists(idPath))
        {
            bridgeId = File.ReadAllText(idPath).Trim();
            if (bridgeId.Length < 8) throw new InvalidOperationException("bridge-id.txt is invalid");
        }
        else
        {
            bridgeId = Convert.ToHexString(RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
            File.WriteAllText(idPath, bridgeId + Environment.NewLine, new UTF8Encoding(false));
            RestrictToCurrentUser(idPath);
        }

        X509Certificate2 cert;
        string pin;
        if (File.Exists(certPath) && File.Exists(passPath))
        {
            string password = Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(passPath), null, DataProtectionScope.CurrentUser));
            cert = X509CertificateLoader.LoadPkcs12(File.ReadAllBytes(certPath), password,
                X509KeyStorageFlags.Exportable | X509KeyStorageFlags.UserKeySet);
            pin = ComputeSpkiSha256Hex(cert);
        }
        else
        {
            (cert, pin) = CreateServerCertificate(bridgeId);
            string password = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
            File.WriteAllBytes(certPath, cert.Export(X509ContentType.Pkcs12, password));
            File.WriteAllBytes(passPath, ProtectedData.Protect(Encoding.UTF8.GetBytes(password), null, DataProtectionScope.CurrentUser));
            RestrictToCurrentUser(certPath);
            RestrictToCurrentUser(passPath);
        }

        return new BridgeIdentity(bridgeId, options.Name, cert, pin);
    }

    private static (X509Certificate2 Cert, string Pin) CreateServerCertificate(string bridgeId)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        string subject = "CN=Ekspertiza Camera Bridge " + bridgeId;
        var req = new CertificateRequest(subject, key, HashAlgorithmName.SHA256);
        req.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
        req.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature, true));
        req.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(
            new OidCollection { new Oid("1.3.6.1.5.5.7.3.1") }, false));
        var san = new SubjectAlternativeNameBuilder();
        san.AddDnsName("ekspertiza-camera.local");
        san.AddDnsName("ekspertiza-camera-" + bridgeId + ".local");
        req.CertificateExtensions.Add(san.Build());

        using var selfSigned = req.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddYears(5));
        string password = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        var pfx = selfSigned.Export(X509ContentType.Pkcs12, password);
        var cert = X509CertificateLoader.LoadPkcs12(pfx, password,
            X509KeyStorageFlags.Exportable | X509KeyStorageFlags.UserKeySet);
        return (cert, ComputeSpkiSha256Hex(cert));
    }

    public static string ComputeSpkiSha256Hex(X509Certificate2 cert)
    {
        byte[] spki;
        using (var ec = cert.GetECDsaPublicKey())
        {
            if (ec != null) spki = ec.ExportSubjectPublicKeyInfo();
            else
            {
                using var rsa = cert.GetRSAPublicKey();
                if (rsa != null) spki = rsa.ExportSubjectPublicKeyInfo();
                else throw new CryptographicException("Unsupported certificate public key algorithm.");
            }
        }
        return Convert.ToHexString(SHA256.HashData(spki)).ToLowerInvariant();
    }

    internal static void RestrictToCurrentUser(string path)
    {
        try
        {
            var fi = new FileInfo(path);
            var security = fi.GetAccessControl();
            security.SetAccessRuleProtection(true, true);
            fi.SetAccessControl(security);
        }
        catch
        {
            // The file is already inside the current user's profile; folder ACL remains the fallback.
        }
    }
}
