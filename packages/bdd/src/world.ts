import type { CanvasSession } from "../../e2e/test/e2e/seededCanvas.js";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

/**
 * Estado por cenário, compartilhado entre hooks e step definitions.
 * A sessão (servidor Go + browser + canvas) é criada no Before e destruída no After.
 */
export class PaprikaWorld {
  session?: CanvasSession;
  /** Clientes MCP abertos no cenário (fechados junto com a sessão). */
  clients: Client[] = [];
  /** Cliente MCP do agente BDD, conectado sob demanda. */
  agent?: Client;
  /** Estado livre entre steps (ids criados, status HTTP, textos capturados…). */
  data: Record<string, any> = {};

  get page(): CanvasSession["page"] {
    if (!this.session) throw new Error("cenário sem canvas: o hook Before não criou a sessão");
    return this.session.page;
  }

  get url() {
    if (!this.session) throw new Error("cenário sem servidor: o hook Before não criou a sessão");
    return this.session.url;
  }

  doc() {
    if (!this.session) throw new Error("cenário sem servidor: o hook Before não criou a sessão");
    return this.session.external.doc();
  }
}
