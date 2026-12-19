# language: pt
@cli @seguranca
Funcionalidade: Segurança da CLI — backup cifrado, restore e recusas

  Como operador de uma instância Paprika
  Quero que backup e restore se comportem de forma previsível e recusem estados inválidos
  Para confiar na proteção em repouso dos dados

  # Backup: paprika-backup/1 cifrado com age, VACUUM INTO, chave em <db>.backup-key (0600),
  # retenção --keep-daily 7 / --keep-weekly 4, destino pasta ou s3://.
  # Restore: recusa se banco/chaveiro/pasta do time já existirem; confere manifesto e
  # integrity_check antes de colocar os arquivos no lugar.
  # Referência: server/cmd/paprika/backup.go, restore.go (testes Go em *_test.go).

  Contexto:
    Dado que o banco de testes existe com o documento "Demo Paprika" importado
    E já existe um backup do banco na pasta de destino

  @smoke
  Cenário: Backup cria artefato cifrado e chave de backup 0600
    Então um artefato ".paprika-backup" foi criado na pasta de destino
    E a chave de backup existe com permissão 0600

  @smoke
  Cenário: Restore reconstrói o documento num banco novo
    Quando restauro o backup em um banco novo
    Então o banco restaurado lista o documento "Demo Paprika"

  @smoke
  Cenário: Restore recusa um banco de destino que já existe
    Dado que o banco de destino já existe
    Quando restauro o backup no banco existente
    Então o restore falha

  @smoke
  Cenário: Restore com chave inválida falha
    Quando restauro o backup com uma chave inválida
    Então o restore falha