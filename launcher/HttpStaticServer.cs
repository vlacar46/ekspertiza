using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

namespace EkspertizaLauncher
{
    /// <summary>Minimal loopback-only static HTTP server (TcpListener; no admin/URL-ACL/HttpListener needed).</summary>
    internal class HttpStaticServer
    {
        public readonly string Root;
        public readonly int RequestedPort;
        public int BoundPort { get; private set; }
        TcpListener listener;
        Thread acceptThread;
        volatile bool running;
        public ILocalHttpHandler ApiHandler;

        static readonly Dictionary<string, string> Mime = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" }, { ".htm", "text/html; charset=utf-8" },
            { ".js", "text/javascript; charset=utf-8" }, { ".mjs", "text/javascript; charset=utf-8" },
            { ".css", "text/css; charset=utf-8" }, { ".json", "application/json; charset=utf-8" },
            { ".txt", "text/plain; charset=utf-8" }, { ".md", "text/plain; charset=utf-8" },
            { ".png", "image/png" }, { ".jpg", "image/jpeg" }, { ".jpeg", "image/jpeg" },
            { ".gif", "image/gif" }, { ".svg", "image/svg+xml" }, { ".ico", "image/x-icon" },
            { ".woff", "font/woff" }, { ".woff2", "font/woff2" }, { ".ttf", "font/ttf" },
            { ".pdf", "application/pdf" }, { ".zip", "application/zip" }, { ".webmanifest", "application/manifest+json" }
        };

        public HttpStaticServer(string root, int port)
        {
            Root = Path.GetFullPath(root);
            RequestedPort = port;
        }

        public bool IsRunning { get { return running; } }

        public void Start()
        {
            if (running) return;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, RequestedPort);
                try { listener.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ExclusiveAddressUse, true); } catch { }
                listener.Start(64);
                BoundPort = ((IPEndPoint)listener.LocalEndpoint).Port;
            }
            catch (SocketException e)
            {
                try { if (listener != null) listener.Stop(); } catch { }
                listener = null;
                if (e.SocketErrorCode == SocketError.AccessDenied) throw new LauncherException("port-permission", "Pristup portu " + RequestedPort + " je odbijen: " + e.Message);
                throw new LauncherException("port-in-use", "Port " + RequestedPort + " je već zauzet (drugi program ili server). " + e.Message);
            }
            running = true;
            acceptThread = new Thread(AcceptLoop);
            acceptThread.IsBackground = true;
            acceptThread.Name = "EkspertizaStaticServer";
            acceptThread.Start();
        }

        public void Stop()
        {
            if (!running && listener == null) return;
            running = false;
            try { if (listener != null) listener.Stop(); } catch { }
            listener = null;
            try { if (acceptThread != null && acceptThread.IsAlive) acceptThread.Join(1500); } catch { }
            acceptThread = null;
        }

        void AcceptLoop()
        {
            while (running)
            {
                TcpClient client = null;
                try
                {
                    client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(HandleClient, client);
                }
                catch (SocketException)
                {
                    if (!running) break;
                    try { if (client != null) client.Close(); } catch { }
                }
                catch (ObjectDisposedException) { break; }
                catch { try { if (client != null) client.Close(); } catch { } }
            }
        }

        void HandleClient(object state)
        {
            TcpClient client = (TcpClient)state;
            try
            {
                client.ReceiveTimeout = 5000;
                client.SendTimeout = 15000;
                using (NetworkStream ns = client.GetStream())
                {
                    byte[] buffer = new byte[16384];
                    int total = 0, headerEnd = -1;
                    while (total < buffer.Length)
                    {
                        int n = ns.Read(buffer, total, buffer.Length - total);
                        if (n <= 0) break;
                        total += n;
                        for (int i = Math.Max(0, total - n - 3); i <= total - 4; i++)
                        {
                            if (buffer[i] == 13 && buffer[i + 1] == 10 && buffer[i + 2] == 13 && buffer[i + 3] == 10) { headerEnd = i; break; }
                        }
                        if (headerEnd >= 0) break;
                    }
                    if (headerEnd < 0)
                    {
                        WriteSimple(ns, 400, "Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Bad Request"), false);
                        return;
                    }
                    string head = Encoding.ASCII.GetString(buffer, 0, headerEnd);
                    string[] lines = head.Split(new[] { "\r\n" }, StringSplitOptions.None);
                    if (lines.Length == 0) return;
                    string[] parts = lines[0].Split(' ');
                    if (parts.Length < 2) { WriteSimple(ns, 400, "Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Bad Request"), false); return; }
                    string method = parts[0].ToUpperInvariant();
                    string rawTarget = parts[1];
                    string query = "";
                    int qi = rawTarget.IndexOf('?');
                    if (qi >= 0) { query = rawTarget.Substring(qi + 1); rawTarget = rawTarget.Substring(0, qi); }
                    int hash = rawTarget.IndexOf('#'); if (hash >= 0) rawTarget = rawTarget.Substring(0, hash);
                    string decoded;
                    try { decoded = Uri.UnescapeDataString(rawTarget); } catch { WriteSimple(ns, 400, "Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Bad Request"), false); return; }
                    if (decoded.IndexOf('\0') >= 0 || decoded.IndexOf('\\') >= 0) { WriteSimple(ns, 400, "Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Bad Request"), false); return; }

                    if (ApiHandler != null && decoded.StartsWith("/api/", StringComparison.OrdinalIgnoreCase))
                    {
                        try { client.ReceiveTimeout = 120000; client.SendTimeout = 120000; } catch { }
                        var req = new MigrationRequest
                        {
                            Method = method, Path = decoded, Query = query, Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase),
                            InitialBody = buffer, InitialBodyOffset = headerEnd + 4, InitialBodyLength = Math.Max(0, total - (headerEnd + 4)), Stream = ns
                        };
                        for (int li = 1; li < lines.Length; li++)
                        {
                            int c = lines[li].IndexOf(':');
                            if (c > 0) req.Headers[lines[li].Substring(0, c).Trim()] = lines[li].Substring(c + 1).Trim();
                        }
                        try { if (ApiHandler.TryHandle(req)) return; }
                        catch { }
                        WriteSimple(ns, 500, "Internal Server Error", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false}"), method == "HEAD");
                        return;
                    }

                    if (method != "GET" && method != "HEAD") { WriteSimple(ns, 405, "Method Not Allowed", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Method Not Allowed"), false); return; }
                    string rel = decoded.TrimStart('/');
                    if (rel.Length == 0) rel = "index.html";
                    string full;
                    try { full = Path.GetFullPath(Path.Combine(Root, rel.Replace('/', Path.DirectorySeparatorChar))); }
                    catch { WriteSimple(ns, 400, "Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Bad Request"), false); return; }
                    string rootWithSep = Root.EndsWith(Path.DirectorySeparatorChar.ToString()) ? Root : Root + Path.DirectorySeparatorChar;
                    if (!full.Equals(Root, StringComparison.OrdinalIgnoreCase) && !full.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase))
                    {
                        WriteSimple(ns, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"), false); return;
                    }
                    if (Directory.Exists(full)) full = Path.Combine(full, "index.html");
                    if (!File.Exists(full))
                    {
                        WriteSimple(ns, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not Found"), method == "HEAD"); return;
                    }
                    string ext = Path.GetExtension(full);
                    string mime;
                    if (ext == null || !Mime.TryGetValue(ext, out mime)) mime = "application/octet-stream";
                    long length;
                    try { length = new FileInfo(full).Length; } catch { WriteSimple(ns, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not Found"), method == "HEAD"); return; }
                    string headers = "HTTP/1.1 200 OK\r\nContent-Type: " + mime + "\r\nContent-Length: " + length.ToString(CultureInfo.InvariantCulture) +
                        "\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
                    byte[] hb = Encoding.ASCII.GetBytes(headers);
                    ns.Write(hb, 0, hb.Length);
                    if (method != "HEAD")
                    {
                        using (var fs = new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                        {
                            byte[] buf = new byte[32768];
                            int n;
                            while ((n = fs.Read(buf, 0, buf.Length)) > 0) ns.Write(buf, 0, n);
                        }
                    }
                    try { ns.Flush(); } catch { }
                }
            }
            catch { }
            finally { try { client.Close(); } catch { } }
        }

        static void WriteSimple(NetworkStream ns, int status, string reason, string mime, byte[] body, bool headOnly)
        {
            try
            {
                string h = "HTTP/1.1 " + status.ToString(CultureInfo.InvariantCulture) + " " + reason + "\r\nContent-Type: " + mime + "\r\nContent-Length: " + body.Length.ToString(CultureInfo.InvariantCulture) +
                    "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
                byte[] hb = Encoding.ASCII.GetBytes(h);
                ns.Write(hb, 0, hb.Length);
                if (!headOnly && body.Length > 0) ns.Write(body, 0, body.Length);
                ns.Flush();
            }
            catch { }
        }
    }
}
