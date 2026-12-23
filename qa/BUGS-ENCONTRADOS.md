# Bugs encontrados — QA (auditoria axe-core & BDD)

Data inicial: 2026-12-20 · Atualização: 2026-12-23.

## Auditoria axe-core (G3, resolvidos)

Ferramenta: axe-core 4.14.1 (regras wcag2a/2aa/21a/21aa) · Descobertos pelos
cenários `qa/features/acessibilidade-auditoria.feature`.

Regra violada nos quatro casos: `label-content-name-mismatch` — impacto
**serious** — WCAG 2.5.3 *Label in Name* (AA): o nome acessível deve conter o
texto visível do controle, para quem fala com o leitor de tela e enxerga o
rótulo.

> **Nota de diagnóstico (2026-12-21)**: o step original em
> `packages/bdd/src/steps/a11y.ts` imprimia apenas `nodes[0]` por regra,
> mascarando BUG-3 e BUG-4 atrás de BUG-1 e BUG-2. O step foi atualizado para
> reportar todos os nós violadores por regra.

## BUG-1 — Botão de versão no cabeçalho do overview (**resolvido**)

- **Onde**: `apps/web/src/components/frontends/overview/overview-header.tsx:97-105`
  (movido da `sidebar.tsx` no PR #721) e `apps/web/src/i18n/locales/frontends/overview.ts`
- **HTML observado**:
  `<button type="button" aria-label="Sobre o Paprika dev" ...>vdev</button>`
- **Causa**: `frontends.overview.sidebar.version` exibe `"v{{version}}"`
  (ex.: `vdev`, `v2.2.0`), enquanto `versionLabel` era
  `"About Paprika {{version}}"` / `"Sobre o Paprika {{version}}"` (sem o `v`).
- **Correção**: `versionLabel` atualizado em EN (`"About Paprika v{{version}}"`)
  e pt-BR (`"Sobre o Paprika v{{version}}"`) em
  `apps/web/src/i18n/locales/frontends/overview.ts`, com testes unitários
  correspondentes atualizados.

## BUG-2 — Botão "Apresentar" (`present-button`) no editor-header (**resolvido**)

- **Onde**: `apps/web/src/components/frontends/editor-header/editor-header.tsx:218-228`
  e `apps/web/src/i18n/locales/frontends/editorHeader.ts`
- **HTML observado**:
  `<button data-testid="present-button" aria-label="Abrir demonstração interativa (Shift+P)" type="button">…Apresentar…</button>`
- **Causa**: em pt-BR, `frontends.editorHeader.present` exibe `"Apresentar"`,
  mas `presentLabel` era `"Abrir demonstração interativa (Shift+P)"` (sem
  `"Apresentar"`). Em EN (`"Present"` / `"Present interactive demo (Shift+P)"`)
  já estava conforme.
- **Correção**: `presentLabel` em pt-BR ajustado para
  `"Apresentar demonstração interativa (Shift+P)"` em
  `apps/web/src/i18n/locales/frontends/editorHeader.ts`.

## BUG-3 — Botão do menu de perfil na sidebar do overview (**resolvido**)

- **Onde**: `apps/web/src/components/frontends/overview/sidebar.tsx:278-291`
- **HTML observado**:
  `<button aria-label="E2E Owner · Abrir menu do perfil" data-slot="menu-trigger" ...>…</button>`
- **Causa**: o `MenuTrigger` usava `aria-label` contendo apenas
  `profile.name`, enquanto o conteúdo visível (`<Profile>`) renderizava também
  iniciais decorativas do avatar e `profile.detail`, fazendo o axe-core falhar
  `label-content-name-mismatch`.
- **Correção**: substituído `aria-label` no `MenuTrigger` por
  `<span className="sr-only">` com a mesma mensagem `profileMenu` e
  `<Profile aria-hidden="true" ... />`, sem alteração visual e preservando o
  nome acessível exato esperado pela suíte unitária e E2E.

## BUG-4 — Botão colapsado do chat (`data-chat-trigger`) no canvas (**resolvido**)

- **Onde**: `apps/web/src/components/frontends/chat/chat-dock.tsx:163-203`
- **HTML observado**:
  `<button type="button" data-chat-trigger="" aria-expanded="false" aria-label="Abrir chat do workspace">…Chat…<kbd>Shift</kbd><kbd>C</kbd></button>`
- **Causa**: o `<button>` definia `aria-label="Abrir chat do workspace"`
  enquanto renderizava visivelmente o texto `"Chat"` seguido do atalho `<Kbd>`
  (`Shift` `C`), fazendo `visibleVirtual` no axe-core divergir do `aria-label`.
- **Correção**: substituído `aria-label` no botão por
  `<span className="sr-only">{t("frontends.chat.openLabel")}</span>` com o
  conteúdo visual marcado `aria-hidden="true"`, sem alteração visual e
  preservando o nome acessível exato (`"Open workspace chat"` /
  `"Abrir chat do workspace"`) e os indicadores visuais de não lidas/atividade.

## Status na suíte (G3)

Todos os 4 bugs de acessibilidade foram corrigidos e a tag `@todo` foi removida dos 2 cenários
estritos de auditoria (`A tela de overview não tem violações graves de
acessibilidade` e `O canvas não tem violações graves de acessibilidade`) em
`qa/features/acessibilidade-auditoria.feature`. Os 6 cenários `@a11y` são agora
executáveis e bloqueantes em `pnpm test:bdd`.

---

## Achados de QA — Frames responsivos (PR #727, Wave 4 — abertos)

Descobertos em 2026-12-23 durante a implementação dos cenários BDD em
`qa/features/tokens-responsivos.feature` (fora de escopo do PR de testes de QA;
código de produto preservado intacto).

## BUG-5 — Fast path incremental `derivedScope.webSemanticsError` ignora `$token` em `minWidth`/`maxWidth` e regras `responsive[]` (**aberto**)

- **Onde**: `server/internal/core/derived.go:404-412` (em contraste com o caminho
  completo `webSemanticsError(draft)` em `server/internal/core/ops.go:2691-2706`)
- **Comportamento observado**: no fast path incremental de validação de
  semântica web, o servidor compara `n.Num("minWidth") > n.Num("maxWidth")`
  diretamente sobre o valor bruto sem resolver referências `$token` (ex.:
  `minWidth: "$cnt.lg"`, `maxWidth: "$cnt.sm"` avalia `0 > 0 == false`) e não
  inspeciona os limites de regras em `n.Arr("responsive")`.
- **Impacto**: mutações incrementais que definem limites invertidos via
  `$token` ou regras `responsive[]` com bounds inválidos podem escapar da
  validação incremental que o caminho completo em `ops.go` rejeita.
- **Referência na suíte**: `qa/features/tokens-responsivos.feature` (cabeçalho
  e cenário `Frame responsivo com tokens container e breakpoint alterna layout e
  visibilidade ao redimensionar e reverte no undo`).

## BUG-6 — `OWN_ONLY` inclui `"width"` em `render-index.ts`, impedindo atualização ao vivo dos overrides de filhos em frames responsivos via WS (**aberto**)

- **Onde**: `apps/web/src/components/frontends/canvas/render-index.ts:26-41`
- **Comportamento observado**: `OWN_ONLY` lista `"width"` como propriedade que
  nunca afeta descendentes em `reachesDescendants(prev, next)`, mesmo quando o
  frame possui regras `responsive[]` com overrides por filho (`visible`,
  `fontSize`, `width`, `height`, `layoutGrow`).
- **Impacto**: ao redimensionar um frame responsivo via WebSocket atravessando
  um breakpoint, o próprio frame atualiza `flex-direction` imediatamente no DOM,
  mas os overrides dos filhos (ex.: `fontSize: 18px` e `display: none`) só
  refletem no DOM do canvas após remount/reload (enquanto `get_bounds` e
  `export_code` refletem o novo estado imediatamente).
- **Referência na suíte**: `qa/features/tokens-responsivos.feature` (cabeçalho
  e `packages/bdd/src/steps/tokens-responsivos.ts`).
