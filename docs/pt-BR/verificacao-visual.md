[🇺🇸 English](../en-US/visual-verification.md) | 🇧🇷 Português

# Verificação visual

O Paprika comprova com números que uma tela do aplicativo bate com o board aprovado, usando checagens de pixels e de contraste. O processo é adversarial de propósito: quem implementa a tela não é quem a certifica.

Este trabalho corresponde à linha **Verificação adversarial assistida no canvas** do [backlog](backlog.md). Como um loop adversarial depende de regras compartilhadas de pontuação, todas as regras do comparador estão documentadas aqui para revisão.

## O loop

1. A referência é o board aprovado: um frame em um documento Paprika, um por tela nos modos claro e escuro.
2. Um gerador ajusta o aplicativo até que uma captura da tela real alcance pelo menos 95% de similaridade contra a referência, em todas as telas e nos dois modos.
3. Um discriminador independente refaz todo o processo do zero (build, renderização da referência, captura da tela e comparação) e reprova a rodada se acontecer qualquer um destes casos:
   - Alguma tela ou modo ficar abaixo da barra de 95%.
   - Alguém editar uma referência, adicionar máscara sem motivo ou alterar o comparador para forçar a aprovação.
   - Uma tela que passou na rodada anterior falhar na rodada atual.
   - As cores baterem pixel a pixel, mas o texto ou elementos de interface ficarem ilegíveis por falta de contraste.
4. O loop roda por no máximo 3 rodadas. Se a tela ainda falhar depois de 3 rodadas, uma pessoa decide.

## O que existe agora

- **`server/internal/visualdiff`**: comparador de imagens e checagens de contraste WCAG 2.1. Cada métrica retorna um número e todo pixel perdoado entra na conta, porque um `PASS` isolado não serve como evidência.
- **`server/internal/verify` e `paprika verify refs` (PAP-A-150)**: manifestos por tela e modo (`*.manifest.json`) ligando uma prancha (`.paprika.json` ou SQLite `db` + `workspace`), `frameId`, `mode` (`light`/`dark`), `width × height` e `masks` com motivo escrito; renderiza o PNG de referência com `paprika-render` (`--write`), grava o `frameHash` canônico (SHA-256 do fechamento transitivo de nós, componentes, tokens, modos, assets e fontes do frame) e o `pngHash` (SHA-256 dos bytes do PNG renderizado), e confere ambos (`paprika verify refs <caminho>` ou `--rerender` para re-renderizar do zero) detectando qualquer edição na prancha ou no PNG em disco.
- **`packages/e2e/test/verify/` e `pnpm --filter @paprika/e2e capture:screens` (PAP-A-151)**: harness Playwright de captura de telas que lê os mesmos `*.manifest.json`, exige motivo escrito em toda máscara, abre cada tela nos modos `light` e `dark` no `width × height` e `scale` exatos da referência (com `reducedMotion: "reduce"` e idioma/tema determinísticos), confere as dimensões IHDR do PNG e grava `<screen>.<mode>.capture.png` + `captures.json`.
- **Discriminador e guarda anti-trapaça `paprika verify <manifesto-ou-pasta>` (PAP-A-152)**: executor independente (`verify.Run`, `verify.CheckComparatorCanary`, `verify.ComparatorSourceHash`, `verify.AuditContrast`) que refaz do zero a referência (`paprika-render`), a captura ao vivo (`capture:screens`) e a comparação (`visualdiff.Compare`); reprova por similaridade `< 95%`, trapaça (hash de frame alterado na prancha, PNG de referência editado em disco, máscara sem motivo, tela removida ou comparador `visualdiff` modificado), regressão contra `--previous <report.json>` e contraste WCAG 2.1 (tanto nos nós de texto visíveis quanto em pares explícitos `contrast` do manifesto); gera `report.json` e PNGs anotados `<screen>.<mode>.diff.png` em `--out`.
- **Driver de rodadas, relatório sobreposto no canvas e job manual no CI (PAP-A-153)**: `paprika verify loop <manifesto-ou-pasta> [--max-rounds 3] [--generator-cmd <cmd>] [--session <session.json>] [--publish <url>]` (`verify.RunLoop`, `verify.PublishSession`) controla o orçamento de até 3 rodadas gerador × discriminador, encadeia `--previous` automaticamente entre rodadas, para imediatamente em caso de aprovação ou trapaça e entra em `needs_human` após 3 rodadas reprovadas. `paprika verify publish <session-ou-report.json> --url <url>` (ou `--publish <url>` em `verify`/`verify loop`) publica a sessão e os PNGs de diff/captura no servidor Paprika em execução (`GET`/`POST`/`DELETE /api/verify/report`, `POST /api/verify/decision`, `GET /api/verify/blob/:id`, frame `/ws` `verify` ao vivo). No canvas, cada frame verificado exibe uma pílula de nota acima da prancha e o overlay PNG de diff/captura alinhado pixel a pixel com legenda e opacidade na base; clicar na pílula do cabeçalho abre o painel **Verificação visual** para alternar rodadas, inspecionar métricas de pixels/contraste e registrar a decisão humana (**Aprovar mesmo assim** / **Pedir ajustes**). Um workflow manual no GitHub Actions ([`.github/workflows/visual-verify.yml`](../../.github/workflows/visual-verify.yml)) roda `paprika verify loop` sob demanda e sobe `session.json`, `report.json` e os diffs como artefatos.

| Chamada | Finalidade |
| --- | --- |
| `Compare(a, b image.Image, opts)` | Calcula o score de similaridade e as contagens de pixels de duas imagens |
| `CompareFiles(pathA, pathB, opts)` | Faz a mesma comparação lendo dois PNGs do disco (o caminho do discriminador) |
| `Result.WriteDiffPNG(w)` | Gera a imagem anotada de diff para que uma pessoa veja o que foi perdoado |
| `ContrastRatio`, `MeetsContrast`, `MinContrast` | Calcula o contraste WCAG 2.1 com as mesmas barras que o loop cobra |
| `ParseHex` | Interpreta tokens de cor `#rgb`, `#rgba`, `#rrggbb` e `#rrggbbaa` no formato usado pelo board |
| `verify.LoadManifests` / `verify.FrameHash` | Lê e valida `*.manifest.json` (recusando máscaras sem motivo) e calcula a impressão digital canônica do frame |
| `verify.RenderReference` / `verify.CheckReference` / `verify.CheckReferenceFresh` | Renderiza referências via `paprika-render` e detecta pranchas ou PNGs alterados em disco |
| `captureScreens` (`capture:screens`) | Abre cada tela dos manifestos no Playwright (`light` e `dark`) e salva capturas PNG no tamanho exato + `captures.json` |
| `verify.Run` (`paprika verify`) | Refaz referência, captura, `visualdiff`, contraste WCAG, guarda anti-trapaça e regressão do zero, gerando `report.json` e PNGs de diff |
| `verify.RunLoop` (`paprika verify loop`) | Controla até 3 rodadas gerador × discriminador (automatizadas com `--generator-cmd` ou incrementais com `--session`), parando na aprovação, em trapaça ou no limite de 3 rodadas (`needs_human`) |
| `verify.PublishSession` (`paprika verify publish`) | Envia a sessão e seus PNGs de diff/captura para `/api/verify/report` para inspeção ao vivo e decisão humana no canvas |

O pacote `server/internal/visualdiff` devolve apenas o score e as contagens; o discriminador (`server/internal/verify`) aplica as regras de aprovação/reprovação e o orçamento de rodadas.

## Regras de comparação

### Tamanho do canvas

A comparação usa um canvas com o maior tamanho entre as duas imagens (`max(largura) × max(altura)`). A área ausente em uma das imagens é preenchida com magenta (`#ff00ff`), uma cor que nenhuma tela real produz. Essa faixa conta como diferença, de modo que uma captura que perdeu o rodapé não passa. `Result.SizeMismatch` informa quantos pixels existiam de um lado só.

### Distância de cor

Um pixel conta como diferença quando sua distância perceptual passa da barra. A distância é medida em YIQ (a rotação NTSC do RGB, com pesos 0,5053 / 0,2926 / 0,1597), porque o olho humano separa brilho de cor muito melhor do que separa canais RGB. Medir distância por canal RGB marca dithering e anti-aliasing como erro e deixa passar mudanças de matiz que as pessoas percebem.

A distância é elevada ao quadrado e normalizada: cores idênticas resultam em 0, e preto contra branco resulta em ≈ 0,505.

### Barra padrão

A barra padrão é 0,1, o mesmo valor usado pelo harness do mantenedor. Chamar o comparador sem opções aplica esse padrão. Passar barra 0 conta toda diferença visível, útil quando um teste exige dois renders iguais byte a byte.

Scores só podem ser comparados na mesma barra. Alterar esse valor muda as regras do jogo, e por isso o discriminador executa este código por conta própria.

### Anti-aliasing

Uma diferença em borda causada por coverage sub-pixel não indica mudança de design, já que a mesma diagonal cai em pixels diferentes conforme o posicionamento sub-pixel. Um pixel é tratado como mistura quando seu brilho fica estritamente entre um vizinho mais escuro e um vizinho mais claro.

A diferença é perdoada em dois casos:

- Os dois lados são misturas (a borda tremeu).
- A outra imagem tem aquela mesma cor a menos de um pixel (a borda se moveu).

Uma mistura presente de um lado só, sem aquela cor por perto, conta como diferença porque uma forma apareceu ou sumiu. `Result.AntiAliased` indica quantos pixels foram perdoados. Passe `IncludeAntiAliasing` para contá-los mesmo assim.

### Máscaras

Você pode excluir regiões retangulares da comparação, e cada máscara precisa trazer um motivo para evitar que áreas puladas sem explicação forcem a aprovação de uma tela.

- Máscaras sem motivo, com tamanho zero ou com coordenada negativa são recusadas com um erro que informa a posição da máscara.
- Áreas sobrepostas são perdoadas uma única vez.
- `Result.MaskedPerMask` registra a contagem de pixels de cada máscara, deixando visível na rodada seguinte qualquer máscara que não cobriu nada.
- Máscaras não podem cobrir o canvas inteiro. Comparar zero pixels restantes retorna erro, em vez de 1,0.

### Cálculo de similaridade

A similaridade é calculada por `1 − DiffPixels / Scored`, com `Scored = Compared − Masked`.

O score aparece sempre junto de `Masked` e `AntiAliased`. Um score de 97% com metade do canvas mascarada significa algo muito diferente de 97% sem nenhuma máscara, e exibir essas contagens ao lado do score deixa claro qual dos dois casos aconteceu.

### Imagem de diff e campos do resultado

`Result.WriteDiffPNG` escurece a imagem de referência a 40% para que as marcações fiquem legíveis por cima e colore cada categoria de pixel:

- Vermelho: diferença contada
- Amarelo: pixel de anti-aliasing perdoado
- Azul: pixel mascarado
- Magenta: faixa presente em apenas uma das imagens

A comparação retorna um `Result` com estes campos:

| Campo | Significado |
| --- | --- |
| `width`, `height`, `compared` | Dimensões do canvas e total de pixels |
| `masked`, `maskedPerMask`, `scored` | Pixels perdoados no total, por máscara, e os pixels que definiram o score |
| `diffPixels`, `antiAliased`, `sizeMismatch` | Diferenças contadas, misturas perdoadas e área presente de um lado só |
| `similarity` | `1 − diffPixels/scored`, em 0..1 |
| `maxDelta` | Pior pixel isolado, na mesma escala 0..1 da barra |

## Contraste

Uma tela pode bater 99% nos pixels e ainda assim entregar um rótulo ilegível. As funções auxiliares seguem a WCAG 2.1: luminância relativa a partir do sRGB linearizado, com razão `(L1 + 0,05) / (L2 + 0,05)`.

| Tipo de elemento | Mínimo AA | Mínimo AAA |
| --- | --- | --- |
| Texto corrido | 4,5 | 7 |
| Texto grande (18 px bold ou 24 px) | 3 | 4,5 |
| Partes de interface com significado (ícones, bordas que separam duas áreas) | 3 | — |

Partes de interface que carregam sentido usam a mesma barra do texto grande, e por isso o loop reutiliza essa checagem para elas. Uma cor translúcida é composta sobre o fundo antes do cálculo de contraste, porque essa é a cor pintada na tela.

## Custo

Uma comparação entre dois PNGs 1440×900 em um AMD Ryzen 9 9950X3D (benchmark Go, `-benchtime 10x`):

```
BenchmarkCompareIdentical1440x900        12,5 ms/op   16,9 MB/op    6 allocs/op
BenchmarkCompareEdited1440x900           15,3 ms/op   16,9 MB/op    6 allocs/op
BenchmarkCompareEditedWithMasks1440x900  13,7 ms/op   16,9 MB/op    7 allocs/op
BenchmarkCompareFiles1440x900            21,6 ms/op   27,3 MB/op   56 allocs/op
```

Ler os arquivos PNG consome cerca de 9 ms desse tempo. Em um loop completo (várias telas, dois modos e três rodadas executadas duas vezes, pelo gerador e pelo discriminador), a comparação leva apenas alguns segundos. A maior parte do custo fica em compilar o aplicativo e capturar as telas.

## Mudar este pacote

A técnica de comparação (distância YIQ combinada com filtro de borda misturada) foi popularizada pelo pixelmatch, sob licença ISC. Este pacote é uma implementação própria e nenhum código foi copiado do pixelmatch.

Se um pull request alterar alguma regra de comparação (a barra, o teste de borda, o que uma máscara pode cobrir ou o denominador da similaridade), registre isso no pull request porque a mudança altera todos os scores passados e futuros.

## Diff visual entre versões na CI (`paprika diff`)

Para comparar duas versões de um documento Paprika na CI sem abrir navegador, use `paprika diff`:

```bash
# Comparar dois arquivos .paprika.json
paprika diff base.paprika.json head.paprika.json --out visual-diff/ --min-similarity 0.99

# Comparar uma prancha versionada contra a branch base no Git e gerar resumo no GitHub Actions
paprika diff --git origin/main design/landing.paprika.json \
  --mode light,dark \
  --out visual-diff/ \
  --markdown "$GITHUB_STEP_SUMMARY"

# Comparar duas revisões direto do histórico no SQLite
paprika diff --db paprika.db --from -1 --to current --json
```

O `paprika diff` renderiza cada quadro/página nas duas versões com o `paprika-render` (com fallback automático para o rasterizador SVG em Go puro quando o sidecar não estiver presente, configurável via `--renderer auto|sidecar|pure-go`), compara com o `visualdiff`, grava `report.json`, `summary.md` e os PNGs de base/head/diff em `--out`, e encerra com código `0` (aprovado), `1` (regressão visual) ou `2` (erro de uso). Use `--fail-on-added-removed` para também reprovar quando quadros forem adicionados ou removidos.
