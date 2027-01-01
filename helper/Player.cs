using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;

namespace PremiereHelper;

/// <summary>
/// Gives the mouse and the keys of the player to one game window.
/// Behind: as messages to that window alone, whatever else is on the screen.
/// In front: as real input, but only while the game is the window in front.
/// </summary>
internal sealed class Player
{
    private readonly object turn = new();
    private readonly Dictionary<string, Key> keys = new(); // what is held down right now
    private readonly HashSet<int> buttons = new();
    private Native.Point last;
    private double restX, restY;

    public GameWindow? Game { get; private set; }
    public bool Front { get; private set; }

    public void Start(GameWindow game, bool front) { lock (turn) { Game = game; Front = front; } }
    public void Stop() { lock (turn) { LetGo(); Game = null; } }

    /// <summary>The player can play right now.</summary>
    public bool Reaches { get { var game = Game; return game is { Exists: true, Minimized: false } && (!Front || game.InFront); } }

    /// <summary>The game has taken the mouse, to look around with it. Then only how far it moves counts, not where it is.</summary>
    public bool Looks
    {
        get
        {
            var info = new Native.CursorInfo { Size = Marshal.SizeOf<Native.CursorInfo>() };
            return Front && Reaches && Native.GetCursorInfo(ref info) && (info.Flags & 1) == 0;
        }
    }

    /// <summary>Windows does not let an ordinary program reach one that runs as administrator.</summary>
    public static bool MayReach(GameWindow game) => Native.PostMessage(game.Handle, 0, IntPtr.Zero, IntPtr.Zero) || Marshal.GetLastWin32Error() != 5;

    public void Do(IDictionary<string, object> m)
    {
        lock (turn)
        {
            if (Game is null) return;
            if (!Reaches || m.ContainsKey("release")) { LetGo(); return; }
            if (m.TryGetValue("move", out var move)) { if (Place(move) && !Looks) MoveTo(); }
            else if (m.TryGetValue("look", out var look)) Look(look);
            else if (m.TryGetValue("down", out var down)) { if (Looks || Place(down)) Button(Number(m, "button"), true); }
            else if (m.TryGetValue("up", out var up)) { if (!Looks) Place(up); Button(Number(m, "button"), false); }
            else if (m.TryGetValue("wheel", out var wheel)) { if (Looks || Place(wheel)) Wheel(Amount(m, "dy")); }
            else if (m.ContainsKey("keydown")) Press(m, true);
            else if (m.ContainsKey("keyup")) Press(m, false);
        }
    }

    public void LetGo()
    {
        lock (turn)
        {
            foreach (var code in keys.Keys.ToList()) Send(code, false, false);
            foreach (int button in buttons.ToList()) Button(button, false);
        }
    }

    // ---- where

    /// <summary>From a share of the picture to a place on the screen. False if that is the title bar, a border or another program.</summary>
    private bool Place(object at)
    {
        if (at is not IDictionary<string, object> p) return false;
        double x = Amount(p, "x"), y = Amount(p, "y");
        if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return false;
        var frame = Game!.Frame;
        var to = new Native.Point { X = frame.Left + (int)(x * frame.Width), Y = frame.Top + (int)(y * frame.Height) };
        if (!Game.Inside.Has(to.X, to.Y) || (Front && !Game.IsAt(to.X, to.Y))) return false;
        last = to;
        return true;
    }

    // ---- mouse

    private static readonly uint[][] RealButtons = { new uint[] { 0x2, 0x4 }, new uint[] { 0x20, 0x40 }, new uint[] { 0x8, 0x10 } };
    private static readonly uint[][] ToldButtons = { new uint[] { 0x201, 0x202 }, new uint[] { 0x207, 0x208 }, new uint[] { 0x204, 0x205 } };
    private static readonly int[] Held = { 1, 16, 2 };
    private IntPtr HeldNow => (IntPtr)buttons.Sum(b => Held[b]);
    private IntPtr At { get { var inside = Game!.Inside; return Pair(last.X - inside.Left, last.Y - inside.Top); } }
    private static IntPtr Pair(int low, int high) => (IntPtr)((high << 16) | (low & 0xffff));

    private void MoveTo()
    {
        if (!Front) { Native.PostMessage(Game!.Handle, 0x200, HeldNow, At); return; }
        int left = Native.GetSystemMetrics(76), top = Native.GetSystemMetrics(77), width = Native.GetSystemMetrics(78), height = Native.GetSystemMetrics(79); // all screens together
        const uint move = 0x1, place = 0x8000, allScreens = 0x4000;
        Mouse(Share(last.X - left, width), Share(last.Y - top, height), 0, move | place | allScreens);
        static int Share(int at, int size) => (int)((at * 65536L + 32768) / Math.Max(1, size));
    }

    private void Look(object by)
    {
        if (!Looks || by is not IDictionary<string, object> p) return;
        int width = Game!.Frame.Width;
        restX += Math.Max(-1, Math.Min(1, Amount(p, "x"))) * width;
        restY += Math.Max(-1, Math.Min(1, Amount(p, "y"))) * width;
        int x = (int)restX, y = (int)restY;
        restX -= x;
        restY -= y;
        if (x != 0 || y != 0) Mouse(x, y, 0, 0x1);
    }

    private void Button(int button, bool down)
    {
        if (button is < 0 or > 2) return;
        if (down ? !buttons.Add(button) : !buttons.Remove(button)) return;
        if (!Front) { if (down) Native.PostMessage(Game!.Handle, 0x200, IntPtr.Zero, At); Native.PostMessage(Game!.Handle, ToldButtons[button][down ? 0 : 1], HeldNow, At); return; }
        if (down && !Looks) MoveTo();
        Mouse(0, 0, 0, RealButtons[button][down ? 0 : 1]);
    }

    private void Wheel(double dy)
    {
        int turns = (int)Math.Max(-1200, Math.Min(1200, -dy * 1.2)); // a browser says 100 for one step, Windows says 120
        if (turns == 0) return;
        if (Front) { if (!Looks) MoveTo(); Mouse(0, 0, turns, 0x800); }
        else Native.PostMessage(Game!.Handle, 0x20A, Pair((int)HeldNow, turns), Pair(last.X, last.Y));
    }

    private static void Mouse(int x, int y, int data, uint flags) => Send(new Native.Input { Type = 0, Of = { Mouse = new() { X = x, Y = y, Data = data, Flags = flags } } });

    // ---- keys

    private void Press(IDictionary<string, object> m, bool down)
    {
        if (m.TryGetValue("code", out var code) && code is string name) Send(name, down, m.TryGetValue("repeat", out var again) && again is true);
    }

    private void Send(string code, bool down, bool again)
    {
        if (!Key.Allowed.TryGetValue(code, out var key) || (!down && !keys.ContainsKey(code))) return;
        again &= keys.ContainsKey(code);
        if (down) keys[code] = key; else keys.Remove(code);
        uint virtualKey = Native.MapVirtualKey(key.Far ? 0xE000u | key.Scan : key.Scan, 3);
        if (!Front)
        {
            long about = 1L | ((long)key.Scan << 16) | (key.Far ? 1L << 24 : 0) | (down ? (again ? 1L << 30 : 0) : 3L << 30);
            Native.PostMessage(Game!.Handle, down ? 0x100u : 0x101u, (IntPtr)(virtualKey is 0xA0 or 0xA1 ? 0x10 : virtualKey), unchecked((IntPtr)(int)about));
        }
        else Send(new Native.Input { Type = 1, Of = { Key = new() { Key = (ushort)virtualKey, Scan = key.Scan, Flags = (key.Far ? 0x1u : 0) | (down ? 0 : 0x2u) } } });
    }

    private static void Send(Native.Input input) => Native.SendInput(1, new[] { input }, Marshal.SizeOf<Native.Input>());

    private static int Number(IDictionary<string, object> m, string name) => (int)Amount(m, name);
    private static double Amount(IDictionary<string, object> m, string name)
    {
        try { return m.TryGetValue(name, out var value) && value is int or decimal or double or long ? Convert.ToDouble(value, CultureInfo.InvariantCulture) : 0; } catch { return 0; }
    }
}

/// <summary>
/// The keys a player may press, by their place on the keyboard, so W A S D is in the same place for everybody.
/// Ctrl, Alt and the Windows key are left out on purpose: with them a stranger could leave the game.
/// </summary>
internal readonly struct Key
{
    public readonly ushort Scan;
    public readonly bool Far; // one of the keys that came later: arrows, Home, Delete
    private Key(int scan, bool far) { Scan = (ushort)scan; Far = far; }

    public static readonly IReadOnlyDictionary<string, Key> Allowed = Make();

    private static Dictionary<string, Key> Make()
    {
        var all = new Dictionary<string, Key>();
        void Row(int first, string names, bool far = false) { foreach (string name in names.Split(' ')) all[name] = new Key(first++, far); }
        Row(0x01, "Escape Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace Tab");
        Row(0x10, "KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Enter");
        Row(0x1E, "KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backquote ShiftLeft Backslash");
        Row(0x2C, "KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight NumpadMultiply");
        Row(0x39, "Space");
        Row(0x3B, "F1 F2 F3 F4 F5 F6 F7 F8 F9 F10");
        Row(0x47, "Numpad7 Numpad8 Numpad9 NumpadSubtract Numpad4 Numpad5 Numpad6 NumpadAdd Numpad1 Numpad2 Numpad3 Numpad0 NumpadDecimal");
        Row(0x56, "IntlBackslash");
        Row(0x1C, "NumpadEnter", true);
        Row(0x35, "NumpadDivide", true);
        Row(0x47, "Home ArrowUp PageUp", true);
        Row(0x4B, "ArrowLeft", true);
        Row(0x4D, "ArrowRight", true);
        Row(0x4F, "End ArrowDown PageDown Insert Delete", true);
        return all;
    }
}
