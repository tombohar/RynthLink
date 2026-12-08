// ============================================================================
//  A stand-in client: what goes where in a real one, runnable against a real
//  rynth-adapter without a game.
//
//    cl /nologo /std:c++17 /EHsc /W4 example.cpp
//    example.exe [port-file] [server-messages.hex]
//
//  The optional second file is one server game message per line, in hex, to play
//  back as the server. Without it the example sends the few messages that put a
//  character "in the world", then types some commands and prints what Rynth asks.
// ============================================================================
#include "rynth_adapter.h"

#include <cstdlib>
#include <iostream>

namespace {

struct Example : rynth::Client {
    uint32_t sequence = 0;   // a real client already numbers its game actions

    void SendAction(uint32_t type, const uint8_t* /*payload*/, size_t length) override {
        // Real client: build 0xF7B1, your sequence, type, payload, and send it to the server.
        std::printf("send action 0x%04X (%zu bytes) as number %u\n", type, length, ++sequence);
    }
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

void Run(rynth::Adapter& adapter, int milliseconds) {
    for (int i = 0; i < milliseconds / 15 && adapter.Connected(); i++) {
        adapter.Poll();   // once a frame
        Sleep(15);
    }
}

}  // namespace

int main(int argc, char** argv) {
    Example client;
    rynth::Adapter adapter(client);
    const std::filesystem::path portFile = argc > 1 ? argv[1] : "";
    if (!adapter.Connect("example", "someaccount", "C:\\Turbine\\Asheron's Call", {"move", "jump", "select"}, portFile)) {
        std::cerr << adapter.Error() << "\n";
        return 1;
    }
    Run(adapter, 500);
    if (!adapter.Ready()) {
        std::cerr << "not accepted: " << adapter.Error() << "\n";
        return 1;
    }
    std::printf("connected\n");

    // Real client: call ServerMessage from wherever you take game messages off the network.
    std::vector<std::vector<uint8_t>> messages = argc > 2 ? Load(argv[2]) : std::vector<std::vector<uint8_t>>{
        Words({0xF746, 0x50000001}),   // PlayerCreate
    };
    for (const std::vector<uint8_t>& m : messages) {
        adapter.ServerMessage(m.data(), m.size());
        adapter.Poll();
    }
    adapter.ServerTime(1000.0);
    adapter.Pose(0xA9B40019, 84.0f, 99.0f, 94.0f, 1.0f, 0.0f, 0.0f, 0.0f, true);
    Run(adapter, 1500);

    // Real client: call TryCommand from your chat box.
    for (const char* line : {"/ra ping", "/ra use 7A000001", "/ra walk", "/ra face 90", "/ra jump", "/ra stop",
                             "/ra select 7A000001", "hello everyone"}) {
        const bool taken = adapter.TryCommand(line);
        std::printf("> %s%s\n", line, taken ? "" : "   (not Rynth's: would go to the server)");
        Run(adapter, 300);
    }

    adapter.Selection(0x50000001);
    adapter.OwnAction(0x0036, "\x01\x00\x00\x7A", 4);
    Run(adapter, 300);
    adapter.TryCommand("/ra selected");
    Run(adapter, 500);
    return adapter.Connected() ? 0 : 1;
}
