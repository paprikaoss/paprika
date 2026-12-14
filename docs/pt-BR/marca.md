# Marca do Paprika · Trio Pixel

[English](../en-US/brand/README.md)

A identidade Trio Pixel foi escolhida em 2026-11-25 entre seis direções de conceito (os boards ficam em [`docs/en-US/assets/boards/brand-trio-pixel`](../en-US/assets/boards/brand-trio-pixel)). Ela mistura Trio (os pimentões vermelho, amarelo e verde) com Pixel (o pimentão como o canvas o vê: uma grade, já selecionada).

| Claro | Escuro |
|---|---|
| ![Board claro](../en-US/assets/boards/brand-trio-pixel/01-light.png) | ![Board escuro](../en-US/assets/boards/brand-trio-pixel/02-dark.png) |

## Símbolo

Uma grade 5×6 de células arredondadas forma o pimentão: coluna amarela à esquerda, vermelha no meio e verde à direita, com uma célula de brilho, cabo verde-escuro e três lobos na base (um de cada cor). A partir de 32 px, uma moldura de seleção ciano com quatro alças envolve o símbolo. Abaixo de 32 px, use `favicon.svg`, que remove a moldura.

## Letreiro

O letreiro desenha `paprika` em minúsculas geométricas monolineares como paths, sem depender de fonte. Ele usa pontas redondas, altura-x de 100 e traço de 24. O pingo do i é um quadrado amarelo arredondado (raio de um terço do lado), no mesmo formato de uma alça de seleção e afastado da haste.

## Lockup

Símbolo e letreiro ficam lado a lado na altura do símbolo, com a altura-x do letreiro centralizada verticalmente. Uma célula da grade (13 das 100 unidades do símbolo) separa a caixa do símbolo do letreiro, para que as alças de seleção não encostem no `p`.

## Frase de marca

Use "Throw in a little spice" em inglês e "Jogue um pouco de tempero" em português, em caixa de frase e sem ponto final.

- Use a versão em inglês na comunicação principal: site, README, capa e redes sociais.
- Em material escrito totalmente em português, use a versão em português no lugar da inglesa.
- Mostre as duas juntas só em material de referência, como a capa do guia.
- Nunca reescreva nem traduza a frase livremente.
- Ao lado do lockup, posicione a frase abaixo do letreiro, alinhada ao início dele e fora da área de respiro.

## Paleta

| Papel | Claro | Escuro |
|---|---|---|
| vermelho | `#E23B2E` | `#EE4A35` |
| amarelo | `#F4B41A` | `#FFC233` |
| verde | `#2E8B4A` | `#3FA75B` |
| cabo | `#1F5E33` | `#4F9A5A` |
| seleção | `#1FA3B5` | `#4CC7D8` |
| fundo | `#FBF4E6` | `#141827` |
| ladrilho | `#FFFFFF` | `#1E2336` |
| tinta | `#2A1A14` | `#EEF0F7` |

O ciano de seleção e o fundo do tema escuro são os tokens atuais do app ("Estúdio noturno"), então o tema da interface continua igual. Levar a paleta clara para o app fica para o redesenho da interface.

## Arquivos

| Arquivo | Uso |
|---|---|
| `icon.svg` / `icon-light.svg` | Ícone do app, README, de 32 px para cima |
| `favicon.svg` | Favicon e o logo de 22 px no cabeçalho (app e site) |
| `wordmark.svg` / `wordmark-light.svg` | Só o letreiro |
| `lockup.svg` / `lockup-light.svg` | Símbolo + letreiro |

### Como gerar os arquivos

Todos os SVGs vêm de uma única geometria definida em [`scripts/brand/trio-pixel.mjs`](../../scripts/brand/trio-pixel.mjs). Para regerar os arquivos, rode:

```bash
node scripts/brand/trio-pixel-svg.mjs
```

Esse script também copia `favicon.svg` para `apps/web/public/icon.svg`.

[`scripts/brand/draw-concepts.mjs`](../../scripts/brand/draw-concepts.mjs) desenha os boards no Paprika. Os arquivos `proposta-*.png` são as propostas anteriores.

## Movimento

Os tokens de movimento (`--motion-*`), o inventário de transições, as micro-interações no canvas e a política de `prefers-reduced-motion` ficam em [Movimento e micro-interações](movimento.md).
