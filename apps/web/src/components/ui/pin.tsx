import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import type { ComponentProps, CSSProperties } from "react";
import { focusRing, slot } from "@/lib/utils";
import { toneSurface, type AgentColor } from "./agent-tone";

export type PinStatus = "open" | "claimed" | "resolved";

const statuses: Record<Exclude<PinStatus, "claimed">, string> = {
  open: "bg-action text-on-action",
  resolved: "bg-green-ink text-on-green",
};

const pulseToneVar: Record<AgentColor, string> = {
  "agent-1": "var(--color-agent-1)",
  "agent-2": "var(--color-agent-2)",
  "agent-3": "var(--color-agent-3)",
  "agent-4": "var(--color-agent-4)",
};

export type PinProps = Omit<ComponentProps<typeof ButtonPrimitive>, "children" | "aria-label"> & {
  "aria-label": string;
  number: number | string;
  status?: PinStatus;
  tone?: AgentColor;
};

export function Pin({ className, number, status = "open", tone, pendingAnnouncement = "", style, ...props }: PinProps) {
  const claimed = status === "claimed";
  const mergedStyle: (CSSProperties & Record<`--${string}`, string>) | undefined = claimed
    ? { ...style, "--pin-pulse-color": pulseToneVar[tone ?? "agent-1"] }
    : (style as (CSSProperties & Record<`--${string}`, string>) | undefined);
  return (
    <ButtonPrimitive
      pendingAnnouncement={pendingAnnouncement}
      data-status={status}
      style={mergedStyle}
      className={slot(
        `inline-flex size-[26px] cursor-pointer items-center justify-center rounded-full border-2 border-pin-ring text-xs font-bold shadow-pin transition-[transform,box-shadow,background-color] duration-(--motion-fast) ease-(--motion-ease-out) hover:scale-110 active:scale-95 motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:active:scale-100 forced-colors:border-[CanvasText] forced-colors:bg-[ButtonFace] forced-colors:text-[ButtonText] ${focusRing} focus-visible:outline-offset-1 ${claimed ? "[animation:paprika-pin-claimed_1.8s_var(--motion-ease-standard)_infinite] motion-reduce:animate-none" : ""} ${status === "resolved" ? statuses.resolved : tone || claimed ? toneSurface[tone ?? "agent-1"] : statuses.open}`,
        className,
      )}
      {...props}
    >
      {number}
    </ButtonPrimitive>
  );
}
