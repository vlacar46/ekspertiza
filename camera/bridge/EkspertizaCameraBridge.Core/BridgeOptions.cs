using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace EkspertizaCameraBridge;

public sealed class BridgeOptions
{
    public const string ProductVersion = "1.1.0";

    public string DataDir { get; set; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "EkspertizaCameraBridgePoC");

    public int Port { get; set; } = 8443;
    public int MdnsPort { get; set; } = 5353;
    public int AdapterPort { get; set; } = 8444;
    public bool AdapterEnabled { get; set; } = true;
    public string? AdapterToken { get; set; }
    public int TargetLeaseSeconds { get; set; } = 15;
    public int DeliveryClaimLeaseSeconds { get; set; } = 30;
    public string Name { get; set; } = "Ekspertiza Camera Bridge";
    public bool EnableMdns { get; set; } = true;
    public bool NoConsole { get; set; }
    public bool Headless { get; set; }
    public bool MockAdapter { get; set; }
    public string? AdminToken { get; set; }
    public List<IPAddress> BindAddresses { get; } = new();
    public List<IPAddress> AdvertiseAddresses { get; } = new();

    public IPAddress PrimaryAdvertiseAddress =>
        AdvertiseAddresses.FirstOrDefault(a => !IPAddress.IsLoopback(a))
        ?? BindAddresses.FirstOrDefault(a => !IPAddress.IsLoopback(a))
        ?? AdvertiseAddresses.FirstOrDefault()
        ?? IPAddress.Loopback;

    public static BridgeOptions Parse(string[] args)
    {
        var o = new BridgeOptions();
        var explicitHosts = new List<IPAddress>();

        for (int i = 0; i < args.Length; i++)
        {
            string A() => i + 1 < args.Length ? args[++i] : throw new ArgumentException($"Missing value for {args[i]}");
            switch (args[i])
            {
                case "--data-dir": o.DataDir = Path.GetFullPath(A()); break;
                case "--port": o.Port = int.Parse(A()); break;
                case "--mdns-port": o.MdnsPort = int.Parse(A()); break;
                case "--adapter-port": o.AdapterPort = int.Parse(A()); break;
                case "--no-adapter": o.AdapterEnabled = false; break;
                case "--adapter-token": o.AdapterToken = A(); break;
                case "--target-lease-seconds": o.TargetLeaseSeconds = int.Parse(A()); break;
                case "--claim-lease-seconds": o.DeliveryClaimLeaseSeconds = int.Parse(A()); break;
                case "--host": explicitHosts.AddRange(ParseAddresses(A())); break;
                case "--name": o.Name = A(); break;
                case "--admin-token": o.AdminToken = A(); break;
                case "--no-mdns": o.EnableMdns = false; break;
                case "--no-console": o.NoConsole = true; o.Headless = true; break;
                case "--headless": o.Headless = true; break;
                case "--no-gui": o.Headless = true; break;
                case "--mock-adapter": o.MockAdapter = true; break;
                case "--no-mock-adapter": o.MockAdapter = false; break;
                default: throw new ArgumentException("Unknown argument: " + args[i]);
            }
        }

        if (o.Port is <= 0 or > 65535) throw new ArgumentException("--port must be 1..65535");
        if (o.MdnsPort is <= 0 or > 65535) throw new ArgumentException("--mdns-port must be 1..65535");
        if (o.AdapterEnabled && o.AdapterPort is <= 0 or > 65535) throw new ArgumentException("--adapter-port must be 1..65535");
        if (o.AdapterEnabled && o.AdapterPort == o.Port) throw new ArgumentException("--adapter-port must differ from --port");
        if (o.TargetLeaseSeconds is < 1 or > 3600) throw new ArgumentException("--target-lease-seconds must be 1..3600");
        if (o.DeliveryClaimLeaseSeconds is < 1 or > 3600) throw new ArgumentException("--claim-lease-seconds must be 1..3600");
        if (o.AdapterToken != null && o.AdapterToken.Trim().Length < 16)
            throw new ArgumentException("--adapter-token must contain at least 16 characters");

        Directory.CreateDirectory(o.DataDir);

        if (explicitHosts.Count > 0)
        {
            o.BindAddresses.AddRange(explicitHosts.Distinct());
            o.AdvertiseAddresses.AddRange(explicitHosts.Where(a => !IPAddress.IsLoopback(a)).Distinct());
            if (o.BindAddresses.Count == 1 && IPAddress.IsLoopback(o.BindAddresses[0]))
                o.AdvertiseAddresses.Add(o.BindAddresses[0]);
        }
        else
        {
            var privateAddresses = GetPrivateIPv4Addresses();
            o.BindAddresses.Add(IPAddress.Loopback);
            o.BindAddresses.AddRange(privateAddresses);
            o.AdvertiseAddresses.AddRange(privateAddresses);
            if (o.AdvertiseAddresses.Count == 0) o.AdvertiseAddresses.Add(IPAddress.Loopback);
        }

        return o;
    }

    public static List<IPAddress> ParseAddresses(string value)
    {
        var result = new List<IPAddress>();
        foreach (var part in value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (IPAddress.TryParse(part, out var ip)) result.Add(ip);
            else throw new ArgumentException("Invalid IP address: " + part);
        }
        return result;
    }

    public static List<IPAddress> GetPrivateIPv4Addresses()
    {
        var result = new List<IPAddress>();
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    if (IsPrivateIPv4(ua.Address)) result.Add(ua.Address);
                }
            }
        }
        catch
        {
            // Network enumeration is best-effort; loopback remains available.
        }
        return result.Distinct().ToList();
    }

    public static bool IsPrivateIPv4(IPAddress ip)
    {
        var b = ip.GetAddressBytes();
        if (b.Length != 4) return false;
        return b[0] == 10
            || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
            || (b[0] == 192 && b[1] == 168)
            || (b[0] == 169 && b[1] == 254);
    }

    public static bool IsPrivateOrLoopback(IPAddress? ip)
    {
        if (ip == null) return false;
        if (IPAddress.IsLoopback(ip)) return true;
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        return IsPrivateIPv4(ip);
    }
}
