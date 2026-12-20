import { BLEND_MODES, type BlendMode } from "@paprika/core";
import { useTranslation } from "react-i18next";
import { ChoiceField } from "./choice-field";

export type BlendModeFieldProps = {
  label?: string;
  value?: BlendMode;
  onValueChange: (value: BlendMode) => void;
  disabled?: boolean;
  hideLabel?: boolean;
  className?: string;
};

export function BlendModeField({ label, value = "normal", onValueChange, disabled, hideLabel, className }: BlendModeFieldProps) {
  const { t } = useTranslation();
  return (
    <ChoiceField
      label={label ?? t("frontends.propertiesPanel.position.blendMode")}
      value={value}
      disabled={disabled}
      hideLabel={hideLabel}
      className={className}
      options={BLEND_MODES.map((mode) => ({
        value: mode,
        label: t(`frontends.propertiesPanel.blendModes.${mode}`),
      }))}
      onValueChange={(next) => onValueChange(next as BlendMode)}
    />
  );
}
