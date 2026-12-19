// Kofra telemetry SDK for .NET 6 or later. One file, no packages.
//
//   Kofra.Telemetry.Init("https://apps.example.com", "kti_...", "1.4.0");
//   Kofra.Telemetry.Track("export.completed", new { rows = 1200 });
//
// Sends a session on Init, your events, and unhandled exceptions as crashes. Events go out in the background every few
// seconds, when 50 are waiting, at exit, and straight away for a crash.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Kofra;

public static class Telemetry
{
    static readonly object Lock = new();
    static readonly List<Dictionary<string, object?>> Queue = new();
    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };
    static string _server = "", _key = "", _version = "", _device = "", _session = "";
    static Timer? _timer;
    static bool _started;

    /// <summary>Starts reporting for this process.</summary>
    public static void Init(string server, string key, string version, bool autoCapture = true, double flushIntervalSeconds = 5)
    {
        lock (Lock)
        {
            if (_started) return;
            _started = true;
            _server = server.TrimEnd('/');
            _key = key;
            _version = version;
            _device = DeviceId();
            _session = Guid.NewGuid().ToString();
        }
        Push("session", null, null, null, null);
        var every = TimeSpan.FromSeconds(Math.Max(1, flushIntervalSeconds));
        _timer = new Timer(_ => Flush(), null, every, every);
        AppDomain.CurrentDomain.ProcessExit += (_, _) => Flush();
        if (!autoCapture) return;
        AppDomain.CurrentDomain.UnhandledException += (_, e) =>
        {
            if (e.ExceptionObject is Exception ex) CaptureException(ex, fatal: true);
            Flush();
        };
        TaskScheduler.UnobservedTaskException += (_, e) => CaptureException(e.Exception.Flatten());
    }

    /// <summary>Counts something people do. Props can be an anonymous object or a dictionary.</summary>
    public static void Track(string name, object? props = null) =>
        Push("event", Cut(name, 200), null, null, props);

    /// <summary>Reports a handled exception. fatal reports it as a crash.</summary>
    public static void CaptureException(Exception ex, bool fatal = false, object? props = null)
    {
        var root = ex is AggregateException a && a.InnerExceptions.Count == 1 ? a.InnerExceptions[0] : ex;
        Push(fatal ? "crash" : "error", root.GetType().Name, Cut(root.Message, 4000), Cut(root.ToString(), 16000), props);
        if (fatal) Flush();
    }

    /// <summary>Sends queued events now. Called automatically; safe to call yourself.</summary>
    public static void Flush()
    {
        try { FlushAsync().GetAwaiter().GetResult(); } catch { /* never take the app down */ }
    }

    public static async Task FlushAsync()
    {
        List<Dictionary<string, object?>> batch;
        lock (Lock)
        {
            if (!_started || Queue.Count == 0) return;
            var n = Math.Min(100, Queue.Count);
            batch = Queue.GetRange(0, n);
            Queue.RemoveRange(0, n);
        }
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, _server + "/ingest/v1/events")
            {
                Content = new StringContent(JsonSerializer.Serialize(new { events = batch }), Encoding.UTF8, "application/json"),
            };
            req.Headers.Add("x-kofra-key", _key);
            using var res = await Http.SendAsync(req).ConfigureAwait(false);
            if (!res.IsSuccessStatusCode) throw new HttpRequestException(res.StatusCode.ToString());
        }
        catch
        {
            // The store is unreachable or refused: keep a few events for the next send.
            lock (Lock) { if (Queue.Count < 500) Queue.InsertRange(0, batch); }
        }
    }

    static void Push(string type, string? name, string? message, string? stack, object? props)
    {
        if (!_started) return;
        var e = new Dictionary<string, object?>
        {
            ["type"] = type, ["name"] = name, ["message"] = message, ["stack"] = stack,
            ["version"] = _version, ["os"] = OsName(), ["arch"] = ArchName(),
            ["deviceId"] = _device, ["sessionId"] = _session, ["timestamp"] = DateTime.UtcNow.ToString("o"),
        };
        if (props != null) e["props"] = JsonSerializer.SerializeToElement(props);
        foreach (var k in new List<string>(e.Keys)) if (e[k] == null) e.Remove(k);
        int size;
        lock (Lock) { Queue.Add(e); size = Queue.Count; }
        if (size >= 50) _ = Task.Run(Flush);
    }

    static string Cut(string s, int max) => s.Length <= max ? s : s.Substring(0, max);

    static string OsName() =>
        RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? "windows" :
        RuntimeInformation.IsOSPlatform(OSPlatform.OSX) ? "macos" :
        RuntimeInformation.IsOSPlatform(OSPlatform.Linux) ? "linux" : "unknown";

    static string ArchName() => RuntimeInformation.OSArchitecture switch
    {
        Architecture.X64 => "x64", Architecture.Arm64 => "arm64", Architecture.X86 => "x86", Architecture.Arm => "armv7", _ => "any",
    };

    /// <summary>A random ID kept in ~/.kofra/device-id, shared by every Kofra-reporting app on the machine.</summary>
    static string DeviceId()
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".kofra");
        var path = Path.Combine(dir, "device-id");
        try { if (File.Exists(path)) { var v = File.ReadAllText(path).Trim(); if (v.Length >= 16) return v; } } catch { }
        var id = Guid.NewGuid().ToString();
        try { Directory.CreateDirectory(dir); File.WriteAllText(path, id); } catch { }
        return id;
    }
}
