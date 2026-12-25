using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using EkspertizaCameraBridge;

namespace Phase1BridgeTests;

internal static class Program
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly string RepoRoot = FindRepoRoot();
    private static readonly string Artifacts = Path.Combine(RepoRoot, "artifacts", "phase1-gui", "tests");
    private static readonly string BridgeDll = Path.Combine(RepoRoot, "bridge", "EkspertizaCameraBridge", "bin", "Release", "net10.0-windows", "EkspertizaCameraBridge.dll");
    private static readonly string DotnetHost = ResolveDotnet();
    private static readonly string TestJpegPath = Path.Combine(RepoRoot, "testdata", "test-photo-12mp.jpg");
    private static readonly string TestJpeg13Path = Path.Combine(RepoRoot, "testdata", "test-photo-13mp.jpg");
    private static readonly List<TestResult> Results = new();
    private static readonly List<string> Log = new();
    private static byte[] _jpeg12 = Array.Empty<byte>();
    private static string _jpeg12Sha = "";
    private static byte[] _jpeg13 = Array.Empty<byte>();

    private static async Task<int> Main()
    {
        Directory.CreateDirectory(Artifacts);
        if (!File.Exists(BridgeDll))
            throw new FileNotFoundException("Bridge GUI/headless build is missing (build bridge/EkspertizaCameraBridge first): " + BridgeDll);
        if (!File.Exists(TestJpegPath) || !File.Exists(TestJpeg13Path))
            throw new FileNotFoundException("Test JPEG files are missing under testdata/.");
        _jpeg12 = await File.ReadAllBytesAsync(TestJpegPath);
        _jpeg12Sha = ShaHex(_jpeg12);
        _jpeg13 = await File.ReadAllBytesAsync(TestJpeg13Path);

        await Run("T01_android_1_0_0_protocol_qr_mtls_upload_auto_delivery_via_mock_adapter", async () =>
        {
            await using var env = new Env();
            env.StartBridge();
            var mock = env.StartMock();
            var phone = await env.PairPhoneAsync("Android 1.0.0 test phone");
            await mock.SetActiveOrderAsync("NALOG-2026-014");
            await WaitUntil(() => env.HasActiveTargetAsync("NALOG-2026-014"), 10000, "Mock active target was not acquired");
            var target = await env.GetActiveTargetAsync();
            Assert(target != null && target.Value.GetProperty("orderNo").GetString() == "NALOG-2026-014", "Active target mismatch");
            string targetId = target!.Value.GetProperty("id").GetString()!;

            // Existing Android 1.0.0 pairing protocol: one-time QR token + ECDSA client cert + pinned mTLS.
            string photoId = "android100-photo-001";
            var init = await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, targetId, "NALOG-2026-014");
            Assert(init.GetProperty("state").GetString() == "uploading", "Init state mismatch");
            await UploadAllAsync(phone, photoId, _jpeg12, 0);
            var done = await CompleteAsync(phone, photoId);
            Assert(done.GetProperty("state").GetString() == "unassigned", "Complete must not mark assigned before adapter ACK");
            Assert(done.GetProperty("reason").GetString() == "awaiting_ekspertiza", "Expected awaiting_ekspertiza reason");
            Assert(done.GetProperty("orderNo").ValueKind == JsonValueKind.Null, "Photo must not carry orderNo before ACK");
            Assert(done.GetProperty("sha256").GetString() == _jpeg12Sha, "Complete SHA mismatch");

            await WaitUntil(async () =>
            {
                var st = await env.AdminStateAsync();
                var ph = FindPhoto(st, photoId);
                return ph != null && ph.Value.GetProperty("state").GetString() == "assigned";
            }, 15000, "Mock adapter did not deliver/ack the photo");
            var phoneList = await phone.GetJsonAsync("/v1/photos");
            var phonePhoto = phoneList.GetProperty("photos").EnumerateArray().First(p => p.GetProperty("photoId").GetString() == photoId);
            Assert(phonePhoto.GetProperty("state").GetString() == "assigned", "Android /v1/photos did not become assigned after ACK");
            Assert(phonePhoto.GetProperty("orderNo").GetString() == "NALOG-2026-014", "Android orderNo mismatch");

            var stateAfter = await env.AdminStateAsync();
            var photo = FindPhoto(stateAfter, photoId)!.Value;
            Assert(photo.GetProperty("assignmentSource").GetString() == "ekspertiza_active_order", "assignmentSource mismatch");
            Assert(photo.GetProperty("deliveryState").GetString() == "acked", "deliveryState mismatch");
            string bridgeFile = Path.Combine(env.DataDir, "photos", phone.DeviceId, photoId + ".jpg");
            Assert(File.Exists(bridgeFile), "Bridge original file missing");
            Assert(ShaHex(await File.ReadAllBytesAsync(bridgeFile)) == _jpeg12Sha, "Bridge disk SHA differs from original");
            var entry = mock.StoreEntries.Single(e => e.PhotoId == photoId);
            string mockFile = Path.Combine(mock.PhotosDir, entry.RelativePath.Replace('/', Path.DirectorySeparatorChar));
            Assert(File.Exists(mockFile) && ShaHex(await File.ReadAllBytesAsync(mockFile)) == _jpeg12Sha, "Mock store SHA differs from original");
            Assert(entry.OrderNo == "NALOG-2026-014", "Mock store order mismatch");
            await File.WriteAllTextAsync(Path.Combine(Artifacts, "sha256-original-bridge-mock.txt"),
                $"{_jpeg12Sha}  testdata/test-photo-12mp.jpg{Environment.NewLine}{_jpeg12Sha}  bridge/photos/{phone.DeviceId}/{photoId}.jpg{Environment.NewLine}{_jpeg12Sha}  mock-adapter/{entry.RelativePath}{Environment.NewLine}");
            await File.WriteAllTextAsync(Path.Combine(Artifacts, "state-after-auto-delivery.json"), await env.AdminRawJsonAsync());
            await mock.SetActiveOrderAsync(null);
            return $"QR pair OK, mTLS+pin OK, 12MP upload {_jpeg12.Length}B, SHA-256={_jpeg12Sha}, state unassigned/awaiting -> ACK -> assigned NALOG-2026-014; bridge/mock original SHA equal";
        });

        await Run("T02_interrupt_resume_upload_bridge_restart_no_stale_target", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 30, claimLeaseSeconds: 5);
            env.StartBridge();
            var mock1 = env.StartMock();
            var phone = await env.PairPhoneAsync("Resume phone");
            await mock1.SetActiveOrderAsync("NALOG-2026-014");
            await WaitUntil(() => env.HasActiveTargetAsync("NALOG-2026-014"), 10000, "Mock active target not acquired");
            var target = (await env.GetActiveTargetAsync())!.Value;
            string targetId = target.GetProperty("id").GetString()!;
            string photoId = "resume-photo-002";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, targetId, "NALOG-2026-014");
            const int chunk = 256 * 1024;
            long offset = 0;
            for (int i = 0; i < 5; i++)
            {
                var r = await PutChunkAsync(phone, photoId, _jpeg12, offset, chunk);
                offset = r.GetProperty("offset").GetInt64();
            }
            // Duplicate last chunk after lost response must not advance offset.
            var dup = await PutChunkAsync(phone, photoId, _jpeg12, offset - chunk, chunk);
            Assert(dup.GetProperty("offset").GetInt64() == offset, "Duplicate chunk changed durable offset");

            // Full process kill / restart without graceful shutdown.
            await mock1.StopAsync();
            env.KillBridge();
            await Task.Delay(250);
            env.StartBridge();
            // Old active target must not survive restart.
            Assert((await env.GetActiveTargetAsync()) == null, "Target survived Bridge restart");

            var mock2 = env.StartMock();
            var init = await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, targetId, "NALOG-2026-014");
            Assert(init.GetProperty("state").GetString() == "uploading", "Upload was not recovered as uploading");
            long resumed = init.GetProperty("offset").GetInt64();
            Assert(resumed == offset, $"Durable offset mismatch after restart: {resumed} vs {offset}");
            await UploadAllAsync(phone, photoId, _jpeg12, resumed);
            var done = await CompleteAsync(phone, photoId);
            Assert(done.GetProperty("state").GetString() == "unassigned", "Upload completed after restart with stale target must be unassigned");
            Assert(done.GetProperty("reason").GetString() == "target_changed", $"Expected target_changed, got {done.GetProperty("reason").GetString()}");
            string bridgeFile = Path.Combine(env.DataDir, "photos", phone.DeviceId, photoId + ".jpg");
            Assert(File.Exists(bridgeFile) && ShaHex(await File.ReadAllBytesAsync(bridgeFile)) == _jpeg12Sha, "Resumed original SHA mismatch");
            Assert(mock2.StoreEntries.Length == 0, "Stale auto delivery must not be delivered to mock adapter");

            // Explicit manual assignment through the mock adapter is still possible.
            await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/photos/{photoId}/manual-assign", new { deviceId = phone.DeviceId, orderNo = "NALOG-2026-015", orderInstanceId = "mock-instance-NALOG-2026-015" });
            await WaitUntil(async () => (await env.AdminStateAsync()).GetProperty("photos").EnumerateArray().Any(p => p.GetProperty("photoId").GetString() == photoId && p.GetProperty("state").GetString() == "assigned"), 15000, "Manual delivery after restart did not complete");
            var st = await env.AdminStateAsync();
            var rec = FindPhoto(st, photoId)!.Value;
            Assert(rec.GetProperty("orderNo").GetString() == "NALOG-2026-015", "Manual order mismatch");
            Assert(mock2.StoreEntries.Length == 1 && mock2.StoreEntries[0].Sha256 == _jpeg12Sha, "Mock store missing manual original");
            await mock2.SetActiveOrderAsync(null);
            return $"5 chunks+duplicate durable offset={offset}, hard restart, resumed {resumed}/{_jpeg12.Length}, stale target => unassigned/target_changed, manual assign => NALOG-2026-015, SHA unchanged";
        });

        await Run("T03_bridge_restart_invalidates_auto_pending_and_preserves_original", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 20, claimLeaseSeconds: 5);
            env.StartBridge();
            var mock = new MockEkspertizaAdapter(env.DataDir, env.AdapterBaseUrl, env.AdapterToken, "mock-not-started-" + Guid.NewGuid().ToString("N")[..6]);
            // Acquire target directly (simulating the Ekspertiza adapter) and do not run an adapter that would ACK.
            var target = await env.AdapterOk(HttpMethod.Post, "/adapter/v1/target/acquire", new { clientId = "client-direct", orderNo = "NALOG-2026-014", orderInstanceId = "mock-instance-NALOG-2026-014", leaseSeconds = 20 });
            string targetId = target.GetProperty("id").GetString()!;
            var phone = await env.PairPhoneAsync("Stale target phone");
            string photoId = "stale-auto-photo-003";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, targetId, "NALOG-2026-014");
            await UploadAllAsync(phone, photoId, _jpeg12, 0);
            var done = await CompleteAsync(phone, photoId);
            Assert(done.GetProperty("state").GetString() == "unassigned" && done.GetProperty("reason").GetString() == "awaiting_ekspertiza", "Expected pending auto delivery");
            var st0 = await env.AdminStateAsync();
            var d0 = FindDelivery(st0, phone.DeviceId + ":" + photoId)!.Value;
            Assert(d0.GetProperty("state").GetString() == "pending", "Expected pending delivery");
            string bridgeFile = Path.Combine(env.DataDir, "photos", phone.DeviceId, photoId + ".jpg");
            string shaBefore = ShaHex(await File.ReadAllBytesAsync(bridgeFile));
            Assert(shaBefore == _jpeg12Sha, "Original SHA mismatch before restart");

            env.KillBridge();
            await Task.Delay(250);
            env.StartBridge();
            Assert((await env.GetActiveTargetAsync()) == null, "Stale target must not survive restart");
            var st1 = await env.AdminStateAsync();
            var photo1 = FindPhoto(st1, photoId)!.Value;
            Assert(photo1.GetProperty("state").GetString() == "unassigned", "Pending auto photo must remain unassigned after restart");
            Assert(photo1.GetProperty("reason").GetString() == "target_expired_restart", $"Expected target_expired_restart, got {photo1.GetProperty("reason").GetString()}");
            var d1 = FindDelivery(st1, phone.DeviceId + ":" + photoId)!.Value;
            Assert(d1.GetProperty("state").GetString() == "failed", "Auto delivery should be failed (not pending) after restart");
            Assert(d1.GetProperty("lastReason").GetString() == "target_expired_restart", "Delivery reason mismatch");
            Assert(File.Exists(bridgeFile) && ShaHex(await File.ReadAllBytesAsync(bridgeFile)) == shaBefore, "Original file lost/changed on restart");
            Assert(mock.StoreEntries.Length == 0, "Mock adapter must not have received anything");
            await mock.DisposeAsync();
            return $"pending auto delivery persisted before restart -> target invalidated -> unassigned/target_expired_restart, no auto retarget, original SHA preserved";
        });

        await Run("T04_manual_delivery_survives_bridge_restart_and_adapter_unavailability", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 10, claimLeaseSeconds: 3);
            env.StartBridge();
            var phone = await env.PairPhoneAsync("Manual restart phone");
            string photoId = "manual-restart-photo-004";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, null, null);
            await UploadAllAsync(phone, photoId, _jpeg12, 0);
            var done = await CompleteAsync(phone, photoId);
            Assert(done.GetProperty("state").GetString() == "unassigned" && done.GetProperty("reason").GetString() == "no_active_target", "Expected no_active_target");

            // Mock adapter is unavailable when manual delivery is queued.
            var mock = env.StartMock();
            await mock.SetAvailableAsync(false);
            var assign = await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/photos/{photoId}/manual-assign", new { deviceId = phone.DeviceId, orderNo = "NALOG-2026-015", orderInstanceId = "mock-instance-NALOG-2026-015" });
            string deliveryId = assign.GetProperty("deliveryId").GetString()!;
            Assert(assign.GetProperty("state").GetString() == "pending", "Manual delivery should be pending");
            var dupAssign = await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/photos/{photoId}/manual-assign", new { deviceId = phone.DeviceId, orderNo = "NALOG-2026-015", orderInstanceId = "mock-instance-NALOG-2026-015" });
            Assert(dupAssign.GetProperty("state").GetString() == "pending" && dupAssign.GetProperty("deliveryId").GetString() == deliveryId, "Duplicate manual assign while pending must be idempotent");
            await Task.Delay(300);
            var stUnavailable = await env.AdminStateAsync();
            Assert(FindPhoto(stUnavailable, photoId)!.Value.GetProperty("state").GetString() == "unassigned", "Unavailable mock adapter must not assign");
            Assert(mock.StoreEntries.Length == 0, "Unavailable mock adapter must not store");

            // Hard restart Bridge while manual delivery is still pending; stop mock process too.
            await mock.DisposeAsync();
            await Task.Delay(200);
            env.KillBridge();
            await Task.Delay(250);
            env.StartBridge();
            var stRestart = await env.AdminStateAsync();
            var phRestart = FindPhoto(stRestart, photoId)!.Value;
            Assert(phRestart.GetProperty("state").GetString() == "unassigned", "Unassigned photo lost across restart");
            var dRestart = FindDelivery(stRestart, deliveryId)!.Value;
            Assert(dRestart.GetProperty("kind").GetString() == "manual" && dRestart.GetProperty("state").GetString() == "pending", "Manual delivery not recoverable after restart");
            string bridgeFile = Path.Combine(env.DataDir, "photos", phone.DeviceId, photoId + ".jpg");
            Assert(ShaHex(await File.ReadAllBytesAsync(bridgeFile)) == _jpeg12Sha, "Original missing/changed after restart");

            // Fresh Mock adapter process (same data dir) comes online and drains the recovered manual queue.
            var mock2 = env.StartMock();
            await WaitUntil(async () =>
            {
                var st = await env.AdminStateAsync();
                return FindPhoto(st, photoId) is { } p && p.GetProperty("state").GetString() == "assigned";
            }, 15000, "Recovered manual delivery was not acknowledged after restart");
            await mock2.SetActiveOrderAsync("NALOG-2026-014");
            await Task.Delay(150);
            await mock2.SetActiveOrderAsync(null);
            Assert(mock2.StoreEntries.Any(e => e.PhotoId == photoId && e.OrderNo == "NALOG-2026-015" && e.Sha256 == _jpeg12Sha), "Mock2 store mismatch after recovered manual delivery");
            var stDone = await env.AdminStateAsync();
            Assert(FindDelivery(stDone, deliveryId)!.Value.GetProperty("state").GetString() == "acked", "Delivery should be acked after recovery");
            return "manual delivery pending while mock unavailable -> hard Bridge restart -> queue recovered -> fresh mock ACK -> assigned NALOG-2026-015, SHA unchanged";
        });

        await Run("T05_cold_restart_simulation_persists_assigned_unassigned_and_queue", async () =>
        {
            // Cold restart: all Bridge and mock adapter processes are killed/fresh-started; actual OS reboot is reported separately.
            await using var env = new Env(targetLeaseSeconds: 10, claimLeaseSeconds: 3);
            env.StartBridge();
            var mock = env.StartMock();
            var phone = await env.PairPhoneAsync("Cold restart phone");
            await mock.SetActiveOrderAsync("NALOG-2026-016");
            await WaitUntil(() => env.HasActiveTargetAsync("NALOG-2026-016"), 10000, "Target for cold restart not acquired");
            var target = (await env.GetActiveTargetAsync())!.Value;
            string targetId = target.GetProperty("id").GetString()!;
            string photoAssigned = "cold-photo-assigned-005";
            await InitUploadAsync(phone, photoAssigned, _jpeg12, 4000, 3000, targetId, "NALOG-2026-016");
            await UploadAllAsync(phone, photoAssigned, _jpeg12, 0);
            await CompleteAsync(phone, photoAssigned);
            await WaitUntil(async () => FindPhoto(await env.AdminStateAsync(), photoAssigned)!.Value.GetProperty("state").GetString() == "assigned", 15000, "Initial auto delivery failed");
            await mock.SetActiveOrderAsync(null);

            string photoUnassigned = "cold-photo-unassigned-006";
            await InitUploadAsync(phone, photoUnassigned, _jpeg12, 4000, 3000, null, null);
            await UploadAllAsync(phone, photoUnassigned, _jpeg12, 0);
            await CompleteAsync(phone, photoUnassigned);
            string photoManual = "cold-photo-manual-007";
            await InitUploadAsync(phone, photoManual, _jpeg12, 4000, 3000, null, null);
            await UploadAllAsync(phone, photoManual, _jpeg12, 0);
            await CompleteAsync(phone, photoManual);
            await mock.SetAvailableAsync(false);
            await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/photos/{photoManual}/manual-assign", new { deviceId = phone.DeviceId, orderNo = "NALOG-2026-014", orderInstanceId = "mock-instance-NALOG-2026-014" });
            string manualDeliveryId = phone.DeviceId + ":" + photoManual;
            string stateSnapshot = await env.AdminRawJsonAsync();
            await File.WriteAllTextAsync(Path.Combine(Artifacts, "state-before-cold-restart.json"), stateSnapshot);

            // Hard kill all processes (power-loss/cold start approximation).
            await mock.DisposeAsync();
            env.KillBridge();
            await Task.Delay(300);

            env.StartBridge();
            var mockFresh = env.StartMock();
            await WaitUntil(async () =>
            {
                var st = await env.AdminStateAsync();
                return FindPhoto(st, photoManual) is { } p && p.GetProperty("state").GetString() == "assigned";
            }, 15000, "Manual delivery did not survive cold restart");
            var st = await env.AdminStateAsync();
            Assert(FindPhoto(st, photoAssigned)!.Value.GetProperty("state").GetString() == "assigned", "Previously assigned photo lost after cold restart");
            Assert(FindPhoto(st, photoAssigned)!.Value.GetProperty("orderNo").GetString() == "NALOG-2026-016", "Assigned order lost after cold restart");
            Assert(FindPhoto(st, photoUnassigned)!.Value.GetProperty("state").GetString() == "unassigned", "Unassigned photo lost after cold restart");
            Assert(FindPhoto(st, photoManual)!.Value.GetProperty("state").GetString() == "assigned" && FindPhoto(st, photoManual)!.Value.GetProperty("orderNo").GetString() == "NALOG-2026-014", "Manual photo not assigned after cold restart");
            var d = FindDelivery(st, manualDeliveryId)!.Value;
            Assert(d.GetProperty("state").GetString() == "acked", "Recovered manual delivery not acked");
            foreach (var pid in new[] { photoAssigned, photoUnassigned, photoManual })
            {
                string file = Path.Combine(env.DataDir, "photos", phone.DeviceId, pid + ".jpg");
                Assert(File.Exists(file) && ShaHex(await File.ReadAllBytesAsync(file)) == _jpeg12Sha, $"Original SHA mismatch after cold restart for {pid}");
            }
            Assert(mockFresh.StoreEntries.Any(e => e.PhotoId == photoManual && e.OrderNo == "NALOG-2026-014"), "Mock store did not retain manual delivery across cold restart");
            await File.WriteAllTextAsync(Path.Combine(Artifacts, "state-after-cold-restart.json"), await env.AdminRawJsonAsync());
            return "hard kill Bridge+Mock, fresh processes from persisted data: assigned photo, unassigned photo and manual queue all preserved; recovered queue ACKed; all SHA-256 originals equal";
        });

        await Run("T06_duplicate_claim_and_ack_idempotent", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 20, claimLeaseSeconds: 10);
            env.StartBridge();
            var phone = await env.PairPhoneAsync("Duplicate claim phone");
            var target = await env.AdapterOk(HttpMethod.Post, "/adapter/v1/target/acquire", new { clientId = "client-dup", orderNo = "NALOG-2026-014", orderInstanceId = "mock-instance-NALOG-2026-014", leaseSeconds = 20 });
            string targetId = target.GetProperty("id").GetString()!;
            string photoId = "dup-delivery-photo-008";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, targetId, "NALOG-2026-014");
            await UploadAllAsync(phone, photoId, _jpeg12, 0);
            await CompleteAsync(phone, photoId);
            string deliveryId = phone.DeviceId + ":" + photoId;
            var list = await env.AdapterOk(HttpMethod.Get, "/adapter/v1/deliveries?status=pending");
            Assert(list.GetProperty("deliveries").EnumerateArray().Any(d => d.GetProperty("deliveryId").GetString() == deliveryId), "Delivery not pending");

            // Another instance must not be able to claim an automatic delivery owned by client-dup.
            var wrongOwner = await env.AdapterRaw(HttpMethod.Post, $"/adapter/v1/deliveries/{deliveryId}/claim", new { adapterId = "client-other" });
            Assert(wrongOwner.Status == 409 && wrongOwner.Body.GetProperty("error").GetString() == "target_conflict", $"Other client claim should be target_conflict, got {wrongOwner.Status} {wrongOwner.Text}");
            var claim = await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/deliveries/{deliveryId}/claim", new { adapterId = "client-dup" });
            string attemptId = claim.GetProperty("attemptId").GetString()!;
            var secondClaim = await env.AdapterRaw(HttpMethod.Post, $"/adapter/v1/deliveries/{deliveryId}/claim", new { adapterId = "client-dup" });
            Assert(secondClaim.Status == 409 && secondClaim.Body.GetProperty("error").GetString() == "delivery_claimed", "Second claim should be rejected as already claimed");
            var content = await env.AdapterContentBytesAsync(deliveryId, attemptId);
            Assert(content.Length == _jpeg12.Length && ShaHex(content) == _jpeg12Sha, "Content bytes mismatch");

            var ack = await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/deliveries/{deliveryId}/ack", new
            {
                attemptId, orderNo = "NALOG-2026-014", orderInstanceId = "mock-instance-NALOG-2026-014",
                photoKey = "nalog:NALOG-2026-014", sha256 = _jpeg12Sha, alreadyPresent = false, storedAtUtc = DateTimeOffset.UtcNow.ToString("O"),
            });
            Assert(ack.GetProperty("duplicateAck").GetBoolean() == false, "First ack should not be duplicate");
            var dupAck = await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/deliveries/{deliveryId}/ack", new
            {
                attemptId, orderNo = "NALOG-2026-014", orderInstanceId = "mock-instance-NALOG-2026-014",
                photoKey = "nalog:NALOG-2026-014", sha256 = _jpeg12Sha, alreadyPresent = false,
            });
            Assert(dupAck.GetProperty("duplicateAck").GetBoolean() == true, "Duplicate ack should be idempotent");
            var claimAfterAck = await env.AdapterRaw(HttpMethod.Post, $"/adapter/v1/deliveries/{deliveryId}/claim", new { adapterId = "client-dup" });
            Assert(claimAfterAck.Status == 409 && claimAfterAck.Body.GetProperty("error").GetString() == "delivery_completed", "Claim after ack should be delivery_completed");
            var manualAgain = await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/photos/{photoId}/manual-assign", new { deviceId = phone.DeviceId, orderNo = "NALOG-2026-014", orderInstanceId = "mock-instance-NALOG-2026-014" });
            Assert(manualAgain.GetProperty("photo").GetProperty("state").GetString() == "assigned" && manualAgain.GetProperty("photo").GetProperty("duplicateAck").GetBoolean(), "Manual assign of already assigned same order should be idempotent");
            var manualOther = await env.AdapterRaw(HttpMethod.Post, $"/adapter/v1/photos/{photoId}/manual-assign", new { deviceId = phone.DeviceId, orderNo = "NALOG-2026-015" });
            Assert(manualOther.Status == 409 && manualOther.Body.GetProperty("error").GetString() == "already_assigned", "Manual assign to other order must be rejected");
            var st = await env.AdminStateAsync();
            Assert(st.GetProperty("photos").EnumerateArray().Count(p => p.GetProperty("photoId").GetString() == photoId) == 1, "Duplicate photo records");
            Assert(FindDelivery(st, deliveryId)!.Value.GetProperty("attempts").GetInt32() == 1, "Duplicate claims incremented attempts");
            return "wrong-owner claim=409 target_conflict; second claim=409 delivery_claimed; ack + duplicate ack idempotent; no duplicate photo/delivery state";
        });

        await Run("T07_lost_ack_retry_no_duplicate", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 10, claimLeaseSeconds: 2);
            env.StartBridge();
            var mock = env.StartMock();
            var phone = await env.PairPhoneAsync("Lost ack phone");
            await mock.SetActiveOrderAsync("NALOG-2026-014");
            await WaitUntil(() => env.HasActiveTargetAsync("NALOG-2026-014"), 10000, "Target for lost-ack not acquired");
            var target = (await env.GetActiveTargetAsync())!.Value;
            string targetId = target.GetProperty("id").GetString()!;
            mock.DropNextAckOnce = true;
            string photoId = "lost-ack-photo-009";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, targetId, "NALOG-2026-014");
            await UploadAllAsync(phone, photoId, _jpeg12, 0);
            await CompleteAsync(phone, photoId);
            await WaitUntil(async () => mock.DroppedAcks >= 1 && mock.StoreEntries.Any(e => e.PhotoId == photoId), 10000, "Mock adapter did not simulate lost ACK");
            var stMid = await env.AdminStateAsync();
            var phMid = FindPhoto(stMid, photoId)!.Value;
            Assert(phMid.GetProperty("state").GetString() != "assigned", "Photo must not become assigned when ACK was lost");
            Assert(FindDelivery(stMid, phone.DeviceId + ":" + photoId)!.Value.GetProperty("state").GetString() == "claimed", "Delivery should remain claimed before retry");
            await WaitUntil(async () =>
            {
                var st = await env.AdminStateAsync();
                return FindPhoto(st, photoId)!.Value.GetProperty("state").GetString() == "assigned";
            }, 12000, "Lost-ACK delivery did not recover after claim expiry");
            var stEnd = await env.AdminStateAsync();
            var d = FindDelivery(stEnd, phone.DeviceId + ":" + photoId)!.Value;
            Assert(d.GetProperty("state").GetString() == "acked", "Delivery not acked after retry");
            Assert(d.GetProperty("attempts").GetInt32() >= 2, "Retry should claim a new attempt");
            Assert(d.GetProperty("alreadyPresent").GetBoolean(), "Retry ack should report alreadyPresent");
            Assert(mock.StoreEntries.Count(e => e.PhotoId == photoId) == 1, "Mock store duplicated lost-ACK photo");
            string mockFile = Path.Combine(mock.PhotosDir, mock.StoreEntries.Single(e => e.PhotoId == photoId).RelativePath.Replace('/', Path.DirectorySeparatorChar));
            Assert(ShaHex(await File.ReadAllBytesAsync(mockFile)) == _jpeg12Sha, "Mock stored original changed");
            string bridgeFile = Path.Combine(env.DataDir, "photos", phone.DeviceId, photoId + ".jpg");
            Assert(ShaHex(await File.ReadAllBytesAsync(bridgeFile)) == _jpeg12Sha, "Bridge original changed");
            await mock.SetActiveOrderAsync(null);
            return $"ACK dropped, delivery claimed (not assigned), retried after claim lease, attempts={d.GetProperty("attempts").GetInt32()}, alreadyPresent=true, one mock file, SHA preserved";
        });

        await Run("T08_mock_adapter_unavailable_keeps_original_and_manual_after_available", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 5, claimLeaseSeconds: 3);
            env.StartBridge();
            var mock = env.StartMock();
            var phone = await env.PairPhoneAsync("Unavailable adapter phone");
            await mock.SetActiveOrderAsync("NALOG-2026-014");
            await WaitUntil(() => env.HasActiveTargetAsync("NALOG-2026-014"), 10000, "Target not acquired");
            var target = (await env.GetActiveTargetAsync())!.Value;
            string targetId = target.GetProperty("id").GetString()!;
            await mock.SetAvailableAsync(false);
            await WaitUntil(async () => await env.GetActiveTargetAsync() == null, 8000, "Target not released when mock adapter went unavailable");
            string photoId = "unavailable-photo-010";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, targetId, "NALOG-2026-014");
            await UploadAllAsync(phone, photoId, _jpeg12, 0);
            var done = await CompleteAsync(phone, photoId);
            Assert(done.GetProperty("state").GetString() == "unassigned", "Photo must be unassigned when target released");
            var st0 = await env.AdminStateAsync();
            Assert(FindPhoto(st0, photoId)!.Value.GetProperty("state").GetString() == "unassigned", "No automatic assignment while adapter unavailable");
            string bridgeFile = Path.Combine(env.DataDir, "photos", phone.DeviceId, photoId + ".jpg");
            Assert(File.Exists(bridgeFile) && ShaHex(await File.ReadAllBytesAsync(bridgeFile)) == _jpeg12Sha, "Original not kept while adapter unavailable");
            await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/photos/{photoId}/manual-assign", new { deviceId = phone.DeviceId, orderNo = "NALOG-2026-015", orderInstanceId = "mock-instance-NALOG-2026-015" });
            await Task.Delay(500);
            var st1 = await env.AdminStateAsync();
            Assert(FindPhoto(st1, photoId)!.Value.GetProperty("state").GetString() == "unassigned", "Photo must wait while mock adapter unavailable");
            Assert(FindDelivery(st1, phone.DeviceId + ":" + photoId)!.Value.GetProperty("state").GetString() == "pending", "Manual delivery should remain pending");
            Assert(mock.StoreEntries.Length == 0, "Unavailable mock adapter must not store");
            await mock.SetAvailableAsync(true);
            await WaitUntil(async () => FindPhoto(await env.AdminStateAsync(), photoId)!.Value.GetProperty("state").GetString() == "assigned", 10000, "Photo not assigned after adapter became available");
            var st2 = await env.AdminStateAsync();
            Assert(FindPhoto(st2, photoId)!.Value.GetProperty("orderNo").GetString() == "NALOG-2026-015", "Assigned order mismatch");
            Assert(mock.StoreEntries.Any(e => e.PhotoId == photoId && e.OrderNo == "NALOG-2026-015" && e.Sha256 == _jpeg12Sha), "Mock store entry mismatch");
            await mock.SetActiveOrderAsync(null);
            return "mock unavailable released target -> unassigned/no auto; manual delivery waited pending; adapter available -> ACK -> assigned NALOG-2026-015; original kept";
        });

        await Run("T09_target_change_during_upload_no_retarget", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 15, claimLeaseSeconds: 5);
            env.StartBridge();
            var mock = env.StartMock();
            var phone = await env.PairPhoneAsync("Target switch upload phone");
            await mock.SetActiveOrderAsync("NALOG-2026-014");
            await WaitUntil(() => env.HasActiveTargetAsync("NALOG-2026-014"), 10000, "Target 014 not acquired");
            var t1 = (await env.GetActiveTargetAsync())!.Value;
            string targetId1 = t1.GetProperty("id").GetString()!;
            string photoId = "target-switch-upload-011";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, targetId1, "NALOG-2026-014");
            await UploadRangeAsync(phone, photoId, _jpeg12, 0, 3 * 512 * 1024);
            await mock.SetActiveOrderAsync("NALOG-2026-015");
            await WaitUntil(() => env.HasActiveTargetAsync("NALOG-2026-015"), 10000, "Target 015 not acquired");
            var t2 = (await env.GetActiveTargetAsync())!.Value;
            Assert(t2.GetProperty("id").GetString() != targetId1, "Target id unexpectedly reused");
            await UploadAllAsync(phone, photoId, _jpeg12, 3 * 512 * 1024);
            var done = await CompleteAsync(phone, photoId);
            Assert(done.GetProperty("state").GetString() == "unassigned" && done.GetProperty("reason").GetString() == "target_changed", $"Expected unassigned/target_changed, got {done.GetProperty("state")}/{done.GetProperty("reason")}");
            await Task.Delay(250);
            var st = await env.AdminStateAsync();
            var ph = FindPhoto(st, photoId)!.Value;
            Assert(ph.GetProperty("orderNo").ValueKind == JsonValueKind.Null, "Photo must not be assigned to new target");
            Assert(mock.StoreEntries.Length == 0, "Changed target must not receive auto delivery");
            Assert(ShaHex(await File.ReadAllBytesAsync(Path.Combine(env.DataDir, "photos", phone.DeviceId, photoId + ".jpg"))) == _jpeg12Sha, "Original changed");
            await mock.SetActiveOrderAsync(null);
            return "target changed during upload chunks -> complete unassigned/target_changed, no auto retarget, mock store empty, SHA preserved";
        });

        await Run("T10_target_change_during_delivery_cancels_auto_delivery", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 20, claimLeaseSeconds: 5);
            env.StartBridge();
            var phone = await env.PairPhoneAsync("Target switch delivery phone");
            var t1 = await env.AdapterOk(HttpMethod.Post, "/adapter/v1/target/acquire", new { clientId = "client-switch", orderNo = "NALOG-2026-014", orderInstanceId = "mock-instance-NALOG-2026-014", leaseSeconds = 20 });
            string targetId1 = t1.GetProperty("id").GetString()!;
            string photoId = "target-switch-delivery-012";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, targetId1, "NALOG-2026-014");
            await UploadAllAsync(phone, photoId, _jpeg12, 0);
            await CompleteAsync(phone, photoId);
            string deliveryId = phone.DeviceId + ":" + photoId;
            var claim = await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/deliveries/{deliveryId}/claim", new { adapterId = "client-switch" });
            string attemptId = claim.GetProperty("attemptId").GetString()!;
            Assert(claim.GetProperty("state").GetString() == "claimed", "Claim state mismatch");
            // Same client changes active target while delivery is claimed.
            var t2 = await env.AdapterOk(HttpMethod.Post, "/adapter/v1/target/acquire", new { clientId = "client-switch", orderNo = "NALOG-2026-015", orderInstanceId = "mock-instance-NALOG-2026-015", leaseSeconds = 20 });
            Assert(t2.GetProperty("id").GetString() != targetId1, "New target id expected");
            var contentResp = await env.AdapterRaw(HttpMethod.Get, $"/adapter/v1/deliveries/{deliveryId}/content?attemptId={attemptId}");
            Assert(contentResp.Status == 409, $"Content after target change should be 409, got {contentResp.Status}");
            var ackResp = await env.AdapterRaw(HttpMethod.Post, $"/adapter/v1/deliveries/{deliveryId}/ack", new
            {
                attemptId, orderNo = "NALOG-2026-014", orderInstanceId = "mock-instance-NALOG-2026-014",
                photoKey = "nalog:NALOG-2026-014", sha256 = _jpeg12Sha, alreadyPresent = false,
            });
            Assert(ackResp.Status == 409, $"ACK after target change should be 409, got {ackResp.Status}");
            var st = await env.AdminStateAsync();
            var ph = FindPhoto(st, photoId)!.Value;
            Assert(ph.GetProperty("state").GetString() == "unassigned", "Photo must not be assigned after target change during delivery");
            Assert(ph.GetProperty("reason").GetString() == "target_changed", $"Expected target_changed reason, got {ph.GetProperty("reason").GetString()}");
            var d = FindDelivery(st, deliveryId)!.Value;
            Assert(d.GetProperty("state").GetString() == "cancelled", "Delivery should be cancelled");
            Assert(ShaHex(await File.ReadAllBytesAsync(Path.Combine(env.DataDir, "photos", phone.DeviceId, photoId + ".jpg"))) == _jpeg12Sha, "Original changed");
            return "claimed automatic delivery cancelled by target change; content=409, ack=409, photo unassigned/target_changed, never assigned";
        });

        await Run("T11_multiple_client_instances_no_shared_target", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 2, claimLeaseSeconds: 3);
            env.StartBridge();
            var mockA = env.StartMock("mock-instance-A");
            var mockB = env.StartMock("mock-instance-B");
            var phone = await env.PairPhoneAsync("Multi-instance phone");
            await mockA.SetActiveOrderAsync("NALOG-2026-014");
            await WaitUntil(() => env.HasActiveTargetAsync("NALOG-2026-014"), 10000, "Instance A did not acquire target");
            var targetA = (await env.GetActiveTargetAsync())!.Value;
            string targetIdA = targetA.GetProperty("id").GetString()!;
            Assert(targetA.GetProperty("clientId").GetString() == "mock-instance-A", "Target owner mismatch");
            await mockB.SetActiveOrderAsync("NALOG-2026-015");
            await WaitUntil(() => Task.FromResult(mockB.TargetConflicts >= 1), 8000, "Instance B did not observe target conflict");

            // Instance B explicitly tries to acquire/steal target while A's lease is alive.
            var conflict = await env.AdapterRaw(HttpMethod.Post, "/adapter/v1/target/acquire", new { clientId = "mock-instance-B", orderNo = "NALOG-2026-015", orderInstanceId = "mock-instance-NALOG-2026-015", leaseSeconds = 5 });
            Assert(conflict.Status == 409 && conflict.Body.GetProperty("error").GetString() == "target_conflict", $"Expected target_conflict, got {conflict.Status} {conflict.Text}");
            var wrongHeartbeat = await env.AdapterRaw(HttpMethod.Post, "/adapter/v1/target/heartbeat", new { clientId = "mock-instance-B", targetId = targetIdA, leaseSeconds = 5 });
            Assert(wrongHeartbeat.Status == 409 && wrongHeartbeat.Body.GetProperty("error").GetString() == "target_mismatch", "Instance B heartbeat on A target should fail");
            var wrongRelease = await env.AdapterRaw(HttpMethod.Post, "/adapter/v1/target/release", new { clientId = "mock-instance-B", targetId = targetIdA, reason = "steal" });
            Assert(wrongRelease.Status == 409, "Instance B release of A target should fail");
            var st = await env.AdminStateAsync();
            Assert(st.GetProperty("activeTarget").ValueKind != JsonValueKind.Null && st.GetProperty("activeTarget").GetProperty("id").GetString() == targetIdA, "Instance A target was stolen");

            // Start an automatic delivery for A's target; B may not claim/process it.
            string photoId = "multi-instance-photo-013";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, targetIdA, "NALOG-2026-014");
            await UploadAllAsync(phone, photoId, _jpeg12, 0);
            await CompleteAsync(phone, photoId);
            string deliveryId = phone.DeviceId + ":" + photoId;
            var claimB = await env.AdapterRaw(HttpMethod.Post, $"/adapter/v1/deliveries/{deliveryId}/claim", new { adapterId = "mock-instance-B" });
            Assert(claimB.Status == 409 && claimB.Body.GetProperty("error").GetString() == "target_conflict", "Non-owner instance B must not claim automatic delivery");
            await WaitUntil(async () => FindPhoto(await env.AdminStateAsync(), photoId)!.Value.GetProperty("state").GetString() == "assigned", 12000, "Owner instance A did not deliver automatic photo");
            Assert(mockB.TargetConflicts >= 1, "Expected observed target conflict in non-owner mock B");
            Assert(mockB.StoreEntries.All(e => e.PhotoId != photoId), "Non-owner mock B must not store/ack photo");

            // After A explicitly releases, B can acquire a new target id.
            await mockA.SetActiveOrderAsync(null);
            await WaitUntil(() => env.HasActiveTargetAsync("NALOG-2026-015"), 12000, "Instance B could not acquire target after release");
            var targetB = (await env.GetActiveTargetAsync())!.Value;
            Assert(targetB.GetProperty("clientId").GetString() == "mock-instance-B" && targetB.GetProperty("id").GetString() != targetIdA, "Instance B new target mismatch");
            await mockB.SetActiveOrderAsync(null);
            return "target conflict rejected for second instance; owner A keeps lease/delivery; explicit release lets B acquire new target id; conflicts observed";
        });

        await Run("T12_manual_assignment_missing_order_rejected_then_valid", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 10, claimLeaseSeconds: 3);
            env.StartBridge();
            var mock = env.StartMock();
            var phone = await env.PairPhoneAsync("Manual missing order phone");
            string photoId = "manual-missing-order-014";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, null, null);
            await UploadAllAsync(phone, photoId, _jpeg12, 0);
            var done = await CompleteAsync(phone, photoId);
            Assert(done.GetProperty("reason").GetString() == "no_active_target", "Expected no_active_target");
            await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/photos/{photoId}/manual-assign", new { deviceId = phone.DeviceId, orderNo = "NEPOSTOJECI-999", orderInstanceId = "none" });
            await WaitUntil(async () =>
            {
                var st = await env.AdminStateAsync();
                var d = FindDelivery(st, phone.DeviceId + ":" + photoId);
                return d != null && d.Value.GetProperty("state").GetString() == "failed";
            }, 10000, "Mock adapter did not NACK missing order");
            var st1 = await env.AdminStateAsync();
            var ph1 = FindPhoto(st1, photoId)!.Value;
            Assert(ph1.GetProperty("state").GetString() == "unassigned" && ph1.GetProperty("reason").GetString() == "order_missing", "Missing order must leave photo unassigned/order_missing");
            Assert(mock.StoreEntries.Length == 0, "Missing order must not create mock store entry");
            await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/photos/{photoId}/manual-assign", new { deviceId = phone.DeviceId, orderNo = "NALOG-2026-014", orderInstanceId = "mock-instance-NALOG-2026-014" });
            await WaitUntil(async () => FindPhoto(await env.AdminStateAsync(), photoId)!.Value.GetProperty("state").GetString() == "assigned", 10000, "Retry with valid order did not complete");
            var st2 = await env.AdminStateAsync();
            Assert(FindPhoto(st2, photoId)!.Value.GetProperty("orderNo").GetString() == "NALOG-2026-014", "Valid manual order mismatch");
            Assert(mock.StoreEntries.Count(e => e.PhotoId == photoId) == 1 && mock.StoreEntries[0].OrderNo == "NALOG-2026-014", "Mock store valid order entry mismatch");
            return "manual assign to nonexistent order -> mock NACK order_missing, still unassigned/no store; manual assign to NALOG-2026-014 -> ACK assigned";
        });

        await Run("T13_original_sha_preserved_and_13mp_rejected", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 15, claimLeaseSeconds: 5);
            env.StartBridge();
            var mock = env.StartMock();
            var phone = await env.PairPhoneAsync("SHA proof phone");
            string photoId = "sha-original-photo-015";
            await InitUploadAsync(phone, photoId, _jpeg12, 4000, 3000, null, null);
            await UploadAllAsync(phone, photoId, _jpeg12, 0);
            await CompleteAsync(phone, photoId);
            string bridgeFile = Path.Combine(env.DataDir, "photos", phone.DeviceId, photoId + ".jpg");
            Assert(File.Exists(bridgeFile), "Bridge original file missing");
            string bridgeSha = ShaHex(await File.ReadAllBytesAsync(bridgeFile));
            Assert(bridgeSha == _jpeg12Sha, "Bridge original SHA mismatch");
            await env.AdapterOk(HttpMethod.Post, $"/adapter/v1/photos/{photoId}/manual-assign", new { deviceId = phone.DeviceId, orderNo = "NALOG-2026-014", orderInstanceId = "mock-instance-NALOG-2026-014" });
            await WaitUntil(async () => FindPhoto(await env.AdminStateAsync(), photoId)!.Value.GetProperty("state").GetString() == "assigned", 10000, "Manual SHA proof delivery failed");
            var entry = mock.StoreEntries.Single(e => e.PhotoId == photoId);
            string mockFile = Path.Combine(mock.PhotosDir, entry.RelativePath.Replace('/', Path.DirectorySeparatorChar));
            string mockSha = ShaHex(await File.ReadAllBytesAsync(mockFile));
            Assert(mockSha == _jpeg12Sha, "Mock stored SHA mismatch");
            Assert(entry.Sha256 == _jpeg12Sha, "Mock store JSON SHA mismatch");
            Assert(ShaHex(await File.ReadAllBytesAsync(bridgeFile)) == _jpeg12Sha, "Bridge original changed after ACK");
            var stState = await env.AdminRawJsonAsync();
            Assert(stState.Contains(_jpeg12Sha), "State journal missing SHA-256");

            // 13 MP JPEG metadata lie must still be rejected.
            string photoId13 = "sha-reject-13mp-016";
            await InitUploadAsync(phone, photoId13, _jpeg13, 4000, 3000, null, null);
            await UploadAllAsync(phone, photoId13, _jpeg13, 0);
            var resp13 = await CompleteRawAsync(phone, photoId13);
            Assert(resp13.Status == 422 && resp13.Body.TryGetProperty("error", out var e13) && e13.GetString() == "invalid_jpeg", "13MP JPEG was not rejected with invalid_jpeg");
            var st2 = await env.AdminStateAsync();
            var ph13 = FindPhoto(st2, photoId13)!.Value;
            Assert(ph13.GetProperty("state").GetString() == "rejected" && ph13.GetProperty("reason").GetString() == "invalid_jpeg", "Rejected photo state mismatch");
            Assert(!Directory.EnumerateFiles(Path.Combine(env.DataDir, "photos"), photoId13 + ".jpg", SearchOption.AllDirectories).Any(), "Rejected JPEG stored as original");
            await File.WriteAllTextAsync(Path.Combine(Artifacts, "sha256-proof.txt"),
                $"BRIDGE {bridgeSha}  {bridgeFile}{Environment.NewLine}MOCK   {mockSha}  {mockFile}{Environment.NewLine}ORIGINAL {ShaHex(_jpeg12)}  {TestJpegPath}{Environment.NewLine}");
            return $"original SHA-256 preserved at bridge+mock; 13MP JPEG rejected 422 invalid_jpeg and not stored";
        });

        await Run("T14_adapter_api_auth_loopback_and_dpapi_token_persistence", async () =>
        {
            await using var env = new Env(targetLeaseSeconds: 15, claimLeaseSeconds: 5, dynamicAdapterToken: true);
            env.StartBridge();
            // Generate/read DPAPI token through the same per-user mechanism used by the product.
            string token = AdapterTokenStore.LoadOrCreate(env.DataDir, null);
            string tokenFile = Path.Combine(env.DataDir, AdapterTokenStore.FileName);
            Assert(File.Exists(tokenFile), "adapter.token file missing");
            string raw = Convert.ToBase64String(File.ReadAllBytes(tokenFile));
            Assert(!raw.Contains(token, StringComparison.OrdinalIgnoreCase) && !Encoding.UTF8.GetString(File.ReadAllBytes(tokenFile)).Contains(token), "Adapter token was stored in plaintext");
            Assert(token == env.AdapterToken, "Adapter token readback mismatch");

            var noToken = await env.AdapterRawWithToken(HttpMethod.Get, "/adapter/v1/status", null, "");
            Assert(noToken.Status == 403, $"Adapter API without token should be 403, got {noToken.Status}");
            var wrongToken = await env.AdapterRawWithToken(HttpMethod.Get, "/adapter/v1/status", null, new string('f', 64));
            Assert(wrongToken.Status == 403, "Adapter API with wrong token should be 403");
            var ok = await env.AdapterRawWithToken(HttpMethod.Get, "/adapter/v1/status", null, token);
            Assert(ok.Status == 200, "Adapter API with valid token should be 200");
            Assert(ok.Body.GetProperty("bridgeId").GetString() == env.AdminStateAsync().Result.GetProperty("bridgeId").GetString(), "Adapter status bridgeId mismatch");

            // Adapter routes must never be exposed on the private-LAN HTTPS listener.
            var lanProbe = await env.RawHttpsAsync(HttpMethod.Get, "/adapter/v1/status", null, pin: env.ServerPin, adminToken: null);
            Assert(lanProbe.Status == 404, $"Adapter route on LAN HTTPS port should be 404, got {lanProbe.Status}");
            var adminNoToken = await env.RawHttpsAsync(HttpMethod.Get, "/admin/state", null, pin: env.ServerPin, adminToken: null);
            Assert(adminNoToken.Status == 403, "Admin API without token should be 403");

            // Restart Bridge without --adapter-token: persisted DPAPI token must remain valid.
            env.KillBridge();
            await Task.Delay(250);
            env.StartBridge();
            var afterRestart = await env.AdapterRawWithToken(HttpMethod.Get, "/adapter/v1/status", null, token);
            Assert(afterRestart.Status == 200, "Persisted DPAPI adapter token rejected after restart");
            return "adapter API loopback+token enforced (no/wrong token=403), hidden on LAN listener (404), admin token required, DPAPI token persisted across restart without plaintext";
        });

        int passed = Results.Count(r => r.Passed);
        int failed = Results.Count(r => !r.Passed);
        Console.WriteLine();
        Console.WriteLine($"RESULT: {passed} passed, {failed} failed, {Results.Count} total");
        var json = JsonSerializer.Serialize(new
        {
            generatedAt = DateTimeOffset.UtcNow,
            platform = Environment.OSVersion.ToString(),
            dotnet = Environment.Version.ToString(),
            passed,
            failed,
            total = Results.Count,
            results = Results,
            log = Log,
        }, new JsonSerializerOptions(Json) { WriteIndented = true });
        await File.WriteAllTextAsync(Path.Combine(Artifacts, "phase1-test-results.json"), json);
        await File.WriteAllTextAsync(Path.Combine(Artifacts, "phase1-test-log.txt"), string.Join(Environment.NewLine, Log));
        return failed == 0 ? 0 : 1;
    }

    private static async Task Run(string name, Func<Task<string>> test)
    {
        var sw = Stopwatch.StartNew();
        Console.WriteLine($"[RUN ] {name}");
        try
        {
            string detail = await test();
            sw.Stop();
            Results.Add(new TestResult(name, true, detail, sw.ElapsedMilliseconds));
            Console.WriteLine($"[PASS] {name} ({sw.ElapsedMilliseconds} ms): {detail}");
            lock (Log) Log.Add($"PASS {name} ({sw.ElapsedMilliseconds} ms): {detail}");
        }
        catch (Exception ex)
        {
            sw.Stop();
            Results.Add(new TestResult(name, false, ex.ToString(), sw.ElapsedMilliseconds));
            Console.WriteLine($"[FAIL] {name} ({sw.ElapsedMilliseconds} ms): {ex}");
            lock (Log) Log.Add($"FAIL {name} ({sw.ElapsedMilliseconds} ms): {ex}");
        }
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException("ASSERT FAILED: " + message);
    }

    private static void AssertOffer(JsonElement offer, Env env)
    {
        string token = offer.GetProperty("token").GetString()!;
        string uri = offer.GetProperty("uri").GetString()!;
        byte[] png = Convert.FromBase64String(offer.GetProperty("qrPngBase64").GetString()!);
        Assert(png.Length > 500 && png[0] == 0x89 && png[1] == 0x50 && png[2] == 0x4E && png[3] == 0x47, "QR PNG invalid");
        var u = new Uri(uri);
        Assert(u.Scheme == "ekspertiza-cam" && u.Host == "pair", "QR URI scheme mismatch");
        var q = ParseQuery(u.Query);
        Assert(q["id"] == env.BridgeId && q["fp"] == env.ServerPin && q["port"] == env.Port.ToString(), "QR metadata mismatch");
        Assert(q["token"] == token && token.Length >= 32, "QR token mismatch");
    }

    private static Dictionary<string, string> ParseQuery(string query)
    {
        var d = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var part in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var kv = part.Split('=', 2);
            d[Uri.UnescapeDataString(kv[0])] = kv.Length > 1 ? Uri.UnescapeDataString(kv[1]) : "";
        }
        return d;
    }

    private static JsonElement? FindPhoto(JsonElement state, string photoId)
    {
        foreach (var p in state.GetProperty("photos").EnumerateArray())
            if (p.GetProperty("photoId").GetString() == photoId) return p.Clone();
        return null;
    }

    private static JsonElement? FindDelivery(JsonElement state, string deliveryId)
    {
        foreach (var d in state.GetProperty("deliveries").EnumerateArray())
            if (d.GetProperty("deliveryId").GetString() == deliveryId) return d.Clone();
        return null;
    }

    private static async Task WaitUntil(Func<Task<bool>> condition, int timeoutMs, string message)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (DateTime.UtcNow < deadline)
        {
            try { if (await condition()) return; } catch { }
            await Task.Delay(80);
        }
        throw new TimeoutException(message);
    }

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null)
        {
            if (Directory.Exists(Path.Combine(dir.FullName, "bridge"))
                && Directory.Exists(Path.Combine(dir.FullName, "testdata"))
                && Directory.Exists(Path.Combine(dir.FullName, "packaging")))
                return dir.FullName;
            dir = dir.Parent;
        }
        throw new InvalidOperationException("Camera source root not found from " + AppContext.BaseDirectory);
    }

    private static string ResolveDotnet()
    {
        string? env = Environment.GetEnvironmentVariable("DOTNET_HOST_PATH");
        if (!string.IsNullOrWhiteSpace(env) && File.Exists(env)) return env;
        string userDotnet = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".dotnet", "dotnet.exe");
        if (File.Exists(userDotnet)) return userDotnet;
        return "dotnet";
    }

    private static string ShaHex(byte[] data) => Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();

    private static string ComputePin(X509Certificate2 cert)
    {
        using var ec = cert.GetECDsaPublicKey();
        if (ec != null) return Convert.ToHexString(SHA256.HashData(ec.ExportSubjectPublicKeyInfo())).ToLowerInvariant();
        using var rsa = cert.GetRSAPublicKey();
        return Convert.ToHexString(SHA256.HashData(rsa!.ExportSubjectPublicKeyInfo())).ToLowerInvariant();
    }

    private static X509Certificate2 CreateClientCert(string name)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var req = new CertificateRequest("CN=" + name + "-" + Guid.NewGuid().ToString("N")[..8], key, HashAlgorithmName.SHA256);
        req.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
        req.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature, true));
        req.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new Oid("1.3.6.1.5.5.7.3.2") }, false));
        using var ephemeral = req.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(7));
        string password = Convert.ToBase64String(RandomNumberGenerator.GetBytes(24));
        byte[] pfx = ephemeral.Export(X509ContentType.Pkcs12, password);
        return X509CertificateLoader.LoadPkcs12(pfx, password, X509KeyStorageFlags.UserKeySet | X509KeyStorageFlags.Exportable);
    }

    private static HttpClient CreatePinnedClient(string baseUrl, string expectedPin, X509Certificate2? clientCert)
    {
        var h = new HttpClientHandler
        {
            UseProxy = false,
            SslProtocols = SslProtocols.Tls12,
            ServerCertificateCustomValidationCallback = (_, cert, _, _) =>
            {
                try { return cert != null && ComputePin(cert) == expectedPin; }
                catch { return false; }
            },
        };
        if (clientCert != null) h.ClientCertificates.Add(clientCert);
        return new HttpClient(h) { BaseAddress = new Uri(baseUrl), Timeout = TimeSpan.FromSeconds(30) };
    }

    private static HttpClient CreateProbeClient(string baseUrl)
    {
        var h = new HttpClientHandler
        {
            UseProxy = false,
            SslProtocols = SslProtocols.Tls12,
            ServerCertificateCustomValidationCallback = (_, _, _, _) => true,
        };
        return new HttpClient(h) { BaseAddress = new Uri(baseUrl), Timeout = TimeSpan.FromSeconds(30) };
    }

    private static async Task<JsonElement> InitUploadAsync(Phone phone, string photoId, byte[] data, int width, int height, string? targetId, string? orderNo)
    {
        var body = new { photoId, size = data.LongLength, sha256 = ShaHex(data), width, height, targetId, orderNo };
        var res = await phone.SendJsonAsync(HttpMethod.Post, "/v1/uploads", body);
        Assert(res.Status == 200, $"Init upload failed: {res.Status} {res.Text}");
        return res.Body;
    }

    private static async Task<JsonElement> PutChunkAsync(Phone phone, string photoId, byte[] data, long offset, int length)
    {
        int count = (int)Math.Min(length, data.Length - offset);
        var content = new ByteArrayContent(data, (int)offset, count);
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/octet-stream");
        var res = await phone.SendRawAsync(HttpMethod.Put, $"/v1/uploads/{photoId}?offset={offset}", content);
        Assert(res.Status == 200, $"Put chunk failed at {offset}: {res.Status} {res.Text}");
        return res.Body;
    }

    private static async Task UploadRangeAsync(Phone phone, string photoId, byte[] data, long from, long to, int chunk = 512 * 1024)
    {
        for (long offset = from; offset < to;)
        {
            int n = (int)Math.Min(chunk, Math.Min(to, data.Length) - offset);
            if (n <= 0) break;
            await PutChunkAsync(phone, photoId, data, offset, n);
            offset += n;
        }
    }

    private static Task UploadAllAsync(Phone phone, string photoId, byte[] data, long from) => UploadRangeAsync(phone, photoId, data, from, data.LongLength);

    private static async Task<JsonElement> CompleteAsync(Phone phone, string photoId)
    {
        var res = await CompleteRawAsync(phone, photoId);
        Assert(res.Status == 200, $"Complete failed: {res.Status} {res.Text}");
        return res.Body;
    }

    private static async Task<HttpResult> CompleteRawAsync(Phone phone, string photoId)
        => await phone.SendRawAsync(HttpMethod.Post, $"/v1/uploads/{photoId}/complete", null);

    private sealed record TestResult(string Name, bool Passed, string Detail, long ElapsedMs);
    private sealed record HttpResult(int Status, JsonElement Body, string Text);

    private sealed class Phone : IDisposable
    {
        public string Name { get; }
        public string DeviceId { get; }
        public string CertPem { get; }
        public HttpClient Client { get; }
        private readonly X509Certificate2 _cert;

        public Phone(string name, string deviceId, X509Certificate2 cert, HttpClient client)
        {
            Name = name;
            DeviceId = deviceId;
            _cert = cert;
            CertPem = cert.ExportCertificatePem();
            Client = client;
        }

        public async Task<HttpResult> SendJsonAsync(HttpMethod method, string path, object body)
        {
            using var req = new HttpRequestMessage(method, path) { Content = JsonContent.Create(body, options: Json) };
            return await SendAsync(req);
        }

        public async Task<HttpResult> SendRawAsync(HttpMethod method, string path, HttpContent? content)
        {
            using var req = new HttpRequestMessage(method, path) { Content = content };
            return await SendAsync(req);
        }

        public async Task<JsonElement> GetJsonAsync(string path)
        {
            var res = await SendRawAsync(HttpMethod.Get, path, null);
            Assert(res.Status == 200, $"GET {path} failed: {res.Status} {res.Text}");
            return res.Body;
        }

        private async Task<HttpResult> SendAsync(HttpRequestMessage req)
        {
            using var resp = await Client.SendAsync(req);
            string text = await resp.Content.ReadAsStringAsync();
            JsonElement root = default;
            if (!string.IsNullOrWhiteSpace(text))
            {
                try { using var doc = JsonDocument.Parse(text); root = doc.RootElement.Clone(); } catch { }
            }
            return new HttpResult((int)resp.StatusCode, root, text);
        }

        public void Dispose()
        {
            Client.Dispose();
            _cert.Dispose();
        }
    }

    private sealed class Env : IAsyncDisposable
    {
        public string DataDir { get; }
        public int Port { get; }
        public int AdapterPort { get; }
        public string AdminToken { get; } = "test-admin-" + Guid.NewGuid().ToString("N");
        public string AdapterToken { get; private set; }
        public bool DynamicAdapterToken { get; }
        public string BridgeId { get; private set; } = "";
        public string ServerPin { get; private set; } = "";
        public string BaseUrl => $"https://127.0.0.1:{Port}";
        public string AdapterBaseUrl => $"http://127.0.0.1:{AdapterPort}";
        public string AdapterTokenHeader => AdapterToken;
        private readonly int _claimLeaseSeconds;
        private readonly List<string> _bridgeLog = new();
        private readonly List<MockEkspertizaAdapter> _mocks = new();
        private readonly HttpClient _adapterHttp;
        private readonly HttpClient _probeHttp;
        private Process? _bridge;
        private int _targetLeaseSecondsField;

        public Env(int targetLeaseSeconds = 15, int claimLeaseSeconds = 5, bool dynamicAdapterToken = false)
        {
            DataDir = Path.Combine(Path.GetTempPath(), "ekp-phase1-tests-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(DataDir);
            Port = FreeTcpPort();
            AdapterPort = FreeTcpPort();
            while (AdapterPort == Port) AdapterPort = FreeTcpPort();
            _targetLeaseSecondsField = targetLeaseSeconds;
            _claimLeaseSeconds = claimLeaseSeconds;
            DynamicAdapterToken = dynamicAdapterToken;
            AdapterToken = dynamicAdapterToken ? "" : "test-adapter-" + Guid.NewGuid().ToString("N");
            _adapterHttp = new HttpClient(new HttpClientHandler { UseProxy = false }) { BaseAddress = new Uri(AdapterBaseUrl), Timeout = TimeSpan.FromSeconds(30) };
            _probeHttp = CreateProbeClient(BaseUrl);
            if (!dynamicAdapterToken) _adapterHttp.DefaultRequestHeaders.TryAddWithoutValidation("X-Bridge-Adap" + "ter-Token", AdapterToken);
        }

        public void StartBridge()
        {
            if (_bridge != null && !_bridge.HasExited) return;
            var psi = new ProcessStartInfo
            {
                FileName = DotnetHost,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true,
                WorkingDirectory = RepoRoot,
            };
            psi.ArgumentList.Add(BridgeDll);
            foreach (var a in new[]
            {
                "--headless", "--data-dir", DataDir, "--port", Port.ToString(), "--adapter-port", AdapterPort.ToString(),
                "--host", "127.0.0.1", "--no-mdns", "--admin-token", AdminToken,
                "--target-lease-seconds", _targetLeaseSecondsField.ToString(), "--claim-lease-seconds", _claimLeaseSeconds.ToString(),
            }) psi.ArgumentList.Add(a);
            if (!DynamicAdapterToken)
            {
                psi.ArgumentList.Add("--adapter-token");
                psi.ArgumentList.Add(AdapterToken);
            }
            _bridge = Process.Start(psi) ?? throw new InvalidOperationException("Could not start bridge process");
            _bridge.OutputDataReceived += (_, e) => { if (e.Data != null) lock (_bridgeLog) _bridgeLog.Add("OUT " + e.Data); };
            _bridge.ErrorDataReceived += (_, e) => { if (e.Data != null) lock (_bridgeLog) _bridgeLog.Add("ERR " + e.Data); };
            _bridge.BeginOutputReadLine();
            _bridge.BeginErrorReadLine();
            WaitReady().GetAwaiter().GetResult();
        }

        public void KillBridge()
        {
            var p = _bridge;
            _bridge = null;
            if (p == null) return;
            try { if (!p.HasExited) p.Kill(entireProcessTree: true); } catch { }
            try { p.WaitForExit(5000); } catch { }
            p.Dispose();
            WaitPortClosed(Port, 5000);
            WaitPortClosed(AdapterPort, 5000);
        }

        private async Task WaitReady()
        {
            for (int i = 0; i < 120; i++)
            {
                if (_bridge?.HasExited == true)
                    throw new InvalidOperationException("Bridge exited early:\n" + string.Join('\n', SnapshotBridgeLog().TakeLast(40)));
                try
                {
                    using var req = new HttpRequestMessage(HttpMethod.Get, "/admin/state");
                    req.Headers.Add("X-Admin-Token", AdminToken);
                    using var resp = await _probeHttp.SendAsync(req);
                    if (resp.IsSuccessStatusCode)
                    {
                        string text = await resp.Content.ReadAsStringAsync();
                        using var doc = JsonDocument.Parse(text);
                        BridgeId = doc.RootElement.GetProperty("bridgeId").GetString() ?? "";
                        ServerPin = doc.RootElement.GetProperty("serverPin").GetString() ?? "";
                        if (DynamicAdapterToken)
                            AdapterToken = AdapterTokenStore.LoadOrCreate(DataDir, null);
                        // Confirm the adapter listener is also up.
                        var ar = await AdapterRawWithToken(HttpMethod.Get, "/adapter/v1/status", null, AdapterToken);
                        if (ar.Status == 200) return;
                    }
                }
                catch { }
                await Task.Delay(120);
            }
            throw new TimeoutException("Bridge did not become ready. Log:\n" + string.Join('\n', SnapshotBridgeLog().TakeLast(60)));
        }

        private string[] SnapshotBridgeLog() { lock (_bridgeLog) return _bridgeLog.ToArray(); }

        public MockEkspertizaAdapter StartMock(string? clientId = null)
        {
            var mock = new MockEkspertizaAdapter(DataDir, AdapterBaseUrl, AdapterToken, clientId, msg => { lock (Log) Log.Add("MOCK " + msg); })
            {
                PollIntervalMs = 70,
                TargetLeaseSeconds = _targetLeaseSecondsField,
                HeartbeatIntervalMs = Math.Max(150, _targetLeaseSecondsField * 1000 / 4),
            };
            mock.StartAsync().GetAwaiter().GetResult();
            _mocks.Add(mock);
            return mock;
        }

        public async Task<Phone> PairPhoneAsync(string name)
        {
            var cert = CreateClientCert(name);
            var offer = await AdminOk(HttpMethod.Post, "/admin/pairing/offer", new { });
            AssertOffer(offer, this);
            string token = offer.GetProperty("token").GetString()!;
            using var pairingClient = CreatePinnedClient(BaseUrl, ServerPin, null);
            var body = new { token, deviceName = name, clientCertPem = cert.ExportCertificatePem() };
            using var resp = await pairingClient.PostAsJsonAsync("/v1/pair", body, Json);
            string text = await resp.Content.ReadAsStringAsync();
            Assert(resp.IsSuccessStatusCode, $"Pairing failed: {(int)resp.StatusCode} {text}");
            using var doc = JsonDocument.Parse(text);
            string deviceId = doc.RootElement.GetProperty("deviceId").GetString()!;
            // One-time pairing token must be rejected on replay.
            using var replay = await pairingClient.PostAsJsonAsync("/v1/pair", new { token, deviceName = "Replay", clientCertPem = cert.ExportCertificatePem() }, Json);
            Assert((int)replay.StatusCode == 403, $"Reused pairing token was not rejected (got {(int)replay.StatusCode})");
            var client = CreatePinnedClient(BaseUrl, ServerPin, cert);
            return new Phone(name, deviceId, cert, client);
        }

        public async Task<HttpResult> AdminCall(HttpMethod method, string path, object? body = null)
        {
            using var req = new HttpRequestMessage(method, path);
            req.Headers.Add("X-Admin-Token", AdminToken);
            if (body != null) req.Content = JsonContent.Create(body, options: Json);
            using var resp = await _probeHttp.SendAsync(req);
            string text = await resp.Content.ReadAsStringAsync();
            JsonElement root = default;
            if (!string.IsNullOrWhiteSpace(text)) { try { using var doc = JsonDocument.Parse(text); root = doc.RootElement.Clone(); } catch { } }
            return new HttpResult((int)resp.StatusCode, root, text);
        }

        public async Task<JsonElement> AdminOk(HttpMethod method, string path, object? body = null)
        {
            var res = await AdminCall(method, path, body);
            Assert(res.Status == 200, $"Admin {method} {path} failed: {res.Status} {res.Text}");
            return res.Body;
        }

        public async Task<JsonElement> AdminStateAsync() => await AdminOk(HttpMethod.Get, "/admin/state");

        public async Task<string> AdminRawJsonAsync()
        {
            var res = await AdminCall(HttpMethod.Get, "/admin/state");
            Assert(res.Status == 200, "Admin state failed");
            return res.Text;
        }

        public async Task<HttpResult> RawHttpsAsync(HttpMethod method, string path, object? body, string pin, string? adminToken)
        {
            using var client = CreatePinnedClient(BaseUrl, pin, null);
            using var req = new HttpRequestMessage(method, path);
            if (adminToken != null) req.Headers.Add("X-Admin-Token", adminToken);
            if (body != null) req.Content = JsonContent.Create(body, options: Json);
            using var resp = await client.SendAsync(req);
            string text = await resp.Content.ReadAsStringAsync();
            JsonElement root = default;
            if (!string.IsNullOrWhiteSpace(text)) { try { using var doc = JsonDocument.Parse(text); root = doc.RootElement.Clone(); } catch { } }
            return new HttpResult((int)resp.StatusCode, root, text);
        }

        public async Task<HttpResult> AdapterRawWithToken(HttpMethod method, string path, object? body, string? token)
        {
            using var client = new HttpClient(new HttpClientHandler { UseProxy = false }) { BaseAddress = new Uri(AdapterBaseUrl), Timeout = TimeSpan.FromSeconds(30) };
            using var req = new HttpRequestMessage(method, path);
            if (!string.IsNullOrEmpty(token)) req.Headers.TryAddWithoutValidation("X-Bridge-Adap" + "ter-Token", token);
            if (body != null) req.Content = JsonContent.Create(body, options: Json);
            using var resp = await client.SendAsync(req);
            string text = await resp.Content.ReadAsStringAsync();
            JsonElement root = default;
            if (!string.IsNullOrWhiteSpace(text)) { try { using var doc = JsonDocument.Parse(text); root = doc.RootElement.Clone(); } catch { } }
            return new HttpResult((int)resp.StatusCode, root, text);
        }

        public Task<HttpResult> AdapterRaw(HttpMethod method, string path, object? body = null)
            => AdapterRawWithToken(method, path, body, AdapterToken);

        public async Task<JsonElement> AdapterOk(HttpMethod method, string path, object? body = null)
        {
            var res = await AdapterRaw(method, path, body);
            Assert(res.Status == 200, $"Adapter {method} {path} failed: {res.Status} {res.Text}");
            return res.Body;
        }

        public async Task<byte[]> AdapterContentBytesAsync(string deliveryId, string attemptId)
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, $"/adapter/v1/deliveries/{Uri.EscapeDataString(deliveryId)}/content?attemptId={Uri.EscapeDataString(attemptId)}");
            req.Headers.TryAddWithoutValidation("X-Bridge-Adap" + "ter-Token", AdapterToken);
            using var resp = await _adapterHttp.SendAsync(req);
            Assert(resp.IsSuccessStatusCode, $"Adapter content failed: {(int)resp.StatusCode} {await resp.Content.ReadAsStringAsync()}");
            return await resp.Content.ReadAsByteArrayAsync();
        }

        public async Task<JsonElement?> GetActiveTargetAsync()
        {
            var state = await AdminStateAsync();
            var t = state.GetProperty("activeTarget");
            return t.ValueKind == JsonValueKind.Null ? null : t.Clone();
        }

        public async Task<bool> HasActiveTargetAsync(string orderNo)
        {
            var t = await GetActiveTargetAsync();
            return t != null && t.Value.GetProperty("orderNo").GetString() == orderNo;
        }

        public async ValueTask DisposeAsync()
        {
            foreach (var m in _mocks)
            {
                try { await m.DisposeAsync(); } catch { }
            }
            _mocks.Clear();
            KillBridge();
            _adapterHttp.Dispose();
            _probeHttp.Dispose();
            await Task.Delay(150);
            try { if (Directory.Exists(DataDir)) Directory.Delete(DataDir, true); } catch { }
        }

        private static int FreeTcpPort()
        {
            var l = new TcpListener(IPAddress.Loopback, 0);
            l.Start();
            int port = ((IPEndPoint)l.LocalEndpoint).Port;
            l.Stop();
            return port;
        }

        private static void WaitPortClosed(int port, int timeoutMs)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline)
            {
                try
                {
                    using var client = new TcpClient();
                    var t = client.ConnectAsync(IPAddress.Loopback, port);
                    if (!t.Wait(100) || !client.Connected) return;
                }
                catch { return; }
                Thread.Sleep(80);
            }
        }
    }
}
