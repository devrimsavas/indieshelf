using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace PremiereHelper;

/// <summary>
/// The line between the premiere page in the browser and this program. It is open on this computer only,
/// nobody on the internet or the home network can reach it, and only the pages of Indie Shelf are let in.
/// </summary>
internal sealed class Line : IDisposable
{
    public const int Port = 47811;
    private const int MostBytes = 4096;

    private readonly TcpListener listener = new(IPAddress.Loopback, Port);
    private readonly HashSet<string> sites;
    private readonly object turn = new();
    private TcpClient? page;

    public event Action<bool>? Changed;
    public event Action<string>? Heard;
    public bool Connected { get { lock (turn) return page is not null; } }

    public Line(IEnumerable<string> sites) { this.sites = new HashSet<string>(sites, StringComparer.OrdinalIgnoreCase); }

    public void Open()
    {
        listener.ExclusiveAddressUse = true;
        listener.Start(5);
        new Thread(() => { try { while (true) { var client = listener.AcceptTcpClient(); new Thread(() => Serve(client)) { IsBackground = true }.Start(); } } catch { /* closed */ } }) { IsBackground = true }.Start();
    }

    private void Serve(TcpClient client)
    {
        try
        {
            client.NoDelay = true;
            var stream = client.GetStream();
            stream.ReadTimeout = 5000;
            if (!Greet(stream)) { client.Close(); return; }
            stream.ReadTimeout = Timeout.Infinite;
            lock (turn) { page?.Close(); page = client; } // the newest page counts
            Changed?.Invoke(true);
            while (Read(stream) is { } text) if (IsPage(client)) Heard?.Invoke(text);
        }
        catch { /* the page was closed */ }
        bool was;
        lock (turn) { was = page == client; if (was) page = null; }
        client.Close();
        if (was) Changed?.Invoke(false);
    }
    private bool IsPage(TcpClient client) { lock (turn) return page == client; }

    private bool Greet(Stream stream)
    {
        var head = new StringBuilder();
        while (!head.ToString().EndsWith("\r\n\r\n", StringComparison.Ordinal)) { int b = stream.ReadByte(); if (b < 0 || head.Length > 8192) return false; head.Append((char)b); }
        var lines = head.ToString().Split(new[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries).Skip(1).Select(l => l.Split(new[] { ':' }, 2)).Where(p => p.Length == 2).ToLookup(p => p[0].Trim(), p => p[1].Trim(), StringComparer.OrdinalIgnoreCase);
        string? key = lines["Sec-WebSocket-Key"].FirstOrDefault();
        // The browser writes the origin itself, a web page cannot change it.
        bool welcome = key is not null && sites.Contains(lines["Origin"].FirstOrDefault() ?? "") && lines["Host"].FirstOrDefault() == $"127.0.0.1:{Port}";
        string answer = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        if (welcome)
        {
            using var sha = SHA1.Create();
            string proof = Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
            answer = $"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {proof}\r\n\r\n";
        }
        byte[] bytes = Encoding.ASCII.GetBytes(answer);
        stream.Write(bytes, 0, bytes.Length);
        return welcome;
    }

    /// <summary>The next text from the page, or null when it says goodbye or sends something unexpected.</summary>
    private static string? Read(Stream stream)
    {
        while (true)
        {
            byte[] head = Exactly(stream, 2);
            int kind = head[0] & 0x0f, size = head[1] & 0x7f;
            if (size == 126) { byte[] more = Exactly(stream, 2); size = (more[0] << 8) | more[1]; }
            if ((head[0] & 0x80) == 0 || (head[1] & 0x80) == 0 || size > MostBytes) return null;
            byte[] mask = Exactly(stream, 4), data = Exactly(stream, size);
            for (int i = 0; i < data.Length; i++) data[i] ^= mask[i & 3];
            if (kind == 1) return Encoding.UTF8.GetString(data);
            if (kind is not (9 or 10)) return null;
        }
    }
    private static byte[] Exactly(Stream stream, int count)
    {
        var data = new byte[count];
        for (int at = 0; at < count;) { int n = stream.Read(data, at, count - at); if (n <= 0) throw new EndOfStreamException(); at += n; }
        return data;
    }

    public void Tell(string text)
    {
        byte[] data = Encoding.UTF8.GetBytes(text);
        byte[] head = data.Length < 126 ? new[] { (byte)0x81, (byte)data.Length } : new[] { (byte)0x81, (byte)126, (byte)(data.Length >> 8), (byte)data.Length };
        lock (turn) { try { page?.GetStream().Write(head.Concat(data).ToArray(), 0, head.Length + data.Length); } catch { /* it is gone, the reader notices */ } }
    }

    public void Dispose() { listener.Stop(); lock (turn) page?.Close(); }
}
