# Paprika: receitas de estilos visuais (pt-BR)

Regras gerais:
- Desenhe o fundo primeiro (Glassmorphism, Neumorphism, Claymorphism e Aurora dependem do que está atrás do cartão).
- Listas de sombras pintam da primeira (topo) para a última (até 8 entradas; `inner: true` desenha sombra interna).
- Bordas decorativas de 1px em cartões não interativos usam `lintIgnore: ["non-text-contrast"]`; nunca ignore em botões ou inputs.
- Formas que vazam intencionalmente de um quadro `clip: true` usam `lintIgnore: ["overflow"]`.
- Estilos disponíveis: Flat, Minimalismo, Modo escuro (`set_tokens {mode: "dark"}`), Neubrutalismo, Glassmorphism (`backdropFilter`), Neumorphism (par de sombras clara/escura), Claymorphism (três sombras + pastéis), Material (elevações em tokens), Aurora (elipses com `filter.blur`), Bento grid (`layout.mode: "grid"`) e Skeuomorphism/Spatial UI.
