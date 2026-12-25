using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Cache;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace EkspertizaLauncher
{
    /// <summary>Dispatches /api/* requests to multiple loopback-only handlers (migration + camera).</summary>
    internal class CompositeLocalHttpHandler : ILocalHttpHandler
    {
        readonly ILocalHttpHandler[] handlers;
        public CompositeLocalHttpHandler(params ILocalHttpHandler[] items) { handlers = items ?? new ILocalHttpHandler[0]; }
        public bool TryHandle(MigrationRequest request)
        {
            if (handlers == null) return false;
            foreach (var h in handlers)
            {
                if (h != null && h.TryHandle(request)) return true;
            }
            return false;
        }
    }

    internal class CameraIntegrationService : ILocalHttpHandler
    {
        const long MaxSmallBodyBytes = 2 * 1024 * 1024;
        const long MaxBridgeContentBytes = 64 * 1024 * 1024;
        const long MaxBridgeJsonBytes = 4 * 1024 * 1024;
        const int DefaultLeaseSeconds = 15;

        class CameraHttpError : Exception
        {
            public int Status;
            public string Code;
            public CameraHttpError(int status, string code, string message) : base(message) { Status = status; Code = code; }
        }
        class BridgeUnavailableException : Exception
        {
            public string Code;
            public BridgeUnavailableException(string code, string message) : base(message) { Code = code; }
        }
        class BridgeResponse
        {
            public int Status;
            public byte[] Body;
            public string ContentType;
            public string ContentSha256;
        }

        readonly string stateDir, baseUrl, bridgeDataDir;
        readonly int port;
        readonly Logger log;
        readonly string cameraToken, clientId;
        readonly string bridgeBaseUrl, bridgeTokenOverride;
        string bridgeConfigError = "";
        string cachedBridgeToken, cachedBridgeTokenStamp, lastBridgeStatusError = "";
        string lastTargetId;

        public CameraIntegrationService(string stateDirPath, int portNumber, LauncherConfig cfg, Dictionary<string, string> opt, Logger logger)
        {
            stateDir = Path.GetFullPath(stateDirPath);
            port = portNumber;
            log = logger;
            baseUrl = "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture);
            cameraToken = opt != null && opt.ContainsKey("camera-token") && !string.IsNullOrEmpty(opt["camera-token"])
                ? opt["camera-token"].Trim() : MigrationService.GenerateToken();
            clientId = "ekspertiza-launcher-" + Guid.NewGuid().ToString("N").Substring(0, 12);
            bridgeTokenOverride = opt != null && opt.ContainsKey("bridge-token") ? opt["bridge-token"].Trim() : null;
            LogSanitizer.RegisterSecret(cameraToken);
            if (!string.IsNullOrEmpty(bridgeTokenOverride)) LogSanitizer.RegisterSecret(bridgeTokenOverride);

            string configuredUrl = opt != null && opt.ContainsKey("bridge-url") ? opt["bridge-url"]
                : (cfg != null ? cfg.BridgeUrl : null);
            if (string.IsNullOrEmpty(configuredUrl)) configuredUrl = "http://127.0.0.1:8444";
            Uri u;
            if (!Uri.TryCreate(configuredUrl.Trim(), UriKind.Absolute, out u) || !u.IsLoopback || u.Scheme != Uri.UriSchemeHttp)
            {
                bridgeConfigError = "bridge_url_invalid";
                bridgeBaseUrl = "";
            }
            else
            {
                bridgeBaseUrl = configuredUrl.Trim().TrimEnd('/');
            }

            string configuredDir = opt != null && opt.ContainsKey("bridge-data-dir") ? opt["bridge-data-dir"]
                : (cfg != null ? cfg.BridgeDataDir : null);
            if (string.IsNullOrEmpty(configuredDir))
                configuredDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "EkspertizaCameraBridgePoC");
            try { bridgeDataDir = Path.GetFullPath(configuredDir); } catch { bridgeDataDir = configuredDir; }
            log.Info("Camera integration API enabled (clientId=" + clientId + ", bridge=" + (string.IsNullOrEmpty(bridgeBaseUrl) ? "(invalid config)" : bridgeBaseUrl) + ", bridgeDataDir=" + bridgeDataDir + ").");
        }

        public string Token { get { return cameraToken; } }
        public string ClientId { get { return clientId; } }
        public string BridgeBaseUrl { get { return bridgeBaseUrl; } }

        public bool TryHandle(MigrationRequest req)
        {
            if (req == null || string.IsNullOrEmpty(req.Path)) return false;
            if (!req.Path.StartsWith("/api/camera/", StringComparison.OrdinalIgnoreCase)) return false;
            try
            {
                if (!HostAllowed(req))
                {
                    WriteJson(req, 403, ErrorObject("forbidden-host", "Nedozvoljen lokalni Host."));
                    return true;
                }
                if (!TokenValid(req))
                {
                    WriteJson(req, 403, ErrorObject("forbidden-token", "Nedozvoljena kamera sesija."));
                    return true;
                }
                string action = req.Path.Substring("/api/camera/".Length).Trim('/');
                string method = (req.Method ?? "").ToUpperInvariant();
                if (action.Equals("status", StringComparison.OrdinalIgnoreCase) && method == "GET") { HandleStatus(req); return true; }
                if (action.Equals("target", StringComparison.OrdinalIgnoreCase) && method == "POST") { HandleTarget(req); return true; }
                if (action.Equals("target/heartbeat", StringComparison.OrdinalIgnoreCase) && method == "POST") { HandleTargetHeartbeat(req); return true; }
                if (action.Equals("pending", StringComparison.OrdinalIgnoreCase) && method == "GET") { HandlePending(req); return true; }
                if (action.Equals("orders/sync", StringComparison.OrdinalIgnoreCase) && method == "POST") { HandleOrdersSync(req); return true; }
                if (action.StartsWith("deliveries/", StringComparison.OrdinalIgnoreCase))
                {
                    string rest = action.Substring("deliveries/".Length);
                    int slash = rest.IndexOf('/');
                    string idPart = slash >= 0 ? rest.Substring(0, slash) : rest;
                    string verb = slash >= 0 ? rest.Substring(slash + 1).Trim('/') : "";
                    string deliveryId = "";
                    try { deliveryId = Uri.UnescapeDataString(idPart); } catch (Exception) { deliveryId = idPart; }
                    if (deliveryId.Length == 0) throw new CameraHttpError(400, "bad_request", "Nedostaje deliveryId.");
                    if (verb.Equals("claim", StringComparison.OrdinalIgnoreCase) && method == "POST") { HandleClaim(req, deliveryId); return true; }
                    if (verb.Equals("content", StringComparison.OrdinalIgnoreCase) && method == "GET") { HandleContent(req, deliveryId); return true; }
                    if (verb.Equals("ack", StringComparison.OrdinalIgnoreCase) && method == "POST") { HandleAck(req, deliveryId); return true; }
                    if (verb.Equals("nack", StringComparison.OrdinalIgnoreCase) && method == "POST") { HandleNack(req, deliveryId); return true; }
                }
                WriteJson(req, 404, ErrorObject("unknown-route", "Nepoznata kamera ruta."));
                return true;
            }
            catch (CameraHttpError e)
            {
                WriteJson(req, e.Status, ErrorObject(e.Code, e.Message));
                return true;
            }
            catch (BridgeUnavailableException e)
            {
                lastBridgeStatusError = e.Code;
                WriteJson(req, 503, ErrorObject("bridge_unavailable", "Lokalni Bridge nije dostupan (" + e.Code + ")."));
                return true;
            }
            catch (Exception e)
            {
                log.Error("Camera API failed: " + e.Message);
                try { WriteJson(req, 500, ErrorObject("camera-error", "Lokalni camera API nije uspeo.")); } catch { }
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
            if (req.Headers == null || !req.Headers.TryGetValue("X-Camera-Token", out supplied) || supplied == null) return false;
            return FixedTimeEquals(supplied.Trim(), cameraToken);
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

        // ---------------- Bridge adapter client ----------------

        string GetBridgeToken()
        {
            if (!string.IsNullOrEmpty(bridgeTokenOverride)) return bridgeTokenOverride;
            try
            {
                string path = Path.Combine(bridgeDataDir, "adapter.token");
                if (!File.Exists(path)) return null;
                string stamp = File.GetLastWriteTimeUtc(path).Ticks.ToString(CultureInfo.InvariantCulture);
                if (cachedBridgeToken != null && cachedBridgeTokenStamp == stamp) return cachedBridgeToken;
                byte[] prot = File.ReadAllBytes(path);
                byte[] plain = ProtectedData.Unprotect(prot, null, DataProtectionScope.CurrentUser);
                string token = Encoding.UTF8.GetString(plain).Trim();
                if (token.Length < 16) return null;
                LogSanitizer.RegisterSecret(token);
                cachedBridgeToken = token;
                cachedBridgeTokenStamp = stamp;
                return token;
            }
            catch (Exception e)
            {
                log.Warn("Bridge adapter token could not be read (DPAPI): " + e.Message);
                return null;
            }
        }

        BridgeResponse BridgeCall(string method, string pathAndQuery, object jsonBody, int timeoutMs)
        {
            if (!string.IsNullOrEmpty(bridgeConfigError)) throw new BridgeUnavailableException(bridgeConfigError, "Neispravna Bridge konfiguracija.");
            string token = GetBridgeToken();
            if (string.IsNullOrEmpty(token)) throw new BridgeUnavailableException("adapter_token_missing", "Bridge adapter token nije pronađen.");
            string url = bridgeBaseUrl + pathAndQuery;
            HttpWebRequest req = null;
            try
            {
                req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = method;
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.KeepAlive = false;
                req.AllowAutoRedirect = false;
                req.CachePolicy = new HttpRequestCachePolicy(HttpRequestCacheLevel.NoCacheNoStore);
                req.Proxy = null;
                req.Headers["X-Bridge-Adapter-Token"] = token;
                req.UserAgent = "EkspertizaLauncher/" + LauncherInfo.LauncherVersion;
                if (jsonBody != null)
                {
                    byte[] bytes = Encoding.UTF8.GetBytes(MiniJson.Stringify(jsonBody));
                    req.ContentType = "application/json; charset=utf-8";
                    req.ContentLength = bytes.Length;
                    using (Stream s = req.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
                }
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    var r = new BridgeResponse();
                    r.Status = (int)resp.StatusCode;
                    r.ContentType = resp.ContentType;
                    r.ContentSha256 = resp.Headers["X-Content-Sha256"] ?? "";
                    r.Body = ReadFully(resp.GetResponseStream(), method == "GET" && pathAndQuery.IndexOf("/content", StringComparison.OrdinalIgnoreCase) >= 0 ? MaxBridgeContentBytes : MaxBridgeJsonBytes);
                    return r;
                }
            }
            catch (WebException we)
            {
                var er = we.Response as HttpWebResponse;
                if (er != null)
                {
                    using (er)
                    {
                        var r = new BridgeResponse();
                        r.Status = (int)er.StatusCode;
                        r.ContentType = er.ContentType;
                        try { r.Body = ReadFully(er.GetResponseStream(), MaxBridgeJsonBytes); } catch { r.Body = new byte[0]; }
                        if (r.Status == 403) { cachedBridgeToken = null; cachedBridgeTokenStamp = null; lastBridgeStatusError = "adapter_forbidden"; }
                        return r;
                    }
                }
                string code = we.Status == WebExceptionStatus.Timeout ? "bridge_timeout" : (we.Status == WebExceptionStatus.ConnectFailure ? "bridge_unreachable" : "bridge_unreachable");
                throw new BridgeUnavailableException(code, "Bridge nije dostupan.");
            }
            catch (IOException)
            {
                throw new BridgeUnavailableException("bridge_unreachable", "Veza sa Bridge-om je prekinuta.");
            }
            catch (SocketException)
            {
                throw new BridgeUnavailableException("bridge_unreachable", "Bridge nije dostupan.");
            }
        }

        static byte[] ReadFully(Stream stream, long maxBytes)
        {
            using (var ms = new MemoryStream())
            using (stream)
            {
                byte[] buf = new byte[65536];
                int n;
                while ((n = stream.Read(buf, 0, buf.Length)) > 0)
                {
                    if (ms.Length + n > maxBytes) throw new IOException("Bridge odgovor je preveliki.");
                    ms.Write(buf, 0, n);
                }
                return ms.ToArray();
            }
        }

        static Dictionary<string, object> ParseJson(byte[] body)
        {
            if (body == null || body.Length == 0) return new Dictionary<string, object>();
            try
            {
                var o = MiniJson.AsObject(MiniJson.Parse(Encoding.UTF8.GetString(body)));
                return o ?? new Dictionary<string, object>();
            }
            catch { return new Dictionary<string, object>(); }
        }

        // ---------------- API handlers ----------------

        void HandleStatus(MigrationRequest req)
        {
            WriteJson(req, 200, BuildStatusDictionary(12000));
        }

        /// <summary>Non-throwing status snapshot for the launcher UI (call from a background task).</summary>
        public Dictionary<string, object> QueryUiStatus(int timeoutMs)
        {
            try { return BuildStatusDictionary(timeoutMs); }
            catch (Exception e)
            {
                var res = new Dictionary<string, object>();
                res["ok"] = false;
                res["bridgeConnected"] = false;
                res["lastError"] = "bridge_error";
                res["errorMessage"] = e.Message;
                return res;
            }
        }

        Dictionary<string, object> BuildStatusDictionary(int timeoutMs)
        {
            var res = new Dictionary<string, object>();
            res["ok"] = true;
            res["bridgeConnected"] = false;
            res["bridgeId"] = "";
            res["bridgeVersion"] = "";
            res["pairingOpen"] = false;
            res["devicesCount"] = 0L;
            res["activeTarget"] = null;
            res["pendingCount"] = 0L;
            res["lastError"] = "";
            try
            {
                BridgeResponse br = BridgeCall("GET", "/adapter/v1/status", null, timeoutMs);
                if (br.Status != 200)
                {
                    string code = br.Status == 403 ? "adapter_forbidden" : "bridge_error";
                    lastBridgeStatusError = code;
                    res["lastError"] = code;
                    return res;
                }
                var d = ParseJson(br.Body);
                var devices = MiniJson.AsArray(d.ContainsKey("devices") ? d["devices"] : null);
                var counts = MiniJson.AsObject(d.ContainsKey("deliveryCounts") ? d["deliveryCounts"] : null);
                res["bridgeConnected"] = true;
                res["bridgeId"] = MiniJson.GetString(d, "bridgeId", "") ?? "";
                res["bridgeVersion"] = MiniJson.GetString(d, "version", "") ?? "";
                res["devicesCount"] = (long)(devices == null ? 0 : devices.Count);
                res["activeTarget"] = d.ContainsKey("activeTarget") ? d["activeTarget"] : null;
                res["pendingCount"] = counts == null ? 0L : MiniJson.GetLong(counts, "pending", 0L);
                res["lastError"] = "";
                lastBridgeStatusError = "";
                return res;
            }
            catch (BridgeUnavailableException e)
            {
                lastBridgeStatusError = e.Code;
                res["lastError"] = e.Code;
                return res;
            }
        }

        void HandleTarget(MigrationRequest req)
        {
            var o = ReadJsonObject(req, MaxSmallBodyBytes, true);
            string state = (MiniJson.GetString(o, "state", "open") ?? "open").Trim().ToLowerInvariant();
            if (state == "closed")
            {
                string targetId = (MiniJson.GetString(o, "targetId", "") ?? "").Trim();
                if (targetId.Length == 0) targetId = lastTargetId ?? "";
                lastTargetId = null;
                if (targetId.Length == 0)
                {
                    var empty = new Dictionary<string, object>();
                    empty["ok"] = true; empty["released"] = false;
                    WriteJson(req, 200, empty);
                    return;
                }
                var body = new Dictionary<string, object>();
                body["clientId"] = clientId;
                body["targetId"] = targetId;
                body["reason"] = (MiniJson.GetString(o, "reason", "closed") ?? "closed").Trim();
                BridgeResponse br = BridgeCall("POST", "/adapter/v1/target/release", body, 12000);
                if (br.Status == 200)
                {
                    var d = ParseJson(br.Body);
                    if (!d.ContainsKey("ok")) d["ok"] = true;
                    if (d.ContainsKey("released")) d["released"] = true;
                    WriteJson(req, 200, d);
                    return;
                }
                if (br.Status == 409)
                {
                    var d = ParseJson(br.Body);
                    var stale = new Dictionary<string, object>();
                    stale["ok"] = true; stale["released"] = false;
                    stale["code"] = ErrorCodeOf(d, "target_expired");
                    WriteJson(req, 200, stale);
                    return;
                }
                WriteBridgeError(req, br);
                return;
            }
            if (state != "open") throw new CameraHttpError(400, "bad_request", "state mora biti open ili closed.");
            string orderNo = (MiniJson.GetString(o, "orderNo", "") ?? "").Trim();
            if (orderNo.Length < 1 || orderNo.Length > 80) throw new CameraHttpError(400, "bad_order", "Nedostaje ispravan orderNo.");
            string instance = MiniJson.GetString(o, "orderInstanceId", "");
            var acquire = new Dictionary<string, object>();
            acquire["clientId"] = clientId;
            acquire["orderNo"] = orderNo;
            acquire["orderInstanceId"] = string.IsNullOrEmpty(instance) ? null : instance.Trim();
            acquire["leaseSeconds"] = DefaultLeaseSeconds;
            BridgeResponse acquired = BridgeCall("POST", "/adapter/v1/target/acquire", acquire, 15000);
            if (acquired.Status == 200)
            {
                var d = ParseJson(acquired.Body);
                d["ok"] = true;
                string id = MiniJson.GetString(d, "id", "") ?? "";
                if (id.Length > 0) { lastTargetId = id; d["targetId"] = id; }
                WriteJson(req, 200, d);
                return;
            }
            WriteBridgeError(req, acquired);
        }

        void HandleTargetHeartbeat(MigrationRequest req)
        {
            var o = ReadJsonObject(req, MaxSmallBodyBytes, true);
            string targetId = (MiniJson.GetString(o, "targetId", "") ?? "").Trim();
            if (targetId.Length == 0) throw new CameraHttpError(400, "bad_request", "Nedostaje targetId.");
            var body = new Dictionary<string, object>();
            body["clientId"] = clientId;
            body["targetId"] = targetId;
            long lease = MiniJson.GetLong(o, "leaseSeconds", DefaultLeaseSeconds);
            if (lease < 1 || lease > 60) lease = DefaultLeaseSeconds;
            body["leaseSeconds"] = lease;
            BridgeResponse br = BridgeCall("POST", "/adapter/v1/target/heartbeat", body, 12000);
            if (br.Status == 200)
            {
                var d = ParseJson(br.Body);
                d["ok"] = true;
                WriteJson(req, 200, d);
                return;
            }
            WriteBridgeError(req, br);
        }

        void HandlePending(MigrationRequest req)
        {
            BridgeResponse br = BridgeCall("GET", "/adapter/v1/deliveries?status=pending", null, 12000);
            if (br.Status != 200) { WriteBridgeError(req, br); return; }
            var root = ParseJson(br.Body);
            var list = MiniJson.AsArray(root.ContainsKey("deliveries") ? root["deliveries"] : null) ?? new List<object>();
            foreach (var item in list)
            {
                var d = MiniJson.AsObject(item);
                if (d == null) continue;
                var photo = MiniJson.AsObject(d.ContainsKey("photo") ? d["photo"] : null);
                if (photo != null)
                {
                    if (!d.ContainsKey("sha256") || d["sha256"] == null || (d["sha256"] is string && ((string)d["sha256"]).Length == 0))
                    {
                        string sha = MiniJson.GetString(photo, "sha256", null);
                        if (string.IsNullOrEmpty(sha)) sha = MiniJson.GetString(photo, "receivedSha256", null);
                        if (string.IsNullOrEmpty(sha)) sha = MiniJson.GetString(photo, "expectedSha256", "");
                        d["sha256"] = sha ?? "";
                    }
                    if (!d.ContainsKey("width")) d["width"] = MiniJson.GetLong(photo, "width", 0L);
                    if (!d.ContainsKey("height")) d["height"] = MiniJson.GetLong(photo, "height", 0L);
                    if (!d.ContainsKey("size")) d["size"] = MiniJson.GetLong(photo, "size", 0L);
                }
            }
            var res = new Dictionary<string, object>();
            res["ok"] = true;
            res["deliveries"] = list;
            WriteJson(req, 200, res);
        }

        void HandleClaim(MigrationRequest req, string deliveryId)
        {
            // Optional small JSON body is accepted but the client identity always comes from this launcher process.
            try { if (ContentLength(req) > 0) ReadJsonObject(req, MaxSmallBodyBytes, true); } catch (CameraHttpError) { throw; }
            var body = new Dictionary<string, object>();
            body["adapterId"] = clientId;
            BridgeResponse br = BridgeCall("POST", "/adapter/v1/deliveries/" + Uri.EscapeDataString(deliveryId) + "/claim", body, 12000);
            if (br.Status != 200) { WriteBridgeError(req, br); return; }
            var d = ParseJson(br.Body);
            var res = new Dictionary<string, object>();
            res["ok"] = true;
            res["attemptId"] = MiniJson.GetString(d, "attemptId", "") ?? "";
            res["leaseExpiresAt"] = MiniJson.GetString(d, "claimExpiresAt", "") ?? "";
            res["delivery"] = d;
            WriteJson(req, 200, res);
        }

        void HandleContent(MigrationRequest req, string deliveryId)
        {
            string attemptId = QueryParam(req.Query, "attemptId");
            if (string.IsNullOrEmpty(attemptId)) throw new CameraHttpError(400, "bad_request", "Nedostaje attemptId.");
            string path = "/adapter/v1/deliveries/" + Uri.EscapeDataString(deliveryId) + "/content?attemptId=" + Uri.EscapeDataString(attemptId);
            BridgeResponse br = BridgeCall("GET", path, null, 45000);
            if (br.Status != 200) { WriteBridgeError(req, br); return; }
            WriteBinary(req, 200, string.IsNullOrEmpty(br.ContentType) ? "image/jpeg" : br.ContentType, br.Body, br.ContentSha256);
        }

        void HandleAck(MigrationRequest req, string deliveryId)
        {
            var o = ReadJsonObject(req, MaxSmallBodyBytes, true);
            var body = new Dictionary<string, object>();
            body["attemptId"] = MiniJson.GetString(o, "attemptId", "");
            body["orderNo"] = MiniJson.GetString(o, "orderNo", "");
            body["orderInstanceId"] = MiniJson.GetString(o, "orderInstanceId", null);
            body["photoKey"] = MiniJson.GetString(o, "photoKey", null);
            body["sha256"] = MiniJson.GetString(o, "sha256", null);
            body["alreadyPresent"] = MiniJson.GetBool(o, "alreadyPresent", false);
            body["storedAtUtc"] = MiniJson.GetString(o, "storedAtUtc", null);
            BridgeResponse br = BridgeCall("POST", "/adapter/v1/deliveries/" + Uri.EscapeDataString(deliveryId) + "/ack", body, 12000);
            if (br.Status != 200) { WriteBridgeError(req, br); return; }
            var d = ParseJson(br.Body);
            d["ok"] = true;
            WriteJson(req, 200, d);
        }

        void HandleNack(MigrationRequest req, string deliveryId)
        {
            var o = ReadJsonObject(req, MaxSmallBodyBytes, true);
            var body = new Dictionary<string, object>();
            body["attemptId"] = MiniJson.GetString(o, "attemptId", "");
            body["reason"] = MiniJson.GetString(o, "reason", "adapter_error");
            body["detail"] = MiniJson.GetString(o, "detail", null);
            BridgeResponse br = BridgeCall("POST", "/adapter/v1/deliveries/" + Uri.EscapeDataString(deliveryId) + "/nack", body, 12000);
            if (br.Status != 200) { WriteBridgeError(req, br); return; }
            var d = ParseJson(br.Body);
            var res = new Dictionary<string, object>();
            res["ok"] = true;
            res["delivery"] = d;
            WriteJson(req, 200, res);
        }

        void HandleOrdersSync(MigrationRequest req)
        {
            var o = ReadJsonObject(req, MaxSmallBodyBytes, true);
            var orders = MiniJson.AsArray(o.ContainsKey("orders") ? o["orders"] : null);
            if (orders == null) throw new CameraHttpError(400, "bad_request", "Nedostaje orders niz.");
            var body = new Dictionary<string, object>();
            body["revision"] = MiniJson.GetString(o, "revision", null);
            body["orders"] = orders;
            BridgeResponse br = BridgeCall("POST", "/adapter/v1/orders/catalog", body, 12000);
            if (br.Status != 200) { WriteBridgeError(req, br); return; }
            var d = ParseJson(br.Body);
            d["ok"] = true;
            WriteJson(req, 200, d);
        }

        // ---------------- response/error helpers ----------------

        static string ErrorCodeOf(Dictionary<string, object> root, string fallback)
        {
            if (root == null) return fallback;
            object v;
            if (root.TryGetValue("error", out v))
            {
                if (v is string && ((string)v).Length > 0) return (string)v;
                var eo = v as Dictionary<string, object>;
                if (eo != null)
                {
                    string c = MiniJson.GetString(eo, "code", null);
                    if (!string.IsNullOrEmpty(c)) return c;
                }
            }
            string code = MiniJson.GetString(root, "code", null);
            return string.IsNullOrEmpty(code) ? fallback : code;
        }

        void WriteBridgeError(MigrationRequest req, BridgeResponse br)
        {
            if (br.Status == 403)
            {
                lastBridgeStatusError = "adapter_forbidden";
                WriteJson(req, 503, ErrorObject("bridge_unavailable", "Bridge adapter autentikacija nije prihvaćena."));
                return;
            }
            var root = ParseJson(br.Body);
            string code = ErrorCodeOf(root, br.Status == 404 ? "not_found" : "bridge_error");
            string msg = MiniJson.GetString(root, "message", null);
            if (string.IsNullOrEmpty(msg)) msg = "Bridge je vratio HTTP " + br.Status.ToString(CultureInfo.InvariantCulture) + ".";
            var res = ErrorObject(code, msg);
            foreach (var kv in root)
            {
                if (kv.Key == "ok" || kv.Key == "error" || kv.Key == "message" || kv.Key == "code") continue;
                res[kv.Key] = kv.Value;
            }
            int status = br.Status >= 400 && br.Status <= 599 ? br.Status : 502;
            WriteJson(req, status, res);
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

        static Dictionary<string, object> OkObject()
        {
            var o = new Dictionary<string, object>();
            o["ok"] = true;
            return o;
        }

        static long ContentLength(MigrationRequest req)
        {
            string lt;
            long len = 0;
            if (req.Headers != null && req.Headers.TryGetValue("Content-Length", out lt))
            {
                if (!long.TryParse(lt, NumberStyles.Integer, CultureInfo.InvariantCulture, out len) || len < 0)
                    throw new CameraHttpError(400, "content-length", "Neispravna Content-Length vrednost.");
            }
            return len;
        }

        static byte[] ReadBody(MigrationRequest req, long maxBytes)
        {
            if (req.Headers != null && req.Headers.ContainsKey("Transfer-Encoding"))
                throw new CameraHttpError(400, "chunked-unsupported", "Chunked telo nije podržano.");
            long length = ContentLength(req);
            if (length > maxBytes) throw new CameraHttpError(413, "too-large", "Telo zahteva je preveliko.");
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
                if (total != length) throw new CameraHttpError(400, "incomplete-body", "Nepotpuno telo zahteva.");
                return ms.ToArray();
            }
        }

        Dictionary<string, object> ReadJsonObject(MigrationRequest req, long maxBytes, bool allowEmpty)
        {
            byte[] body = ReadBody(req, maxBytes);
            if (body.Length == 0)
            {
                if (allowEmpty) return new Dictionary<string, object>();
                throw new CameraHttpError(400, "invalid-json", "Očekuje se JSON objekat.");
            }
            try
            {
                var o = MiniJson.AsObject(MiniJson.Parse(Encoding.UTF8.GetString(body)));
                if (o == null) throw new CameraHttpError(400, "invalid-json", "Očekuje se JSON objekat.");
                return o;
            }
            catch (CameraHttpError) { throw; }
            catch { throw new CameraHttpError(400, "invalid-json", "Neispravan JSON."); }
        }

        static string QueryParam(string query, string name)
        {
            if (string.IsNullOrEmpty(query)) return "";
            foreach (string part in query.Split('&'))
            {
                int eq = part.IndexOf('=');
                string k = eq >= 0 ? part.Substring(0, eq) : part;
                string v = eq >= 0 ? part.Substring(eq + 1) : "";
                try { k = Uri.UnescapeDataString(k.Replace('+', ' ')); } catch { }
                if (!k.Equals(name, StringComparison.OrdinalIgnoreCase)) continue;
                try { return Uri.UnescapeDataString(v.Replace('+', ' ')); } catch { return v; }
            }
            return "";
        }

        static string StatusReason(int status)
        {
            switch (status)
            {
                case 200: return "OK";
                case 400: return "Bad Request";
                case 403: return "Forbidden";
                case 404: return "Not Found";
                case 409: return "Conflict";
                case 413: return "Payload Too Large";
                case 415: return "Unsupported Media Type";
                case 503: return "Service Unavailable";
                default: return "Error";
            }
        }

        static void WriteJson(MigrationRequest req, int status, Dictionary<string, object> obj)
        {
            byte[] body = Encoding.UTF8.GetBytes(MiniJson.Stringify(obj));
            string headers = "HTTP/1.1 " + status.ToString(CultureInfo.InvariantCulture) + " " + StatusReason(status) +
                "\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + body.Length.ToString(CultureInfo.InvariantCulture) +
                "\r\nCache-Control: no-store\r\nPragma: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
            byte[] hb = Encoding.ASCII.GetBytes(headers);
            req.Stream.Write(hb, 0, hb.Length);
            if (req.Method != "HEAD") req.Stream.Write(body, 0, body.Length);
            req.Stream.Flush();
        }

        static void WriteBinary(MigrationRequest req, int status, string contentType, byte[] body, string sha256)
        {
            if (body == null) body = new byte[0];
            string headers = "HTTP/1.1 " + status.ToString(CultureInfo.InvariantCulture) + " " + StatusReason(status) +
                "\r\nContent-Type: " + contentType + "\r\nContent-Length: " + body.Length.ToString(CultureInfo.InvariantCulture) +
                "\r\nCache-Control: no-store\r\nPragma: no-cache\r\nX-Content-Type-Options: nosniff" +
                (string.IsNullOrEmpty(sha256) ? "" : "\r\nX-Content-Sha256: " + sha256) +
                "\r\nConnection: close\r\n\r\n";
            byte[] hb = Encoding.ASCII.GetBytes(headers);
            req.Stream.Write(hb, 0, hb.Length);
            if (req.Method != "HEAD") req.Stream.Write(body, 0, body.Length);
            req.Stream.Flush();
        }
    }
}
