import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { RegionProfiler } from "@/perf";
import {
  editorPixelTabs,
  useEditor,
  useEditorActions,
  type EditorPixelTab,
} from "../editor-store";
import { Activity } from "./activity";
import { PixelMetaRegion, PixelPaletteRegion, PixelRigRegion } from "./pixel";
import { Properties, usePanelLibrary } from "./properties";

function PixelRightTabs({ value }: { value: EditorPixelTab }) {
  const { t } = useTranslation();
  const { setPixelRightTab } = useEditorActions();
  return (
    <div className="bg-panel px-2 pt-2 pb-1">
      <SegmentedControl stretch aria-label={t("app.shell.pixelTabs.label")} value={value} onValueChange={(next) => setPixelRightTab(next as EditorPixelTab)}>
        {editorPixelTabs.map((id) => (
          <SegmentedControlItem key={id} value={id}>
            {t(`app.shell.pixelTabs.${id}`)}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
    </div>
  );
}

/**
 * The right panel: the properties inspector and the activity feed (or the pixel-art palette/rig tabs while editing a
 * sprite). Team management lives in Settings › Team.
 */
export function RightPanel() {
  const pixelTab = useEditor((s) => s.pixelRightTab);
  const library = usePanelLibrary();
  const pixel = useEditor((s) => s.pixel !== null);
  const activityRegion = useMemo(
    () => (
      <RegionProfiler id="activity">
        <Activity />
      </RegionProfiler>
    ),
    [],
  );
  if (pixel)
    return (
      <div className="flex h-full min-h-0 flex-col bg-panel">
        <PixelRightTabs value={pixelTab} />
        <div className="min-h-0 flex-1">
          {pixelTab === "rig" ? (
            <RegionProfiler id="pixel-rig">
              <PixelRigRegion />
            </RegionProfiler>
          ) : pixelTab === "meta" ? (
            <RegionProfiler id="pixel-meta">
              <PixelMetaRegion />
            </RegionProfiler>
          ) : (
            <RegionProfiler id="pixel-palette">
              <PixelPaletteRegion />
            </RegionProfiler>
          )}
        </div>
      </div>
    );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <RegionProfiler id="properties">
        <Properties library={library} />
      </RegionProfiler>
      {activityRegion}
    </div>
  );
}
