// Controller engine ("PadBridge.exe --controllers <state folder>"): Game Library's own replacement for
// DS4Windows. Each real PS4 controller (USB or Bluetooth) becomes a virtual Xbox 360 controller, which is
// what most PC games expect; rumble from the game goes back to the PS4 controller.
//
// Game Library starts it while a game that needs it runs. It keeps going on its own (so closing
// Game Library mid-game doesn't cut your controller), writes its state to controller-engine.json in the
// state folder every half second, and stops cleanly when controller-engine.stop appears there.
// "--include-virtual" also takes virtual (ViGEm) PS4 pads: only for testing without a real controller.

using System.Runtime.InteropServices;
using System.Text.Json;
using HidSharp;
using Microsoft.Win32.SafeHandles;
using Nefarius.ViGEm.Client;
using Nefarius.ViGEm.Client.Targets;
using Nefarius.ViGEm.Client.Targets.Xbox360;

static class ControllerEngine
{
    public const string StatusName = "controller-engine.json";
    public const string StopName = "controller-engine.stop";
    // Game Library asks for this when phones got lower player numbers than the real controllers: re-plugging
    // our Xbox controllers (while the phones are unplugged) gives the real controllers Player 1, 2, ...
    public const string ReplugName = "controller-engine.replug";
    const int MaxPads = 4;

    public static int Run(string stateDir, bool includeVirtual)
    {
        // One engine at a time: two would give every controller twice.
        using var single = new Mutex(true, @"Local\GameLibraryControllerEngine", out bool first);
        if (!first) return 2;

        Directory.CreateDirectory(stateDir);
        string statusPath = Path.Combine(stateDir, StatusName), stopPath = Path.Combine(stateDir, StopName);
        string replugPath = Path.Combine(stateDir, ReplugName);
        TryDelete(stopPath);
        TryDelete(replugPath);

        ViGEmClient client;
        try
        {
            client = new ViGEmClient();
        }
        catch (Exception e)
        {
            WriteStatus(statusPath, Array.Empty<PadLink>(), $"The ViGEmBus driver isn't available: {e.Message}");
            return 1;
        }

        var links = new Dictionary<string, PadLink>(StringComparer.OrdinalIgnoreCase);
        var nextScan = DateTime.MinValue;
        Lights.Refresh(stateDir);
        while (!File.Exists(stopPath))
        {
            if (File.Exists(replugPath))
            {
                TryDelete(replugPath);
                foreach (var link in links.Values.OrderBy(l => l.Slot)) link.Replug();
            }
            // New light bar colours chosen in Game Library show at once.
            if (Lights.Refresh(stateDir))
                foreach (var link in links.Values) link.SendOutput();
            foreach (var (devicePath, link) in links.ToList())
            {
                if (link.Alive) continue;
                link.Dispose(); // turned off or out of range: free its player slot
                links.Remove(devicePath);
            }
            if (DateTime.UtcNow >= nextScan)
            {
                nextScan = DateTime.UtcNow.AddSeconds(2);
                Scan(client, links, includeVirtual);
            }
            WriteStatus(statusPath, links.Values, null);
            Thread.Sleep(500);
        }

        foreach (var link in links.Values) link.Dispose();
        TryDelete(statusPath);
        TryDelete(stopPath);
        return 0;
    }

    static void Scan(ViGEmClient client, Dictionary<string, PadLink> links, bool includeVirtual)
    {
        IEnumerable<HidDevice> devices;
        try
        {
            devices = DeviceList.Local.GetHidDevices(Ds4Report.SonyVendor).Where(d => Ds4Report.Ds4Products.Contains(d.ProductID)).ToList();
        }
        catch
        {
            return;
        }
        foreach (var device in devices)
        {
            if (links.ContainsKey(device.DevicePath) || links.Count >= MaxPads) continue;
            // Virtual PS4 pads (phone controllers) are already game controllers: taking them too would double them.
            if (!includeVirtual && DeviceTree.IsVirtual(device.DevicePath)) continue;
            int slot = Enumerable.Range(1, MaxPads).First(n => links.Values.All(l => l.Slot != n));
            try
            {
                links[device.DevicePath] = new PadLink(client, device, slot);
            }
            catch
            {
                // Not ready yet (e.g. still connecting): tried again on the next scan.
            }
        }
    }

    static void WriteStatus(string path, IEnumerable<PadLink> links, string? error)
    {
        var status = new
        {
            pid = Environment.ProcessId,
            updated = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            error,
            pads = links.Where(l => l.Alive).OrderBy(l => l.Slot).Select(l => new
            {
                slot = l.Slot,
                player = l.Player,
                connection = l.Bluetooth ? "bluetooth" : "usb",
                light = Lights.Hex(l.Slot),
                battery = l.Last.Battery,
                charging = l.Last.Charging,
                reports = l.Reports,
                parsed = l.Parsed,
                submitted = l.Submitted,
                applyError = l.ApplyError,
                outputs = l.Outputs,
                outputLength = l.OutputLength,
                outputError = l.OutputError,
                outputMethod = l.OutputMethod
            })
        };
        try
        {
            var tmp = path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(status));
            File.Move(tmp, path, true);
        }
        catch
        {
            // Game Library may be reading it right now; the next write comes in half a second.
        }
    }

    static void TryDelete(string path)
    {
        try { File.Delete(path); } catch { }
    }
}

/// <summary>
/// Light bar colour per controller number, chosen in Game Library (controller-lights.json:
/// {"colors": [[r, g, b], ...]}, brightness already applied). Like a PS4 by default: blue, red, green, pink.
/// </summary>
static class Lights
{
    public const string FileName = "controller-lights.json";
    static readonly (byte R, byte G, byte B)[] Defaults = { (0, 0, 96), (96, 0, 0), (0, 96, 0), (96, 0, 48) };
    static (byte R, byte G, byte B)[] current = Defaults.ToArray();
    static DateTime stamp = DateTime.MinValue;

    public static (byte R, byte G, byte B) For(int slot) => current[(slot - 1) % current.Length];

    public static string Hex(int slot)
    {
        var c = For(slot);
        return $"#{c.R:x2}{c.G:x2}{c.B:x2}";
    }

    /// <summary>Re-reads the colours if the file changed. True when they did.</summary>
    public static bool Refresh(string stateDir)
    {
        var path = Path.Combine(stateDir, FileName);
        DateTime changed;
        try
        {
            changed = File.GetLastWriteTimeUtc(path);
        }
        catch
        {
            return false;
        }
        if (changed == stamp) return false;
        stamp = changed;
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(path));
            var next = Defaults.ToArray();
            int i = 0;
            foreach (var c in doc.RootElement.GetProperty("colors").EnumerateArray())
            {
                if (i >= next.Length) break;
                static byte Channel(JsonElement v) => (byte)Math.Clamp(v.GetInt32(), 0, 255);
                next[i++] = (Channel(c[0]), Channel(c[1]), Channel(c[2]));
            }
            current = next;
            return true;
        }
        catch
        {
            return false; // missing or half-written: keep the colours we have
        }
    }
}

/// <summary>One real PS4 controller and the virtual Xbox 360 controller it drives.</summary>
sealed class PadLink : IDisposable
{
    public readonly int Slot;
    public readonly bool Bluetooth;
    public volatile bool Alive = true;
    public Ds4State Last;
    // Connection health: reports read, understood, and passed on to the Xbox controller.
    public long Reports, Parsed, Submitted;
    public string? ApplyError;
    // Light bar / rumble updates sent, and the last one that failed (if any).
    public long Outputs;
    public string? OutputError;
    public int OutputLength => outputLength;
    public string OutputMethod => control != null ? "set-report" : "write";

    readonly HidStream stream;
    // Bluetooth: light and rumble go as an exact 78-byte "set report". A plain write is padded to the controller's
    // largest output report (547 bytes); that works too, but only with the CRC moved to the very end.
    SafeFileHandle? control;
    readonly IXbox360Controller pad;
    readonly Thread reader;
    readonly int inputLength, outputLength;
    readonly object writeLock = new();
    // Input goes to the Xbox controller under this lock, so a re-plug never meets a half-connected one.
    readonly object padLock = new();
    int player;
    byte heavy, light;

    public PadLink(ViGEmClient client, HidDevice device, int slot)
    {
        Slot = slot;
        Last.Battery = -1;
        // Bluetooth controllers sit under the Bluetooth HID service.
        Bluetooth = device.DevicePath.Contains("00001124-0000-1000-8000-00805f9b34fb", StringComparison.OrdinalIgnoreCase);
        inputLength = device.GetMaxInputReportLength();
        outputLength = device.GetMaxOutputReportLength();
        stream = device.Open();
        if (Bluetooth) control = HidControl.Open(device.DevicePath);
        stream.ReadTimeout = 1000;
        if (Bluetooth) RequestFullReports(device);

        pad = client.CreateXbox360Controller();
        pad.AutoSubmitReport = false;
        pad.FeedbackReceived += (_, e) =>
        {
            heavy = e.LargeMotor;
            light = e.SmallMotor;
            SendOutput();
        };
        ConnectPad();
        SendOutput(); // light bar in the player's colour

        reader = new Thread(ReadLoop) { IsBackground = true, Name = $"PS4 controller {slot}" };
        reader.Start();
    }

    void ConnectPad()
    {
        pad.Connect();
        player = 0;
        // Windows only refreshes an Xbox pad when its state changes, and "centred, nothing pressed" looks
        // unchanged to it: nudge once so games read a true centre from the start, not start-up leftovers.
        pad.SetAxisValue(Xbox360Axis.LeftThumbX, 1);
        pad.SubmitReport();
        pad.SetAxisValue(Xbox360Axis.LeftThumbX, 0);
        pad.SubmitReport();
    }

    /// <summary>The player number (1-4) Windows gave this Xbox controller; 0 until it's known.</summary>
    public int Player
    {
        get
        {
            if (player == 0)
            {
                try
                {
                    lock (padLock) player = pad.UserIndex + 1;
                }
                catch
                {
                    // Not assigned yet.
                }
            }
            return player;
        }
    }

    /// <summary>Unplugs and re-plugs the Xbox controller, so it takes the lowest free player number.</summary>
    public void Replug()
    {
        lock (padLock)
        {
            try
            {
                pad.Disconnect();
                ConnectPad();
            }
            catch (Exception e)
            {
                ApplyError = "replug: " + e.Message;
                Alive = false; // the next scan connects it again from scratch
            }
        }
    }

    /// <summary>Over Bluetooth a PS4 controller sends short reports until asked for its calibration.</summary>
    void RequestFullReports(HidDevice device)
    {
        try
        {
            var feature = new byte[Math.Max(device.GetMaxFeatureReportLength(), 41)];
            feature[0] = 0x05;
            stream.GetFeature(feature);
        }
        catch
        {
            // Some controllers refuse; the first output report (light bar) switches them over too.
        }
    }

    void ReadLoop()
    {
        var buffer = new byte[Math.Max(inputLength, 64)];
        while (Alive)
        {
            int n;
            try
            {
                n = stream.Read(buffer, 0, buffer.Length);
            }
            catch (TimeoutException)
            {
                continue; // nothing pressed for a second is fine
            }
            catch
            {
                Alive = false; // turned off, unplugged or out of range
                break;
            }
            if (n > 0) Reports++;
            if (n > 0 && Ds4Report.TryParse(buffer.AsSpan(0, n), Bluetooth, out var s))
            {
                Parsed++;
                if (s.Battery < 0) s.Battery = Last.Battery; // short Bluetooth reports carry no battery level
                Last = s;
                Apply(s);
            }
        }
    }

    // PS4 0-255 (down = larger) to Xbox -32768..32767 (up = positive on Y).
    static short Axis(byte v, bool invert)
    {
        var x = (v - 128) * 258;
        if (invert) x = -x;
        return (short)Math.Clamp(x, short.MinValue, short.MaxValue);
    }

    void Apply(in Ds4State s)
    {
        lock (padLock) ApplyLocked(s);
    }

    void ApplyLocked(in Ds4State s)
    {
        try
        {
            pad.SetButtonState(Xbox360Button.A, s.Cross);
            pad.SetButtonState(Xbox360Button.B, s.Circle);
            pad.SetButtonState(Xbox360Button.X, s.Square);
            pad.SetButtonState(Xbox360Button.Y, s.Triangle);
            pad.SetButtonState(Xbox360Button.LeftShoulder, s.L1);
            pad.SetButtonState(Xbox360Button.RightShoulder, s.R1);
            pad.SetButtonState(Xbox360Button.Back, s.Share || s.Touchpad);
            pad.SetButtonState(Xbox360Button.Start, s.Options);
            pad.SetButtonState(Xbox360Button.LeftThumb, s.L3);
            pad.SetButtonState(Xbox360Button.RightThumb, s.R3);
            pad.SetButtonState(Xbox360Button.Guide, s.Ps);
            pad.SetButtonState(Xbox360Button.Up, s.Up);
            pad.SetButtonState(Xbox360Button.Down, s.Down);
            pad.SetButtonState(Xbox360Button.Left, s.Left);
            pad.SetButtonState(Xbox360Button.Right, s.Right);
            pad.SetAxisValue(Xbox360Axis.LeftThumbX, Axis(s.LX, false));
            pad.SetAxisValue(Xbox360Axis.LeftThumbY, Axis(s.LY, true));
            pad.SetAxisValue(Xbox360Axis.RightThumbX, Axis(s.RX, false));
            pad.SetAxisValue(Xbox360Axis.RightThumbY, Axis(s.RY, true));
            pad.SetSliderValue(Xbox360Slider.LeftTrigger, s.L2);
            pad.SetSliderValue(Xbox360Slider.RightTrigger, s.R2);
            pad.SubmitReport();
            Submitted++;
        }
        catch (Exception e)
        {
            ApplyError = e.GetType().Name + ": " + e.Message;
            Alive = false;
        }
    }

    /// <summary>Sends rumble and the light bar colour to the controller.</summary>
    public void SendOutput()
    {
        var c = Lights.For(Slot);
        lock (writeLock)
        {
            try
            {
                if (control != null)
                {
                    var report = Ds4Report.Output(true, Ds4Report.BluetoothOutputLength, heavy, light, c.R, c.G, c.B, Ds4Report.SetReportHeader);
                    if (HidControl.SetOutputReport(control, report, report.Length))
                    {
                        Outputs++;
                        return;
                    }
                    OutputError = $"set report failed (Windows error {Marshal.GetLastWin32Error()}); using a plain write";
                    control.Dispose();
                    control = null;
                }
                stream.Write(Ds4Report.Output(Bluetooth, outputLength, heavy, light, c.R, c.G, c.B));
                Outputs++;
            }
            catch (Exception e)
            {
                OutputError = e.GetType().Name + ": " + e.Message;
                // A failed rumble/light update isn't worth dropping the controller for.
            }
        }
    }

    public void Dispose()
    {
        Alive = false;
        heavy = light = 0;
        SendOutput(); // never leave it rumbling
        try { pad.Disconnect(); } catch { }
        try { stream.Dispose(); } catch { }
        lock (writeLock) control?.Dispose();
        reader.Join(1500);
    }
}

/// <summary>Sends output reports the way PS4 controllers over Bluetooth accept them (HidD_SetOutputReport).</summary>
static class HidControl
{
    const uint GENERIC_READ = 0x80000000, GENERIC_WRITE = 0x40000000, FILE_SHARE_READ = 1, FILE_SHARE_WRITE = 2, OPEN_EXISTING = 3;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFileW(string path, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);

    [DllImport("hid.dll", SetLastError = true)]
    static extern bool HidD_SetOutputReport(SafeFileHandle device, byte[] report, int length);

    public static SafeFileHandle? Open(string devicePath)
    {
        var h = CreateFileW(devicePath, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero);
        if (!h.IsInvalid) return h;
        h.Dispose();
        return null;
    }

    public static bool SetOutputReport(SafeFileHandle device, byte[] report, int length) => HidD_SetOutputReport(device, report, length);
}

/// <summary>Tells real controllers from virtual ones (ViGEm), using the Windows device tree.</summary>
static class DeviceTree
{
    const int CR_SUCCESS = 0;
    const uint CM_DRP_HARDWAREID = 0x02;

    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern int CM_Locate_DevNodeW(out uint devInst, string deviceId, uint flags);

    [DllImport("cfgmgr32.dll")]
    static extern int CM_Get_Parent(out uint parent, uint devInst, uint flags);

    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern int CM_Get_DevNode_Registry_PropertyW(uint devInst, uint property, out uint type, byte[]? buffer, ref uint length, uint flags);

    /// <summary>
    /// True when the device hangs off the ViGEmBus driver (a virtual controller, e.g. a phone controller).
    /// Device path \\?\hid#vid_054c&amp;pid_05c4#7&amp;…&amp;0000#{guid} → instance id HID\VID_054C&amp;PID_05C4\7&amp;…&amp;0000.
    /// </summary>
    public static bool IsVirtual(string devicePath)
    {
        try
        {
            var id = devicePath.StartsWith(@"\\?\") ? devicePath[4..] : devicePath;
            var guidAt = id.LastIndexOf("#{", StringComparison.Ordinal);
            if (guidAt > 0) id = id[..guidAt];
            id = id.Replace('#', '\\');
            if (CM_Locate_DevNodeW(out var node, id, 0) != CR_SUCCESS) return false;
            for (int depth = 0; depth < 6; depth++)
            {
                if (HardwareIds(node).Any(h => h.Contains("ViGEmBus", StringComparison.OrdinalIgnoreCase))) return true;
                if (CM_Get_Parent(out var parent, node, 0) != CR_SUCCESS) break;
                node = parent;
            }
        }
        catch
        {
            // Can't tell: treat it as real (a real controller must never be ignored).
        }
        return false;
    }

    static string[] HardwareIds(uint node)
    {
        uint length = 0;
        CM_Get_DevNode_Registry_PropertyW(node, CM_DRP_HARDWAREID, out _, null, ref length, 0);
        if (length == 0) return Array.Empty<string>();
        var buffer = new byte[length];
        if (CM_Get_DevNode_Registry_PropertyW(node, CM_DRP_HARDWAREID, out _, buffer, ref length, 0) != CR_SUCCESS) return Array.Empty<string>();
        return System.Text.Encoding.Unicode.GetString(buffer).Split('\0', StringSplitOptions.RemoveEmptyEntries);
    }
}
