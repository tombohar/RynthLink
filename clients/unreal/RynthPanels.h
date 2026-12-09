// SPDX-License-Identifier: MIT
//
// Copyright (c) 2026 Tom Bohar
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

// Rynth's panels in the game window. Rynth sends what its windows look like (ImGui draw data:
// triangles with a texture and a clip rectangle each); this draws them over the game, and passes
// the player's mouse and keys back while a Rynth window is under the pointer. It knows nothing
// about the protocol: the code that connects it to a RynthLink client feeds it and takes its input.
#pragma once

#include "CoreMinimal.h"

/** A vertex as Rynth sends it: pixels, texture coordinates, a straight-alpha colour. */
struct FRynthUiVertex
{
	float X = 0, Y = 0, U = 0, V = 0;
	uint8 R = 0, G = 0, B = 0, A = 0;
};

/** ElemCount indices from IdxOffset (each plus VtxOffset), scissored to Clip, drawn with texture Texture. */
struct FRynthUiCommand
{
	float Clip[4] = { 0, 0, 0, 0 };
	uint64 Texture = 0;
	uint32 VtxOffset = 0, IdxOffset = 0, ElemCount = 0;
};

struct FRynthUiList
{
	TArray<FRynthUiVertex> Vertices;
	TArray<uint16> Indices;
	TArray<FRynthUiCommand> Commands;
};

struct FRynthUiFrame
{
	bool bWantMouse = false, bWantKeyboard = false, bWantText = false;
	TArray<FRynthUiList> Lists;
};

/** Where the player's input goes: to Rynth. Pixels are from the top left of the area the panels cover. */
class IRynthPanelInput
{
public:
	virtual ~IRynthPanelInput() = default;
	virtual void PanelMouseMove(float X, float Y) = 0;
	virtual void PanelMouseButton(int32 Button, bool bDown) = 0;
	virtual void PanelWheel(float Dx, float Dy) = 0;
	virtual void PanelKey(int32 VirtualKey, bool bDown) = 0;
	virtual void PanelChar(uint32 CodePoint) = 0;
	virtual void PanelFocusLost() = 0;
};

struct FGeometry;
class FSlateWindowElementList;
class SRynthPanelsWidget;
class FRynthInputProcessor;

class FRynthPanels : public TSharedFromThis<FRynthPanels>
{
public:
	explicit FRynthPanels(IRynthPanelInput& InInput);
	~FRynthPanels();

	/** Puts the panels over the game window, or takes them away. Needs the game viewport. */
	void Show(bool bOn);
	bool IsShown() const { return Widget.IsValid(); }

	/** What Rynth should be told about the area the panels cover; true when it changed since the last call. */
	bool TakeViewChange(float& Width, float& Height, float& Scale, bool& bVisible);
	/** Tell Rynth the view again (a new connection). */
	void ForgetViewSent() { bViewSent = false; }

	void SetTexture(uint64 Id, int32 Width, int32 Height, const uint8* Rgba);
	void DestroyTexture(uint64 Id);
	void SetFrame(FRynthUiFrame&& InFrame);

	bool WantsMouse() const { return Frame.bWantMouse; }
	bool WantsKeyboard() const { return Frame.bWantKeyboard; }
	bool WantsText() const { return Frame.bWantText; }

	// From the widget and the input processor.
	void Paint(const FGeometry& AllottedGeometry, FSlateWindowElementList& OutDrawElements, int32 LayerId);
	FVector2f ScreenToView(const FVector2f& ScreenPosition) const;
	void PointerMoved(const FVector2f& ScreenPosition);
	bool PointerButton(const FVector2f& ScreenPosition, int32 Button, bool bDown);
	bool PointerWheel(const FVector2f& ScreenPosition, float Delta);
	bool KeyEvent(int32 VirtualKey, bool bDown, bool bRepeat);
	void LostFocus();

	// For the checks.
	FString Describe() const;
	/** The box around everything the frame draws, in pixels (invalid when nothing is drawn). */
	FBox2f DrawnBounds() const;
	void PretendPointer(float X, float Y) { Input.PanelMouseMove(X, Y); }
	void PretendButton(bool bDown) { Input.PanelMouseButton(0, bDown); }

	int32 FramesReceived = 0;

private:
	struct FTexture;
	IRynthPanelInput& Input;
	TSharedPtr<SRynthPanelsWidget> Widget;
	TSharedPtr<FRynthInputProcessor> Processor;
	TMap<uint64, TSharedPtr<FTexture>> Textures;
	FRynthUiFrame Frame;
	FVector2f ViewPixels = FVector2f::ZeroVector;
	float DpiScale = 1.f;
	bool bViewSent = false, bSentVisible = false;
	FVector2f SentSize = FVector2f::ZeroVector;
	float SentScale = 1.f;
	/** Buttons whose press was taken, so their release is too. */
	uint32 TakenButtons = 0;
	TSet<int32> TakenKeys;

	friend class SRynthPanelsWidget;
};

/** The panels the module owns, for the checks to reach. */
extern TSharedPtr<FRynthPanels> GRynthPanels;
