import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { launchBrowser } from "../browser.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { pinLocale } from "./locale.js";
import { authenticateContext, mcpTransport, startServer, type ExternalServer } from "../harness.js";

const root = resolve(import.meta.dirname, "../../../..");
const webRoot = join(root, "apps/web/dist/client");
const POLL = { timeout: 10_000 };

describe.skipIf(!existsSync(webRoot))("E2E: biblioteca aberta no canvas (ADR 0007)", () => {
  let external: ExternalServer;
  let browser: Browser;
  let context: BrowserContext;
  let agent: Client;
  let lib: string;
  let libPage: string;

  const structured = (r: unknown) => (r as { structuredContent: Record<string, any> }).structuredContent;
  const newPage = async (): Promise<Page> => {
    const p = await context.newPage();
    await pinLocale(p, "pt-BR");
    return p;
  };
  /** With PAPRIKA_E2E_SHOTS set, saves the page in the light and the dark theme there (for the PR), once its animations end. */
  const shot = async (p: Page, name: string) => {
    const dir = process.env.PAPRIKA_E2E_SHOTS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const settle = () => p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    await settle();
    await p.screenshot({ path: join(dir, `${name}-claro.png`) });
    await p.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await settle();
    await p.screenshot({ path: join(dir, `${name}-escuro.png`) });
    await p.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  };

  beforeAll(async () => {
    external = await startServer({ webRoot });
    browser = await launchBrowser();
    context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(context, external.url);
    agent = new Client({ name: "library-agent", version: "0" });
    await agent.connect(mcpTransport(external.url));
    const created = structured(await agent.callTool({ name: "create_library", arguments: { name: "Marca Paprika" } }));
    lib = created.library.id;
    libPage = created.pageId;
    const drawn = await agent.callTool({
      name: "create_nodes",
      arguments: {
        workspaceId: lib,
        parentId: libPage,
        nodes: [
          { type: "frame", id: "botao", name: "Botão", width: 120, height: 40, fill: "#c8372d", radius: 8, component: true, children: [{ type: "text", id: "botao-rotulo", text: "Publicar", color: "#ffffff" }] },
          { type: "frame", id: "rascunho", name: "Botão rascunho", x: 200, width: 120, height: 40, fill: "#c8372d", component: true, libraryHidden: true },
        ],
      },
    });
    expect((drawn as { isError?: boolean }).isError).toBeFalsy();
  }, 60_000);

  afterAll(async () => {
    await agent?.close();
    await browser?.close();
    await external?.stop();
  });

  it("mostra o selo, publica a primeira versão com notas e reconta quando a biblioteca muda", async () => {
    const page = await newPage();
    await page.goto(`${external.url}/w/${lib}`);
    const header = page.getByRole("banner", { name: "Cabeçalho do editor" });
    await expect.poll(() => header.getByTestId("library-badge").textContent(), POLL).toBe("Biblioteca");
    await expect.poll(() => header.getByTestId("library-status").textContent(), POLL).toBe("Ainda não publicada");
    expect(await header.getByRole("navigation").getByRole("link", { name: "Bibliotecas" }).count()).toBe(1);

    await header.getByRole("button", { name: "Publicar versão" }).click();
    const dialog = page.getByRole("dialog", { name: "Publicar versão 1 de Marca Paprika" });
    await expect.poll(() => dialog.getByRole("region", { name: "O que vai na primeira versão" }).getByRole("listitem").allTextContents(), POLL).toEqual(["Botãoadicionado"]);
    await dialog.getByRole("textbox", { name: "Notas da versão" }).fill("Primeiro botão.");
    await shot(page, "biblioteca-publicar");
    await dialog.getByRole("button", { name: "Publicar v1" }).click();
    await expect.poll(() => dialog.count(), POLL).toBe(0);
    await expect.poll(() => page.getByText("Versão 1 de Marca Paprika publicada").count(), POLL).toBe(1);
    await expect.poll(() => header.getByTestId("library-status").textContent(), POLL).toBe("Em dia com a v1");

    await agent.callTool({ name: "update_nodes", arguments: { workspaceId: lib, updates: [{ id: "botao", props: { radius: 12 } }] } });
    await expect.poll(() => header.getByTestId("library-status").textContent(), POLL).toBe("1 mudança desde a v1");
    await shot(page, "biblioteca-cabecalho");
    const versions = structured(await agent.callTool({ name: "list_libraries", arguments: {} })).libraries;
    expect(versions[0]).toMatchObject({ id: lib, version: 1 });

    await header.getByRole("navigation").getByRole("link", { name: "Bibliotecas" }).click();
    await page.waitForURL(/\/\?view=libraries$/);
    await expect.poll(() => page.getByRole("heading", { name: "Bibliotecas", level: 1 }).count(), POLL).toBe(1);
    await page.close();
  }, 60_000);

  it("um workspace comum não tem selo e esconde a página de sistema das cópias vinculadas", async () => {
    const ws = structured(await agent.callTool({ name: "create_workspace", arguments: { name: "Checkout", page: true } })).workspace.id;
    await agent.callTool({ name: "load_library", arguments: { workspaceId: ws, libraryId: lib } });
    const made = await agent.callTool({ name: "create_instance", arguments: { workspaceId: ws, libraryId: lib, componentId: "botao", id: "pagar" } });
    expect((made as { isError?: boolean }).isError).toBeFalsy();
    const outline = (await agent.callTool({ name: "get_document_outline", arguments: { workspaceId: ws, depth: 0 } })) as { content: { text: string }[] };
    expect(outline.content.map((c) => c.text).join("\n")).toContain("Libraries");

    const page = await newPage();
    await page.goto(`${external.url}/w/${ws}`);
    const pages = page.getByRole("list", { name: "Páginas" });
    await expect.poll(() => pages.getByRole("listitem").allTextContents(), POLL).toEqual([expect.stringContaining("Page 1")]);
    expect(await page.getByTestId("library-badge").count()).toBe(0);
    expect(await page.getByRole("button", { name: "Publicar versão" }).count()).toBe(0);
    await page.close();
  }, 60_000);

  it("carrega a biblioteca pelo painel Bibliotecas e cria instâncias com um clique e arrastando para o canvas", async () => {
    const made = structured(await agent.callTool({ name: "create_workspace", arguments: { name: "Pagamento", page: true } }));
    const ws = made.workspace.id as string;
    const pageId = made.pageId as string;
    const page = await newPage();
    await page.goto(`${external.url}/w/${ws}`);
    const panel = page.getByRole("heading", { name: "Bibliotecas", level: 2 });
    await expect.poll(() => panel.count(), POLL).toBe(1);
    await panel.getByRole("button").click();
    await page.getByRole("button", { name: "Carregar biblioteca…" }).click();
    const dialog = page.getByRole("dialog", { name: "Carregar biblioteca" });
    await dialog.getByText("Marca Paprika · v1").click();
    await dialog.getByRole("button", { name: "Carregar" }).click();
    await expect.poll(() => dialog.count(), POLL).toBe(0);
    const group = page.getByRole("region", { name: "Marca Paprika · v1" });
    await expect.poll(() => group.getByRole("button", { name: "Inserir Botão" }).count(), POLL).toBe(1);
    await shot(page, "biblioteca-painel");

    const instancesOnPage = async () => {
      const ids = structured(await agent.callTool({ name: "get_nodes", arguments: { workspaceId: ws, ids: [pageId] } })).nodes[0].children as string[];
      if (ids.length === 0) return 0;
      const nodes = structured(await agent.callTool({ name: "get_nodes", arguments: { workspaceId: ws, ids } })).nodes as { instanceOf?: string }[];
      return nodes.filter((n) => n.instanceOf).length;
    };
    await group.getByRole("button", { name: "Inserir Botão" }).click();
    await expect.poll(instancesOnPage, POLL).toBe(1);
    const outline = (await agent.callTool({ name: "get_document_outline", arguments: { workspaceId: ws, depth: 0 } })) as { content: { text: string }[] };
    expect(outline.content.map((c) => c.text).join("\n")).toContain("Libraries");

    await group.getByRole("button", { name: "Inserir Botão" }).dragTo(page.getByTestId("viewport"), { targetPosition: { x: 300, y: 260 } });
    await expect.poll(instancesOnPage, POLL).toBe(2);
    await page.close();
  }, 60_000);

  it("a instância diz de qual biblioteca vem, Abrir na biblioteca leva ao componente e Voltar para devolve a seleção", async () => {
    const made = structured(await agent.callTool({ name: "create_workspace", arguments: { name: "Faturamento", page: true } }));
    const ws = made.workspace.id as string;
    await agent.callTool({ name: "load_library", arguments: { workspaceId: ws, libraryId: lib } });
    const inst = await agent.callTool({ name: "create_instance", arguments: { workspaceId: ws, libraryId: lib, componentId: "botao", id: "cobrar", x: 80, y: 80 } });
    expect((inst as { isError?: boolean }).isError).toBeFalsy();

    const page = await newPage();
    await page.goto(`${external.url}/w/${ws}?node=cobrar`);
    const source = page.getByTestId("library-source");
    await expect.poll(() => source.textContent(), POLL).toContain("De: Marca Paprika v1");
    expect(await page.getByRole("button", { name: "Ir para o componente" }).count()).toBe(0);
    await shot(page, "biblioteca-instancia");

    await source.getByRole("button", { name: "Abrir na biblioteca" }).click();
    await page.waitForURL(new RegExp(`/w/${lib}\\?.*from=${ws}`));
    const bar = page.getByRole("region", { name: "Voltar" });
    await expect.poll(() => bar.textContent(), POLL).toContain("Você veio de Faturamento, com 1 seleção");
    await expect.poll(() => page.getByRole("heading", { level: 2, name: /#botao/ }).count(), POLL).toBe(1);
    expect(new URL(page.url()).searchParams.get("node")).toBeNull();
    await shot(page, "biblioteca-voltar");

    await bar.getByRole("button", { name: "Voltar para Faturamento" }).click();
    await page.waitForURL(new RegExp(`/w/${ws}`));
    await expect.poll(() => page.getByTestId("library-source").textContent(), POLL).toContain("De: Marca Paprika v1");
    expect(await page.getByRole("region", { name: "Voltar" }).count()).toBe(0);
    await page.close();
  }, 60_000);
  it("na biblioteca, os frames-componente mostram Compartilhado ou Oculto (rascunho); num workspace, não", async () => {
    const page = await newPage();
    await page.goto(`${external.url}/w/${lib}`);
    const shared = page.locator('[data-library-badge="shared"]');
    const hidden = page.locator('[data-library-badge="hidden"]');
    await expect.poll(() => shared.first().isVisible(), POLL).toBe(true);
    expect(await shared.first().textContent()).toBe("Compartilhado");
    await expect.poll(() => hidden.first().isVisible(), POLL).toBe(true);
    expect(await hidden.first().textContent()).toBe("Oculto (rascunho)");
    await shot(page, "biblioteca-selos");
    await page.close();
  }, 60_000);

  it("uma versão nova aparece no painel, o diálogo mostra o que muda aqui e Atualizar troca a versão", async () => {
    const made = structured(await agent.callTool({ name: "create_workspace", arguments: { name: "Pedidos", page: true } }));
    const ws = made.workspace.id as string;
    await agent.callTool({ name: "load_library", arguments: { workspaceId: ws, libraryId: lib } });
    const inst = await agent.callTool({ name: "create_instance", arguments: { workspaceId: ws, libraryId: lib, componentId: "botao", id: "pedir", x: 80, y: 80 } });
    expect((inst as { isError?: boolean }).isError).toBeFalsy();
    const published = await agent.callTool({ name: "publish_library", arguments: { libraryId: lib, notes: "Cantos mais redondos." } });
    expect((published as { isError?: boolean }).isError).toBeFalsy();

    const page = await newPage();
    await page.goto(`${external.url}/w/${ws}`);
    const panel = page.getByRole("heading", { name: "Bibliotecas", level: 2 });
    await expect.poll(() => panel.count(), POLL).toBe(1);
    if ((await panel.getByRole("button").getAttribute("aria-expanded")) !== "true") await panel.getByRole("button").click();
    const group = page.getByRole("region", { name: "Marca Paprika · v1" });
    await expect.poll(() => group.getByRole("button", { name: "v2 disponível" }).count(), POLL).toBe(1);
    await group.getByRole("button", { name: "v2 disponível" }).click();
    const dialog = page.getByRole("dialog", { name: "Atualização: Marca Paprika v2" });
    await expect.poll(() => dialog.textContent(), POLL).toContain("1 componente mudou; 1 instância neste workspace.");
    expect(await dialog.textContent()).toContain("Cantos mais redondos.");
    await shot(page, "biblioteca-atualizar");

    await dialog.getByRole("button", { name: "Atualizar" }).click();
    await expect.poll(() => dialog.count(), POLL).toBe(0);
    await expect.poll(() => page.getByText("Marca Paprika atualizada para a v2").count(), POLL).toBe(1);
    await expect.poll(() => page.getByRole("region", { name: "Marca Paprika · v2" }).count(), POLL).toBe(1);
    const ups = structured(await agent.callTool({ name: "list_libraries", arguments: { includeUpdates: true, workspaceId: ws } })).updates;
    expect(ups[0]).toMatchObject({ libraryId: lib, current: 2 });
    await page.close();
  }, 60_000);
  it("o menu do card arquiva e restaura uma biblioteca, e não deixa excluir a que algum workspace carrega", async () => {
    const extra = structured(await agent.callTool({ name: "create_library", arguments: { name: "Ilustrações" } })).library.id as string;
    const page = await newPage();
    await page.goto(`${external.url}/?view=libraries`);
    const card = (id: string) => page.locator(`li[data-library-id="${id}"]`);
    await expect.poll(() => card(lib).count(), POLL).toBe(1);

    await card(lib).getByRole("button", { name: "Mais ações" }).click();
    const blocked = page.getByRole("menuitem", { name: /^Excluir \(usada em \d+\)$/ });
    await expect.poll(() => blocked.getAttribute("aria-disabled"), POLL).toBe("true");
    await shot(page, "biblioteca-card-menu");
    await page.keyboard.press("Escape");

    await card(extra).getByRole("button", { name: "Mais ações" }).click();
    await page.getByRole("menuitem", { name: "Arquivar" }).click();
    await expect.poll(() => card(extra).count(), POLL).toBe(0);

    await page.getByRole("button", { name: /Arquivados/ }).click();
    const archived = page.getByRole("list", { name: "Bibliotecas arquivadas" });
    await expect.poll(() => archived.locator(`li[data-library-id="${extra}"]`).count(), POLL).toBe(1);
    await expect.poll(() => card(extra).getByText("arquivada").count(), POLL).toBe(1);
    expect(await page.getByText("1 biblioteca arquivada.").count()).toBe(1);
    await shot(page, "biblioteca-arquivada");
    await card(extra).getByRole("button", { name: "Mais ações" }).click();
    await page.getByRole("menuitem", { name: "Restaurar" }).click();
    await expect.poll(() => archived.count(), POLL).toBe(0);
    const listed = structured(await agent.callTool({ name: "list_libraries", arguments: {} })).libraries as { id: string; archived: boolean }[];
    expect(listed.find((l) => l.id === extra)?.archived).toBe(false);
    await page.close();
  }, 60_000);

  it("Mover para biblioteca nova, no menu da página, cria a biblioteca, carrega aqui e o toast abre a biblioteca", async () => {
    const made = structured(await agent.callTool({ name: "create_workspace", arguments: { name: "Site", page: true } }));
    const ws = made.workspace.id as string;
    const pageId = made.pageId as string;
    await agent.callTool({ name: "update_nodes", arguments: { workspaceId: ws, updates: [{ id: pageId, props: { name: "Guia" } }] } });
    const drawn = await agent.callTool({
      name: "create_nodes",
      arguments: { workspaceId: ws, parentId: pageId, nodes: [{ type: "frame", id: "cartao", name: "Cartão", width: 160, height: 90, fill: "#f4efe6", radius: 12, component: true }] },
    });
    expect((drawn as { isError?: boolean }).isError).toBeFalsy();

    const page = await newPage();
    await page.goto(`${external.url}/w/${ws}`);
    const row = page.getByRole("list", { name: "Páginas" }).getByRole("button", { name: "Guia" });
    await expect.poll(() => row.count(), POLL).toBe(1);
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Mover para biblioteca nova…" }).click();
    const dialog = page.getByRole("dialog", { name: "Mover para biblioteca nova" });
    await expect.poll(() => dialog.getByText("1 componente").count(), POLL).toBe(1);
    await dialog.getByRole("textbox", { name: "Nome da biblioteca" }).fill("Cartões");
    await shot(page, "biblioteca-mover");
    await dialog.getByRole("button", { name: "Mover" }).click();
    await expect.poll(() => dialog.count(), POLL).toBe(0);
    const toast = page.getByText("Cartões criada com 1 componente; ela está carregada aqui");
    await expect.poll(() => toast.count(), POLL).toBe(1);
    await shot(page, "biblioteca-movida");

    const libs = structured(await agent.callTool({ name: "list_libraries", arguments: { workspaceId: ws } })).libraries as { id: string; name: string; loaded: boolean; version: number }[];
    const moved = libs.find((l) => l.name === "Cartões");
    expect(moved).toMatchObject({ loaded: true, version: 1 });
    await page.getByRole("button", { name: "Abrir biblioteca" }).click();
    await expect.poll(() => new URL(page.url()).pathname, POLL).toBe(`/w/${moved!.id}`);
    await page.close();
  }, 60_000);

  it("favorita biblioteca pelo card, filtra em Bibliotecas, aparece em Favoritos e persiste após recarregar", async () => {
    const page = await newPage();
    await page.goto(`${external.url}/?view=libraries`);
    const card = (id: string) => page.locator(`li[data-library-id="${id}"]`);
    await expect.poll(() => card(lib).count(), POLL).toBe(1);

    await card(lib).getByRole("button", { name: "Favoritar" }).click();
    await expect.poll(() => card(lib).getByRole("button", { name: "Remover favorito" }).getAttribute("aria-pressed"), POLL).toBe("true");
    await expect.poll(() => page.getByRole("button", { name: /Favoritos/ }).textContent(), POLL).toContain("1");

    // Filter Libraries -> Favorites
    const filter = page.getByRole("radiogroup", { name: "Filtrar bibliotecas" });
    await filter.getByRole("radio", { name: "Favoritos" }).click();
    await expect.poll(() => page.getByRole("list", { name: "Bibliotecas" }).locator("li").count(), POLL).toBe(1);
    await expect.poll(() => card(lib).count(), POLL).toBe(1);

    // Sidebar Favorites view shows the library and persists across reload
    await page.getByRole("button", { name: /Favoritos/ }).click();
    const favList = page.getByRole("list", { name: "Bibliotecas favoritas" });
    await expect.poll(() => favList.locator(`li[data-library-id="${lib}"]`).count(), POLL).toBe(1);
    expect(await page.getByText("1 biblioteca favorita.").count()).toBe(1);
    await shot(page, "biblioteca-favorita");

    await page.reload();
    await page.getByRole("button", { name: /Favoritos/ }).click();
    await expect.poll(() => page.getByRole("list", { name: "Bibliotecas favoritas" }).locator(`li[data-library-id="${lib}"]`).count(), POLL).toBe(1);

    // Unfavorite removes it from Favorites
    await card(lib).getByRole("button", { name: "Remover favorito" }).click();
    await expect.poll(() => page.getByRole("list", { name: "Bibliotecas favoritas" }).count(), POLL).toBe(0);
    const listed = structured(await agent.callTool({ name: "list_libraries", arguments: {} })).libraries as { id: string; favorited: boolean }[];
    expect(listed.find((l) => l.id === lib)?.favorited).toBe(false);
    await page.close();
  }, 60_000);
});
