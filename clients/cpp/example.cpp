// ============================================================================
//  A stand-in client: what goes where in a real one, runnable against a real
//  rynth-link without a game.
//
//    cl /nologo /std:c++17 /EHsc /W4 example.cpp
//    example.exe [port-file] [server-messages.hex]
//
//  The optional second file is one server game message per line, in hex, to play
//  back as the server. Without it the example sends the few messages that put a
//  character "in the world", then types some commands and prints what Rynth asks.
// ============================================================================
#include "rynth_link.h"

#include <cstdlib>
#include <iostream>

namespace {

struct Example : rynth::Client {
    uint32_t sequence = 0;   // a real client already numbers its game actions

    void SendAction(uint32_t type, const uint8_t* /*payload*/, size_t length) override {
        // Real client: build 0xF7B1, your sequence, type, payload, and send it to the server.
        std::printf("send action 0x%04X (%zu bytes) as number %u\n", type, length, ++sequence);
    }
    // Only asked for with the "action_results" capability. Turn the action into your own operation, and if you
    // can't start it say so: Rynth then gives up on it instead of waiting for a server answer that never comes.
    rynth::ActionStatus SendActionTracked(uint32_t type, const uint8_t* payload, size_t length, uint32_t& code) override {
        code = 0;   // an AC error code if one fits
        if (busyOnce) {
            busyOnce = false;
            std::printf("action 0x%04X: busy, not sent\n", type);
            return rynth::ActionStatus::Busy;
        }
        SendAction(type, payload, length);
        return rynth::ActionStatus::Accepted;
    }
    bool busyOnce = true;   // this example is "busy" for the first action Rynth asks for
    void Print(uint32_t, const std::string& text) override { std::printf("chat: %s\n", text.c_str()); }
    void Key(uint32_t motion, bool down, bool run) override { std::printf("key 0x%08X %s%s\n", motion, down ? "down" : "up", run ? " (run)" : ""); }
    void AutoRun(bool on) override { std::printf("autorun %s\n", on ? "on" : "off"); }
    void Stop() override { std::printf("stop\n"); }
    void Face(float heading) override { std::printf("face %.0f\n", heading); }
    void Jump(float extent, float, float, float) override { std::printf("jump %.2f\n", extent); }
    void Select(uint32_t id) override { std::printf("select 0x%08X\n", id); }
};

std::vector<uint8_t> Words(std::initializer_list<uint32_t> words) {
    std::vector<uint8_t> out;
    for (const uint32_t w : words)
        for (int i = 0; i < 4; i++) out.push_back(static_cast<uint8_t>(w >> (8 * i)));
    return out;
}

std::vector<std::vector<uint8_t>> Load(const char* path) {
    std::vector<std::vector<uint8_t>> messages;
    std::ifstream file(path);
    for (std::string line; std::getline(file, line);) {
        std::vector<uint8_t> m;
        for (size_t i = 0; i + 1 < line.size(); i += 2)
            m.push_back(static_cast<uint8_t>(std::strtoul(line.substr(i, 2).c_str(), nullptr, 16)));
        if (!m.empty()) messages.push_back(std::move(m));
    }
    return messages;
}

void Run(rynth::Link& link, int milliseconds) {
    for (int i = 0; i < milliseconds / 15 && link.Connected(); i++) {
        link.Poll();   // once a frame
        Sleep(15);
    }
}

}  // namespace

int main(int argc, char** argv) {
    Example client;
    rynth::Link link(client);
    const std::filesystem::path portFile = argc > 1 ? argv[1] : "";
    if (!link.Connect("example", "someaccount", "C:\\Turbine\\Asheron's Call", {"move", "jump", "select", "replay", "action_results"}, portFile)) {
        std::cerr << link.Error() << "\n";
        return 1;
    }
    Run(link, 500);
    if (!link.Ready()) {
        std::cerr << "not accepted: " << link.Error() << "\n";
        return 1;
    }
    std::printf("connected\n");

    // Real client: call ServerMessage from wherever you take game messages off the network.
    std::vector<std::vector<uint8_t>> messages = argc > 2 ? Load(argv[2]) : std::vector<std::vector<uint8_t>>{
        Words({0xF746, 0x50000001}),   // PlayerCreate
    };
    // Real client: if Rynth was started after the character logged in, send the history you kept between the
    // two markers (only when CanReplay() says this Rynth takes it) and Rynth rebuilds its world without a relog.
    // Here the messages are the "history" either way.
    const bool replay = link.ReplayBegin();
    std::printf("replay: %s, action results: %s\n", replay ? "yes" : "no", link.HasFeature("action_results") ? "yes" : "no");
    for (const std::vector<uint8_t>& m : messages) {
        link.ServerMessage(m.data(), m.size());
        link.Poll();
    }
    link.ReplayEnd();
    link.ServerTime(1000.0);
    link.Pose(0xA9B40019, 84.0f, 99.0f, 94.0f, 1.0f, 0.0f, 0.0f, 0.0f, true);
    Run(link, 1500);

    // Real client: call TryCommand from your chat box.
    for (const char* line : {"/ra ping", "/ra use 7A000001", "/ra walk", "/ra face 90", "/ra jump", "/ra stop",
                             "/ra select 7A000001", "hello everyone"}) {
        const bool taken = link.TryCommand(line);
        std::printf("> %s%s\n", line, taken ? "" : "   (not Rynth's: would go to the server)");
        Run(link, 300);
    }

    link.Selection(0x50000001);
    link.OwnAction(0x0036, "\x01\x00\x00\x7A", 4);
    Run(link, 300);
    link.TryCommand("/ra selected");
    Run(link, 500);
    return link.Connected() ? 0 : 1;
}
