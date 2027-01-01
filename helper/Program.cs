using System;
using System.Collections.Generic;
using System.Net.Sockets;
using System.Windows.Forms;

namespace PremiereHelper;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var sites = new List<string> { "https://indieshelf.no" };
        // For trying it with a site on this computer: PremiereHelper.exe --site http://localhost:3100
        if (args.Length == 2 && args[0] == "--site") sites.Add(args[1].TrimEnd('/'));
        using var line = new Line(sites);
        try { line.Open(); }
        catch (SocketException) { MessageBox.Show("Premiere Helper is already open. Look for it on the taskbar.", "Premiere Helper"); return; }
        Application.Run(new MainForm(line));
    }
}
