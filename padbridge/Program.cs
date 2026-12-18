// PadBridge: turns phone controllers into real-looking game controllers on Windows.
// (Run with "--controllers <state folder>" it's Game Library's controller engine instead: Controllers.cs.)
//
// Game Library runs this and talks to it over stdin/stdout, one line per message:
//   in:  C <slot> <ds4|x360>          plug in a virtual controller for this player (1-4):
//                                      ds4  = PS4 DualShock 4, x360 = Xbox 360 (XInput)
//        S <slot> <buttons> <lx> <ly> <rx> <ry> <l2> <r2>
//                                      new state; buttons is a bit mask (see Bit below), axes 0-255 (DS4 style)
//        D <slot>                      unplug it
//   out: READY | OK <slot> | GONE <slot> | ERR <slot|-> <message>
//        FB <slot> <large> <small> <r> <g> <b> <led>
//                                      rumble, light bar (PS4) and player LED (Xbox: 0-3, -1 if none)
//
// Uses the ViGEmBus driver (installed with DS4Windows): games see the same thing as a real controller.

using Nefarius.ViGEm.Client;
using Nefarius.ViGEm.Client.Targets;
using Nefarius.ViGEm.Client.Targets.DualShock4;
using Nefarius.ViGEm.Client.Targets.Xbox360;

static class Bit
{
    public const int Cross = 0, Circle = 1, Square = 2, Triangle = 3, L1 = 4, R1 = 5, L2 = 6, R2 = 7,
        Share = 8, Options = 9, L3 = 10, R3 = 11, Ps = 12, Touchpad = 13, Up = 14, Down = 15, Left = 16, Right = 17;
}

interface IPad
{
    void Apply(int buttons, byte[] axes);
    void Disconnect();
}

static class Program
{
    static readonly object Out = new();
    static readonly Dictionary<int, IPad> Pads = new();

    public static void Say(string line)
    {
        lock (Out)
        {
            Console.Out.WriteLine(line);
            Console.Out.Flush();
        }
    }

    static int Main(string[] args)
    {
        // "--controllers <state folder>": real PS4 controllers → Xbox controllers (see Controllers.cs).
        if (args.Length >= 2 && args[0] == "--controllers")
            return ControllerEngine.Run(args[1], args.Contains("--include-virtual"));
        // "--list": the real PS4 controllers connected now, with battery (ControllerList.cs).
        if (args.Length >= 1 && args[0] == "--list")
            return ControllerList.Run();
        // "--light-test <seconds>": which way of setting the light bar this controller accepts (LightTest.cs).
        if (args.Length >= 2 && args[0] == "--light-test")
            return LightTest.Run(int.Parse(args[1]));

        ViGEmClient client;
        try
        {
            client = new ViGEmClient();
        }
        catch (Exception e)
        {
            Say($"ERR - ViGEmBus driver not available: {e.Message}");
            return 1;
        }
        Say("READY");

        string? line;
        while ((line = Console.In.ReadLine()) != null)
        {
            var p = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (p.Length < 2 || !int.TryParse(p[1], out var slot)) continue;
            try
            {
                switch (p[0])
                {
                    case "C":
                        if (Pads.ContainsKey(slot)) { Say($"OK {slot}"); break; }
                        var kind = p.Length > 2 ? p[2] : "ds4";
                        Pads[slot] = kind == "x360" ? new XboxPad(client, slot) : new Ds4Pad(client, slot);
                        Say($"OK {slot}");
                        break;
                    case "S":
                        if (!Pads.TryGetValue(slot, out var pad) || p.Length < 9) break;
                        pad.Apply(Convert.ToInt32(p[2], 16), p.Skip(3).Take(6).Select(byte.Parse).ToArray());
                        break;
                    case "D":
                        if (Pads.Remove(slot, out var gone)) gone.Disconnect();
                        Say($"GONE {slot}");
                        break;
                }
            }
            catch (Exception e)
            {
                Say($"ERR {slot} {e.Message.Replace('\n', ' ')}");
            }
        }
        // Game Library closed: unplug everything.
        foreach (var pad in Pads.Values) pad.Disconnect();
        return 0;
    }

    public static bool On(int buttons, int bit) => (buttons & (1 << bit)) != 0;
}

/// <summary>A virtual PS4 controller (DualShock 4).</summary>
sealed class Ds4Pad : IPad
{
    readonly IDualShock4Controller pad;

    public Ds4Pad(ViGEmClient client, int slot)
    {
        pad = client.CreateDualShock4Controller();
        pad.AutoSubmitReport = false;
#pragma warning disable CS0618 // still works for rumble + light bar
        pad.FeedbackReceived += (_, e) =>
            Program.Say($"FB {slot} {e.LargeMotor} {e.SmallMotor} {e.LightbarColor.Red} {e.LightbarColor.Green} {e.LightbarColor.Blue} -1");
#pragma warning restore CS0618
        pad.Connect();
    }

    public void Apply(int b, byte[] a)
    {
        bool On(int bit) => Program.On(b, bit);
        pad.SetButtonState(DualShock4Button.Cross, On(Bit.Cross));
        pad.SetButtonState(DualShock4Button.Circle, On(Bit.Circle));
        pad.SetButtonState(DualShock4Button.Square, On(Bit.Square));
        pad.SetButtonState(DualShock4Button.Triangle, On(Bit.Triangle));
        pad.SetButtonState(DualShock4Button.ShoulderLeft, On(Bit.L1));
        pad.SetButtonState(DualShock4Button.ShoulderRight, On(Bit.R1));
        pad.SetButtonState(DualShock4Button.TriggerLeft, On(Bit.L2) || a[4] > 30);
        pad.SetButtonState(DualShock4Button.TriggerRight, On(Bit.R2) || a[5] > 30);
        pad.SetButtonState(DualShock4Button.Share, On(Bit.Share));
        pad.SetButtonState(DualShock4Button.Options, On(Bit.Options));
        pad.SetButtonState(DualShock4Button.ThumbLeft, On(Bit.L3));
        pad.SetButtonState(DualShock4Button.ThumbRight, On(Bit.R3));
        pad.SetButtonState(DualShock4SpecialButton.Ps, On(Bit.Ps));
        pad.SetButtonState(DualShock4SpecialButton.Touchpad, On(Bit.Touchpad));
        pad.SetDPadDirection(DPad(On(Bit.Up), On(Bit.Down), On(Bit.Left), On(Bit.Right)));
        pad.SetAxisValue(DualShock4Axis.LeftThumbX, a[0]);
        pad.SetAxisValue(DualShock4Axis.LeftThumbY, a[1]);
        pad.SetAxisValue(DualShock4Axis.RightThumbX, a[2]);
        pad.SetAxisValue(DualShock4Axis.RightThumbY, a[3]);
        pad.SetSliderValue(DualShock4Slider.LeftTrigger, On(Bit.L2) ? (byte)255 : a[4]);
        pad.SetSliderValue(DualShock4Slider.RightTrigger, On(Bit.R2) ? (byte)255 : a[5]);
        pad.SubmitReport();
    }

    public void Disconnect() => pad.Disconnect();

    static DualShock4DPadDirection DPad(bool up, bool down, bool left, bool right)
    {
        if (up && left) return DualShock4DPadDirection.Northwest;
        if (up && right) return DualShock4DPadDirection.Northeast;
        if (down && left) return DualShock4DPadDirection.Southwest;
        if (down && right) return DualShock4DPadDirection.Southeast;
        if (up) return DualShock4DPadDirection.North;
        if (down) return DualShock4DPadDirection.South;
        if (left) return DualShock4DPadDirection.West;
        if (right) return DualShock4DPadDirection.East;
        return DualShock4DPadDirection.None;
    }
}

/// <summary>
/// A virtual Xbox 360 controller (XInput), the same kind DS4Windows makes from a real PS4 controller —
/// so a phone and a real controller show up to games as the same type, and XInput-only games see both.
/// ✕ ○ □ △ act as A B X Y, Share/Options as Back/Start, PS as Guide.
/// </summary>
sealed class XboxPad : IPad
{
    readonly IXbox360Controller pad;

    public XboxPad(ViGEmClient client, int slot)
    {
        pad = client.CreateXbox360Controller();
        pad.AutoSubmitReport = false;
        // LedNumber is the player number Windows gave this controller (0 = player 1).
        pad.FeedbackReceived += (_, e) => Program.Say($"FB {slot} {e.LargeMotor} {e.SmallMotor} 0 0 0 {e.LedNumber}");
        pad.Connect();
    }

    // DS4-style 0-255 (down = larger) to XInput -32768..32767 (up = positive on Y).
    static short Axis(byte v, bool invert)
    {
        var x = (v - 128) * 258;
        if (invert) x = -x;
        return (short)Math.Clamp(x, short.MinValue, short.MaxValue);
    }

    public void Apply(int b, byte[] a)
    {
        bool On(int bit) => Program.On(b, bit);
        pad.SetButtonState(Xbox360Button.A, On(Bit.Cross));
        pad.SetButtonState(Xbox360Button.B, On(Bit.Circle));
        pad.SetButtonState(Xbox360Button.X, On(Bit.Square));
        pad.SetButtonState(Xbox360Button.Y, On(Bit.Triangle));
        pad.SetButtonState(Xbox360Button.LeftShoulder, On(Bit.L1));
        pad.SetButtonState(Xbox360Button.RightShoulder, On(Bit.R1));
        pad.SetButtonState(Xbox360Button.Back, On(Bit.Share) || On(Bit.Touchpad));
        pad.SetButtonState(Xbox360Button.Start, On(Bit.Options));
        pad.SetButtonState(Xbox360Button.LeftThumb, On(Bit.L3));
        pad.SetButtonState(Xbox360Button.RightThumb, On(Bit.R3));
        pad.SetButtonState(Xbox360Button.Guide, On(Bit.Ps));
        pad.SetButtonState(Xbox360Button.Up, On(Bit.Up));
        pad.SetButtonState(Xbox360Button.Down, On(Bit.Down));
        pad.SetButtonState(Xbox360Button.Left, On(Bit.Left));
        pad.SetButtonState(Xbox360Button.Right, On(Bit.Right));
        pad.SetAxisValue(Xbox360Axis.LeftThumbX, Axis(a[0], false));
        pad.SetAxisValue(Xbox360Axis.LeftThumbY, Axis(a[1], true));
        pad.SetAxisValue(Xbox360Axis.RightThumbX, Axis(a[2], false));
        pad.SetAxisValue(Xbox360Axis.RightThumbY, Axis(a[3], true));
        pad.SetSliderValue(Xbox360Slider.LeftTrigger, On(Bit.L2) ? (byte)255 : a[4]);
        pad.SetSliderValue(Xbox360Slider.RightTrigger, On(Bit.R2) ? (byte)255 : a[5]);
        pad.SubmitReport();
    }

    public void Disconnect() => pad.Disconnect();
}
