[🇺🇸 English](../en-US/connect-agent.md) | 🇧🇷 Português

# Conectar o seu agente

O Paprika dá ao seu agente 87 ferramentas pelo [MCP](https://modelcontextprotocol.io), o protocolo que a maioria dos agentes de IA usa para conversar com outros programas. Depois de conectado, o agente desenha e conversa no mesmo canvas aberto por você.

Suba o Paprika antes: [Instalar o Paprika](instalar.md) (app desktop ou Docker).

## Jeito mais rápido: Conectar agente no app

Clique em **Conectar agente** no menu lateral da visão geral, no cabeçalho do editor (quando não houver agente ativo), no rodapé do popover de agentes ativos ou pelo menu nativo do app desktop (**Conectar agente (MCP)…**).

O painel preenche a URL `/mcp` ativa automaticamente (incluindo aviso de porta alternativa se outro serviço já estiver usando a `:4777`) e gera configurações prontas para copiar em:

- **Claude Code**
- **Cursor**
- **Codex**
- **VS Code**
- Clientes MCP **HTTP** e **stdio** genéricos

Toda instância exige um token por agente (`ppk_…`). O trecho já inclui o cabeçalho `Authorization: Bearer <PAPRIKA_AGENT_TOKEN>` e um atalho direto para **Configurações › Agentes** para criar um token com escopo (`admin`, `editor`, `commenter` ou `viewer`).

## Claude Code (CLI)

Crie um token em **Configurações › Agentes** e passe-o ao adicionar o servidor:

```bash
claude mcp add --transport http --header "Authorization: Bearer <PAPRIKA_AGENT_TOKEN>" paprika http://localhost:4777/mcp
```

Abra uma sessão nova se as ferramentas não aparecerem na hora.

## Outros agentes

Adicione um servidor MCP do tipo "HTTP" (às vezes chamado de "streamable HTTP") no endereço `http://localhost:4777/mcp`. Para agentes que só suportam stdio, veja [Ferramentas MCP e formato](mcp.md#conectar-um-agente).

## Peça um primeiro design

Tente algo como *"Use o Paprika para desenhar uma tela de cadastro para um app de cafeteria."* Enquanto ele trabalha, o cursor do agente aparece se mexendo no canvas com o nome dele. Você pode ajustar qualquer coisa manualmente, deixar comentários (`I`) ou conversar no chat (`Shift+C`), e o desfazer funciona por autor.

## Ou deixe o agente configurar tudo

Cole este prompt em um agente que consiga rodar comandos no terminal, como o Claude Code. Ele sobe a imagem Docker publicada do Paprika, se conecta e desenha um frame de boas-vindas.

```text
Por favor, configure o Paprika para mim, uma ferramenta de design local para
agentes de IA (https://github.com/paprikaoss/paprika).

1. Confira se o Docker está instalado e rodando. Se não estiver, pare e me diga
   como instalar (ou me aponte para https://paprikaspice.org/pt-BR/downloads/
   para o app desktop); não instale nada sem me perguntar antes.
2. Suba o Paprika usando a imagem publicada:
   docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:latest
3. Espere até http://localhost:4777/api/health responder, rode
   `docker exec paprika paprika setup-link` (se for a primeira configuração) e
   me peça para abrir o link no navegador, criar a senha e gerar um token de
   agente (`ppk_…`) em Configurações › Agentes.
4. Assim que eu te passar o token, adicione o Paprika a você mesmo como
   servidor MCP por HTTP em http://localhost:4777/mcp. No Claude Code:
   claude mcp add --transport http --header "Authorization: Bearer <PAPRIKA_AGENT_TOKEN>" paprika http://localhost:4777/mcp
   Se precisar reiniciar ou abrir uma sessão nova para ver as ferramentas,
   me avise.
5. Quando as ferramentas aparecerem, chame `get_design_guide` com
   `language: "pt-BR"` e desenhe um pequeno frame de boas-vindas no canvas
   para eu ver funcionando.

Se algo falhar, me mostre o erro e o que você sugere. Mantenha a porta 4777 no
host: o servidor só aceita essa porta.
```

## Próximos passos

- [Ferramentas MCP e formato](mcp.md): todas as 87 ferramentas que o agente ganha e o formato do documento.
- [Usando o canvas](canvas.md): como deixar comentários, conversar com agentes, testar protótipos e usar atalhos.
