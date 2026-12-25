using System.Text;

namespace EkspertizaCameraBridge.Gui;

internal sealed record LogEntry(DateTimeOffset Time, string Level, string Message);

internal sealed class LogStore
{
    private readonly object _gate = new();
    private readonly List<LogEntry> _entries = new();
    private readonly string _filePath;
    public string FilePath => _filePath;

    public LogStore(string dataDir)
    {
        string dir = Path.Combine(dataDir, "logs");
        Directory.CreateDirectory(dir);
        _filePath = Path.Combine(dir, "bridge.log");
    }

    public void Add(string level, string message)
    {
        if (string.IsNullOrWhiteSpace(message)) return;
        message = message.Replace("\r", " ").Replace("\n", " ").Trim();
        if (message.Length > 1200) message = message[..1200] + "…";
        var entry = new LogEntry(DateTimeOffset.UtcNow, level, message);
        lock (_gate)
        {
            _entries.Add(entry);
            if (_entries.Count > 1000) _entries.RemoveRange(0, _entries.Count - 1000);
            try
            {
                File.AppendAllText(_filePath,
                    $"{entry.Time.ToLocalTime():yyyy-MM-dd HH:mm:ss.fff} [{entry.Level}] {entry.Message}{Environment.NewLine}",
                    new UTF8Encoding(false));
            }
            catch { }
        }
    }

    public void Info(string message) => Add("INFO", message);
    public void Warn(string message) => Add("WARN", message);
    public void Error(string message) => Add("ERROR", message);

    public LogEntry[] Snapshot()
    {
        lock (_gate) return _entries.ToArray();
    }
}
