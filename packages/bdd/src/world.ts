import type { CanvasSession } from "../../e2e/test/e2e/seededCanvas.js";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

/**
 * Per-scenario state shared between hooks and step definitions.
 * The session (Go server + browser + canvas) is created in Before and torn down in After.
 */
export class PaprikaWorld {
  session?: CanvasSession;
  /** MCP clients opened during the scenario (closed together with the session). */
  clients: Client[] = [];
  /** BDD agent MCP client, connected on demand. */
  agent?: Client;
  /** Free-form state passed between steps (created IDs, HTTP status, captured text…). */
  data: Record<string, any> = {};

  get page(): CanvasSession["page"] {
    if (!this.session) throw new Error("scenario has no canvas: the Before hook did not create a session");
    return this.session.page;
  }

  get url() {
    if (!this.session) throw new Error("scenario has no server: the Before hook did not create a session");
    return this.session.url;
  }

  doc() {
    if (!this.session) throw new Error("scenario has no server: the Before hook did not create a session");
    return this.session.external.doc();
  }
}
