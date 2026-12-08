// ============================================================================
//  RynthAdapterClient.cs - the Rynth adapter protocol, and the client side of it.
//
//  This one file needs nothing but .NET, so a C# client can copy it as it is.
//  Implement IRynthClient, connect before the character enters the world, call
//  the methods on AdapterClient as things happen and Poll() once a frame, all on
//  the thread that owns your session. Rynth's server side uses Frames and
//  AdapterLink from here too, so the two cannot drift apart.
// ============================================================================

#nullable enable

using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace RynthAdapter;

/// <summary>Frame types. A frame is u32 length (type + body), u8 type, body; little-endian.</summary>
public static class Frames
{
    public const int Protocol = 1;
    public const int MaxLength = 16 * 1024 * 1024;

    // client to Rynth
    public const byte Hello = 0x01, ServerMessage = 0x02, Pose = 0x03, ServerTime = 0x04, Command = 0x05,
        OwnAction = 0x06, Selection = 0x07;

    // Rynth to client
    public const byte HelloAck = 0x81, SendAction = 0x82, Print = 0x83, Key = 0x90, AutoRun = 0x91, Stop = 0x92,
        Face = 0x93, Jump = 0x94, Select = 0xA0;

    /// <summary>u32 cell, f32 x y z, f32 qw qx qy qz, u8 onGround.</summary>
    public const int PoseLength = 4 + 7 * 4 + 1;

    /// <summary>Where a running Rynth writes its port and token.</summary>
    public static string DefaultDiscoveryPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RynthCore", "adapter.json");
}

/// <summary>One framed, non-blocking TCP connection.</summary>
public sealed class AdapterLink : IDisposable
{
    private const int MaxBacklog = 32 * 1024 * 1024;

    private readonly Socket _socket;
    private byte[] _in = new byte[64 * 1024];
    private int _inStart, _inEnd;
    private byte[] _out = new byte[16 * 1024];
    private int _outStart, _outEnd;

    public AdapterLink(Socket socket)
    {
        _socket = socket;
        socket.NoDelay = true;
        socket.Blocking = false;
    }

    public Socket Socket => _socket;
    public bool Closed { get; private set; }
    public string CloseReason { get; private set; } = "";

    /// <summary>Largest inbound frame accepted; a server keeps this small until the token is checked.</summary>
    public int InboundLimit { get; set; } = Frames.MaxLength;

    public void Send(byte type, ReadOnlySpan<byte> body)
    {
        if (Closed) return;
        if (body.Length >= Frames.MaxLength) throw new ArgumentException("frame too large", nameof(body));
        int need = 5 + body.Length;
        if (_outEnd - _outStart + need > MaxBacklog)
        {
            Close("the other side stopped reading");
            return;
        }
        if (_outEnd + need > _out.Length) Make(ref _out, ref _outStart, ref _outEnd, need);
        BinaryPrimitives.WriteUInt32LittleEndian(_out.AsSpan(_outEnd), (uint)(body.Length + 1));
        _out[_outEnd + 4] = type;
        body.CopyTo(_out.AsSpan(_outEnd + 5));
        _outEnd += need;
        Flush();
    }

    public void Flush()
    {
        while (!Closed && _outStart < _outEnd)
        {
            int n = _socket.Send(_out.AsSpan(_outStart, _outEnd - _outStart), SocketFlags.None, out SocketError error);
            if (error == SocketError.WouldBlock) return;
            if (error != SocketError.Success)
            {
                Close($"send failed: {error}");
                return;
            }
            _outStart += n;
        }
        if (_outStart == _outEnd) _outStart = _outEnd = 0;
    }

    /// <summary>The next whole frame, if one has arrived. Frames received before a close are still returned.</summary>
    public bool TryReceive(out byte type, out byte[] body)
    {
        type = 0;
        body = Array.Empty<byte>();
        while (true)
        {
            int have = _inEnd - _inStart;
            if (have >= 4)
            {
                uint length = BinaryPrimitives.ReadUInt32LittleEndian(_in.AsSpan(_inStart));
                if (length == 0 || length > (uint)InboundLimit)
                {
                    _inStart = _inEnd = 0;
                    Close($"bad frame length {length}");
                    return false;
                }
                int whole = 4 + (int)length;
                if (have >= whole)
                {
                    type = _in[_inStart + 4];
                    body = _in.AsSpan(_inStart + 5, (int)length - 1).ToArray();
                    _inStart += whole;
                    if (_inStart == _inEnd) _inStart = _inEnd = 0;
                    return true;
                }
                if (_inStart + whole > _in.Length) Make(ref _in, ref _inStart, ref _inEnd, whole - have);
            }
            if (!Fill()) return false;
        }
    }

    private bool Fill()
    {
        if (Closed) return false;
        if (_inEnd == _in.Length) Make(ref _in, ref _inStart, ref _inEnd, 4096);
        int n = _socket.Receive(_in.AsSpan(_inEnd), SocketFlags.None, out SocketError error);
        if (error == SocketError.WouldBlock) return false;
        if (error != SocketError.Success)
        {
            Close($"receive failed: {error}");
            return false;
        }
        if (n == 0)
        {
            Close("closed by the other side");
            return false;
        }
        _inEnd += n;
        return true;
    }

    /// <summary>Moves the unread bytes to the front, growing until <paramref name="more"/> bytes fit after them.</summary>
    private static void Make(ref byte[] buffer, ref int start, ref int end, int more)
    {
        int used = end - start;
        int size = buffer.Length;
        while (size < used + more) size *= 2;
        byte[] into = size == buffer.Length ? buffer : new byte[size];
        Buffer.BlockCopy(buffer, start, into, 0, used);
        buffer = into;
        start = 0;
        end = used;
    }

    public void Close(string why)
    {
        if (Closed) return;
        Closed = true;
        CloseReason = why;
        _socket.Close();
    }

    public void Dispose() => Close("disposed");
}

/// <summary>
/// What a client does when Rynth asks. Movement is only asked for if the client offered
/// "move" (and "jump"), selection only with "select".
/// </summary>
public interface IRynthClient
{
    /// <summary>Send as a game action (0xF7B1) with the client's OWN sequence number.</summary>
    void SendAction(uint actionType, ReadOnlySpan<byte> payload);

    /// <summary>Show a line in the chat window (not sent to the server).</summary>
    void Print(uint chatType, string text);

    /// <summary>Hold or release a movement key; <paramref name="motion"/> is AC's motion command.</summary>
    void Key(uint motion, bool down, bool run);

    void AutoRun(bool on);

    /// <summary>Release every movement key.</summary>
    void Stop();

    /// <summary>Face a compass heading at once (degrees, 0 = north, clockwise).</summary>
    void Face(float headingDegrees);

    void Jump(float extent, float vx, float vy, float vz);

    void Select(uint objectId);
}

/// <summary>A client's connection to Rynth.</summary>
public sealed class AdapterClient : IDisposable
{
    private readonly AdapterLink _link;
    private readonly IRynthClient _client;
    private readonly HashSet<uint> _held = new();
    private bool _autoRun;

    private AdapterClient(AdapterLink link, IRynthClient client)
    {
        _link = link;
        _client = client;
    }

    public bool Connected => !_link.Closed;
    public string CloseReason => _link.CloseReason;

    /// <summary>True once Rynth has accepted the token.</summary>
    public bool Ready { get; private set; }

    /// <summary>Chat lines starting with one of these are Rynth's.</summary>
    public IReadOnlyList<string> CommandPrefixes { get; private set; } = Array.Empty<string>();

    /// <summary>
    /// Connects to the Rynth that wrote <paramref name="discoveryPath"/> (null = the usual place)
    /// and says hello. Throws if there is none.
    /// </summary>
    public static AdapterClient Connect(IRynthClient client, string clientName, string account, string datFolder,
        IEnumerable<string> capabilities, string? discoveryPath = null)
    {
        using JsonDocument found = JsonDocument.Parse(File.ReadAllText(discoveryPath ?? Frames.DefaultDiscoveryPath));
        int port = found.RootElement.GetProperty("port").GetInt32();
        string token = found.RootElement.GetProperty("token").GetString() ?? "";

        var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        try
        {
            // A port file left by a Rynth that was killed must not stall the game: Windows spends
            // two seconds on a closed port, so wait only a quarter of one.
            IAsyncResult pending = socket.BeginConnect(IPAddress.Loopback, port, null, null);
            if (!pending.AsyncWaitHandle.WaitOne(250)) throw new SocketException((int)SocketError.TimedOut);
            socket.EndConnect(pending);
        }
        catch
        {
            socket.Dispose();
            throw;
        }
        var connection = new AdapterClient(new AdapterLink(socket), client);

        using var buffer = new MemoryStream();
        using (var json = new Utf8JsonWriter(buffer))
        {
            json.WriteStartObject();
            json.WriteNumber("protocol", Frames.Protocol);
            json.WriteString("token", token);
            json.WriteString("client", clientName);
            json.WriteString("account", account);
            json.WriteString("datDir", datFolder);
            json.WriteStartArray("capabilities");
            foreach (string capability in capabilities) json.WriteStringValue(capability);
            json.WriteEndArray();
            json.WriteEndObject();
        }
        connection._link.Send(Frames.Hello, buffer.ToArray());
        return connection;
    }

    // ── client to Rynth ─────────────────────────────────────────────────────

    /// <summary>A whole server game message, opcode first, copied before the client handles it.</summary>
    public void ServerMessage(ReadOnlySpan<byte> message) => _link.Send(Frames.ServerMessage, message);

    /// <summary>Where the player is, as the client reports it to the server.</summary>
    public void Pose(uint cell, float x, float y, float z, float qw, float qx, float qy, float qz, bool onGround)
    {
        Span<byte> b = stackalloc byte[Frames.PoseLength];
        BinaryPrimitives.WriteUInt32LittleEndian(b, cell);
        ReadOnlySpan<float> values = stackalloc float[] { x, y, z, qw, qx, qy, qz };
        for (int i = 0; i < values.Length; i++)
            BinaryPrimitives.WriteSingleLittleEndian(b.Slice(4 + 4 * i), values[i]);
        b[Frames.PoseLength - 1] = onGround ? (byte)1 : (byte)0;
        _link.Send(Frames.Pose, b);
    }

    public void ServerTime(double time)
    {
        Span<byte> b = stackalloc byte[8];
        BinaryPrimitives.WriteDoubleLittleEndian(b, time);
        _link.Send(Frames.ServerTime, b);
    }

    /// <summary>True when the typed line is Rynth's: it has been passed on, don't send it to the server.</summary>
    public bool TryCommand(string line)
    {
        foreach (string prefix in CommandPrefixes)
        {
            if (!line.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
            if (line.Length > prefix.Length && line[prefix.Length] != ' ') continue;
            _link.Send(Frames.Command, Encoding.UTF8.GetBytes(line));
            return true;
        }
        return false;
    }

    /// <summary>A game action the client sent for the player, not one Rynth asked for.</summary>
    public void OwnAction(uint actionType, ReadOnlySpan<byte> payload)
    {
        var b = new byte[4 + payload.Length];
        BinaryPrimitives.WriteUInt32LittleEndian(b, actionType);
        payload.CopyTo(b.AsSpan(4));
        _link.Send(Frames.OwnAction, b);
    }

    public void Selection(uint objectId) => SendU32(Frames.Selection, objectId);

    private void SendU32(byte type, uint value)
    {
        Span<byte> b = stackalloc byte[4];
        BinaryPrimitives.WriteUInt32LittleEndian(b, value);
        _link.Send(type, b);
    }

    // ── Rynth to client ─────────────────────────────────────────────────────

    /// <summary>
    /// Does what Rynth has asked since the last call. If the connection has dropped, releases
    /// any key Rynth was holding, once.
    /// </summary>
    public void Poll()
    {
        _link.Flush();
        while (_link.TryReceive(out byte type, out byte[] body))
            Dispatch(type, body);
        if (_link.Closed && (_autoRun || _held.Count > 0))
        {
            ForgetKeys();
            _client.Stop();
        }
    }

    private void ForgetKeys()
    {
        _autoRun = false;
        _held.Clear();
    }

    private void Dispatch(byte type, byte[] body)
    {
        ReadOnlySpan<byte> b = body;
        switch (type)
        {
            case Frames.HelloAck:
                using (JsonDocument ack = JsonDocument.Parse(body))
                {
                    var prefixes = new List<string>();
                    foreach (JsonElement p in ack.RootElement.GetProperty("commandPrefixes").EnumerateArray())
                        prefixes.Add(p.GetString() ?? "");
                    CommandPrefixes = prefixes;
                    Ready = true;
                }
                break;
            case Frames.SendAction when b.Length >= 4:
                _client.SendAction(BinaryPrimitives.ReadUInt32LittleEndian(b), b.Slice(4));
                break;
            case Frames.Print when b.Length >= 4:
                _client.Print(BinaryPrimitives.ReadUInt32LittleEndian(b), Encoding.UTF8.GetString(b.Slice(4)));
                break;
            case Frames.Key when b.Length >= 6:
            {
                uint motion = BinaryPrimitives.ReadUInt32LittleEndian(b);
                if (b[4] != 0) _held.Add(motion);
                else _held.Remove(motion);
                _client.Key(motion, b[4] != 0, b[5] != 0);
                break;
            }
            case Frames.AutoRun when b.Length >= 1:
                _autoRun = b[0] != 0;
                _client.AutoRun(_autoRun);
                break;
            case Frames.Stop:
                ForgetKeys();
                _client.Stop();
                break;
            case Frames.Face when b.Length >= 4:
                _client.Face(BinaryPrimitives.ReadSingleLittleEndian(b));
                break;
            case Frames.Jump when b.Length >= 16:
                _client.Jump(BinaryPrimitives.ReadSingleLittleEndian(b), BinaryPrimitives.ReadSingleLittleEndian(b.Slice(4)),
                    BinaryPrimitives.ReadSingleLittleEndian(b.Slice(8)), BinaryPrimitives.ReadSingleLittleEndian(b.Slice(12)));
                break;
            case Frames.Select when b.Length >= 4:
                _client.Select(BinaryPrimitives.ReadUInt32LittleEndian(b));
                break;
        }
    }

    public void Dispose() => _link.Dispose();
}
