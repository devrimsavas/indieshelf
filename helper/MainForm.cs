using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace PremiereHelper;

internal sealed class MainForm : Form
{
    private readonly Line line;
    private readonly Player player = new();
    private readonly JavaScriptSerializer json = new() { MaxJsonLength = 4096, RecursionLimit = 6 };
    private readonly Timer watch = new() { Interval = 150 };
    private string told = "";
    private int ticks;
    private IntPtr chosen; // the same game chosen again keeps what the creator picked below it

    private readonly Label site = new() { AutoSize = true };
    private readonly ComboBox games = new() { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Fill };
    private readonly Button open = new() { AutoSize = true, Text = "Open my game\u2026", FlatStyle = FlatStyle.Flat, Padding = P(8, 3, 8, 3), Margin = P(3, 3, 3, 8) };
    private readonly RadioButton front = new() { AutoSize = true };
    private readonly RadioButton behind = new() { AutoSize = true };
    private string? opened; // the name of a game started with the button, its window is not there yet
    private DateTime openedAt;
    private readonly Button go = new() { AutoSize = true, Padding = P(14, 6, 14, 6), FlatStyle = FlatStyle.Flat, Margin = P(3, 12, 3, 6) };
    private readonly Label state = new() { AutoSize = true };
    private readonly TableLayoutPanel choices;

    public MainForm(Line line)
    {
        this.line = line;
        AutoScaleMode = AutoScaleMode.None; // the sizes below are made for the screen by hand
        Font = new Font("Segoe UI", 10);
        BackColor = Color.FromArgb(0xEF, 0xEA, 0xDF);
        ForeColor = Color.FromArgb(0x1B, 0x1D, 0x3A);
        Text = "Premiere Helper";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        go.BackColor = Color.FromArgb(0xEA, 0xB3, 0x08);

        choices = Column();
        choices.Controls.Add(Heading("1. Your game"));
        choices.Controls.Add(open);
        choices.Controls.Add(Note("Or open it yourself as always, and choose it here:"));
        choices.Controls.Add(games);
        choices.Controls.Add(Heading("2. While somebody plays"));
        choices.Controls.Add(front);
        choices.Controls.Add(Note("The player has your mouse and keyboard, so leave the computer alone. If you go to another window, the player waits."));
        choices.Controls.Add(behind);
        choices.Controls.Add(Note("You can go on using your computer. If the game does not react to the player, take the first one."));
        var all = Column();
        all.Dock = DockStyle.Fill;
        all.Padding = P(16, 12, 16, 12);
        foreach (Control part in new Control[] { site, choices, go, state, Note("Players reach this game and nothing else on your computer.\nCtrl + Alt + S stops them at once, from anywhere.") }) all.Controls.Add(part);
        foreach (Control wide in new Control[] { site, state }) { wide.MinimumSize = new Size(S(430), S(40)); wide.MaximumSize = new Size(S(430), 0); } // two lines, so nothing jumps
        Controls.Add(all);
        ClientSize = new Size(S(470), S(520));
        ClientSize = new Size(S(470), all.GetPreferredSize(new Size(S(470), 0)).Height + S(22)); // one more line of text fits

        open.Click += (_, _) => OpenGame();
        games.DropDown += (_, _) => Fill();
        games.SelectedIndexChanged += (_, _) => { if (games.SelectedItem is GameWindow game && game.Handle != chosen) { chosen = game.Handle; front.Checked = !game.WorksBehind; behind.Checked = game.WorksBehind; } Draw(); };
        go.Click += (_, _) => { if (player.Game is null) Begin(); else Stop(); };
        watch.Tick += (_, _) => Look();
        line.Heard += Hear;
        line.Changed += open => { if (!open) player.LetGo(); Later(() => { told = ""; Look(); Draw(); }); };
        Fill();
        Draw();
    }

    private static readonly float Zoom = ScreenZoom();
    private static float ScreenZoom() { using var screen = Graphics.FromHwnd(IntPtr.Zero); return screen.DpiX / 96; }
    /// <summary>The size on a screen where Windows shows everything larger.</summary>
    private static int S(int size) => (int)Math.Round(size * Zoom);
    private static Padding P(int left, int top, int right, int bottom) => new(S(left), S(top), S(right), S(bottom));

    private static TableLayoutPanel Column() { var column = new TableLayoutPanel { ColumnCount = 1, AutoSize = true, Dock = DockStyle.Top, Margin = Padding.Empty }; column.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); return column; }
    private static Label Heading(string text) => new() { Text = text, AutoSize = true, Font = new Font("Segoe UI Semibold", 10), Margin = P(3, 12, 3, 4) };
    private static Label Note(string text) => new() { Text = text, AutoSize = true, MaximumSize = new Size(S(430), 0), Font = new Font("Segoe UI", 9), Margin = P(3, 0, 3, 6) };

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        if (!Native.RegisterHotKey(Handle, 1, 0x1 | 0x2, (uint)Keys.S)) state.Text = "Ctrl + Alt + S is used by another program. Stop the players with the button here.";
        watch.Start();
    }
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x312) Stop();
        base.WndProc(ref m);
    }
    protected override void OnFormClosing(FormClosingEventArgs e) { watch.Stop(); player.Stop(); Look(); base.OnFormClosing(e); }

    private void Later(Action run) { if (IsHandleCreated && !IsDisposed) try { BeginInvoke(run); } catch (InvalidOperationException) { /* closing */ } }

    private void Fill(long handle = 0)
    {
        if (player.Game is not null) return;
        long before = (games.SelectedItem as GameWindow)?.Handle.ToInt64() ?? 0;
        var found = GameWindow.All();
        games.BeginUpdate();
        games.Items.Clear();
        games.Items.AddRange(found.Cast<object>().ToArray());
        games.EndUpdate();
        games.SelectedItem = found.FirstOrDefault(g => g.Handle.ToInt64() == handle) ?? found.FirstOrDefault(g => g.Handle.ToInt64() == before);
    }

    /// <summary>Starts the game for the creator and chooses its window as soon as it is there.</summary>
    private void OpenGame()
    {
        using var ask = new OpenFileDialog { Title = "Choose your game", Filter = "Games (*.exe)|*.exe" };
        if (ask.ShowDialog(this) != DialogResult.OK) return;
        // From the Store this program runs in a package, and a game it starts itself would be put in there too, away from its
        // saved games. Explorer starts it outside, as a double click does.
        var start = Native.IsPackaged ? new ProcessStartInfo("explorer.exe", $"\"{ask.FileName}\"") : new ProcessStartInfo(ask.FileName) { WorkingDirectory = Path.GetDirectoryName(ask.FileName)!, UseShellExecute = true };
        try { using var started = Process.Start(start); opened = Path.GetFileNameWithoutExtension(ask.FileName); }
        catch (Win32Exception) { state.Text = "Windows could not open this game."; return; }
        openedAt = DateTime.Now;
        state.Text = "Opening your game\u2026";
    }
    private void FindOpened()
    {
        if (opened is null || player.Game is not null) return;
        // Some games are started by a small program that leaves at once, so another window that came since then counts too.
        var all = GameWindow.All();
        var found = all.FirstOrDefault(g => g.Program == opened) ?? all.FirstOrDefault(IsNew);
        if (found is null && (DateTime.Now - openedAt).TotalSeconds < 90) return;
        opened = null;
        if (found is null) { state.Text = "No window of this game was found. Open it yourself and choose it in the list."; return; }
        Fill(found.Handle.ToInt64());
        state.Text = "Your game is open. Now press Let players in.";
    }
    private bool IsNew(GameWindow game) { try { using var process = Process.GetProcessById(game.ProcessId); return process.StartTime >= openedAt.AddSeconds(-2); } catch (Exception e) when (e is Win32Exception or InvalidOperationException or ArgumentException) { return false; } }

    private void Begin()
    {
        if (games.SelectedItem is not GameWindow game || !game.Exists) { Fill(); state.Text = "First open your game, with the button at the top."; return; }
        if (!Player.MayReach(game)) { state.Text = "This game runs as administrator, and Windows lets nobody reach it. Start the game in the normal way."; return; }
        player.Start(game, front.Checked);
        if (game.Minimized) Native.ShowWindow(game.Handle, 9);
        if (front.Checked) Native.SetForegroundWindow(game.Handle);
        Look();
        Draw();
    }
    private void Stop() { player.Stop(); Look(); Draw(); }

    /// <summary>A message from the page: what the player does, or which window the browser shows.</summary>
    private void Hear(string text)
    {
        try
        {
            if (json.DeserializeObject(text) is not IDictionary<string, object> m) return;
            // Only a proposal. Nobody gets in before the creator presses the button here.
            if (m.TryGetValue("window", out var window)) { long handle = Convert.ToInt64(window); Later(() => Fill(handle)); }
            else if (m.ContainsKey("over")) Later(Stop);
            else if (m.TryGetValue("player", out var did) && did is IDictionary<string, object> what) player.Do(what);
        }
        catch { /* not something the page would send */ }
    }

    /// <summary>Tells the page how things stand, whenever something changed.</summary>
    private void Look()
    {
        if (player.Game is { Exists: false }) { player.Stop(); Fill(); Draw(); state.Text = "The game was closed."; }
        if (opened is not null && ++ticks % 5 == 0) FindOpened();
        bool reaches = player.Reaches;
        if (!reaches) player.LetGo();
        string now = json.Serialize(new { game = player.Game?.Title ?? "", front = player.Front, open = player.Game is not null, reaches, looks = player.Looks });
        if (now == told || !line.Connected) return;
        told = now;
        line.Tell(now);
        if (player.Game is not null) Draw();
    }

    private void Draw()
    {
        bool isOpen = player.Game is not null;
        site.Text = line.Connected ? "\u2713 Connected to your premiere page" : "\u2026 Waiting for your premiere page. Open \u201CShow your game\u201D on Indie Shelf and choose \u201CWindows game\u201D.";
        bool? fits = (games.SelectedItem as GameWindow)?.WorksBehind;
        front.Text = "The game stays in front" + (fits == false ? "  (best for this game)" : "");
        behind.Text = "The game can be behind other windows" + (fits == true ? "  (best for this game)" : "");
        choices.Enabled = !isOpen;
        go.Text = isOpen ? "\u25A0 Stop the players" : "\u25B6 Let players in";
        state.Text = !isOpen ? "" : player.Reaches ? $"Players can play {player.Game!.Title}." : player.Game!.Minimized ? "The game is minimized. Bring it back, the player waits." : "The player waits. Click your game to bring it to the front.";
    }

    protected override void Dispose(bool disposing) { if (disposing) watch.Dispose(); base.Dispose(disposing); }
}
