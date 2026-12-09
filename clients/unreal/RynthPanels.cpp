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

#include "RynthPanels.h"

#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/Texture2D.h"
#include "Framework/Application/IInputProcessor.h"
#include "Framework/Application/SlateApplication.h"
#include "InputCoreTypes.h"
#include "Layout/Clipping.h"
#include "Rendering/DrawElements.h"
#include "Rendering/RenderingCommon.h"
#include "Rendering/SlateRenderer.h"
#include "UObject/StrongObjectPtr.h"
#include "Widgets/SLeafWidget.h"

#include "Windows/AllowWindowsPlatformTypes.h"
#include <windows.h>
#include "Windows/HideWindowsPlatformTypes.h"

TSharedPtr<FRynthPanels> GRynthPanels;

namespace
{
	bool IsModifier(int32 Vk)
	{
		return Vk == 0x10 || Vk == 0x11 || Vk == 0x12 || (Vk >= 0xA0 && Vk <= 0xA5) || Vk == 0x5B || Vk == 0x5C;
	}

	/** The character a key makes with the modifiers held now (0 for none, and for Ctrl/Alt shortcuts). */
	uint32 TypedCharacter(int32 Vk)
	{
		BYTE State[256] = {};
		if (!::GetKeyboardState(State)) return 0;
		const bool bCtrl = (State[VK_CONTROL] & 0x80) != 0, bAlt = (State[VK_MENU] & 0x80) != 0;
		if ((bCtrl || bAlt) && !(bCtrl && bAlt)) return 0;   // Ctrl+key and Alt+key are shortcuts; Ctrl+Alt is AltGr
		WCHAR Buffer[4] = {};
		const UINT Scan = ::MapVirtualKeyW(static_cast<UINT>(Vk), MAPVK_VK_TO_VSC);
		const int Count = ::ToUnicodeEx(static_cast<UINT>(Vk), Scan, State, Buffer, 4, 0x4 /* leave dead keys alone */, ::GetKeyboardLayout(0));
		return (Count == 1 && Buffer[0] >= 0x20 && Buffer[0] != 0x7F) ? static_cast<uint32>(Buffer[0]) : 0;
	}

	int32 ButtonIndex(const FKey& Button)
	{
		if (Button == EKeys::LeftMouseButton) return 0;
		if (Button == EKeys::RightMouseButton) return 1;
		if (Button == EKeys::MiddleMouseButton) return 2;
		return -1;
	}
}

struct FRynthPanels::FTexture
{
	TStrongObjectPtr<UTexture2D> Texture;
	FSlateBrush Brush;
};

/** Paints the frame. It never takes input itself (it covers the whole window): FRynthInputProcessor does. */
class SRynthPanelsWidget : public SLeafWidget
{
public:
	SLATE_BEGIN_ARGS(SRynthPanelsWidget) {}
	SLATE_END_ARGS()

	void Construct(const FArguments&, TWeakPtr<FRynthPanels> InOwner)
	{
		Owner = InOwner;
		SetCanTick(false);
		SetVisibility(EVisibility::HitTestInvisible);
	}

	virtual int32 OnPaint(const FPaintArgs&, const FGeometry& AllottedGeometry, const FSlateRect&, FSlateWindowElementList& OutDrawElements,
		int32 LayerId, const FWidgetStyle&, bool) const override
	{
		if (const TSharedPtr<FRynthPanels> Panels = Owner.Pin()) Panels->Paint(AllottedGeometry, OutDrawElements, LayerId);
		return LayerId + 1;
	}

	virtual FVector2D ComputeDesiredSize(float) const override { return FVector2D::ZeroVector; }

private:
	TWeakPtr<FRynthPanels> Owner;
};

/** Sees the player's input before the game does; takes it only while a Rynth window wants it. */
class FRynthInputProcessor : public IInputProcessor
{
public:
	explicit FRynthInputProcessor(TWeakPtr<FRynthPanels> InOwner) : Owner(InOwner) {}

	virtual void Tick(const float, FSlateApplication&, TSharedRef<ICursor>) override {}

	virtual bool HandleMouseMoveEvent(FSlateApplication&, const FPointerEvent& Event) override
	{
		if (const TSharedPtr<FRynthPanels> Panels = Owner.Pin()) Panels->PointerMoved(FVector2f(Event.GetScreenSpacePosition()));
		return false;
	}

	virtual bool HandleMouseButtonDownEvent(FSlateApplication&, const FPointerEvent& Event) override { return Button(Event, true); }
	virtual bool HandleMouseButtonDoubleClickEvent(FSlateApplication&, const FPointerEvent& Event) override { return Button(Event, true); }
	virtual bool HandleMouseButtonUpEvent(FSlateApplication&, const FPointerEvent& Event) override { return Button(Event, false); }

	virtual bool HandleMouseWheelOrGestureEvent(FSlateApplication&, const FPointerEvent& Wheel, const FPointerEvent*) override
	{
		const TSharedPtr<FRynthPanels> Panels = Owner.Pin();
		return Panels && Panels->PointerWheel(FVector2f(Wheel.GetScreenSpacePosition()), Wheel.GetWheelDelta());
	}

	virtual bool HandleKeyDownEvent(FSlateApplication&, const FKeyEvent& Event) override
	{
		const TSharedPtr<FRynthPanels> Panels = Owner.Pin();
		return Panels && Panels->KeyEvent(static_cast<int32>(Event.GetKeyCode()), true, Event.IsRepeat());
	}

	virtual bool HandleKeyUpEvent(FSlateApplication&, const FKeyEvent& Event) override
	{
		const TSharedPtr<FRynthPanels> Panels = Owner.Pin();
		return Panels && Panels->KeyEvent(static_cast<int32>(Event.GetKeyCode()), false, false);
	}

	virtual const TCHAR* GetDebugName() const override { return TEXT("RynthPanels"); }

private:
	TWeakPtr<FRynthPanels> Owner;

	bool Button(const FPointerEvent& Event, bool bDown)
	{
		const int32 Index = ButtonIndex(Event.GetEffectingButton());
		const TSharedPtr<FRynthPanels> Panels = Owner.Pin();
		return Index >= 0 && Panels && Panels->PointerButton(FVector2f(Event.GetScreenSpacePosition()), Index, bDown);
	}
};

FRynthPanels::FRynthPanels(IRynthPanelInput& InInput) : Input(InInput) {}

FRynthPanels::~FRynthPanels()
{
	Show(false);
}

void FRynthPanels::Show(bool bOn)
{
	if (bOn == Widget.IsValid()) return;
	UGameViewportClient* Viewport = GEngine ? GEngine->GameViewport : nullptr;
	if (bOn)
	{
		if (!Viewport || !FSlateApplication::IsInitialized()) return;
		Processor = MakeShared<FRynthInputProcessor>(AsWeak());
		Widget = SNew(SRynthPanelsWidget, AsWeak());
		Viewport->AddViewportWidgetContent(Widget.ToSharedRef(), 10000);
		FSlateApplication::Get().RegisterInputPreProcessor(Processor, 0);
		return;
	}
	if (FSlateApplication::IsInitialized() && Processor.IsValid()) FSlateApplication::Get().UnregisterInputPreProcessor(Processor);
	if (Viewport) Viewport->RemoveViewportWidgetContent(Widget.ToSharedRef());
	LostFocus();
	Widget.Reset();
	Processor.Reset();
	Frame = FRynthUiFrame();
}

bool FRynthPanels::TakeViewChange(float& Width, float& Height, float& Scale, bool& bVisible)
{
	const bool bNowVisible = Widget.IsValid();
	if (!bNowVisible && !bViewSent) return false;
	if (bNowVisible && ViewPixels.X < 64.f) return false;   // not painted yet
	const bool bSame = bViewSent && bNowVisible == bSentVisible
		&& (!bNowVisible || (ViewPixels.Equals(SentSize, 1.f) && FMath::IsNearlyEqual(DpiScale, SentScale, 0.01f)));
	if (bSame) return false;
	if (bNowVisible)
	{
		SentSize = ViewPixels;
		SentScale = DpiScale;
	}
	Width = SentSize.X;
	Height = SentSize.Y;
	Scale = SentScale;
	bVisible = bNowVisible;
	bSentVisible = bNowVisible;
	bViewSent = true;
	return true;
}

void FRynthPanels::SetTexture(uint64 Id, int32 Width, int32 Height, const uint8* Rgba)
{
	// Slate wants BGRA.
	TArray64<uint8> Bgra;
	Bgra.SetNumUninitialized(static_cast<int64>(Width) * Height * 4);
	for (int64 I = 0, N = static_cast<int64>(Width) * Height; I < N; I++)
	{
		Bgra[I * 4] = Rgba[I * 4 + 2];
		Bgra[I * 4 + 1] = Rgba[I * 4 + 1];
		Bgra[I * 4 + 2] = Rgba[I * 4];
		Bgra[I * 4 + 3] = Rgba[I * 4 + 3];
	}
	UTexture2D* Texture = UTexture2D::CreateTransient(Width, Height, PF_B8G8R8A8, NAME_None, Bgra);
	if (!Texture) return;
	Texture->SRGB = false;   // the picture is a coverage mask and straight colours, not something to gamma-decode
	Texture->Filter = TF_Bilinear;
	Texture->AddressX = TA_Clamp;
	Texture->AddressY = TA_Clamp;
	Texture->NeverStream = true;
	Texture->UpdateResource();

	TSharedRef<FTexture> Made = MakeShared<FTexture>();
	Made->Texture.Reset(Texture);
	Made->Brush.SetResourceObject(Texture);
	Made->Brush.ImageSize = FVector2f(static_cast<float>(Width), static_cast<float>(Height));
	Made->Brush.DrawAs = ESlateBrushDrawType::Image;
	Textures.Add(Id, Made);
}

void FRynthPanels::DestroyTexture(uint64 Id)
{
	Textures.Remove(Id);
}

void FRynthPanels::SetFrame(FRynthUiFrame&& InFrame)
{
	Frame = MoveTemp(InFrame);
	FramesReceived++;
}

void FRynthPanels::Paint(const FGeometry& AllottedGeometry, FSlateWindowElementList& OutDrawElements, int32 LayerId)
{
	ViewPixels = FVector2f(AllottedGeometry.GetAbsoluteSize());
	DpiScale = AllottedGeometry.GetAccumulatedLayoutTransform().GetScale();
	if (Frame.Lists.IsEmpty() || !FSlateApplication::IsInitialized()) return;

	FSlateRenderer* Renderer = FSlateApplication::Get().GetRenderer();
	if (!Renderer) return;
	// Rynth's pixels are the area's own device pixels: place them from its top left, with no scaling.
	const FVector2f Origin = FVector2f(AllottedGeometry.GetAccumulatedRenderTransform().TransformPoint(FVector2f::ZeroVector));
	const FSlateRenderTransform Place{ FVector2f(Origin) };

	for (const FRynthUiList& List : Frame.Lists)
	{
		for (const FRynthUiCommand& Command : List.Commands)
		{
			const TSharedPtr<FTexture>* Found = Textures.Find(Command.Texture);
			if (!Found || Command.ElemCount < 3) continue;
			const FSlateResourceHandle Handle = Renderer->GetResourceHandle((*Found)->Brush);
			if (!Handle.IsValid()) continue;
			if (static_cast<int64>(Command.IdxOffset) + Command.ElemCount > List.Indices.Num()) continue;

			// Only the vertices this command uses, renumbered from zero.
			uint32 Lowest = MAX_uint32, Highest = 0;
			for (uint32 I = 0; I < Command.ElemCount; I++)
			{
				const uint32 Vertex = static_cast<uint32>(List.Indices[Command.IdxOffset + I]) + Command.VtxOffset;
				Lowest = FMath::Min(Lowest, Vertex);
				Highest = FMath::Max(Highest, Vertex);
			}
			if (Highest >= static_cast<uint32>(List.Vertices.Num())) continue;

			TArray<FSlateVertex> Vertices;
			Vertices.Reserve(Highest - Lowest + 1);
			for (uint32 V = Lowest; V <= Highest; V++)
			{
				const FRynthUiVertex& In = List.Vertices[V];
				Vertices.Add(FSlateVertex::Make<ESlateVertexRounding::Disabled>(Place, FVector2f(In.X, In.Y), FVector2f(In.U, In.V), FColor(In.R, In.G, In.B, In.A)));
			}
			TArray<SlateIndex> Indices;
			Indices.SetNumUninitialized(Command.ElemCount);
			for (uint32 I = 0; I < Command.ElemCount; I++)
				Indices[I] = static_cast<SlateIndex>(List.Indices[Command.IdxOffset + I] + Command.VtxOffset - Lowest);

			const FSlateRect Clip(Origin.X + Command.Clip[0], Origin.Y + Command.Clip[1], Origin.X + Command.Clip[2], Origin.Y + Command.Clip[3]);
			OutDrawElements.PushClip(FSlateClippingZone(Clip));
			FSlateDrawElement::MakeCustomVerts(OutDrawElements, LayerId, Handle, Vertices, Indices, nullptr, 0, 0);
			OutDrawElements.PopClip();
		}
	}
}

FVector2f FRynthPanels::ScreenToView(const FVector2f& ScreenPosition) const
{
	if (!Widget.IsValid()) return ScreenPosition;
	const FGeometry Geometry = Widget->GetCachedGeometry();
	return FVector2f(Geometry.AbsoluteToLocal(FVector2D(ScreenPosition))) * Geometry.GetAccumulatedLayoutTransform().GetScale();
}

void FRynthPanels::PointerMoved(const FVector2f& ScreenPosition)
{
	if (!Widget.IsValid()) return;
	const FVector2f P = ScreenToView(ScreenPosition);
	Input.PanelMouseMove(P.X, P.Y);
}

bool FRynthPanels::PointerButton(const FVector2f& ScreenPosition, int32 Button, bool bDown)
{
	if (!Widget.IsValid() || Button < 0 || Button > 2) return false;
	const FVector2f P = ScreenToView(ScreenPosition);
	if (bDown)
	{
		Input.PanelMouseMove(P.X, P.Y);   // the press lands where the pointer is
		if (!Frame.bWantMouse) return false;
		TakenButtons |= 1u << Button;
		Input.PanelMouseButton(Button, true);
		return true;
	}
	if ((TakenButtons & (1u << Button)) == 0) return false;
	TakenButtons &= ~(1u << Button);
	Input.PanelMouseMove(P.X, P.Y);
	Input.PanelMouseButton(Button, false);
	return true;
}

bool FRynthPanels::PointerWheel(const FVector2f& ScreenPosition, float Delta)
{
	if (!Widget.IsValid()) return false;
	const FVector2f P = ScreenToView(ScreenPosition);
	Input.PanelMouseMove(P.X, P.Y);
	if (!Frame.bWantMouse) return false;
	Input.PanelWheel(0.f, Delta);
	return true;
}

bool FRynthPanels::KeyEvent(int32 VirtualKey, bool bDown, bool bRepeat)
{
	if (!Widget.IsValid()) return false;
	if (IsModifier(VirtualKey))
	{
		Input.PanelKey(VirtualKey, bDown);   // Rynth always knows what is held; the game still gets it too
		return false;
	}
	if (bDown)
	{
		if (!Frame.bWantKeyboard) return false;
		TakenKeys.Add(VirtualKey);
		Input.PanelKey(VirtualKey, true);
		if (Frame.bWantText)
			if (const uint32 Typed = TypedCharacter(VirtualKey)) Input.PanelChar(Typed);
		return true;
	}
	if (TakenKeys.Remove(VirtualKey) == 0) return false;
	Input.PanelKey(VirtualKey, false);
	return true;
}

void FRynthPanels::LostFocus()
{
	TakenButtons = 0;
	TakenKeys.Reset();
	Input.PanelFocusLost();
}

FBox2f FRynthPanels::DrawnBounds() const
{
	FBox2f Bounds(ForceInit);
	for (const FRynthUiList& List : Frame.Lists)
		for (const FRynthUiVertex& Vertex : List.Vertices)
			Bounds += FVector2f(Vertex.X, Vertex.Y);
	return Bounds;
}

FString FRynthPanels::Describe() const
{
	int32 Commands = 0;
	for (const FRynthUiList& List : Frame.Lists) Commands += List.Commands.Num();
	const FBox2f Bounds = DrawnBounds();
	return FString::Printf(TEXT("shown=%d frames=%d lists=%d commands=%d textures=%d wantMouse=%d wantKeyboard=%d view=%.0fx%.0f dpi=%.2f bounds=(%.0f,%.0f)-(%.0f,%.0f)"),
		Widget.IsValid() ? 1 : 0, FramesReceived, Frame.Lists.Num(), Commands, Textures.Num(), Frame.bWantMouse ? 1 : 0, Frame.bWantKeyboard ? 1 : 0,
		ViewPixels.X, ViewPixels.Y, DpiScale, Bounds.bIsValid ? Bounds.Min.X : 0.f, Bounds.bIsValid ? Bounds.Min.Y : 0.f,
		Bounds.bIsValid ? Bounds.Max.X : 0.f, Bounds.bIsValid ? Bounds.Max.Y : 0.f);
}
