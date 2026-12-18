// "--list": the real PS4 controllers connected right now, as JSON (one line):
//   [{"connection":"bluetooth","battery":85,"charging":false}, ...]
// Game Library's Controllers page uses it when the controller engine isn't running.

using System.Text.Json;
using HidSharp;

static class ControllerList
{
    public static int Run()
    {
        var found = new List<object>();
        IEnumerable<HidDevice> devices;
        try
        {
            devices = DeviceList.Local.GetHidDevices(Ds4Report.SonyVendor).Where(d => Ds4Report.Ds4Products.Contains(d.ProductID)).ToList();
        }
        catch
        {
            devices = Array.Empty<HidDevice>();
        }
        foreach (var device in devices)
        {
            // Phone controllers plugged in as PS4 controllers are virtual: not "your controller".
            if (DeviceTree.IsVirtual(device.DevicePath)) continue;
            bool bluetooth = device.DevicePath.Contains("00001124-0000-1000-8000-00805f9b34fb", StringComparison.OrdinalIgnoreCase);
            var (battery, charging) = ReadBattery(device, bluetooth);
            found.Add(new { connection = bluetooth ? "bluetooth" : "usb", battery, charging });
        }
        Console.WriteLine(JsonSerializer.Serialize(found));
        return 0;
    }

    /// <summary>Reads input for up to ~0.7 s until a report carries the battery level. (-1 if none does.)</summary>
    static (int Battery, bool Charging) ReadBattery(HidDevice device, bool bluetooth)
    {
        try
        {
            using var stream = device.Open();
            stream.ReadTimeout = 300;
            if (bluetooth)
            {
                // Short Bluetooth reports have no battery level; asking for the calibration switches to full ones.
                try
                {
                    var feature = new byte[Math.Max(device.GetMaxFeatureReportLength(), 41)];
                    feature[0] = 0x05;
                    stream.GetFeature(feature);
                }
                catch
                {
                    // Not every controller answers; full reports may still come.
                }
            }
            var buffer = new byte[Math.Max(device.GetMaxInputReportLength(), 64)];
            var until = DateTime.UtcNow.AddMilliseconds(700);
            while (DateTime.UtcNow < until)
            {
                int n;
                try
                {
                    n = stream.Read(buffer, 0, buffer.Length);
                }
                catch (TimeoutException)
                {
                    continue;
                }
                if (Ds4Report.TryParse(buffer.AsSpan(0, n), bluetooth, out var s) && s.Battery >= 0) return (s.Battery, s.Charging);
            }
        }
        catch
        {
            // Busy or just disconnected: report it without a battery level.
        }
        return (-1, false);
    }
}
