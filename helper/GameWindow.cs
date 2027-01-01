using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text;

namespace PremiereHelper;

/// <summary>The window of a game: the only thing a player can ever reach.</summary>
internal sealed class GameWindow
{
    // Never a game, and a stranger must not type into them.
    private static readonly HashSet<string> Forbidden = new(StringComparer.OrdinalIgnoreCase)
    {
        "explorer", "cmd", "powershell", "powershell_ise", "pwsh", "WindowsTerminal", "conhost", "OpenConsole", "wsl", "mmc", "regedit", "Taskmgr", "SystemSettings",
        "ApplicationFrameHost", "TextInputHost", "SearchHost", "StartMenuExperienceHost", "ShellExperienceHost", "LockApp", "msiexec", "mstsc",
        "chrome", "msedge", "firefox", "opera", "brave", "vivaldi", "Code", "devenv", "rider64", "idea64", "notepad", "Discord", "slack", "ms-teams", "Teams", "WhatsApp", "Telegram",
        "OUTLOOK", "olk", "WINWORD", "EXCEL", "steam", "steamwebhelper", "EpicGamesLauncher", "UnrealEditor", "Unity", "Unity Hub", "obs64", "KeePass", "1Password", "Bitwarden",
    };

    public IntPtr Handle { get; }
    public string Title { get; }
    private readonly string kind;

    private GameWindow(IntPtr handle, string title) { Handle = handle; Title = title; kind = Text(Native.GetClassName, handle); }

    /// <summary>Unity and Unreal mostly read the mouse and the keys from Windows itself, and get them only while they are in front.</summary>
    public bool WorksBehind => kind is "Engine"; // the window of a Godot game
    public string Program { get { try { using var process = Process.GetProcessById(ProcessId); return process.ProcessName; } catch { return ""; } } }
    public int ProcessId { get { Native.GetWindowThreadProcessId(Handle, out int id); return id; } }
    public bool Exists => Native.IsWindow(Handle);
    public bool Minimized => Native.IsIconic(Handle);
    public bool InFront => Native.GetForegroundWindow() == Handle;
    /// <summary>Nothing of another program lies over the game at this place.</summary>
    public bool IsAt(int x, int y) => Native.GetAncestor(Native.WindowFromPoint(new Native.Point { X = x, Y = y }), 2) == Handle;

    /// <summary>The window as the browser takes it, with its title bar.</summary>
    public Native.Rect Frame
    {
        get
        {
            if (Native.DwmGetWindowAttribute(Handle, 9, out Native.Rect seen, 16) == 0 && seen.Width > 0) return seen;
            Native.GetWindowRect(Handle, out var whole);
            return whole;
        }
    }
    /// <summary>The part that belongs to the game itself, without title bar and borders.</summary>
    public Native.Rect Inside
    {
        get
        {
            Native.GetClientRect(Handle, out var size);
            var corner = new Native.Point();
            Native.ClientToScreen(Handle, ref corner);
            return new Native.Rect { Left = corner.X, Top = corner.Y, Right = corner.X + size.Width, Bottom = corner.Y + size.Height };
        }
    }

    public override string ToString() => Title;

    public static List<GameWindow> All()
    {
        var found = new List<GameWindow>();
        int self = Process.GetCurrentProcess().Id;
        Native.EnumWindows((window, _) =>
        {
            const int smallTool = 0x80;
            if (!Native.IsWindowVisible(window) || Native.GetWindow(window, 4) != IntPtr.Zero || (Native.GetWindowLong(window, -20) & smallTool) != 0) return true;
            if (Native.DwmGetWindowAttribute(window, 14, out int hidden, 4) == 0 && hidden != 0) return true;
            string title = Text(Native.GetWindowText, window).Trim();
            Native.GetWindowThreadProcessId(window, out int id);
            if (title.Length == 0 || id == self) return true;
            try { using var process = Process.GetProcessById(id); if (Forbidden.Contains(process.ProcessName) || IsGodotEditor(process.ProcessName, title)) return true; } catch { return true; }
            found.Add(new GameWindow(window, title));
            return true;
        }, IntPtr.Zero);
        return found.OrderBy(w => w.Title, StringComparer.CurrentCultureIgnoreCase).ToList();
    }

    // The editor of Godot looks like a game to Windows, but in it a stranger could change the project and run code.
    private static bool IsGodotEditor(string process, string title) => process.StartsWith("Godot", StringComparison.OrdinalIgnoreCase) || title.EndsWith("Godot Engine", StringComparison.OrdinalIgnoreCase) || title.StartsWith("Godot Engine", StringComparison.OrdinalIgnoreCase);

    private static string Text(Func<IntPtr, StringBuilder, int, int> ask, IntPtr window) { var text = new StringBuilder(200); ask(window, text, text.Capacity); return text.ToString(); }
}
