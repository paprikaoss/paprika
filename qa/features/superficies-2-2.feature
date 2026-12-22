# language: pt
Funcionalidade: Superfícies das releases 2.1 e 2.2 com cobertura dedicada
  Como responsável por qualidade
  Quero cobrir as superfícies lançadas em v2.1 e v2.2 de ponta a ponta
  Para garantir que regressões visuais, de modelo e de colaboração sejam detectadas

  # Referências de contrato e código (v2.1.0 e v2.2.0):
  # - PAP-A-102: blendMode e múltiplos fills por nó (packages/core/src/style.ts)
  # - PAP-A-103: fills de imagem, padrão tile e ruído procedural
  # - PAP-A-104: transformações 3D (rotateX, rotateY, translateZ, backfaceVisible) e perspective
  # - Tipografia avançada: fontAxes, fontFeatures, fontStyle italic e lineHeight "auto"
  # - PAP-A-116: pixel art v2.2 (transform_pixels, sprite como componente, grupos e .ase round-trip)
  # - PAP-A-076: cabeçalho superior do overview (marca, versão, status MCP)
  # - PAP-A-044: pins relacionados e snapshots automáticos de região
  # - PAP-A-069 / RF-01: conversão forma para frame (convert_to_frame) com undo exato

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"

  @v22 @mcp
  Cenário: Múltiplos fills e blendMode persistem, renderizam no canvas e saem no export_code
    Dado que o canvas está aberto na página inicial
    Quando o agente cria um card "Cartão Blend" com múltiplos fills e blendMode "multiply"
    Então o nó "Cartão Blend" persiste os múltiplos fills e blendMode "multiply" no documento
    E o canvas renderiza o nó "Cartão Blend" com mixBlendMode "multiply" e camadas de fill
    Quando o agente exporta o nó "Cartão Blend" em HTML e Tailwind
    Então as exportações preservam o blendMode e as camadas de fill do nó

  @v22 @mcp
  Cenário: Fills de imagem em padrão tile e ruído procedural renderizam sem erros
    Dado que o canvas está aberto na página inicial
    Quando o agente registra uma textura e cria um card "Cartão Textura" com fill de imagem tile e ruído procedural
    Então o nó "Cartão Textura" persiste os fills de imagem e ruído no documento
    E o canvas renderiza o nó "Cartão Textura" com repetição de padrão e sem erros de página

  @v22 @mcp
  Cenário: Transformações 3D e perspectiva de frame aplicam estilo no canvas e revertem no undo
    Dado que o canvas está aberto na página inicial
    Quando o agente cria um palco plano "Palco 3D" com o filho "Cartão 3D"
    E o agente aplica perspectiva 800 e rotação 3D no "Palco 3D" e no "Cartão 3D"
    Então o canvas aplica perspectiva 800px no "Palco 3D" e transformação 3D no "Cartão 3D"
    Quando o agente chama step_history com direction "undo"
    Então a perspectiva do "Palco 3D" e a transformação 3D do "Cartão 3D" são revertidas

  @v22 @mcp
  Cenário: Tipografia avançada configura eixos variáveis, OpenType e lineHeight auto
    Dado que o canvas está aberto na página inicial
    Quando o agente cria um texto "Título Variável" com eixos variáveis, recursos OpenType e lineHeight "auto"
    Então o nó "Título Variável" persiste fontAxes, fontFeatures, itálico e lineHeight "auto" no documento
    E o canvas renderiza o nó "Título Variável" com variação de fonte, recursos OpenType e line-height normal

  @v22 @mcp
  Cenário: Pixel art v2.2 transforma pixels, vira componente instanciado e entra em grupo
    Dado que o canvas está aberto na página inicial
    Quando o agente cria um sprite v2.2 "Emblema" e aplica transform_pixels outline e shift
    Então os pixels transformados do sprite "Emblema" refletem o contorno deslocado
    Quando o agente transforma o sprite "Emblema" em componente, instancia e agrupa com outro sprite
    Então a instância do sprite "Emblema" acompanha novas pinturas no mestre e permanece no grupo

  @v22 @mcp
  Cenário: Pixel art v2.2 exporta e reimporta arquivo Aseprite com fidelidade
    Dado que o canvas está aberto na página inicial
    Quando o agente cria um sprite "Cavaleiro" com camadas, grupo e slice e faz round-trip em Aseprite
    Então o sprite reimportado aparece no canvas preservando camadas, blendMode, grupos e slices

  @v22
  Cenário: Cabeçalho superior do overview exibe marca, versão e status do MCP
    Dado que estou na tela de overview
    Então o cabeçalho do overview exibe a marca "Paprika", a versão e o status do MCP
    E o rodapé da barra lateral não duplica versão, idioma nem tema
    Quando eu abro os diálogos de status MCP e de versão pelo cabeçalho do overview
    Então os diálogos "Conectar seu agente" e "Sobre o Paprika" abrem corretamente

  @v22 @mcp
  Cenário: Pins relacionados capturam snapshot de região e chegam ao agente com contexto
    Dado que o canvas está aberto na página inicial
    Quando um frame "Cartão Pin" é criado e dois pins relacionados são registrados nele
    Então o snapshot PNG da região do primeiro pin está acessível pela API
    Quando o agente consulta list_pins com imagens e assume o pin relacionado
    Então o agente recebe o snapshot embutido e a referência ao pin original

  @v22 @mcp
  Cenário: Conversão de forma para frame preserva o contorno e reverte exatamente no undo
    Dado que o canvas está aberto na página inicial
    Quando o agente cria uma elipse "Selo Oval" e a converte em frame via convert_to_frame
    Então o nó "Selo Oval" passa a ser um frame com contorno "ellipse" no documento e no canvas
    Quando o agente chama step_history com direction "undo"
    Então o nó "Selo Oval" volta a ser uma elipse no documento e no canvas
