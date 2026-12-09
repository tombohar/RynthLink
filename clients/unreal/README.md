# Unreal reference renderer

`RynthPanels.h` and `RynthPanels.cpp` draw RynthLink's panels (capability `ui`) over an Unreal Engine game
view and send the player's mouse and keys back. They know nothing about the protocol: your link client
feeds them the `UI_TEXTURE` and `UI_FRAME` data and takes the input they report. MIT, like the rest of
this repository.

- **What it does:** a Slate widget added to the game viewport paints each draw list with custom vertices,
  one clip per command, and uploads textures as transient `UTexture2D`s (BGRA, no sRGB). An input
  processor takes the mouse, wheel and keys only while the last frame's `wantMouse` / `wantKeyboard` say
  Rynth wants them.
- **Needs:** the Unreal modules `Core`, `CoreUObject`, `Engine`, `InputCore`, `Slate` and `SlateCore`, and the
  Windows headers (it turns key presses into typed characters with `ToUnicodeEx`).
- **Not there yet:** clipboard, IME and cursor shapes.
- **Tested:** inside AC:Unreal only. Check the Slate calls against the engine version you use.
