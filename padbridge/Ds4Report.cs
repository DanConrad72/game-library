// Reading and writing PS4 controller (DualShock 4) HID reports, USB and Bluetooth.
// Pure data handling (no devices), so it can be tested on its own.

/// <summary>One moment of a PS4 controller: what's pressed, where the sticks are.</summary>
struct Ds4State
{
    public byte LX, LY, RX, RY;      // 0-255, 128 = centre, down/right = larger
    public byte L2, R2;              // 0-255
    public bool Cross, Circle, Square, Triangle;
    public bool L1, R1, L3, R3, Share, Options, Ps, Touchpad;
    public bool Up, Down, Left, Right;
    /// <summary>Battery 0-100, or -1 when the report doesn't say (Bluetooth "basic" reports).</summary>
    public int Battery;
    public bool Charging;
}

static class Ds4Report
{
    public const int SonyVendor = 0x054C;
    /// <summary>DualShock 4 (first and second model) and Sony's USB wireless adapter.</summary>
    public static readonly int[] Ds4Products = { 0x05C4, 0x09CC, 0x0BA0 };

    /// <summary>
    /// Reads an input report. USB sends report 0x01; Bluetooth sends a short "basic" 0x01 until the
    /// controller is switched to full reports, then 0x11 (same layout, 2 bytes further on).
    /// Windows pads every read to the longest report, so the length can't tell basic from full:
    /// the caller says whether the controller is on Bluetooth.
    /// </summary>
    public static bool TryParse(ReadOnlySpan<byte> r, bool bluetooth, out Ds4State s)
    {
        s = default;
        int o;
        if (r.Length >= 10 && r[0] == 0x01) o = 1;
        else if (r.Length >= 12 && r[0] == 0x11) o = 3;
        else return false;
        // Battery and other extras are only in USB reports and Bluetooth full (0x11) reports.
        bool hasStatus = o == 3 ? r.Length >= 33 : !bluetooth && r.Length >= 31;

        s.LX = r[o]; s.LY = r[o + 1]; s.RX = r[o + 2]; s.RY = r[o + 3];
        byte b1 = r[o + 4], b2 = r[o + 5], b3 = r[o + 6];
        s.L2 = r[o + 7]; s.R2 = r[o + 8];

        // D-pad: a hat switch, 0 = up, going clockwise, 8 = released.
        int hat = b1 & 0x0F;
        s.Up = hat is 7 or 0 or 1;
        s.Right = hat is 1 or 2 or 3;
        s.Down = hat is 3 or 4 or 5;
        s.Left = hat is 5 or 6 or 7;
        s.Square = (b1 & 0x10) != 0;
        s.Cross = (b1 & 0x20) != 0;
        s.Circle = (b1 & 0x40) != 0;
        s.Triangle = (b1 & 0x80) != 0;

        s.L1 = (b2 & 0x01) != 0;
        s.R1 = (b2 & 0x02) != 0;
        s.Share = (b2 & 0x10) != 0;
        s.Options = (b2 & 0x20) != 0;
        s.L3 = (b2 & 0x40) != 0;
        s.R3 = (b2 & 0x80) != 0;
        s.Ps = (b3 & 0x01) != 0;
        s.Touchpad = (b3 & 0x02) != 0;

        // Battery: low 4 bits = level, bit 4 = cable plugged in.
        if (hasStatus)
        {
            int level = r[o + 29] & 0x0F;
            bool cable = (r[o + 29] & 0x10) != 0;
            s.Charging = cable && level < 10;
            s.Battery = cable ? (level >= 10 ? 100 : level * 10 + 5) : Math.Min(level * 10 + 5, 100);
        }
        else
        {
            s.Battery = -1;
        }
        return true;
    }

    /// <summary>
    /// Builds the output report that sets rumble and the light bar.
    /// heavy = left (big, slow) motor, light = right (small, fast) motor, 0-255.
    /// </summary>
    /// <summary>Size of the Bluetooth output report (0x11): 78 bytes, the last 4 a CRC-32.</summary>
    public const int BluetoothOutputLength = 78;

    // Bluetooth HID header bytes the CRC starts with: a "set report" (output) or a plain data write.
    public const byte SetReportHeader = 0x52, DataHeader = 0xA2;

    /// <summary>
    /// Rumble + light bar. Over Bluetooth the controller checks a CRC-32 at the very end of the packet it
    /// receives, over the header byte of the way it was sent plus everything before the CRC.
    /// </summary>
    public static byte[] Output(bool bluetooth, int length, byte heavy, byte light, byte red, byte green, byte blue, byte crcHeader = DataHeader)
    {
        if (!bluetooth)
        {
            var u = new byte[Math.Max(length, 32)];
            u[0] = 0x05;
            u[1] = 0x07; // change: rumble (1) + light bar (2) + flash (4)
            u[4] = light;
            u[5] = heavy;
            u[6] = red; u[7] = green; u[8] = blue;
            return u;
        }
        var b = new byte[Math.Max(length, BluetoothOutputLength)];
        b[0] = 0x11;
        b[1] = 0xC0; // HID + CRC present
        b[3] = 0x07; // change: rumble + light bar + flash
        b[6] = light;
        b[7] = heavy;
        b[8] = red; b[9] = green; b[10] = blue;
        int at = b.Length - 4;
        uint crc = Crc32(crcHeader, b.AsSpan(0, at));
        b[at] = (byte)crc; b[at + 1] = (byte)(crc >> 8); b[at + 2] = (byte)(crc >> 16); b[at + 3] = (byte)(crc >> 24);
        return b;
    }

    static readonly uint[] Table = MakeTable();

    static uint[] MakeTable()
    {
        var t = new uint[256];
        for (uint i = 0; i < 256; i++)
        {
            uint c = i;
            for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
            t[i] = c;
        }
        return t;
    }

    /// <summary>Standard CRC-32 (as zlib), over a one-byte prefix and then the data.</summary>
    public static uint Crc32(byte prefix, ReadOnlySpan<byte> data)
    {
        uint c = 0xFFFFFFFFu;
        c = Table[(c ^ prefix) & 0xFF] ^ (c >> 8);
        foreach (var x in data) c = Table[(c ^ x) & 0xFF] ^ (c >> 8);
        return c ^ 0xFFFFFFFFu;
    }
}
