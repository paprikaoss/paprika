import { useTranslation } from "react-i18next";
import type { VerifyLegendBarProps } from "./types";

export function VerifyLegendBar({ opacity, onOpacityChange }: VerifyLegendBarProps) {
  const { t } = useTranslation();
  const percent = Math.round(opacity * 100);
  return (
    <div
      data-verify-legend
      className="pointer-events-auto inline-flex items-center gap-3 rounded-full border border-line bg-panel px-3.5 py-1.5 text-xs text-fg shadow-md"
    >
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-red" />
        <span>{t("frontends.verifyReport.legendDifference")}</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-yellow" />
        <span>{t("frontends.verifyReport.legendAntiAliasing")}</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-diff-mask" />
        <span>{t("frontends.verifyReport.legendMasked")}</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2 rounded-full bg-diff-size" />
        <span>{t("frontends.verifyReport.legendSize")}</span>
      </span>
      <span aria-hidden="true" className="h-3.5 w-px bg-line" />
      <label className="inline-flex items-center gap-2 text-muted">
        <span className="font-medium tabular-nums">{t("frontends.verifyReport.opacity", { percent })}</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={percent}
          aria-label={t("frontends.verifyReport.opacityLabel")}
          onChange={(event) => onOpacityChange(Number(event.target.value) / 100)}
          className="h-1.5 w-20 cursor-pointer accent-select"
        />
      </label>
    </div>
  );
}
