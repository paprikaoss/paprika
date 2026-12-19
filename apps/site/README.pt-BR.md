[🇺🇸 English](README.md) | 🇧🇷 Português

# Site (paprikaspice.org)

A landing page e a documentação, um projeto [Astro](https://astro.build) com saída estática ([ADR 0006](../../docs/pt-BR/adr/0006-site-astro.md)), publicado no GitHub Pages pelo [`.github/workflows/pages.yml`](../../.github/workflows/pages.yml) depois que as mudanças chegam na `main`. PRs que mexem em `apps/site`, `scripts/brand` ou `packages/core` geram o site na CI (**Site build**).

```bash
pnpm --filter @paprika/core build
pnpm --filter @paprika/site dev          # http://localhost:4321, com recarga automática
pnpm --filter @paprika/site site:build   # astro build + índice do Pagefind em apps/site/dist
pnpm --filter @paprika/site site:preview
```

| Caminho | Origem |
|---|---|
| `/` e `/pt-BR/` | `design/landing.paprika.json`, um documento do Paprika desenhado pelo MCP com `scripts/draw-landing.mjs`, renderizado por `src/lib/landing.ts` |
| `/downloads/` e `/pt-BR/downloads/` | cards de download direto por sistema operacional (`src/layouts/Downloads.astro`, dados de `src/lib/releases.ts` e do `package.json` raiz, desenhado antes por `scripts/draw-downloads.mjs`) |
| `/docs/` e `/docs/pt-BR/` | a home das docs em `src/components/DocPage.astro` |
| `/docs/*.html` e `/docs/pt-BR/*.html` | os Markdown listados em `src/docs.config.ts` (`docs/en-US`, `docs/pt-BR`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `server/README*.md`) |

## A landing page é um documento do Paprika

A página é desenhada no próprio Paprika: quatro frames raiz (desktop e mobile, em inglês e português). O `src/lib/landing.ts` renderiza esses frames com o `nodeStyle` do `@paprika/core`, o mesmo motor do canvas, do screenshot e do export, com estas mudanças só para a web:

- os frames desktop e mobile de uma língua viram uma página só: as duas árvores são percorridas lado a lado, um nó presente nas duas é escrito uma vez, com o estilo desktop numa classe e as diferenças do mobile numa media query `max-width: 760px`, e uma subárvore que difere é escrita para cada largura e escondida na outra (assim o texto aparece uma vez, com um único `h1`); os frames raiz esticam até a largura da janela;
- um nó chamado `link:<href>` vira um `<a href>`, `anchor:<id>` define o `id` dele, e `copy:<id>` vira um botão que copia um texto;
- uma imagem cujo `src` é um asset do documento (`$nome`) é servida como arquivo em `media/` (`src/pages/media/[file].ts`) e carrega sob demanda; uma imagem chamada `poster:<asset>` mostra esse asset no lugar para quem prefere menos movimento (usado nas demos animadas).

Para mudar a página, edite no canvas ou rode de novo o script de desenho, e gere outra vez:

```bash
pnpm --filter @paprika/core build && pnpm go:build
server/bin/paprika serve --db /tmp/landing.db --port 4790
# destrave em http://127.0.0.1:4790, crie um token editor em Configurações › Agentes e então importe e desenhe:
server/bin/paprika import apps/site/design/landing.paprika.json --db /tmp/landing.db --replace
PAPRIKA_MCP=http://127.0.0.1:4790/mcp PAPRIKA_AGENT_TOKEN="ppk_..." pnpm --filter @paprika/site site:draw
# ao terminar, de volta ao arquivo versionado
server/bin/paprika export --db /tmp/landing.db -o apps/site/design/landing.paprika.json
```

`PAPRIKA_WORKSPACE` e `PAPRIKA_PAGE` desenham em outro workspace e página sem trocar o ativo. O script de desenho também grava as imagens de compartilhamento (`public/og/en.png` e `public/og/pt-BR.png`, 1200 × 630, dos frames `og-<língua>`).

A captura do herói e os quatro loops de demo (WebP animado, cada um com uma imagem parada) são gravados no app de verdade pelo `scripts/record-landing-media.mjs`: ele sobe um servidor descartável, desenha os mocks pelo MCP como um agente faria e conduz o canvas no Playwright. Rode de novo quando o visual do app mudar e depois desenhe com `PAPRIKA_MEDIA_DIR`, para os arquivos novos substituírem os assets do documento (sem ele, os assets que já estão no documento ficam):

```bash
pnpm build                                   # binário Go e o app web
PAPRIKA_MEDIA_DIR=/tmp/landing-media node apps/site/scripts/record-landing-media.mjs
PAPRIKA_MEDIA_DIR=/tmp/landing-media PAPRIKA_MCP=http://127.0.0.1:4790/mcp pnpm --filter @paprika/site site:draw
```

## Documentação

Cada página do `src/docs.config.ts` vira uma página HTML com a sidebar em grupos, sumário, links de anterior e próxima, troca de idioma e tema claro e escuro. Links entre esses arquivos apontam para as páginas geradas; links para qualquer outro arquivo do repositório abrem no GitHub; imagens são copiadas para `/assets/`. Para incluir uma página, escreva em `docs/en-US` e `docs/pt-BR` e adicione uma linha em `GROUPS` no `src/docs.config.ts`, na mesma posição nas duas línguas.

A busca é o [Pagefind](https://pagefind.app): o `site:build` indexa o `dist/` depois do `astro build`, um índice por língua. Ela precisa do site gerado, então não funciona no `dev` (use `site:build && site:preview`).

O layout das docs foi desenhado antes no Paprika pelo `scripts/draw-docs.mjs`; os frames estão em [`docs/en-US/assets/boards/site`](../../docs/en-US/assets/boards/site).

## Buscadores e IA

Cada página tem título, descrição, link canônico, par `hreflang` (mais `x-default`), tags Open Graph e Twitter (imagem de compartilhamento `public/og/<língua>.png`, 1200×630) e JSON-LD (`WebSite`, `Organization` e `SoftwareApplication` na landing page, `TechArticle` e `BreadcrumbList` nas páginas de docs), tudo vindo de `src/components/Head.astro` e `src/lib/seo.ts`. A descrição de uma página de docs é o primeiro parágrafo do Markdown dela. Páginas marcadas com `"index": false` em `src/docs.json` recebem `noindex` e ficam fora do sitemap.

Para agentes e crawlers de IA o build também gera `llms.txt` e `llms-full.txt` (inglês), `pt-BR/llms.txt` e `pt-BR/llms-full.txt`, e uma cópia em Markdown de cada página de docs ao lado do HTML (`docs/install.html` → `docs/install.md`), com links absolutos. O `robots.txt` libera todos os crawlers, inclusive os de IA, e deixa `/pagefind/` de fora. Inter e JetBrains Mono são servidas de `/fonts/` (vindas do `@fontsource`), então nenhuma requisição vai para o Google Fonts.

## Domínio próprio

O site fica em `paprikaspice.org`. Como o deploy é feito por workflow, o domínio é configurado em Settings → Pages do repositório (um arquivo `CNAME` é ignorado em deploys por workflow). Defina `PAPRIKA_SITE_URL` para gerar links canônicos com outro endereço; os links entre páginas são relativos, então o site funciona também num sub-caminho.
