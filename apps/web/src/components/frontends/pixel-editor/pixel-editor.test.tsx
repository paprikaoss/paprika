import { applyOps, createDocument, encodeCel, type Op } from "@paprika/core";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import {
  PixelBar,
  PixelMeta,
  PixelPalette,
  PixelPreview,
  PixelRig,
  PixelTimeline,
  PixelUnlinkDialog,
  type PixelBarProps,
  type PixelPaletteProps,
  type PixelRigBone,
  type PixelRigProps,
  type PixelTimelineProps,
} from "./index";

function bar(props: Partial<PixelBarProps> = {}) {
  const handlers = {
    onBrushChange: vi.fn(),
    onGridChange: vi.fn(),
    onOnionChange: vi.fn(),
    onDone: vi.fn(),
  };
  render(
    <PixelBar
      name="Hero"
      width={16}
      height={16}
      mode="indexed"
      colors={9}
      brush={1}
      grid
      onion={false}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

function palette(props: Partial<PixelPaletteProps> = {}) {
  const handlers = {
    onPrimaryChange: vi.fn(),
    onSecondaryChange: vi.fn(),
    onSwap: vi.fn(),
  };
  const swatches = [
    { index: 0, color: null },
    { index: 1, color: "rgba(42, 26, 20, 1)", name: "outline", value: "#2a1a14" },
    { index: 2, color: "rgba(238, 74, 53, 1)" },
  ];
  render(
    <PixelPalette
      swatches={swatches}
      primary={1}
      secondary={0}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("PixelBar", () => {
  it("says what is being edited", () => {
    bar();
    expect(
      screen.getByRole("toolbar", { name: "Pixel edit mode" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Hero · 16×16 · indexed · 9 colors"),
    ).toBeInTheDocument();
  });

  it("toggles the grid and the onion skin and finishes", async () => {
    const user = userEvent.setup();
    const h = bar();
    await user.click(screen.getByRole("checkbox", { name: "Pixel grid" }));
    await user.click(screen.getByRole("checkbox", { name: "Onion skin" }));
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(h.onGridChange).toHaveBeenCalledWith(false);
    expect(h.onOnionChange).toHaveBeenCalledWith(true);
    expect(h.onDone).toHaveBeenCalledOnce();
  });

  it("speaks Portuguese", async () => {
    await i18n.changeLanguage("pt-BR");
    bar({ mode: "rgba" });
    expect(screen.getByText("Editando pixels")).toBeInTheDocument();
    expect(
      screen.getByText("Hero · 16×16 · RGBA · 9 cores"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Concluir" }),
    ).toBeInTheDocument();
  });
});

describe("PixelPalette", () => {
  it("names the swatches and marks the primary one", () => {
    palette();
    expect(screen.getByRole("button", { name: "1 · outline" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Color 2" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      screen.getByRole("img", { name: "Primary color: 1 · outline" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Secondary color: Color 0" }),
    ).toBeInTheDocument();
  });

  it("picks the primary on click, the secondary on right click, and swaps", async () => {
    const user = userEvent.setup();
    const h = palette();
    await user.click(screen.getByRole("button", { name: "Color 2" }));
    fireEvent.contextMenu(screen.getByRole("button", { name: "1 · outline" }));
    await user.click(screen.getByRole("button", { name: "Swap colors" }));
    expect(h.onPrimaryChange).toHaveBeenCalledWith(2);
    expect(h.onSecondaryChange).toHaveBeenCalledWith(1);
    expect(h.onSwap).toHaveBeenCalledOnce();
  });

  it("offers transparency as a swatch of its own", () => {
    palette({
      swatches: [
        { index: null, color: null },
        { index: 0, color: "rgba(0, 0, 0, 1)" },
      ],
      primary: null,
      secondary: 0,
    });
    expect(screen.getByRole("button", { name: "Transparent" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("edits the color of the primary entry and adds a color", async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    palette({ onColorCommit: vi.fn(), onAdd });
    const field = screen.getByTestId("pixel-entry");
    expect(field).toHaveTextContent("Color of 1 · outline");
    expect(field).toHaveTextContent("#2a1a14");
    expect(field).toHaveTextContent(
      "Changing an entry's color repaints every pixel that uses it, in every frame.",
    );
    await user.click(screen.getByRole("button", { name: "Add a color" }));
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it("has no color field for the transparent entry nor without a handler", () => {
    palette({ onColorCommit: vi.fn(), primary: 0 });
    expect(screen.queryByTestId("pixel-entry")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a color" })).toBeNull();
  });
});

describe("PixelUnlinkDialog", () => {
  it("asks before separating a linked cel", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <PixelUnlinkDialog
        frame={1}
        link={0}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("This cel repeats frame 1");
    expect(dialog).toHaveTextContent(
      "Painting on frame 2 separates the cel: it gets a copy of the pixels of frame 1 and stops following its changes.",
    );
    await user.click(screen.getByRole("button", { name: "Separate and paint" }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("cancels with the button", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    await i18n.changeLanguage("pt-BR");
    render(
      <PixelUnlinkDialog
        frame={3}
        link={1}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Este cel repete o frame 2",
    );
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

function timeline(props: Partial<PixelTimelineProps> = {}) {
  const handlers = {
    onSelect: vi.fn(),
    onFrameChange: vi.fn(),
    onPlayingChange: vi.fn(),
    onLoopChange: vi.fn(),
    onOnionChange: vi.fn(),
    onDurationCommit: vi.fn(),
    onVisibleChange: vi.fn(),
    onLockedChange: vi.fn(),
  };
  render(
    <PixelTimeline
      layers={[
        {
          id: "top",
          name: "Outline",
          visible: true,
          locked: true,
          cels: ["cel", "link", null],
          links: [null, 0, null],
        },
        {
          id: "base",
          name: "Base",
          visible: false,
          locked: false,
          cels: ["cel", "cel", "cel"],
          links: [null, null, null],
        },
      ]}
      durations={[100, 200, 100]}
      tags={[{ name: "walk", from: 0, to: 1, direction: "pingpong" }]}
      frame={1}
      layerId="base"
      playing={false}
      loop
      onion={false}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

describe("PixelTimeline", () => {
  it("shows layers × frames with cels, links, tags and durations", () => {
    timeline();
    const grid = screen.getByRole("grid", { name: "Layers and frames" });
    expect(grid).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Outline, frame 2, repeats frame 1" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Outline, frame 3, empty" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Base, frame 2" })).toHaveAttribute(
      "tabindex",
      "0",
    );
    expect(
      screen.getByRole("note", {
        name: "Tag walk, frames 1 to 2, back and forth",
      }),
    ).toHaveTextContent("walk ↔");
    expect(
      screen.getByRole("columnheader", { name: "Frame 2, 200 ms" }),
    ).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("Frame 2 of 3")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Lock Outline" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Hide Base" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("selects cels, steps with the arrows and the buttons, plays and toggles layers", async () => {
    const user = userEvent.setup();
    const h = timeline();
    await user.click(screen.getByRole("button", { name: "Outline, frame 3, empty" }));
    expect(h.onSelect).toHaveBeenLastCalledWith("top", 2);
    screen.getByRole("button", { name: "Base, frame 2" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(h.onSelect).toHaveBeenLastCalledWith("base", 2);
    expect(
      screen.getByRole("button", { name: "Base, frame 3" }),
    ).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(h.onSelect).toHaveBeenLastCalledWith("top", 2);
    await user.keyboard("{Enter}");
    expect(h.onPlayingChange).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole("button", { name: "Next frame" }));
    await user.click(screen.getByRole("button", { name: "Previous frame" }));
    expect(h.onFrameChange.mock.calls).toEqual([[2], [0]]);
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(h.onPlayingChange).toHaveBeenCalledWith(true);
    await user.click(screen.getByRole("checkbox", { name: "Loop" }));
    expect(h.onLoopChange).toHaveBeenCalledWith(false);
    await user.click(screen.getByRole("button", { name: "Lock Outline" }));
    expect(h.onLockedChange).toHaveBeenCalledWith("top", false);
    await user.click(screen.getByRole("button", { name: "Hide Base" }));
    expect(h.onVisibleChange).toHaveBeenCalledWith("base", true);
    await user.click(screen.getByRole("button", { name: "Onion skin" }));
    expect(h.onOnionChange).toHaveBeenCalledWith(true);
  });

  it("commits the duration of the current frame", async () => {
    const user = userEvent.setup();
    const h = timeline();
    const field = screen.getByRole("textbox", { name: "Duration of frame 2" });
    await user.clear(field);
    await user.type(field, "250");
    await user.tab();
    expect(h.onDurationCommit).toHaveBeenCalledWith(1, 250);
  });

  it("speaks Portuguese and shows Pause while playing", async () => {
    await i18n.changeLanguage("pt-BR");
    timeline({ playing: true });
    expect(
      screen.getByRole("region", { name: "Linha do tempo" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pausar" })).toBeInTheDocument();
  });

  it("marks frames that have active rig poses", () => {
    timeline({ posedFrames: [false, true, false] });
    expect(document.querySelector('[data-pixel-posed="1"]')).toBeInTheDocument();
    expect(document.querySelector('[data-pixel-posed="0"]')).toBeNull();
  });

  it("shows live FPS, changes playback speed, configures onion skin and runs frame CRUD", async () => {
    const user = userEvent.setup();
    const onSpeedChange = vi.fn();
    const onOnionSettingsChange = vi.fn();
    const onAddFrame = vi.fn();
    const onDuplicateFrame = vi.fn();
    const onDeleteFrame = vi.fn();
    timeline({
      speed: 1,
      onion: true,
      onionSettings: { before: 1, after: 1, opacity: 0.35, tint: true, loop: false },
      onSpeedChange,
      onOnionSettingsChange,
      onAddFrame,
      onDuplicateFrame,
      onDeleteFrame,
    });
    expect(screen.getByText("7.5 fps")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Playback speed" }));
    await user.click(screen.getByRole("option", { name: "2×" }));
    expect(onSpeedChange).toHaveBeenCalledWith(2);

    await user.click(screen.getByRole("button", { name: "Onion skin settings" }));
    await user.click(screen.getByRole("checkbox", { name: "Wrap around loop" }));
    expect(onOnionSettingsChange).toHaveBeenCalledWith({ loop: true });
    await user.click(screen.getByRole("checkbox", { name: "Tint previous / next" }));
    expect(onOnionSettingsChange).toHaveBeenCalledWith({ tint: false });

    await user.click(screen.getByRole("button", { name: "Add frame" }));
    await user.click(screen.getByRole("button", { name: "Duplicate frame" }));
    await user.click(screen.getByRole("button", { name: "Delete frame" }));
    expect(onAddFrame).toHaveBeenCalledOnce();
    expect(onDuplicateFrame).toHaveBeenCalledOnce();
    expect(onDeleteFrame).toHaveBeenCalledOnce();
  });

  it("disables deleting the only frame", () => {
    timeline({
      durations: [100],
      frame: 0,
      layers: [
        {
          id: "base",
          name: "Base",
          visible: true,
          locked: false,
          cels: ["cel"],
          links: [null],
        },
      ],
      onDeleteFrame: vi.fn(),
    });
    expect(screen.getByRole("button", { name: "Delete frame" })).toHaveAttribute("aria-disabled", "true");
  });

  it("creates, edits, deletes tags and filters playback by tag", async () => {
    const user = userEvent.setup();
    const onTagsChange = vi.fn();
    const onActiveTagChange = vi.fn();
    const onPreviewOpenChange = vi.fn();
    function ControlledTimeline() {
      const [activeTag, setActiveTag] = useState<string | null>(null);
      const [previewOpen, setPreviewOpen] = useState(false);
      return (
        <PixelTimeline
          layers={[
            {
              id: "top",
              name: "Outline",
              visible: true,
              locked: true,
              cels: ["cel", "link", null],
              links: [null, 0, null],
            },
            {
              id: "base",
              name: "Base",
              visible: false,
              locked: false,
              cels: ["cel", "cel", "cel"],
              links: [null, null, null],
            },
          ]}
          durations={[100, 200, 100]}
          tags={[{ name: "walk", from: 0, to: 1, direction: "pingpong" }]}
          frame={1}
          layerId="base"
          playing={false}
          loop
          onion={false}
          onSelect={vi.fn()}
          onFrameChange={vi.fn()}
          onPlayingChange={vi.fn()}
          onLoopChange={vi.fn()}
          onOnionChange={vi.fn()}
          onDurationCommit={vi.fn()}
          onVisibleChange={vi.fn()}
          onLockedChange={vi.fn()}
          activeTag={activeTag}
          previewOpen={previewOpen}
          onTagsChange={onTagsChange}
          onActiveTagChange={(tag) => {
            onActiveTagChange(tag);
            setActiveTag(tag);
          }}
          onPreviewOpenChange={(open) => {
            onPreviewOpenChange(open);
            setPreviewOpen(open);
          }}
        />
      );
    }
    render(<ControlledTimeline />);

    await user.click(screen.getByRole("combobox", { name: "Playback tag" }));
    await user.click(screen.getByRole("option", { name: "walk ↔" }));
    expect(onActiveTagChange).toHaveBeenCalledWith("walk");

    await user.click(screen.getByRole("button", { name: "Animation preview" }));
    expect(onPreviewOpenChange).toHaveBeenCalledWith(true);

    await user.click(screen.getByRole("button", { name: "Add tag" }));
    const nameInput = screen.getByRole("textbox", { name: "Name" });
    await user.type(nameInput, "walk");
    expect(screen.getByText("A tag with this name already exists.")).toBeInTheDocument();
    await user.clear(nameInput);
    await user.type(nameInput, "idle");
    await user.click(screen.getByRole("button", { name: "Save tag" }));
    expect(onTagsChange).toHaveBeenCalledWith([
      { name: "walk", from: 0, to: 1, direction: "pingpong" },
      { name: "idle", from: 1, to: 1, direction: "forward" },
    ]);

    await user.click(screen.getByRole("button", { name: "Edit tag walk" }));
    await user.click(screen.getByRole("button", { name: "Delete tag" }));
    expect(onTagsChange).toHaveBeenLastCalledWith([]);
  });
});

describe("PixelPreview", () => {
  const makeSpriteDoc = () => {
    const ops: Op[] = [
      { op: "add_page", id: "page", name: "Page" } as unknown as Op,
      {
        op: "create",
        parentId: "page",
        node: {
          type: "sprite",
          id: "s",
          name: "Hero",
          x: 0,
          y: 0,
          width: 16,
          height: 16,
          gridWidth: 8,
          gridHeight: 8,
          palette: [{ color: "#00000000" }, { color: "#ff0000" }],
          frames: [{ duration: 100 }, { duration: 100 }, { duration: 100 }],
          tags: [{ name: "walk", from: 0, to: 2, direction: "pingpong" }],
        },
      } as unknown as Op,
      {
        op: "create",
        parentId: "s",
        node: {
          type: "sprite_layer",
          id: "l0",
          name: "base",
          cels: {
            "0": { x: 0, y: 0, w: 1, h: 1, data: encodeCel(Uint8Array.of(1), 1) },
          },
        },
      } as unknown as Op,
    ];
    return applyOps(createDocument("Preview", "doc-p"), ops).doc;
  };

  it("loops frames in tag playback order, toggles pause, changes zoom and closes", async () => {
    const doc = makeSpriteDoc();
    const onScaleChange = vi.fn();
    const onClose = vi.fn();
    vi.useFakeTimers();
    render(
      <PixelPreview
        doc={doc}
        spriteId="s"
        tag="walk"
        speed={1}
        scale={2}
        onScaleChange={onScaleChange}
        onClose={onClose}
      />,
    );
    expect(screen.getByText("walk")).toBeInTheDocument();
    expect(screen.getByText("Frame 1 of 4 · 10 fps")).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(100));
    expect(screen.getByText("Frame 2 of 4 · 10 fps")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pause preview" }));
    act(() => void vi.advanceTimersByTime(300));
    expect(screen.getByText("Frame 2 of 4 · 10 fps")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "4×" }));
    expect(onScaleChange).toHaveBeenCalledWith(4);
    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    expect(onClose).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("requests a software 2d context (willReadFrequently) for the preview canvas", () => {
    const orig = HTMLCanvasElement.prototype.getContext;
    const calls: { type: string; opts: unknown }[] = [];
    HTMLCanvasElement.prototype.getContext = function (type: string, opts?: unknown) {
      calls.push({ type, opts });
      return null;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext;
    try {
      render(
        <PixelPreview
          doc={makeSpriteDoc()}
          spriteId="s"
          tag="walk"
          speed={1}
          scale={2}
          onScaleChange={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      expect(calls).toContainEqual({ type: "2d", opts: { willReadFrequently: true } });
    } finally {
      HTMLCanvasElement.prototype.getContext = orig;
    }
  });
});

describe("PixelRig", () => {
  const sampleBones: PixelRigBone[] = [
    {
      id: "hip",
      name: "Hip",
      parentId: null,
      depth: 0,
      x: 8,
      y: 10,
      rotation: -90,
      length: 4,
      boundCount: 1,
      poseDx: 0,
      poseDy: 0,
      poseRotation: 0,
      hasPose: false,
      parentChoices: [],
    },
    {
      id: "arm",
      name: "Arm",
      parentId: "hip",
      depth: 1,
      x: 4,
      y: 0,
      rotation: 0,
      length: 3,
      boundCount: 1,
      poseDx: 1,
      poseDy: 0,
      poseRotation: -25,
      hasPose: true,
      parentChoices: [{ id: "hip", name: "Hip" }],
    },
  ];

  function rigPanel(overrides: Partial<PixelRigProps> = {}) {
    const callbacks = {
      onSelectBone: vi.fn(),
      onAddBone: vi.fn(),
      onDeleteBone: vi.fn(),
      onUpdateBone: vi.fn(),
      onPoseBone: vi.fn(),
      onResetFramePose: vi.fn(),
      onBindLayer: vi.fn(),
      onBakeFrame: vi.fn(),
      onBakeAll: vi.fn(),
    };
    const view = render(
      <PixelRig
        bones={sampleBones}
        layers={[
          { id: "torso", name: "Torso", boneId: "hip" },
          { id: "arm-l", name: "Arm", boneId: "arm" },
        ]}
        selectedBoneId="arm"
        frame={1}
        hasFramePose={true}
        canAddBone={true}
        {...callbacks}
        {...overrides}
      />,
    );
    return { ...view, ...callbacks };
  }

  it("renders empty state and adds a root bone", async () => {
    const user = userEvent.setup();
    const h = rigPanel({ bones: [], selectedBoneId: null, hasFramePose: false });
    await user.click(screen.getByRole("button", { name: "Add root bone" }));
    expect(h.onAddBone).toHaveBeenCalledWith(null);
  });

  it("selects bones, edits rest name and pose rotation, resets pose, deletes with focus move, and bakes", async () => {
    const user = userEvent.setup();
    const h = rigPanel();

    await user.click(screen.getByRole("option", { name: /Hip/ }));
    expect(h.onSelectBone).toHaveBeenCalledWith("hip");

    const nameInput = screen.getByRole("textbox", { name: "Bone name" });
    await user.clear(nameInput);
    await user.type(nameInput, "Right Arm{Enter}");
    expect(h.onUpdateBone).toHaveBeenCalledWith("arm", { name: "Right Arm" });

    await user.click(screen.getByRole("button", { name: "Reset bone" }));
    expect(h.onPoseBone).toHaveBeenCalledWith("arm", null);

    await user.click(screen.getByRole("button", { name: "Reset frame" }));
    expect(h.onResetFramePose).toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Bake frame" }));
    expect(h.onBakeFrame).toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Bake all" }));
    expect(h.onBakeAll).toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete Arm" }));
    expect(h.onDeleteBone).toHaveBeenCalledWith("arm");
    expect(h.onSelectBone).toHaveBeenCalledWith("hip");
  });
});

describe("PAP-A-116 post-MVP controls", () => {
  it("toggles symmetry X/Y, triggers transforms, and shows token ramps & layer blend mode", async () => {
    const user = userEvent.setup();
    const onSymX = vi.fn();
    const onSymY = vi.fn();
    const onShift = vi.fn();
    const onOutline = vi.fn();
    const onRecolor = vi.fn();
    const onRamp = vi.fn();
    const onBlend = vi.fn();

    render(
      <>
        <PixelBar
          name="Knight"
          width={16}
          height={16}
          mode="indexed"
          colors={4}
          brush={1}
          grid
          onion={false}
          symmetryX={false}
          symmetryY={false}
          showDitherPattern
          ditherPattern="checker"
          hasSelection
          onBrushChange={vi.fn()}
          onGridChange={vi.fn()}
          onOnionChange={vi.fn()}
          onSymmetryXChange={onSymX}
          onSymmetryYChange={onSymY}
          onDitherPatternChange={vi.fn()}
          onTransformShift={onShift}
          onTransformOutline={onOutline}
          onTransformRecolor={onRecolor}
          onClearSelection={vi.fn()}
          onDone={vi.fn()}
        />
        <PixelPalette
          swatches={[
            { index: 0, color: null },
            { index: 1, color: "rgb(30, 58, 138)", value: "#1e3a8a" },
          ]}
          primary={1}
          secondary={0}
          tokenRamps={[
            {
              prefix: "brand",
              count: 3,
              colors: ["#1e3a8a", "#3b82f6", "#dbeafe"],
            },
          ]}
          onPrimaryChange={vi.fn()}
          onSecondaryChange={vi.fn()}
          onSwap={vi.fn()}
          onApplyTokenRamp={onRamp}
        />
        <PixelTimeline
          layers={[
            {
              id: "l1",
              name: "Shade",
              visible: true,
              locked: false,
              blendMode: "multiply",
              cels: ["cel"],
              links: [null],
            },
          ]}
          durations={[100]}
          tags={[]}
          frame={0}
          layerId="l1"
          playing={false}
          loop
          onion={false}
          onSelect={vi.fn()}
          onFrameChange={vi.fn()}
          onPlayingChange={vi.fn()}
          onLoopChange={vi.fn()}
          onOnionChange={vi.fn()}
          onDurationCommit={vi.fn()}
          onVisibleChange={vi.fn()}
          onLockedChange={vi.fn()}
          onBlendModeChange={onBlend}
        />
      </>,
    );

    await user.click(
      screen.getByRole("button", { name: "Mirror horizontally (X)" }),
    );
    expect(onSymX).toHaveBeenCalledWith(true);
    await user.click(
      screen.getByRole("button", { name: "Mirror vertically (Y)" }),
    );
    expect(onSymY).toHaveBeenCalledWith(true);

    await user.click(screen.getByRole("button", { name: "Transform pixels" }));
    await user.click(screen.getByRole("button", { name: "Shift" }));
    expect(onShift).toHaveBeenCalledWith(1, 0, true);
    await user.click(screen.getByRole("button", { name: "Apply outline" }));
    expect(onOutline).toHaveBeenCalledWith(4, false);
    await user.click(screen.getByRole("button", { name: "Replace color" }));
    expect(onRecolor).toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Append ramp" }));
    expect(onRamp).toHaveBeenCalledWith("brand", false);

    expect(
      screen.getByRole("button", {
        name: "Blend mode for Shade (multiply)",
      }),
    ).toBeInTheDocument();
  });

  it("manages slices, tileset extraction, and timeline layer groups (Part B)", async () => {
    const user = userEvent.setup();
    const onAddSlice = vi.fn();
    const onDeleteSlice = vi.fn();
    const onExtractTileset = vi.fn();
    const onAddGroup = vi.fn();
    const onGroupVisible = vi.fn();

    render(
      <>
        <PixelMeta
          gridWidth={16}
          gridHeight={16}
          layerName="Ground"
          isTilemapLayer
          slices={[
            {
              id: "sl_1",
              name: "sword",
              x: 2,
              y: 2,
              w: 4,
              h: 6,
              kind: "hitbox",
              pivot: { x: 4, y: 8 },
            },
          ]}
          tilesets={[
            {
              id: "ts_1",
              name: "Ground tiles",
              tileWidth: 8,
              tileHeight: 8,
              tileCount: 4,
            },
          ]}
          onAddSlice={onAddSlice}
          onUpdateSlice={vi.fn()}
          onDeleteSlice={onDeleteSlice}
          onExtractTileset={onExtractTileset}
        />
        <PixelTimeline
          layers={[
            {
              id: "l1",
              name: "Ground",
              visible: true,
              locked: false,
              groupId: "g1",
              isTilemap: true,
              cels: ["cel"],
              links: [null],
            },
          ]}
          groups={[{ id: "g1", name: "Env", parentId: null, visible: true }]}
          durations={[100]}
          tags={[]}
          frame={0}
          layerId="l1"
          playing={false}
          loop
          onion={false}
          onSelect={vi.fn()}
          onFrameChange={vi.fn()}
          onPlayingChange={vi.fn()}
          onLoopChange={vi.fn()}
          onOnionChange={vi.fn()}
          onDurationCommit={vi.fn()}
          onVisibleChange={vi.fn()}
          onLockedChange={vi.fn()}
          onAddGroup={onAddGroup}
          onGroupVisibleChange={onGroupVisible}
        />
      </>,
    );

    await user.click(screen.getByRole("button", { name: "Hitbox" }));
    expect(onAddSlice).toHaveBeenCalledWith("hitbox");
    await user.click(screen.getByRole("button", { name: "Delete slice sword" }));
    expect(onDeleteSlice).toHaveBeenCalledWith("sl_1");
    await user.click(
      screen.getByRole("button", { name: "Extract tileset from Ground" }),
    );
    expect(onExtractTileset).toHaveBeenCalledWith(8, 8);
    expect(screen.getByText("8×8 · 4 tiles")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "New layer group" }));
    expect(onAddGroup).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Hide group Env" }));
    expect(onGroupVisible).toHaveBeenCalledWith("g1", false);
  });
});
