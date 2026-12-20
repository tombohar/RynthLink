// ============================================================================
//  rynth_link.h - connect a client to Rynth. One header, C++17, Windows,
//  nothing but Winsock. The protocol is in ../../SPEC.md.
//
//    class MyClient : public rynth::Client { ... };   // what Rynth asks of you
//    MyClient me;
//    rynth::Link link(me);
//    link.Connect("My Client", accountName, datFolder, {"move", "jump", "select"});
//    ...call link.ServerMessage / Pose / ServerTime / TryCommand as things happen,
//    ...and link.Poll() once a frame. All on the thread that owns your session.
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

#include <algorithm>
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

/// One ImGui draw command: elemCount indices from idxOffset (vertex indices are offset by vtxOffset),
/// scissored to the clip rectangle, with the texture the client was given under that id.
struct UiCommand {
    float clip[4];  // x0, y0, x1, y1
    uint64_t texture;
    uint32_t vtxOffset, idxOffset, elemCount;
};

/// A vertex: position and texture coordinates in pixels / 0..1, and a straight-alpha colour as R, G, B, A.
struct UiVertex {
    float x, y, u, v;
    uint8_t r, g, b, a;
};

/// One ImGui draw list. Add a command's vtxOffset to every index it uses.
struct UiDrawList {
    std::vector<UiVertex> vertices;
    std::vector<uint16_t> indices;
    std::vector<UiCommand> commands;
};

/// A whole panel picture, and what Rynth wants the player's input for.
struct UiFrameData {
    uint32_t sequence = 0;
    bool wantMouse = false;     // the pointer is over a Rynth window: it, not the game, should get the click
    bool wantKeyboard = false;  // a Rynth window has the keyboard: don't also pass keys to the game
    bool wantText = false;      // typed characters are wanted
    std::vector<UiDrawList> lists;
};

/// One shape in the world (DRAW3D), in Draw3DData::landblock's frame: X east, Y up, Z north, metres from the
/// landblock's south-west corner. kind 1 line: x1 y1 z1 x2 y2 z2 thickness; 2 ring: x y z radius thickness height;
/// 3 triangle: x1 y1 z1 x2 y2 z2 x3 y3 z3 (filled).
struct Shape3D {
    uint8_t kind = 0;
    uint32_t argb = 0;
    std::vector<float> values;
};

/// Everything Rynth wants drawn in the world now; it replaces the last set (an empty one clears it).
struct Draw3DData {
    uint32_t landblock = 0;  // 0xXXYY0000 (XX east-west, YY north-south); 0 when empty
    std::vector<Shape3D> shapes;
};

/// What became of an action Rynth asked you to send (ACTION_RESULT's status).
enum class ActionStatus : uint8_t {
    Accepted = 0,      // it was sent to the server
    Busy = 1,          // you won't start it now
    Refused = 2,       // it can't be done: no such item, out of range and the like
    FailedToSend = 3,  // you tried and couldn't send it
    Pending = 255,     // never on the wire: "I don't know yet". Answer later with Link::ActionResult (proposed 0.6)
};

/// What a client does when Rynth asks. Movement is only asked for if you offered
/// "move" (and "jump"), selection only with "select".
class Client {
public:
    virtual ~Client() = default;

    /// Send as a game action (0xF7B1) with YOUR next sequence number.
    virtual void SendAction(uint32_t actionType, const uint8_t* payload, size_t length) = 0;
    /// Only with the "action_results" capability: like SendAction, but say what became of it. Set `code` to an
    /// AC error code if one fits, otherwise 0. The default sends it and reports it accepted; override it to
    /// turn the action into your own operation and report a refusal.
    virtual ActionStatus SendActionTracked(uint32_t actionType, const uint8_t* payload, size_t length, uint32_t& code) {
        SendAction(actionType, payload, length);
        code = 0;
        return ActionStatus::Accepted;
    }
    /// Like SendActionTracked, with Rynth's number for the action. Override this one to answer later: queue the
    /// action, return ActionStatus::Pending, and when you know call Link::ActionResult with this `id`. Rynth
    /// forgets an id after it has numbered 256 more actions, so answer promptly (proposed 0.6). The default
    /// answers at once, through SendActionTracked.
    virtual ActionStatus SendActionTrackedId(uint32_t /*id*/, uint32_t actionType, const uint8_t* payload, size_t length, uint32_t& code) {
        return SendActionTracked(actionType, payload, length, code);
    }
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

    /// Only with the "ui" capability: make or replace texture `id` (RGBA, 8 bits each, straight alpha).
    virtual void UiTexture(uint64_t /*id*/, int /*width*/, int /*height*/, const uint8_t* /*rgba*/) {}
    virtual void UiTextureDestroy(uint64_t /*id*/) {}
    /// Only with the "ui" capability: draw this on top of the game; keep drawing the last one until the next arrives.
    virtual void UiFrame(const UiFrameData& /*frame*/) {}
    /// Only with the "draw3d" capability: draw these shapes in the world, in place of the last set.
    virtual void Draw3D(const Draw3DData& /*shapes*/) {}
};

namespace frames {
constexpr int Protocol = 1;
constexpr uint32_t MaxLength = 16u * 1024 * 1024;
constexpr uint8_t Hello = 0x01, ServerMessage = 0x02, Pose = 0x03, ServerTime = 0x04, Command = 0x05,
                  OwnAction = 0x06, Selection = 0x07, UiView = 0x08, UiInput = 0x09,
                  ReplayBegin = 0x0A, ReplayEnd = 0x0B, ActionResult = 0x0C, Camera = 0x0D, ClientChat = 0x0E, BodyState = 0x0F;
constexpr uint8_t HelloAck = 0x81, SendAction = 0x82, Print = 0x83, SendActionTracked = 0x84,
                  Key = 0x90, AutoRun = 0x91, Stop = 0x92, Face = 0x93, Jump = 0x94, Select = 0xA0,
                  UiTexture = 0xB0, UiFrame = 0xB1, Draw3D = 0xC0;
constexpr uint8_t ShapeLine = 1, ShapeRing = 2, ShapeTriangle = 3;
constexpr uint8_t InputMousePos = 1, InputMouseButton = 2, InputWheel = 3, InputKey = 4, InputChar = 5, InputFocusLost = 6;
}  // namespace frames

class Link {
public:
    explicit Link(Client& client) : client_(client) {}
    ~Link() {
        Close("done");
        if (started_) WSACleanup();
    }
    Link(const Link&) = delete;
    Link& operator=(const Link&) = delete;

    /// %LOCALAPPDATA%\RynthCore\link.json, where a running Rynth writes its port and token.
    static std::filesystem::path DefaultDiscoveryPath() {
        wchar_t base[MAX_PATH * 2] = {};
        GetEnvironmentVariableW(L"LOCALAPPDATA", base, static_cast<DWORD>(std::size(base)));
        return std::filesystem::path(base) / L"RynthCore" / L"link.json";
    }

    /// Connects and says hello. False (see Error()) when there is no Rynth to connect to.
    /// Connect before the character enters the world. Never pass a password.
    /// plugins: the optional plugins to run for this client, by name (0.5; see OptionalPlugins());
    /// empty = only the ones Rynth always runs.
    bool Connect(const std::string& clientName, const std::string& account, const std::string& datFolder,
                 const std::vector<std::string>& capabilities, std::filesystem::path discovery = {},
                 const std::vector<std::string>& plugins = {}) {
        Close("reconnecting");
        ready_ = false;
        replaying_ = false;
        capabilities_.assign(capabilities.begin(), capabilities.end());
        features_.clear();
        plugins_.clear();
        optionalPlugins_.clear();
        prefixes_.clear();
        in_.clear();
        out_.clear();
        input_.clear();
        error_.clear();
        if (discovery.empty()) discovery = DefaultDiscoveryPath();

        std::ifstream file(discovery, std::ios::binary);
        if (!file) return Fail("no Rynth is running (no link.json)");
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
        hello += "]";
        if (!plugins.empty()) {
            hello += ",\"plugins\":[";
            for (size_t i = 0; i < plugins.size(); i++) hello += (i ? "," : "") + Quoted(plugins[i]);
            hello += "]";
        }
        hello += "}";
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

    /// What this Rynth can do beyond the basics (HELLO_ACK's "features"); nothing until Ready().
    bool HasFeature(const std::string& name) const { return Has(features_, name); }
    /// True when you offered "replay" and this Rynth accepts replays: see ReplayBegin().
    bool CanReplay() const { return ready_ && Has(capabilities_, "replay") && Has(features_, "replay"); }
    /// The plugins Rynth runs for this client (HELLO_ACK's "plugins", 0.5); empty until Ready() or from an older Rynth.
    const std::vector<std::string>& Plugins() const { return plugins_; }
    /// The plugins this Rynth would also run if you asked for them by name (HELLO_ACK's "optionalPlugins", 0.5).
    const std::vector<std::string>& OptionalPlugins() const { return optionalPlugins_; }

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

    /// A line the client itself put in the chat window that did not come from a server message (its own refusals
    /// and notices; proposed 0.7). Never one that arrived as a server message, or one Rynth printed. Sends nothing
    /// unless you offered "client_chat" and this Rynth lists it in its features.
    void ClientChat(uint32_t chatType, const std::string& text) {
        if (!ready_ || !Has(capabilities_, "client_chat") || !Has(features_, "client_chat")) return;
        std::vector<uint8_t> b(4 + text.size());
        std::memcpy(b.data(), &chatType, 4);
        if (!text.empty()) std::memcpy(b.data() + 4, text.data(), text.size());
        Send(frames::ClientChat, b.data(), b.size());
    }

    /// Whether the character's body is in a motion you won't start an action over (a cast, a swing; proposed 0.7).
    /// Call it when that changes; repeats are dropped. Sends nothing unless you offered "body_state" and this
    /// Rynth lists it in its features.
    void BodyBusy(bool busy) {
        if (int(busy) == busy_) return;
        if (!ready_ || !Has(capabilities_, "body_state") || !Has(features_, "body_state")) return;
        busy_ = int(busy);
        const uint8_t b = busy ? 1 : 0;
        Send(frames::BodyState, &b, 1);
    }

    /// What became of the action Rynth numbered `id` (capability "action_results"). Called for you when
    /// SendActionTrackedId returns a status; call it yourself for one that returned ActionStatus::Pending,
    /// once you know. Does nothing for Pending.
    void ActionResult(uint32_t id, ActionStatus status, uint32_t code = 0) {
        if (status == ActionStatus::Pending) return;
        uint8_t result[9];
        std::memcpy(result, &id, 4);
        result[4] = static_cast<uint8_t>(status);
        std::memcpy(result + 5, &code, 4);
        Send(frames::ActionResult, result, sizeof(result));
    }

    /// The player selected something.
    void Selection(uint32_t objectId) { Send(frames::Selection, &objectId, 4); }

    // ── late attach (capability "replay") ────────────────────────────────────

    /// Starts a replay: the history you kept follows as ordinary ServerMessage (and Pose, ServerTime) calls, in
    /// order, then ReplayEnd(). Between the two Rynth builds its world without telling its plugins; at the end it
    /// treats the character as just logged in. Sends nothing and returns false unless CanReplay(): wait for
    /// Ready() before asking.
    bool ReplayBegin() {
        if (!CanReplay() || replaying_) return false;
        replaying_ = true;
        Send(frames::ReplayBegin, nullptr, 0);
        return true;
    }

    /// Ends a replay: live traffic follows. Does nothing if none was begun.
    void ReplayEnd() {
        if (!replaying_) return;
        replaying_ = false;
        Send(frames::ReplayEnd, nullptr, 0);
    }

    // ── shapes in the world (capability "draw3d") ────────────────────────────

    /// The camera, so Rynth can put labels over things in the world: the landblock the matrix is relative to
    /// (0xXXYY0000, or the camera's cell), the view-projection matrix for row vectors (clip = [x y z 1] x M,
    /// 16 floats row by row; D3D axes X east, Y up, Z north, metres from that landblock's south-west corner;
    /// clip depth 0..w) and the view's size in pixels. Send it when it changes.
    void Camera(uint32_t landblock, const float (&viewProjection)[16], float width, float height) {
        uint8_t b[4 + 64 + 8];
        std::memcpy(b, &landblock, 4);
        std::memcpy(b + 4, viewProjection, 64);
        std::memcpy(b + 68, &width, 4);
        std::memcpy(b + 72, &height, 4);
        Send(frames::Camera, b, sizeof(b));
    }

    // ── panels (capability "ui") ─────────────────────────────────────────────

    /// Where Rynth's panels go: the size in pixels of the area they cover, the player's interface scale
    /// (1 = normal) and whether to draw them. Send it when it changes; no frames come until it says visible.
    void UiView(float width, float height, float scale, bool visible) {
        uint8_t b[13];
        std::memcpy(b, &width, 4);
        std::memcpy(b + 4, &height, 4);
        std::memcpy(b + 8, &scale, 4);
        b[12] = visible ? 1 : 0;
        Send(frames::UiView, b, sizeof(b));
    }

    /// The pointer in pixels from the top left of that area. Send it while panels are visible, over them or not.
    /// To say it left, send -3.4e38 for both.
    void UiMouseMove(float x, float y) {
        uint8_t b[9] = {frames::InputMousePos};
        std::memcpy(b + 1, &x, 4);
        std::memcpy(b + 5, &y, 4);
        input_.insert(input_.end(), b, b + sizeof(b));
    }
    /// Button 0 left, 1 right, 2 middle.
    void UiMouseButton(int button, bool down) {
        const uint8_t b[3] = {frames::InputMouseButton, static_cast<uint8_t>(button), static_cast<uint8_t>(down ? 1 : 0)};
        input_.insert(input_.end(), b, b + sizeof(b));
    }
    /// Wheel notches: positive y is up, positive x is right.
    void UiWheel(float dx, float dy) {
        uint8_t b[9] = {frames::InputWheel};
        std::memcpy(b + 1, &dx, 4);
        std::memcpy(b + 5, &dy, 4);
        input_.insert(input_.end(), b, b + sizeof(b));
    }
    /// A key as a Windows virtual-key code (VK_RETURN, VK_LEFT, 'A', ...), the modifiers too.
    void UiKey(int virtualKey, bool down) {
        const uint16_t vk = static_cast<uint16_t>(virtualKey);
        const uint8_t b[4] = {frames::InputKey, static_cast<uint8_t>(vk & 0xFF), static_cast<uint8_t>(vk >> 8), static_cast<uint8_t>(down ? 1 : 0)};
        input_.insert(input_.end(), b, b + sizeof(b));
    }
    /// A typed character (a Unicode code point), while the last frame's wantText is set.
    void UiChar(uint32_t codePoint) {
        uint8_t b[5] = {frames::InputChar};
        std::memcpy(b + 1, &codePoint, 4);
        input_.insert(input_.end(), b, b + sizeof(b));
    }
    /// The window lost focus: every key and button is up.
    void UiFocusLost() { input_.push_back(frames::InputFocusLost); }

    // ── Rynth to client ──────────────────────────────────────────────────────

    /// Does what Rynth has asked since the last call. If the connection has dropped,
    /// releases any key Rynth was holding, once. On a teleport, call ReleaseKeys() yourself.
    void Poll() {
        if (!input_.empty()) {
            Send(frames::UiInput, input_.data(), input_.size());
            input_.clear();
        }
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
    bool started_ = false, ready_ = false, autoRun_ = false, replaying_ = false;
    std::set<uint32_t> held_;
    std::vector<std::string> prefixes_, capabilities_, features_, plugins_, optionalPlugins_;
    int busy_ = -1;   // BodyBusy's last value sent
    std::vector<uint8_t> in_, out_, input_;
    std::string error_;

    static constexpr size_t MaxBacklog = 32u * 1024 * 1024;

    bool Fail(const std::string& why) {
        error_ = why;
        return false;
    }

    static bool Has(const std::vector<std::string>& list, const std::string& name) {
        return std::find(list.begin(), list.end(), name) != list.end();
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

    static uint64_t U64(const uint8_t* p) {
        uint64_t v;
        std::memcpy(&v, p, 8);
        return v;
    }

    void ParseTexture(const uint8_t* b, size_t n) {
        if (n < 9) return;
        const uint64_t id = U64(b);
        if (b[8] == 0) {
            client_.UiTextureDestroy(id);
            return;
        }
        if (n < 13) return;
        const int width = b[9] | (b[10] << 8), height = b[11] | (b[12] << 8);
        if (width == 0 || height == 0 || n - 13 < static_cast<size_t>(width) * height * 4) return;
        client_.UiTexture(id, width, height, b + 13);
    }

    void ParseDraw3D(const uint8_t* b, size_t n) {
        if (n < 8) return;
        Draw3DData d;
        d.landblock = U32(b);
        uint32_t count = U32(b + 4);
        size_t at = 8;
        for (uint32_t i = 0; i < count && at + 5 <= n; i++) {
            uint8_t kind = b[at];
            size_t values = kind == frames::ShapeLine ? 7 : kind == frames::ShapeRing ? 6 : kind == frames::ShapeTriangle ? 9 : 0;
            if (values == 0 || at + 5 + 4 * values > n) break;  // a kind this client doesn't know: the rest can't be read
            Shape3D shape;
            shape.kind = kind;
            shape.argb = U32(b + at + 1);
            for (size_t k = 0; k < values; k++) shape.values.push_back(F32(b + at + 5 + 4 * k));
            d.shapes.push_back(std::move(shape));
            at += 5 + 4 * values;
        }
        client_.Draw3D(d);
    }

    void ParseFrame(const uint8_t* b, size_t n) {
        if (n < 9) return;
        UiFrameData frame;
        frame.sequence = U32(b);
        frame.wantMouse = (b[4] & 1) != 0;
        frame.wantKeyboard = (b[4] & 2) != 0;
        frame.wantText = (b[4] & 4) != 0;
        const uint32_t lists = U32(b + 5);
        size_t at = 9;
        for (uint32_t i = 0; i < lists; i++) {
            if (n - at < 12) return;
            const uint64_t vertices = U32(b + at), indices = U32(b + at + 4), commands = U32(b + at + 8);
            at += 12;
            if (vertices * 20 + indices * 2 + commands * 36 > n - at) return;
            UiDrawList list;
            list.vertices.resize(static_cast<size_t>(vertices));
            for (uint64_t v = 0; v < vertices; v++, at += 20) {
                UiVertex& out = list.vertices[static_cast<size_t>(v)];
                out.x = F32(b + at);
                out.y = F32(b + at + 4);
                out.u = F32(b + at + 8);
                out.v = F32(b + at + 12);
                out.r = b[at + 16];
                out.g = b[at + 17];
                out.b = b[at + 18];
                out.a = b[at + 19];
            }
            list.indices.resize(static_cast<size_t>(indices));
            if (indices) std::memcpy(list.indices.data(), b + at, static_cast<size_t>(indices) * 2);
            at += static_cast<size_t>(indices) * 2;
            list.commands.resize(static_cast<size_t>(commands));
            for (uint64_t c = 0; c < commands; c++, at += 36) {
                UiCommand& out = list.commands[static_cast<size_t>(c)];
                for (int k = 0; k < 4; k++) out.clip[k] = F32(b + at + 4 * k);
                out.texture = U64(b + at + 16);
                out.vtxOffset = U32(b + at + 24);
                out.idxOffset = U32(b + at + 28);
                out.elemCount = U32(b + at + 32);
            }
            frame.lists.push_back(std::move(list));
        }
        client_.UiFrame(frame);
    }

    void Dispatch(uint8_t type, const uint8_t* b, size_t n) {
        switch (type) {
            case frames::HelloAck: {
                const std::string json(reinterpret_cast<const char*>(b), n);
                prefixes_ = Strings(ValueAfter(json, "\"commandPrefixes\""), 64);
                // "features" is optional: a Rynth from before 0.4 doesn't send it.
                features_ = Strings(ValueAfter(json, "\"features\""), 32);
                // "plugins" and "optionalPlugins" are optional too: a Rynth from before 0.5 doesn't send them.
                plugins_ = Strings(ValueAfter(json, "\"plugins\""), 64);
                optionalPlugins_ = Strings(ValueAfter(json, "\"optionalPlugins\""), 64);
                ready_ = true;
                break;
            }
            case frames::SendAction:
                if (n >= 4) client_.SendAction(U32(b), b + 4, n - 4);
                break;
            case frames::SendActionTracked:
                if (n >= 8) {
                    uint32_t code = 0;
                    const uint32_t id = U32(b);   // as Rynth numbered it
                    const ActionStatus status = client_.SendActionTrackedId(id, U32(b + 4), b + 8, n - 8, code);
                    ActionResult(id, status, code);
                }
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
            case frames::UiTexture:
                ParseTexture(b, n);
                break;
            case frames::UiFrame:
                ParseFrame(b, n);
                break;
            case frames::Draw3D:
                ParseDraw3D(b, n);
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
