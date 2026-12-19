// Configuração do cucumber-js para a camada BDD do Paprika.
// As specs vivem em qa/features (Gherkin pt-BR); os steps reutilizam o harness
// de packages/e2e (servidor Go + fixture + browser) por import relativo.
export default {
  paths: ["../../qa/features/**/*.feature"],
  require: ["src/hooks.ts", "src/steps/**/*.ts"],
  format: ["progress"],
  formatOptions: { snippetInterface: "async-await" },
};
