// ============================================================================
//  rynth_adapter.h - connect a client to Rynth. One header, C++17, Windows,
//  nothing but Winsock. The protocol is in ../../SPEC.md.
//
//    class MyClient : public rynth::Client { ... };   // what Rynth asks of you
//    MyClient me;
//    rynth::Adapter adapter(me);
//    adapter.Connect("My Client", accountName, datFolder, {"move", "jump", "select"});
//    ...call adapter.ServerMessage / Pose / ServerTime / TryCommand as things happen,
//    ...and adapter.Poll() once a frame. All on the thread that owns your session.
//
//  Strings are UTF-8. Include this before <windows.h>, or define
//  WIN32_LEAN_AND_MEAN first, or the old winsock.h gets in the way.
// ============================================================================
#pragma once

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>

#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <set>
#include <string>
#include <vector>

#pragma comment(lib, "Ws2_32.lib")

namespace rynth {

/// What a client does when Rynth asks. Movement is only asked for if you offered
/// "move" (and "jump"), selection only with "select".
class Client {
public:
    virtual ~Client() = default;

    /// Send as a game action (0xF7B1) with YOUR next sequence number.
    virtual void SendAction(uint32_t actionType, const uint8_t* payload, size_t length) = 0;
    /// Show a line in the chat window (not sent to the server).
    virtual void Print(uint32_t chatType, const std::string& text) = 0;

    /// Hold or release a movement key; motion is AC's motion command.
    virtual void Key(uint32_t /*motion*/, bool /*down*/, bool /*run*/) {}
    virtual void AutoRun(bool /*on*/) {}
    /// Release every movement key.
    virtual void Stop() {}
    /// Face a compass heading at once (degrees, 0 = north, clockwise).
    virtual void Face(float /*headingDegrees*/) {}
    virtual void Jump(float /*extent*/, float /*vx*/, float /*vy*/, float /*vz*/) {}
    virtual void Select(uint32_t /*objectId*/) {}
};

namespace frames {
constexpr int Protocol = 1;
constexpr uint32_t MaxLength = 16u * 1024 * 1024;
constexpr uint8_t Hello = 0x01, ServerMessage = 0x02, Pose = 0x03, ServerTime = 0x04, Command = 0x05,
                  OwnAction = 0x06, Selection = 0x07;
constexpr uint8_t HelloAck = 0x81, SendAction = 0x82, Print = 0x83, Key = 0x90, AutoRun = 0x91, Stop = 0x92,
                  Face = 0x93, Jump = 0x94, Select = 0xA0;
}  // namespace frames

class Adapter {
public:
    explicit Adapter(Client& client) : client_(client) {}
    ~Adapter() {
        Close("done");
        if (started_) WSACleanup();
    }
    Adapter(const Adapter&) = delete;
    Adapter& operator=(const Adapter&) = delete;

    /// %LOCALAPPDATA%\RynthCore\adapter.json, where a running Rynth writes its port and token.
    static std::filesystem::path DefaultDiscoveryPath() {
        wchar_t base[MAX_PATH * 2] = {};
        GetEnvironmentVariableW(L"LOCALAPPDATA", base, static_cast<DWORD>(std::size(base)));
        return std::filesystem::path(base) / L"RynthCore" / L"adapter.json";
    }

    /// Connects and says hello. False (see Error()) when there is no Rynth to connect to.
    /// Connect before the character enters the world. Never pass a password.
    bool Connect(const std::string& clientName, const std::string& account, const std::string& datFolder,
                 const std::vector<std::string>& capabilities, std::filesystem::path discovery = {}) {
        Close("reconnecting");
        ready_ = false;
        prefixes_.clear();
        in_.clear();
        out_.clear();
        error_.clear();
        if (discovery.empty()) discovery = DefaultDiscoveryPath();

        std::ifstream file(discovery, std::ios::binary);
        if (!file) return Fail("no Rynth is running (no adapter.json)");
        const std::string found((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
        const int port = std::atoi(ValueAfter(found, "\"port\"").c_str());
        const std::vector<std::string> token = Strings(ValueAfter(found, "\"token\""), 1);
        if (port <= 0 || port > 65535 || token.empty()) return Fail("the port file is not readable");

        if (!started_) {
            WSADATA data;
            if (WSAStartup(MAKEWORD(2, 2), &data) != 0) return Fail("Winsock did not start");
            started_ = true;
        }
        socket_ = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (socket_ == INVALID_SOCKET) return Fail("no socket");
        sockaddr_in address = {};
        address.sin_family = AF_INET;
        address.sin_port = htons(static_cast<u_short>(port));
        address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        u_long nonBlocking = 1;
        ioctlsocket(socket_, FIONBIO, &nonBlocking);
        // A port file left by a Rynth that was killed must not stall the game: Windows spends
        // two seconds on a closed port, so wait only a quarter of one.
        if (::connect(socket_, reinterpret_cast<sockaddr*>(&address), sizeof(address)) != 0 &&
            !(WSAGetLastError() == WSAEWOULDBLOCK && WaitForConnect(250))) {
            closesocket(socket_);
            socket_ = INVALID_SOCKET;
            return Fail("Rynth did not answer");
        }
        BOOL noDelay = TRUE;
        setsockopt(socket_, IPPROTO_TCP, TCP_NODELAY, reinterpret_cast<const char*>(&noDelay), sizeof(noDelay));

        std::string hello = "{\"protocol\":" + std::to_string(frames::Protocol) + ",\"token\":" + Quoted(token[0]) +
                            ",\"client\":" + Quoted(clientName) + ",\"account\":" + Quoted(account) +
                            ",\"datDir\":" + Quoted(datFolder) + ",\"capabilities\":[";
        for (size_t i = 0; i < capabilities.size(); i++) hello += (i ? "," : "") + Quoted(capabilities[i]);
        hello += "]}";
        Send(frames::Hello, hello.data(), hello.size());
        return Connected();
    }

    /// Ends the connection (your game session is over) and releases what Rynth was holding.
    void Disconnect() {
        Close("disconnected by the client");
        ReleaseKeys();
    }

    bool Connected() const { return socket_ != INVALID_SOCKET; }
    /// True once Rynth has accepted the token.
    bool Ready() const { return ready_; }
    const std::string& Error() const { return error_; }

    // ── client to Rynth ──────────────────────────────────────────────────────

    /// A whole server game message, opcode first, copied BEFORE you handle it.
    void ServerMessage(const void* message, size_t length) { Send(frames::ServerMessage, message, length); }

    /// Where the player is, as you report it to the server: at least 10 times a second while it
    /// changes, and once a second when it doesn't.
    void Pose(uint32_t cell, float x, float y, float z, float qw, float qx, float qy, float qz, bool onGround) {
        uint8_t b[33];
        const float values[7] = {x, y, z, qw, qx, qy, qz};
        std::memcpy(b, &cell, 4);
        std::memcpy(b + 4, values, 28);
        b[32] = onGround ? 1 : 0;
        Send(frames::Pose, b, sizeof(b));
    }

    /// The server's clock (from its packet headers), about once a second.
    void ServerTime(double time) { Send(frames::ServerTime, &time, sizeof(time)); }

    /// True when the typed line is Rynth's: it has been passed on, so don't send it to the server.
    bool TryCommand(const std::string& line) {
        if (!ready_ || !Connected()) return false;
        for (const std::string& prefix : prefixes_) {
            if (line.size() < prefix.size() || _strnicmp(line.c_str(), prefix.c_str(), prefix.size()) != 0) continue;
            if (line.size() > prefix.size() && line[prefix.size()] != ' ') continue;
            Send(frames::Command, line.data(), line.size());
            return true;
        }
        return false;
    }

    /// A game action you sent for the player (not one Rynth asked for).
    void OwnAction(uint32_t actionType, const void* payload, size_t length) {
        std::vector<uint8_t> b(4 + length);
        std::memcpy(b.data(), &actionType, 4);
        if (length) std::memcpy(b.data() + 4, payload, length);
        Send(frames::OwnAction, b.data(), b.size());
    }

    /// The player selected something.
    void Selection(uint32_t objectId) { Send(frames::Selection, &objectId, 4); }

    // ── Rynth to client ──────────────────────────────────────────────────────

    /// Does what Rynth has asked since the last call. If the connection has dropped,
    /// releases any key Rynth was holding, once. On a teleport, call ReleaseKeys() yourself.
    void Poll() {
        Flush();
        Receive();
        size_t at = 0;
        while (in_.size() - at >= 4) {
            uint32_t length;
            std::memcpy(&length, in_.data() + at, 4);
            if (length == 0 || length > frames::MaxLength) {
                Close("bad frame from Rynth");
                at = in_.size();
                break;
            }
            if (in_.size() - at < 4 + static_cast<size_t>(length)) break;
            // A copy: the callbacks may send, or even reconnect.
            const std::vector<uint8_t> frame(in_.begin() + at + 4, in_.begin() + at + 4 + length);
            at += 4 + length;
            Dispatch(frame[0], frame.data() + 1, frame.size() - 1);
        }
        if (at > 0 && at <= in_.size()) in_.erase(in_.begin(), in_.begin() + at);
        if (!Connected()) ReleaseKeys();
    }

    /// Releases what Rynth is holding down (on a teleport, say).
    void ReleaseKeys() {
        if (!autoRun_ && held_.empty()) return;
        autoRun_ = false;
        held_.clear();
        client_.Stop();
    }

private:
    Client& client_;
    SOCKET socket_ = INVALID_SOCKET;
    bool started_ = false, ready_ = false, autoRun_ = false;
    std::set<uint32_t> held_;
    std::vector<std::string> prefixes_;
    std::vector<uint8_t> in_, out_;
    std::string error_;

    static constexpr size_t MaxBacklog = 32u * 1024 * 1024;

    bool Fail(const std::string& why) {
        error_ = why;
        return false;
    }

    bool WaitForConnect(long milliseconds) const {
        fd_set writable, failed;
        FD_ZERO(&writable);
        FD_ZERO(&failed);
        FD_SET(socket_, &writable);
        FD_SET(socket_, &failed);
        timeval wait = {0, milliseconds * 1000};
        return ::select(0, nullptr, &writable, &failed, &wait) > 0 && FD_ISSET(socket_, &writable) != 0;
    }

    void Close(const char* why) {
        if (socket_ == INVALID_SOCKET) return;
        closesocket(socket_);
        socket_ = INVALID_SOCKET;
        ready_ = false;
        error_ = why;
        out_.clear();
    }

    void Send(uint8_t type, const void* body, size_t length) {
        if (!Connected() || length >= frames::MaxLength) return;
        if (out_.size() + 5 + length > MaxBacklog) {
            Close("Rynth stopped reading");
            return;
        }
        const uint32_t framed = static_cast<uint32_t>(length + 1);
        const uint8_t* head = reinterpret_cast<const uint8_t*>(&framed);
        out_.insert(out_.end(), head, head + 4);
        out_.push_back(type);
        const uint8_t* bytes = static_cast<const uint8_t*>(body);
        if (length) out_.insert(out_.end(), bytes, bytes + length);
        Flush();
    }

    void Flush() {
        size_t sent = 0;
        while (Connected() && sent < out_.size()) {
            const int n = ::send(socket_, reinterpret_cast<const char*>(out_.data() + sent), static_cast<int>(out_.size() - sent), 0);
            if (n > 0) {
                sent += n;
                continue;
            }
            if (WSAGetLastError() != WSAEWOULDBLOCK) Close("send failed");
            break;
        }
        if (sent > 0 && sent <= out_.size()) out_.erase(out_.begin(), out_.begin() + sent);
    }

    void Receive() {
        char buffer[16 * 1024];
        while (Connected()) {
            const int n = ::recv(socket_, buffer, sizeof(buffer), 0);
            if (n > 0) {
                in_.insert(in_.end(), buffer, buffer + n);
                continue;
            }
            if (n == 0) Close("Rynth closed the connection");
            else if (WSAGetLastError() != WSAEWOULDBLOCK) Close("receive failed");
            break;
        }
    }

    static uint32_t U32(const uint8_t* p) {
        uint32_t v;
        std::memcpy(&v, p, 4);
        return v;
    }
    static float F32(const uint8_t* p) {
        float v;
        std::memcpy(&v, p, 4);
        return v;
    }

    void Dispatch(uint8_t type, const uint8_t* b, size_t n) {
        switch (type) {
            case frames::HelloAck: {
                const std::string json(reinterpret_cast<const char*>(b), n);
                prefixes_ = Strings(ValueAfter(json, "\"commandPrefixes\""), 64);
                ready_ = true;
                break;
            }
            case frames::SendAction:
                if (n >= 4) client_.SendAction(U32(b), b + 4, n - 4);
                break;
            case frames::Print:
                if (n >= 4) client_.Print(U32(b), std::string(reinterpret_cast<const char*>(b + 4), n - 4));
                break;
            case frames::Key:
                if (n >= 6) {
                    const uint32_t motion = U32(b);
                    if (b[4]) held_.insert(motion);
                    else held_.erase(motion);
                    client_.Key(motion, b[4] != 0, b[5] != 0);
                }
                break;
            case frames::AutoRun:
                if (n >= 1) {
                    autoRun_ = b[0] != 0;
                    client_.AutoRun(autoRun_);
                }
                break;
            case frames::Stop:
                autoRun_ = false;
                held_.clear();
                client_.Stop();
                break;
            case frames::Face:
                if (n >= 4) client_.Face(F32(b));
                break;
            case frames::Jump:
                if (n >= 16) client_.Jump(F32(b), F32(b + 4), F32(b + 8), F32(b + 12));
                break;
            case frames::Select:
                if (n >= 4) client_.Select(U32(b));
                break;
            default:
                break;  // a newer Rynth: ignore what we don't know
        }
    }

    // ── just enough JSON for the port file and the hello ─────────────────────

    static std::string Quoted(const std::string& text) {
        std::string out = "\"";
        for (const char c : text) {
            if (c == '"' || c == '\\') {
                out += '\\';
                out += c;
            } else if (static_cast<unsigned char>(c) < 0x20) {
                char escape[8];
                std::snprintf(escape, sizeof(escape), "\\u%04x", c);
                out += escape;
            } else {
                out += c;
            }
        }
        return out + "\"";
    }

    /// What follows "name": in a flat object.
    static std::string ValueAfter(const std::string& json, const char* quotedName) {
        const size_t name = json.find(quotedName);
        if (name == std::string::npos) return {};
        const size_t colon = json.find(':', name + std::strlen(quotedName));
        return colon == std::string::npos ? std::string() : json.substr(colon + 1);
    }

    /// The string at the start of a value, or the strings of an array there (ASCII escapes only).
    static std::vector<std::string> Strings(const std::string& value, size_t most) {
        std::vector<std::string> found;
        size_t i = 0;
        while (i < value.size() && std::isspace(static_cast<unsigned char>(value[i]))) i++;
        const bool array = i < value.size() && value[i] == '[';
        if (array) i++;
        for (; i < value.size() && found.size() < most; i++) {
            if (value[i] == ']' || (!array && value[i] != '"')) break;
            if (value[i] != '"') continue;
            std::string text;
            for (i++; i < value.size() && value[i] != '"'; i++) {
                if (value[i] != '\\' || i + 1 >= value.size()) {
                    text += value[i];
                } else if (value[i + 1] == 'u' && i + 5 < value.size()) {
                    text += static_cast<char>(std::strtol(value.substr(i + 2, 4).c_str(), nullptr, 16));
                    i += 5;
                } else {
                    text += value[++i];
                }
            }
            found.push_back(text);
            if (!array) break;
        }
        return found;
    }
};

}  // namespace rynth
