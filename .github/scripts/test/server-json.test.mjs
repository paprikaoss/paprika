import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const serverJson = JSON.parse(readFileSync("server.json", "utf8"));
const dockerfile = readFileSync("Dockerfile", "utf8");

describe("server.json (Official MCP Registry manifest)", () => {
  it("declares the paprikaoss namespace, concise description, and GitHub repository", () => {
    assert.equal(serverJson.name, "io.github.paprikaoss/paprika");
    assert.equal(serverJson.title, "Paprika");
    assert.ok(serverJson.description.length > 0 && serverJson.description.length <= 100);
    assert.equal(serverJson.repository?.url, "https://github.com/paprikaoss/paprika");
    assert.equal(serverJson.repository?.source, "github");
  });

  it("matches the Dockerfile OCI ownership label", () => {
    const expected = `io.modelcontextprotocol.server.name="${serverJson.name}"`;
    assert.ok(
      dockerfile.includes(expected),
      `Dockerfile must include ${expected} for Official MCP Registry OCI ownership verification`,
    );
  });

  it("uses canonical OCI identifiers without forbidden fields", () => {
    assert.ok(Array.isArray(serverJson.packages) && serverJson.packages.length >= 1);
    for (const pkg of serverJson.packages) {
      assert.equal(pkg.registryType, "oci");
      assert.equal(pkg.identifier, `ghcr.io/paprikaoss/paprika:${serverJson.version}`);
      assert.equal(pkg.version, undefined);
      assert.equal(pkg.registryBaseUrl, undefined);
      assert.equal(pkg.fileSha256, undefined);
    }
  });
});
