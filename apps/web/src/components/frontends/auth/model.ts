import type { OnboardingStep } from "./types";

/** Recovery codes are Crockford base32: case, spaces and hyphens do not matter, and O, I and L read as 0, 1 and 1. */
export function normalizeCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

export const isShownCode = (codes: readonly string[], typed: string) => {
  const wanted = normalizeCode(typed);
  return wanted.length > 0 && codes.some((code) => normalizeCode(code) === wanted);
};

export type Strength = { level: 0 | 1 | 2 | 3 | 4; tone: "red" | "yellow" | "green" | "none"; key: "empty" | "short" | "fair" | "good" | "great" };

/** Length is what the server checks (`keystore.MinPassword`); a longer phrase climbs the meter. */
export function passwordStrength(password: string, min: number): Strength {
  const length = [...password].length;
  if (length === 0) return { level: 0, tone: "none", key: "empty" };
  if (length < min) return { level: 1, tone: "red", key: "short" };
  if (length < min + 4) return { level: 2, tone: "yellow", key: "fair" };
  if (length < min + 8) return { level: 3, tone: "green", key: "good" };
  return { level: 4, tone: "green", key: "great" };
}

export const countdown = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export const codesFile = (codes: readonly string[], title: string) => `${title}\n\n${codes.map((code, i) => `${i + 1}. ${code}`).join("\n")}\n`;

export const defaultSteps: readonly OnboardingStep[] = ["profile", "codes"];

/** The first setup with its optional steps; an old plain database ends with the step that encrypts it. */
export const onboardingSteps = (plainDatabase: boolean): readonly OnboardingStep[] =>
  plainDatabase ? ["profile", "codes", "twoFactor", "backup", "agent", "encrypt"] : ["profile", "codes", "twoFactor", "backup", "agent"];

export const agentConfig = (url: string, token: string) =>
  JSON.stringify({ mcpServers: { paprika: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
