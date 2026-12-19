import { After, Before, setDefaultTimeout, setWorldConstructor } from "@cucumber/cucumber";
import { PaprikaWorld } from "./world.js";

// Sem setWorldConstructor, o cucumber-js usaria a World padrão (objeto vazio) e
// this.session/this.page/this.url seriam undefined nos steps.
setWorldConstructor(PaprikaWorld);

// Cada cenário sobe um servidor Go isolado (fixture "demo") + browser Chromium.
setDefaultTimeout(60_000);

// Import dinâmico de propósito: o cucumber-js carrega steps via require() (CJS) e o
// vitest (usado por seededCanvas.ts) recusa require(). import() passa pelo loader ESM
// do tsx e mantém o harness de e2e reutilizável sem cópia.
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
      // Nunca engolir falha de cleanup em silêncio: servers/browser órfãos
      // mantêm o processo do cucumber vivo (pipes abertos) e o run "trava" ao sair.
      console.error("[bdd] cleanup falhou:", err);
    }
  }
});
