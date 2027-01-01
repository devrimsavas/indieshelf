using System;
using System.Collections.Generic;
using System.Drawing;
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

    private readonly Label site = new() { AutoSize = true };
    private readonly ComboBox games = new() { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Fill };
    private readonly RadioButton front = new() { AutoSize = true, Text = "The game stays in front" };
    private readonly RadioButton behind = new() { AutoSize = true, Text = "The game can be behind other windows" };
    private readonly Button go = new() { AutoSize = true, Padding = new Padding(14, 6, 14, 6), FlatStyle = FlatStyle.Flat, Margin = new Padding(3, 12, 3, 6) };
    private readonly Label state = new() { AutoSize = true };
    private readonly TableLayoutPanel choices;

    public MainForm(Line line)
    {
        this.line = line;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96, 96);
        Font = new Font("Segoe UI", 10);
        BackColor = Color.FromArgb(0xEF, 0xEA, 0xDF);
        ForeColor = Color.FromArgb(0x1B, 0x1D, 0x3A);
        Text = "Premiere Helper";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(470, 440);
        go.BackColor = Color.FromArgb(0xEA, 0xB3, 0x08);

        choices = Column();
        choices.Controls.Add(Heading("1. Your game"));
        choices.Controls.Add(games);
        choices.Controls.Add(Heading("2. How you show it"));
        choices.Controls.Add(front);
        choices.Controls.Add(Note("For Unity, Unreal and most others. The player has your mouse and keyboard, so leave the computer alone. If you switch to another window, the player waits."));
        choices.Controls.Add(behind);
        choices.Controls.Add(Note("You can go on using your computer. Works with Godot. If the game does not react, take the other one."));
        var all = Column();
        all.Dock = DockStyle.Fill;
        all.Padding = new Padding(16, 12, 16, 12);
        foreach (Control part in new Control[] { site, choices, go, state, Note("Players reach this game and nothing else on your computer.\nCtrl + Alt + S stops them at once, from anywhere.") }) all.Controls.Add(part);
        foreach (Control wide in new Control[] { site, state }) { wide.MinimumSize = new Size(430, 40); wide.MaximumSize = new Size(430, 0); } // two lines, so nothing jumps
        Controls.Add(all);

        games.DropDown += (_, _) => Fill();
        games.SelectedIndexChanged += (_, _) => { if (games.SelectedItem is GameWindow game) { front.Checked = !game.WorksBehind; behind.Checked = game.WorksBehind; } Draw(); };
        go.Click += (_, _) => { if (player.Game is null) Begin(); else Stop(); };
        watch.Tick += (_, _) => Look();
        line.Heard += Hear;
        line.Changed += open => { if (!open) player.LetGo(); Later(() => { told = ""; Look(); Draw(); }); };
        Fill();
        Draw();
    }

    private static TableLayoutPanel Column() { var column = new TableLayoutPanel { ColumnCount = 1, AutoSize = true, Dock = DockStyle.Top, Margin = Padding.Empty }; column.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); return column; }
    private static Label Heading(string text) => new() { Text = text, AutoSize = true, Font = new Font("Segoe UI Semibold", 10), Margin = new Padding(3, 12, 3, 4) };
    private static Label Note(string text) => new() { Text = text, AutoSize = true, MaximumSize = new Size(430, 0), Font = new Font("Segoe UI", 9), Margin = new Padding(3, 0, 3, 6) };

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
        handle = handle != 0 ? handle : (games.SelectedItem as GameWindow)?.Handle.ToInt64() ?? 0;
        var found = GameWindow.All();
        games.BeginUpdate();
        games.Items.Clear();
        games.Items.AddRange(found.Cast<object>().ToArray());
        games.EndUpdate();
        games.SelectedItem = found.FirstOrDefault(g => g.Handle.ToInt64() == handle);
    }

    private void Begin()
    {
        if (games.SelectedItem is not GameWindow game || !game.Exists) { Fill(); state.Text = "Open your game and choose it in the list."; return; }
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
        bool open = player.Game is not null;
        site.Text = line.Connected ? "\u2713 Connected to your premiere page" : "\u2026 Waiting for your premiere page. Open \u201CShow your game\u201D on Indie Shelf and choose \u201CWindows game\u201D.";
        choices.Enabled = !open;
        go.Text = open ? "\u25A0 Stop the players" : "\u25B6 Let players in";
        state.Text = !open ? "" : player.Reaches ? $"Players can play {player.Game!.Title}." : player.Game!.Minimized ? "The game is minimized. Bring it back, the player waits." : "The player waits. Click your game to bring it to the front.";
    }

    protected override void Dispose(bool disposing) { if (disposing) watch.Dispose(); base.Dispose(disposing); }
}
