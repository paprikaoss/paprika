import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { E2E_OWNER_PASSWORD } from "../harness.js";
import { closeSeededCanvas, openSeededCanvas, webDist, type CanvasSession } from "./seededCanvas.js";

describe.skipIf(!existsSync(webDist))("E2E: menu suspenso do perfil no Overview e Sair com trava do banco (PAP-A-228)", () => {
  let session!: CanvasSession;
  let page: Page;

  beforeAll(async () => {
    session = await openSeededCanvas("paprika-profile-signout-");
    page = session.page;
  }, 60_000);

  afterAll(async () => {
    await closeSeededCanvas(session, []);
  });

  it("abre o menu do perfil com ações agrupadas, sai travando o banco cifrado e reabre ao destravar", async () => {
    const POLL = { timeout: 10_000 };
    await page.goto(session.url, { waitUntil: "domcontentloaded" });

    const sidebar = page.getByRole("complementary", { name: "Menu de workspaces" });
    const profileTrigger = sidebar.getByRole("button", { name: /Abrir menu do perfil/ });
    await expect.poll(() => profileTrigger.isVisible(), POLL).toBe(true);

    // Rodapé limpo: ações secundárias moram dentro do menu do perfil.
    expect(await sidebar.getByRole("button", { name: "Conectar agente" }).count()).toBe(0);
    expect(await sidebar.getByRole("button", { name: "Importar…" }).count()).toBe(0);
    expect(await sidebar.getByRole("button", { name: "Configurações" }).count()).toBe(0);

    // Abrir menu do perfil e conferir os itens esperados.
    await profileTrigger.click();
    await expect.poll(() => page.getByRole("menuitem", { name: "Conectar agente" }).isVisible(), POLL).toBe(true);
    await expect.poll(() => page.getByRole("menuitem", { name: "Importar…" }).isVisible(), POLL).toBe(true);
    await expect.poll(() => page.getByRole("menuitem", { name: /Configurações/ }).isVisible(), POLL).toBe(true);
    await expect.poll(() => page.getByRole("menuitem", { name: "Sair" }).isVisible(), POLL).toBe(true);

    // Navegar para Configurações pelo menu e voltar ao Overview.
    await page.getByRole("menuitem", { name: /Configurações/ }).click();
    await expect.poll(() => new URL(page.url()).pathname, POLL).toBe("/settings");
    await page.goto(session.url, { waitUntil: "domcontentloaded" });
    await expect.poll(() => profileTrigger.isVisible(), POLL).toBe(true);

    // Clicar em Sair: deve travar o servidor/banco, invalidar sessões e voltar à tela de destravamento.
    await profileTrigger.click();
    await page.getByRole("menuitem", { name: "Sair" }).click();

    const unlockButton = page.getByRole("button", { name: "Destravar" });
    await expect.poll(() => unlockButton.isVisible(), POLL).toBe(true);

    const stateRes = await fetch(`${session.url}/api/auth/state`);
    const stateJson = (await stateRes.json()) as { state?: string; authenticated?: boolean };
    expect(stateJson.state).toBe("locked");
    expect(stateJson.authenticated).toBe(false);

    // Sessão antiga não pode mais ler documentos (423 Locked).
    const docRes = await session.external.fetch("/api/document");
    expect(docRes.status).toBe(423);

    // Destravar pela tela com a senha do dono reabre o banco cifrado e devolve o Overview.
    await page.locator('input[type="password"]').fill(E2E_OWNER_PASSWORD);
    await unlockButton.click();
    await expect.poll(() => profileTrigger.isVisible(), POLL).toBe(true);
    await expect.poll(() => page.getByRole("heading", { level: 1, name: "Workspaces" }).isVisible(), POLL).toBe(true);
  });
});
