// Cucumber-js configuration for Paprika's BDD layer.
// Executable specs live in qa/features (English Gherkin); step definitions reuse
// the packages/e2e harness (Go server + fixture + browser) via relative import.
export default {
  paths: ["../../qa/features/**/*.feature"],
  require: ["src/hooks.ts", "src/steps/**/*.ts"],
  format: ["progress"],
  formatOptions: { snippetInterface: "async-await" },
};
