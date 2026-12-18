// "--light-test <seconds>": diagnostic. Cycles the light bar through several ways of sending it, each
// in its own colour, so the colour you see shows which way this controller accepts.

using HidSharp;

static class LightTest
{
    public static int Run(int seconds)
    {
        var dev = DeviceList.Local.GetHidDevices(Ds4Report.SonyVendor)
            .Where(d => Ds4Report.Ds4Products.Contains(d.ProductID) && !DeviceTree.IsVirtual(d.DevicePath))
            .FirstOrDefault();
        if (dev == null)
        {
            Console.WriteLine("no PS4 controller found");
            return 1;
        }
        bool bt = dev.DevicePath.Contains("00001124-0000-1000-8000-00805f9b34fb", StringComparison.OrdinalIgnoreCase);
        int outLen = dev.GetMaxOutputReportLength();
        Console.WriteLine($"product {dev.ProductID:X4} release {dev.ReleaseNumberBcd:X4} bluetooth={bt} in={dev.GetMaxInputReportLength()} out={outLen} feature={dev.GetMaxFeatureReportLength()} name='{Try(dev.GetProductName)}' maker='{Try(dev.GetManufacturer)}'");

        using var stream = dev.Open();
        using var control = HidControl.Open(dev.DevicePath);

        bool Write(byte[] r)
        {
            try { stream.Write(r); return true; }
            catch (Exception e) { Console.WriteLine($"    write: {e.GetType().Name} {e.Message}"); return false; }
        }
        bool Set(byte[] r)
        {
            if (control == null) { Console.WriteLine("    no control handle"); return false; }
            bool ok = HidControl.SetOutputReport(control, r, r.Length);
            if (!ok) Console.WriteLine($"    set-report: Windows error {System.Runtime.InteropServices.Marshal.GetLastWin32Error()}");
            return ok;
        }

        var variants = new (string Name, Func<bool> Send)[]
        {
            ("RED     set-report, 78 bytes, CRC with 0x52 header", () => Set(Bt(78, 255, 0, 0, 0x52, 74))),
            ("GREEN   write, full length, CRC (0xA2) at the very end", () => Write(Bt(outLen, 0, 255, 0, 0xA2, outLen - 4))),
            ("BLUE    set-report, full length, CRC (0x52) at the very end", () => Set(Bt(outLen, 0, 0, 255, 0x52, outLen - 4))),
            ("MAGENTA write, DS4Windows-style flags, CRC at 74", () => Write(Bt(outLen, 255, 0, 255, 0xA2, 74, dsw: true))),
            ("WHITE   set-report, USB-style 0x05 report", () => Set(Usb(255, 255, 255))),
            ("ORANGE  write, 0x11 without the CRC flag", () => Write(Bt(outLen, 255, 80, 0, 0, -1)))
        };

        var end = DateTime.UtcNow.AddSeconds(seconds);
        var seen = new HashSet<string>();
        while (DateTime.UtcNow < end)
        {
            foreach (var (name, send) in variants)
            {
                bool ok = false;
                for (int i = 0; i < 3; i++) { ok |= send(); Thread.Sleep(150); }
                if (seen.Add(name)) Console.WriteLine($"{name}: {(ok ? "sent" : "FAILED")}");
                Thread.Sleep(3500);
                if (DateTime.UtcNow >= end) break;
            }
        }
        return 0;
    }

    /// <summary>A 0x11 Bluetooth report. crcAt &lt; 0: no CRC (and no CRC flag).</summary>
    static byte[] Bt(int length, byte r, byte g, byte b, byte crcHeader, int crcAt, bool dsw = false)
    {
        var x = new byte[length];
        x[0] = 0x11;
        x[1] = (byte)(crcAt < 0 ? 0x80 : 0xC0);
        if (dsw) { x[2] = 0xA0; x[3] = 0xF7; x[4] = 0x04; }
        else x[3] = 0x07;
        x[8] = r; x[9] = g; x[10] = b;
        if (crcAt >= 0)
        {
            uint crc = Ds4Report.Crc32(crcHeader, x.AsSpan(0, crcAt));
            x[crcAt] = (byte)crc; x[crcAt + 1] = (byte)(crc >> 8); x[crcAt + 2] = (byte)(crc >> 16); x[crcAt + 3] = (byte)(crc >> 24);
        }
        return x;
    }

    static byte[] Usb(byte r, byte g, byte b)
    {
        var x = new byte[32];
        x[0] = 0x05; x[1] = 0x07; x[6] = r; x[7] = g; x[8] = b;
        return x;
    }

    static string Try(Func<string> f)
    {
        try { return f(); } catch { return "?"; }
    }
}
