# language: pt
Funcionalidade: Verificação visual — manifestos de referência (paprika verify refs)
  Como responsável por qualidade
  Quero cobrir as 2 regras da área Verificação Visual do inventário (qa/REGRAS-EXTRAIDAS.json)
  Para que o pipeline de referência visual (PAP-A-150/PAP-A-153) não regredisse em silêncio

  # Evidência: server/cmd/paprika/verify.go — `verify refs MANIFESTO_OU_PASTA
  # [--write|--rerender] [--json]` (PAP-A-150) e `verify loop --max-rounds 1-3
  # --generator-cmd [--session] [--publish]` (PAP-A-153). Schema do manifesto:
  # server/internal/verify/manifest.go (schemaVersion 1; screen slug; mode
  # light|dark; board|db; frameId; width×height; reference {path, frameHash,
  # pngHash} com sha256: de 64 chars). Relatório JSON: {ok, results: RefStatus[]}
  # (verify.go l.64; render.go l.28). Probes manuais 2026-12-20
  # (server/bin/paprika + paprika-render em /usr/bin): --write gravou
  # login.light.ref.png 390×760 com os dois hashes; frame adulterado (390→391)
  # reprovado na conferência com exit 1 ("changed on board since reference was
  # rendered" — render.go l.198).

  @verificacao
  Cenário: verify refs --write grava o PNG de referência e os hashes no manifesto
    Dado que a pasta de verificação tem a prancha "demo" e o manifesto do frame "login" 390×760
    Quando o agente roda verify refs no manifesto com --write
    Então a CLI sai com código 0 e o relatório marca "wrote"
    E o manifesto registra frameHash e pngHash SHA-256
    E o PNG de referência "login.light.ref.png" existe com 390×760
    Quando o agente roda verify refs no manifesto para conferir
    Então a CLI sai com código 0 e a referência confere

  @verificacao
  Cenário: alterar o frame na prancha invalida a referência gravada
    Dado que a pasta de verificação tem a prancha "demo" e o manifesto do frame "login" 390×760
    E que a referência do frame já foi gravada
    Quando o agente altera a largura do frame "login" na prancha para 391
    E o agente roda verify refs no manifesto para conferir
    Então a CLI sai com código diferente de 0
    E o relatório aponta que o frame "login" mudou desde a referência

  @verificacao @todo
  Cenário: o loop de verificação roda até três rodadas e o humano decide
    # Regra (verbatim): "Loop de verificação visual: referência aprovada em light
    # e dark; gerador atualiza até screenshot com ≥95% de similaridade;
    # discriminador independente reprova; máximo 3 rodadas, depois humano decide".
    # Bloqueio: o loop captura a tela viva do app (ExecCapturer → pnpm
    # capture:screens) e só aceita cenários de captura registrados (overview,
    # editor, export-dialog, settings, connect-agent, workspace-fonts —
    # packages/e2e/test/verify/scenarios.ts); a fixture demo não possui frame
    # que reproduza essas telas (probe 2026-12-20: screen "login" → "no
    # Playwright capture scenario registered"). A lógica de rodadas/
    # discriminador tem cobertura em testes Go (server/internal/verify/
    # rounds_test.go e os testes do discriminator).
    Quando o agente roda o loop de verificação com gerador nula-operação e no máximo 3 rodadas
    Então a sessão para com decisão registrada e no máximo 3 rodadas