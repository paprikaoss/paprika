# Bugs encontrados — auditoria axe-core (G3)

Data: 2026-12-20 · Ferramenta: axe-core 4.14.1 (regras wcag2a/2aa/21a/21aa) ·
Descobertos pelos cenários `qa/features/acessibilidade-auditoria.feature`
(tag `@todo` até a correção).

Regra violada nos dois casos: `label-content-name-mismatch` — impacto
**serious** — WCAG 2.5.3 *Label in Name* (AA): o nome acessível deve conter o
texto visível do controle, para quem fala com o leitor de tela e enxerga o
rótulo.

## BUG-1 — Botão de versão na sidebar do overview

- **Onde**: `apps/web/src/components/frontends/overview/sidebar.tsx:371-379`
- **HTML observado**:
  `<button type="button" aria-label="Sobre o Paprika dev" class="shrink-0 cursor-pointer rounded-sm px-1 text-xs font-semibold whitespace-nowrap text-muted underline-offset-2 hover:text-fg hover:underline">…</button>`
- **Texto visível**: `frontends.overview.sidebar.version` = `"v{{version}}"`
  (ex.: `vdev`, `v2.0.0`).
- **Nome acessível**: `frontends.overview.sidebar.versionLabel` =
  `"Sobre o Paprika {{version}}"` com a versão **sem o `v`** do texto visível.
  O texto visível (`vdev`) não é substring do nome acessível
  (`Sobre o Paprika dev`) → violação.
- **Sugestão de correção**: passar ao `versionLabel` a mesma string do texto
  visível (ex.: `"Sobre o Paprika v{{version}}"` passando o texto com `v`, ou
  renderizando o texto visível dentro do `aria-label`). Ajustar EN e pt-BR no
  mesmo PR (invariante do repo).

## BUG-2 — Botão "Apresentar" (present-button) no editor-header

- **Onde**: `apps/web/src/components/frontends/editor-header/editor-header.tsx:218-228`
- **HTML observado**:
  `<button class="group/button shrink-…" data-testid="present-button" aria-label="Abrir demonstração interativa (Shift+P)" data-slot="button" type="button">…</button>`
- **Texto visível**: `frontends.editorHeader.present` = `"Apresentar"` (pt-BR)
  / `"Present"` (EN), renderizado via `<Compact>`.
- **Nome acessível**: `frontends.editorHeader.presentLabel` =
  `"Abrir demonstração interativa (Shift+P)"` — não contém "Apresentar"/"Present".
- **Sugestão de correção**: incluir o texto visível no início do rótulo, ex.:
  pt-BR `"Apresentar — abrir demonstração interativa (Shift+P)"`,
  EN `"Present — open interactive demo (Shift+P)"`. Ajustar os dois locales
  no mesmo PR.

## Impacto

Usuários de leitor de tela ouvem um nome que não corresponde ao texto visível
do controle — quebra a correspondência fala↔visão exigida por 2.5.3 (AA) e
pela heurística de voice control ("clique em Apresentar" falha).

## Status na suíte

Os 2 cenários estritos de auditoria (`A tela de overview não tem violações…`
e `O canvas não tem violações…`) ficam `@todo` com comentário no feature
referindo este arquivo. Os demais cenários a11y (lang ×2, região de status,
reflow) são executáveis e verdes. Remover `@todo` quando os rótulos forem
corrigidos — a auditoria volta a ser bloqueante.