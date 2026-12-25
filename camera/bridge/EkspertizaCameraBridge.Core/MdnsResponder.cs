using System.Buffers.Binary;
using System.Net;
using System.Net.Sockets;
using System.Text;

namespace EkspertizaCameraBridge;

/// <summary>
/// Minimal mDNS/DNS-SD responder for one service instance. It only answers direct
/// DNS questions (PTR/SRV/TXT/A/ANY); there are no dependencies on the Windows
/// DNS Client service or third-party mDNS libraries.
/// </summary>
public sealed class MdnsResponder : IDisposable
{
    private static readonly IPAddress MulticastGroup = IPAddress.Parse("224.0.0.251");
    private const int DnsTypeA = 1, DnsTypePtr = 12, DnsTypeTxt = 16, DnsTypeSrv = 33, DnsTypeAny = 255;
    private const int TtlSeconds = 120;

    private readonly Socket _socket;
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _loop;
    private readonly string _serviceType;
    private readonly string _instanceFull;
    private readonly string _targetHost;
    private readonly string _bridgeId;
    private readonly string _pin;
    private readonly int _port;
    private readonly List<IPAddress> _addresses;
    private readonly int _mdnsPort;
    private readonly Action<string> _log;
    private readonly string _displayName;

    public MdnsResponder(BridgeOptions options, BridgeIdentity identity, int apiPort, IEnumerable<IPAddress> advertiseAddresses, Action<string> log)
    {
        _log = log;
        _port = apiPort;
        _mdnsPort = options.MdnsPort;
        _bridgeId = identity.BridgeId;
        _pin = identity.ServerSpkiSha256Hex;
        _displayName = options.Name;
        _addresses = advertiseAddresses.Distinct().ToList();
        if (_addresses.Count == 0) _addresses.Add(IPAddress.Loopback);

        _serviceType = "_ekspertiza-cam._tcp.local";
        _instanceFull = "Ekspertiza-" + _bridgeId + "." + _serviceType;
        _targetHost = "ekspertiza-" + _bridgeId + ".local";

        _socket = new Socket(AddressFamily.InterNetwork, SocketType.Dgram, ProtocolType.Udp);
        _socket.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
        _socket.Bind(new IPEndPoint(IPAddress.Any, _mdnsPort));

        var joinAddresses = _addresses.Where(a => !IPAddress.IsLoopback(a)).ToList();
        if (_mdnsPort != 5353) joinAddresses.Add(IPAddress.Loopback); // allows local tests on a high port
        foreach (var ip in joinAddresses.Distinct())
        {
            try { _socket.SetSocketOption(SocketOptionLevel.IP, SocketOptionName.AddMembership, new MulticastOption(MulticastGroup, ip)); }
            catch (Exception ex) { _log($"mDNS membership on {ip} skipped: {ex.Message}"); }
        }

        _loop = Task.Run(ReceiveLoopAsync);
        SendAnnouncement();
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _socket.Close(); } catch { }
        try { _loop.Wait(1000); } catch { }
        _cts.Dispose();
    }

    private void SendAnnouncement()
    {
        try
        {
            byte[] packet = BuildResponse(0, includePtr: true);
            _socket.SendTo(packet, new IPEndPoint(MulticastGroup, _mdnsPort));
        }
        catch (Exception ex)
        {
            _log("mDNS announcement skipped: " + ex.Message);
        }
    }

    private async Task ReceiveLoopAsync()
    {
        var buffer = new byte[4096];
        while (!_cts.IsCancellationRequested)
        {
            try
            {
                EndPoint remote = new IPEndPoint(IPAddress.Any, 0);
                var result = await _socket.ReceiveFromAsync(buffer.AsMemory(), SocketFlags.None, remote, _cts.Token);
                var request = ParseQuery(buffer.AsSpan(0, result.ReceivedBytes));
                if (request == null) continue;
                if (!request.IsForService(_serviceType, _instanceFull, _targetHost)) continue;

                bool meta = request.FirstName == "_services._dns-sd._udp.local";
                bool unicast = result.RemoteEndPoint is IPEndPoint rp && (rp.Port != _mdnsPort || request.AnyQuestionHasQuBit);
                byte[] response = meta ? BuildMetaResponse(request.Id) : BuildResponse((ushort)(unicast ? request.Id : 0), includePtr: true);
                if (meta)
                {
                    // Meta-query response: PTR from _services._dns-sd._udp.local to the service type.
                }
                var destination = unicast
                    ? result.RemoteEndPoint
                    : new IPEndPoint(MulticastGroup, _mdnsPort);
                await _socket.SendToAsync(response, SocketFlags.None, destination, _cts.Token);
            }
            catch (OperationCanceledException) { break; }
            catch (ObjectDisposedException) { break; }
            catch (Exception ex)
            {
                if (!_cts.IsCancellationRequested)
                {
                    _log("mDNS receive/send error: " + ex.Message);
                    try { await Task.Delay(200, _cts.Token); } catch { break; }
                }
            }
        }
    }

    private byte[] BuildMetaResponse(ushort id)
    {
        var records = new List<byte[]> { PtrRecord("_services._dns-sd._udp.local", _serviceType) };
        return BuildPacket(id, records, authoritative: true);
    }

    private byte[] BuildResponse(ushort id, bool includePtr)
    {
        var records = new List<byte[]>();
        if (includePtr) records.Add(PtrRecord(_serviceType, _instanceFull));
        records.Add(SrvRecord(_instanceFull, _targetHost, _port));
        records.Add(TxtRecord(_instanceFull, new[]
        {
            "id=" + _bridgeId,
            "v=1",
            "fp=" + _pin,
            "name=" + AsciiSafe(_displayName),
        }));
        foreach (var ip in _addresses.Where(a => a.AddressFamily == AddressFamily.InterNetwork))
            records.Add(ARecord(_targetHost, ip));
        return BuildPacket(id, records, authoritative: true);
    }

    private static byte[] BuildPacket(ushort id, List<byte[]> answers, bool authoritative)
    {
        var packet = new List<byte>(512);
        Span<byte> header = stackalloc byte[12];
        BinaryPrimitives.WriteUInt16BigEndian(header[0..2], id);
        BinaryPrimitives.WriteUInt16BigEndian(header[2..4], (ushort)(authoritative ? 0x8400 : 0x8000));
        BinaryPrimitives.WriteUInt16BigEndian(header[4..6], 0); // QDCOUNT
        BinaryPrimitives.WriteUInt16BigEndian(header[6..8], (ushort)answers.Count); // ANCOUNT
        BinaryPrimitives.WriteUInt16BigEndian(header[8..10], 0);
        BinaryPrimitives.WriteUInt16BigEndian(header[10..12], 0);
        packet.AddRange(header.ToArray());
        foreach (var a in answers) packet.AddRange(a);
        return packet.ToArray();
    }

    private static byte[] RecordHeader(string name, int type, int klass, int ttl, byte[] rdata)
    {
        var b = new List<byte>();
        WriteName(b, name);
        AddU16(b, type);
        AddU16(b, klass);
        AddU32(b, (uint)ttl);
        AddU16(b, (ushort)rdata.Length);
        b.AddRange(rdata);
        return b.ToArray();
    }

    private static byte[] PtrRecord(string name, string target)
    {
        var rdata = new List<byte>();
        WriteName(rdata, target);
        return RecordHeader(name, DnsTypePtr, 1, TtlSeconds, rdata.ToArray());
    }

    private static byte[] SrvRecord(string name, string target, int port)
    {
        var rdata = new List<byte>();
        AddU16(rdata, 0); // priority
        AddU16(rdata, 0); // weight
        AddU16(rdata, (ushort)port);
        WriteName(rdata, target);
        return RecordHeader(name, DnsTypeSrv, 0x8001, TtlSeconds, rdata.ToArray());
    }

    private static byte[] TxtRecord(string name, string[] entries)
    {
        var rdata = new List<byte>();
        foreach (var e in entries)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(e);
            if (bytes.Length > 255) continue;
            rdata.Add((byte)bytes.Length);
            rdata.AddRange(bytes);
        }
        if (rdata.Count == 0) rdata.Add(0);
        return RecordHeader(name, DnsTypeTxt, 0x8001, TtlSeconds, rdata.ToArray());
    }

    private static byte[] ARecord(string name, IPAddress ip)
        => RecordHeader(name, DnsTypeA, 0x8001, TtlSeconds, ip.GetAddressBytes());

    private sealed class ParsedQuery
    {
        public ushort Id;
        public string FirstName = "";
        public bool AnyQuestionHasQuBit;
        public List<(string Name, int Type)> Questions = new();

        public bool IsForService(string serviceType, string instanceFull, string targetHost)
        {
            foreach (var q in Questions)
            {
                string n = q.Name;
                if (n.Equals(serviceType, StringComparison.OrdinalIgnoreCase)
                    || n.Equals(instanceFull, StringComparison.OrdinalIgnoreCase)
                    || n.Equals(targetHost, StringComparison.OrdinalIgnoreCase)
                    || n.Equals("_services._dns-sd._udp.local", StringComparison.OrdinalIgnoreCase))
                    return true;
            }
            return false;
        }
    }

    private static ParsedQuery? ParseQuery(ReadOnlySpan<byte> data)
    {
        if (data.Length < 12) return null;
        ushort flags = BinaryPrimitives.ReadUInt16BigEndian(data[2..4]);
        if ((flags & 0x8000) != 0) return null; // a response, not a query
        ushort qd = BinaryPrimitives.ReadUInt16BigEndian(data[4..6]);
        if (qd == 0) return null;
        var result = new ParsedQuery { Id = BinaryPrimitives.ReadUInt16BigEndian(data[0..2]) };
        int pos = 12;
        for (int i = 0; i < qd; i++)
        {
            string? name = ReadName(data, ref pos, 0);
            if (name == null || pos + 4 > data.Length) return null;
            int type = BinaryPrimitives.ReadUInt16BigEndian(data[pos..(pos + 2)]);
            int klass = BinaryPrimitives.ReadUInt16BigEndian(data[(pos + 2)..(pos + 4)]);
            pos += 4;
            if (i == 0) result.FirstName = name;
            if ((klass & 0x8000) != 0) result.AnyQuestionHasQuBit = true;
            result.Questions.Add((name, type));
        }
        return result;
    }

    private static string? ReadName(ReadOnlySpan<byte> data, ref int pos, int depth)
    {
        if (depth > 10) return null;
        var labels = new List<string>();
        int p = pos;
        bool jumped = false;
        int safety = 0;
        while (p < data.Length && safety++ < 256)
        {
            int len = data[p];
            if (len == 0)
            {
                p++;
                if (!jumped) pos = p;
                return string.Join('.', labels);
            }
            if ((len & 0xC0) == 0xC0)
            {
                if (p + 1 >= data.Length) return null;
                int ptr = ((len & 0x3F) << 8) | data[p + 1];
                if (!jumped) pos = p + 2;
                jumped = true;
                p = ptr;
                if (p >= data.Length) return null;
                depth++;
                continue;
            }
            if ((len & 0xC0) != 0 || p + 1 + len > data.Length) return null;
            labels.Add(Encoding.UTF8.GetString(data.Slice(p + 1, len)));
            p += 1 + len;
        }
        return null;
    }

    private static void WriteName(List<byte> b, string name)
    {
        foreach (var label in name.Split('.', StringSplitOptions.RemoveEmptyEntries))
        {
            byte[] bytes = Encoding.UTF8.GetBytes(label);
            if (bytes.Length > 63) throw new ArgumentException("DNS label too long");
            b.Add((byte)bytes.Length);
            b.AddRange(bytes);
        }
        b.Add(0);
    }

    private static void AddU16(List<byte> b, int v)
    {
        b.Add((byte)(v >> 8));
        b.Add((byte)v);
    }

    private static void AddU32(List<byte> b, uint v)
    {
        b.Add((byte)(v >> 24));
        b.Add((byte)(v >> 16));
        b.Add((byte)(v >> 8));
        b.Add((byte)v);
    }

    private static string AsciiSafe(string s) => new(s.Select(c => c is >= ' ' and <= '~' ? c : '?').ToArray());
}
