# language: pt
Funcionalidade: Atualizador OTA do app desktop
  Como mantenedor do Paprika
  Quero verificar o fluxo de atualização over-the-air do app desktop
  Para que builds assinadas atualizem com segurança e builds não assinadas
  nunca simulem uma atualização

  # ── Cobertura já existente (não reimplementar aqui) ─────────────────────────
  # 1. Testes unitários Rust em apps/desktop/src-tauri/src/updater.rs:745-800:
  #    - monotonic_upgrade_never_downgrades  → downgrade é rejeitado (versão)
  #    - rollout_bucket_is_deterministic_and_bounded → bucketing de rollout
  #    - extracts_rollout_percent_safely     → parsing defensivo do percentual
  #    - capabilities_reflect_pubkey_and_bundle_type → capacidades dependem de
  #      pubkey + tipo de bundle (build sem pubkey não reporta capacidades)
  # 2. Teste de contrato Node em .github/scripts/test/updater-contract.test.mjs
  #    (roda na CI via `node --test .github/scripts/test/*.mjs`, job Plan):
  #    pubkey do tauri.conf.json, endpoints, installMode "passive", assinatura
  #    do manifest e latest.json em release-desktop.yml.
  #
  # O que FALTA (cenários abaixo, manuais): o fluxo real de atualização contra
  # um servidor de updates com minisign, incluindo progresso, persistência e
  # comportamento honesto em build sem pubkey. Exigem app desktop emparelhado
  # com um servidor de updates — fora do ambiente headless deste runner.

  @todo @updater
  Cenário: Build assinada baixa, verifica e instala a atualização
    # Manual: app desktop assinado (PAPRIKA_UPDATER_PUBKEY definida no build)
    # contra servidor de updates com release mais nova.
    # Evidência esperada: download com progresso visível, verificação minisign
    # antes da instalação, instalação passiva (installMode: "passive") e
    # reinício com a versão nova.
    Dado que o app desktop foi buildado com a pubkey de update configurada
    E que existe uma release mais nova assinada no servidor de updates
    Quando o app verifica atualizações
    Então o download mostra progresso
    E a atualização é instalada após a verificação minisign
    E o app reinicia na versão nova

  @todo @updater
  Cenário: Downgrade para versão anterior é rejeitado
    # Lógica de comparação coberta por monotonic_upgrade_never_downgrades
    # (updater.rs:749); falta o comportamento de ponta a ponta.
    Dado que o app está na versão N
    E que o servidor de updates oferece a versão N-1 assinada
    Quando o app verifica atualizações
    Então nenhuma atualização é oferecida

  @todo @updater
  Cenário: Assinatura inválida bloqueia a instalação
    Dado que o app verifica um update cuja assinatura minisign não confere
    Quando o download é concluído
    Então a atualização NÃO é instalada
    E o erro é reportado de forma legível ao usuário

  @todo @updater
  Cenário: Atualização pendente sobrevive ao reinício
    # pending-update.json persiste a atualização baixada entre sessões.
    Dado que uma atualização assinada foi baixada mas não instalada
    Quando o app é reiniciado
    Então a atualização pendente é retomada ou reinstalada

  @todo @updater
  Cenário: Build sem pubkey reporta atualização manualmente com honestidade
    # capabilities_reflect_pubkey_and_bundle_type cobre a capacidade em Rust;
    # falta o comportamento visível: badge "Manual" e nenhum download simulado.
    Dado que o app desktop roda sem pubkey de update (build de dev)
    Quando o app verifica atualizações
    Então o app informa que a atualização é manual
    E nenhum download é simulado