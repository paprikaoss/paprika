import { describe, it } from "vitest";
import { captureScreens } from "./capture.js";

const target = process.env.PAPRIKA_VERIFY_MANIFESTS ?? "";
const outDir = process.env.PAPRIKA_VERIFY_OUT ?? "";

describe.skipIf(!target || !outDir)("verify: capture app screens", () => {
  it("captures every manifest entry at its reference size", async () => {
    const summary = await captureScreens({
      target,
      outDir,
      baseUrl: process.env.PAPRIKA_VERIFY_URL || undefined,
      workspaceId: process.env.PAPRIKA_VERIFY_WORKSPACE || undefined,
      seed: process.env.PAPRIKA_VERIFY_SEED || undefined,
    });
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  }, 180_000);
});
