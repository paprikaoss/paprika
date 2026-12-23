import { After, Before, setDefaultTimeout, setWorldConstructor } from "@cucumber/cucumber";
import { PaprikaWorld } from "./world.js";

// Without setWorldConstructor, cucumber-js uses the default World (empty object)
// and this.session/this.page/this.url would be undefined inside steps.
setWorldConstructor(PaprikaWorld);

// Each scenario spawns an isolated Go server ("demo" fixture) + Chromium browser.
setDefaultTimeout(60_000);

// Intentionally dynamic import: cucumber-js loads steps via require() (CJS) and
// vitest (used by seededCanvas.ts) rejects require(). Dynamic import() goes
// through tsx's ESM loader and keeps the e2e harness reusable without copying.
async function seededCanvasModule() {
  return import("../../e2e/test/e2e/seededCanvas.js");
}

Before(async function (this: PaprikaWorld) {
  const { openSeededCanvas } = await seededCanvasModule();
  this.session = await openSeededCanvas("paprika-bdd-");
});

After(async function (this: PaprikaWorld) {
  if (this.session) {
    const { closeSeededCanvas } = await seededCanvasModule();
    try {
      await closeSeededCanvas(this.session, this.clients);
    } catch (err) {
      // Never swallow cleanup failures silently: orphaned servers/browsers
      // keep the cucumber process alive (open pipes) and hang the run on exit.
      console.error("[bdd] cleanup failed:", err);
    }
  }
});
