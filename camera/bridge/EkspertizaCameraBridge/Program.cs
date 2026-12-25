using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;
using EkspertizaCameraBridge;
using EkspertizaCameraBridge.Gui;

namespace EkspertizaCameraBridge.Gui;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        string? screenshotPath = null;
        string initialPage = "overview";
        var cleaned = new List<string>();
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--screenshot" && i + 1 < args.Length)
            {
                screenshotPath = Path.GetFullPath(args[++i]);
                continue;
            }
            if (args[i] == "--page" && i + 1 < args.Length)
            {
                initialPage = args[++i].Trim().ToLowerInvariant();
                if (initialPage is not ("overview" or "qr" or "devices" or "transfers" or "pending" or "errors")) initialPage = "overview";
                continue;
            }
            cleaned.Add(args[i]);
        }

        BridgeOptions options;
        try
        {
            options = BridgeOptions.Parse(cleaned.ToArray());
        }
        catch (Exception ex)
        {
            if (cleaned.Contains("--headless") || cleaned.Contains("--no-gui") || cleaned.Contains("--no-console"))
                Console.Error.WriteLine("Ekspertiza Camera Bridge: " + ex.Message);
            else
                MessageBox.Show(ex.Message, "Ekspertiza Camera Bridge", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        if (options.Headless)
        {
            Console.Error.WriteLine("Ekspertiza Camera Bridge " + BridgeOptions.ProductVersion + " (headless)");
            var headlessHost = BridgeHost.StartAsync(options, msg => Console.Error.WriteLine("[bridge] " + msg)).GetAwaiter().GetResult();
            WriteStartupSummary(headlessHost, Console.WriteLine);
            var tcs = new TaskCompletionSource();
            Console.CancelKeyPress += (_, e) => { e.Cancel = true; tcs.TrySetResult(); };
            AppDomain.CurrentDomain.ProcessExit += (_, _) => { try { headlessHost.DisposeAsync().AsTask().Wait(2000); } catch { } };
            tcs.Task.GetAwaiter().GetResult();
            headlessHost.DisposeAsync().AsTask().GetAwaiter().GetResult();
            return 0;
        }

        // GUI mode: single instance per Bridge data directory.
        string mutexName = MutexNameFor(options.DataDir);
        using var mutex = new Mutex(true, mutexName, out bool created);
        if (!created)
        {
            MessageBox.Show("Ekspertiza Camera Bridge je već pokrenut za ovaj folder podataka.", "Ekspertiza Camera Bridge",
                MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }

        // Phase 1 mock adapter is opt-in for integration builds; the real Ekspertiza page is the default adapter.
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        var logs = new LogStore(options.DataDir);
        BridgeHost? host = null;
        MockEkspertizaAdapter? mock = null;
        try
        {
            host = BridgeHost.StartAsync(options, msg => logs.Info(msg)).GetAwaiter().GetResult();
            WriteStartupSummary(host, line => logs.Info(line));
            if (options.MockAdapter && options.AdapterEnabled)
            {
                mock = new MockEkspertizaAdapter(options.DataDir, host.AdapterBaseUrl, host.AdapterToken, log: logs.Info);
                mock.StartAsync().GetAwaiter().GetResult();
                logs.Info("Mock adapter started (" + mock.ClientId + ").");
            }
            Application.Run(new MainForm(host, mock, logs, screenshotPath, initialPage));
            return 0;
        }
        catch (Exception ex)
        {
            logs.Error("Startup failed: " + ex.Message);

            if (screenshotPath == null)
                MessageBox.Show("Bridge nije pokrenut:\n" + ex.Message, "Ekspertiza Camera Bridge", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        finally
        {
            try { if (mock != null) mock.DisposeAsync().AsTask().GetAwaiter().GetResult(); } catch { }
            try { if (host != null) host.DisposeAsync().AsTask().GetAwaiter().GetResult(); } catch { }
            GC.KeepAlive(mutex);
        }
    }

    private static string MutexNameFor(string dataDir)
    {
        string normalized = Path.GetFullPath(dataDir).TrimEnd(Path.DirectorySeparatorChar).ToLowerInvariant();
        byte[] hash = SHA256.HashData(Encoding.UTF8.GetBytes(normalized));
        return @"Local\EkspertizaCameraBridge.Gui." + Convert.ToHexString(hash, 0, 8).ToLowerInvariant();
    }

    private static void WriteStartupSummary(BridgeHost host, Action<string> write)
    {
        write("Ekspertiza Camera Bridge " + BridgeOptions.ProductVersion);
        write("  Bridge ID : " + host.Identity.BridgeId);
        write("  Server pin: " + host.Identity.ServerSpkiSha256Hex);
        write("  Data dir  : " + host.Options.DataDir);
        write("  Listening : " + string.Join(", ", host.Options.BindAddresses.Select(a => $"https://{a}:{host.Options.Port}")));
        write("  Adapter   : " + (host.Options.AdapterEnabled ? host.AdapterBaseUrl : "disabled") + " (loopback + token)");
        write("  mDNS      : " + (host.MdnsRunning ? $"UDP {host.Options.MdnsPort}" : host.Options.EnableMdns ? "error: " + host.MdnsError : "disabled"));
        write("  Target lease default: " + host.Options.TargetLeaseSeconds + " s, delivery claim lease: " + host.Options.DeliveryClaimLeaseSeconds + " s");
    }
}
