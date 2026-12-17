package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"filippo.io/age"
	"github.com/spf13/cobra"

	"github.com/paprikaoss/paprika/server/internal/backup"
	"github.com/paprikaoss/paprika/server/internal/keystore"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/sqlitedriver"
)

type backupOptions struct {
	DB         string
	To         string
	TeamDir    string
	Key        string
	KeepDaily  int
	KeepWeekly int
}

type restoreOptions struct {
	DB      string
	TeamDir string
	Key     string
	File    string
}

type exportKeyOptions struct {
	DB  string
	Key string
}

func defaultBackupDir() string {
	if v := strings.TrimSpace(os.Getenv("PAPRIKA_BACKUP_TO")); v != "" {
		return v
	}
	return strings.TrimSpace(os.Getenv("PAPRIKA_BACKUP_DIR"))
}

func addKeyFlag(cmd *cobra.Command, key *string) {
	cmd.Flags().StringVar(key, "key", "", "Arquivo da chave de backup (age); sem ele, <db>.backup-key")
}

func addTeamDirFlag(cmd *cobra.Command, dir *string) {
	cmd.Flags().StringVar(dir, "team-dir", "", "Pasta do time; sem ela, <db>.team/")
}

func newBackupCmd(h handlers) *cobra.Command {
	var o backupOptions
	cmd := &cobra.Command{
		Use:   "backup",
		Short: "Faz um backup criptografado do banco e do time",
		Long: "Faz um backup criptografado (" + backup.Format + ") numa pasta: cópia consistente do banco (VACUUM INTO),\n" +
			"o chaveiro do login e a pasta do time, cifrados com age para a chave pública de backup.\n" +
			"Roda com o servidor ligado. Na primeira vez cria a chave em <db>.backup-key (0600): guarde uma\n" +
			"cópia fora deste computador, sem ela o backup não abre. Depois aplica a retenção na pasta.",
		Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			if o.To == "" {
				return usageError{message: "uso: paprika backup --to PASTA|s3://bucket/pasta (ou $PAPRIKA_BACKUP_TO)"}
			}
			if o.KeepDaily < 0 || o.KeepWeekly < 0 {
				return usageError{message: "--keep-daily e --keep-weekly não podem ser negativos"}
			}
			return h.backup(o)
		},
	}
	addDBFlag(cmd, &o.DB)
	cmd.Flags().StringVar(&o.To, "to", defaultBackupDir(), "Destino: uma pasta ou s3://bucket/pasta (S3 compatível); o padrão vem de $PAPRIKA_BACKUP_TO ($PAPRIKA_BACKUP_DIR)")
	addTeamDirFlag(cmd, &o.TeamDir)
	addKeyFlag(cmd, &o.Key)
	cmd.Flags().IntVar(&o.KeepDaily, "keep-daily", backup.DefaultRetention.Daily, "Quantos dias guardar (o backup mais recente de cada dia)")
	cmd.Flags().IntVar(&o.KeepWeekly, "keep-weekly", backup.DefaultRetention.Weekly, "Quantas semanas guardar (o backup mais recente de cada semana)")
	cmd.AddCommand(newExportKeyCmd(h))
	return cmd
}

func newExportKeyCmd(h handlers) *cobra.Command {
	var o exportKeyOptions
	cmd := &cobra.Command{
		Use:   "export-key",
		Short: "Imprime a chave de backup (age) para guardar fora do computador",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			return h.exportKey(o)
		},
	}
	addDBFlag(cmd, &o.DB)
	addKeyFlag(cmd, &o.Key)
	return cmd
}

func newRestoreCmd(h handlers) *cobra.Command {
	var o restoreOptions
	cmd := &cobra.Command{
		Use:   "restore ARQUIVO" + backup.Ext,
		Short: "Restaura um backup num banco novo",
		Long: "Restaura um backup (" + backup.Format + ") no caminho de --db. Recusa se o banco, o chaveiro ou a pasta do\n" +
			"time já existirem: mova-os antes. Confere o manifesto e o integrity_check do banco antes de\n" +
			"colocar os arquivos no lugar. Precisa da chave de backup (--key ARQUIVO, --key - para ler do stdin,\n" +
			"ou <db>.backup-key).",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) != 1 {
				return errors.New("uso: paprika restore ARQUIVO" + backup.Ext + " [--db paprika.db] [--key ARQUIVO]")
			}
			return nil
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			o.File = args[0]
			return h.restore(o)
		},
	}
	addDBFlag(cmd, &o.DB)
	cmd.Flags().Lookup("db").Usage = "Onde o banco restaurado fica (não pode existir); o padrão vem de $PAPRIKA_DB"
	addTeamDirFlag(cmd, &o.TeamDir)
	addKeyFlag(cmd, &o.Key)
	return cmd
}

func backupPaths(db, key, teamDir string) (string, string, string) {
	dbPath, _ := filepath.Abs(db)
	if key == "" {
		key = backup.KeyPath(dbPath)
	}
	if teamDir == "" {
		teamDir = backup.TeamDir(dbPath)
	}
	return dbPath, key, teamDir
}

func backupRecipient(dbPath, keyPath string) (*age.HybridRecipient, error) {
	if !keystore.Exists(dbPath + ".keys") {
		id, created, err := backup.LoadOrCreateIdentity(keyPath)
		if err != nil {
			return nil, fmt.Errorf("chave de backup %s: %w", keyPath, err)
		}
		if created {
			logf(fmt.Sprintf("chave de backup criada em %s: guarde uma cópia fora deste computador (paprika backup export-key), sem ela o backup não abre", keyPath))
		}
		return id.Recipient(), nil
	}
	pub := backup.PubPath(dbPath)
	r, err := backup.LoadRecipient(pub)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("%w: este banco tem login e a chave de backup ainda não está no chaveiro; destrave o Paprika uma vez (paprika serve --login)", backup.ErrNotReady)
	}
	if err != nil {
		return nil, fmt.Errorf("chave pública de backup %s: %w", pub, err)
	}
	return r, nil
}

func runBackup(o backupOptions, stdin io.Reader, stderr io.Writer) error {
	dbPath, keyPath, teamDir := backupPaths(o.DB, o.Key, o.TeamDir)
	if _, err := os.Stat(dbPath); err != nil {
		return fmt.Errorf("banco %s: %w", dbPath, err)
	}
	recipient, err := backupRecipient(dbPath, keyPath)
	if err != nil {
		return err
	}
	dest, err := backup.ParseDestination(o.To, backup.S3ConfigFromEnv())
	if err != nil {
		return err
	}
	key, err := databaseKey(dbPath, stdin, stderr)
	if err != nil {
		return err
	}
	src := backup.Source{DB: dbPath, Key: key, Keys: dbPath + ".keys", Publisher: dbPath + libpkg.KeySuffix, TeamDir: teamDir, Version: server.Version}
	sent, err := backup.Send(context.Background(), src, recipient, dest, backup.Retention{Daily: o.KeepDaily, Weekly: o.KeepWeekly}, time.Now())
	if sent.Location != "" {
		logf(fmt.Sprintf("backup: %s (%s, %d arquivos)", sent.Location, humanSize(sent.Size), len(sent.Manifest.Files)))
	}
	for _, a := range sent.Removed {
		logf("retenção: apagado " + path.Base(filepath.ToSlash(a.Path)))
	}
	if err != nil {
		return err
	}
	fmt.Println(sent.Location)
	return nil
}

func unlockSealed(sealed *keystore.Sealed, secret string) (*keystore.Keystore, bool, error) {
	if len(keystore.NormalizeCode(secret)) == 20 {
		if ks, _, err := sealed.UnlockCode(secret); err == nil {
			return ks, true, nil
		}
	}
	ks, err := sealed.UnlockPassword(secret)
	return ks, false, err
}

func openSealed(sealed *keystore.Sealed, stdin io.Reader, stderr io.Writer) (*keystore.Keystore, bool, error) {
	var br *bufio.Reader
	secret, err := readPromptLine(stdin, &br, stderr, "Senha ou código de recuperação: ", true)
	if err != nil {
		return nil, false, err
	}
	if secret == "" {
		return nil, false, errors.New("nenhuma senha ou código de recuperação no stdin")
	}
	ks, byCode, err := unlockSealed(sealed, secret)
	if err != nil {
		return nil, false, fmt.Errorf("a senha ou o código não abre este chaveiro: %w", err)
	}
	if !byCode {
		if err := verifyLocalTOTP(ks, stdin, &br, stderr); err != nil {
			ks.Wipe()
			return nil, false, err
		}
	}
	return ks, byCode, nil
}

type vaultKeys struct {
	id     *age.HybridIdentity
	db     []byte
	byCode bool
}

func vaultIdentity(sealed *keystore.Sealed, stdin io.Reader, stderr io.Writer) (vaultKeys, error) {
	ks, byCode, err := openSealed(sealed, stdin, stderr)
	if err != nil {
		return vaultKeys{}, err
	}
	defer ks.Wipe()
	raw := ks.Key(backup.VaultKey)
	if len(raw) == 0 {
		return vaultKeys{}, errors.New("o chaveiro não tem chave de backup: destrave o Paprika uma vez (paprika serve --login) para criá-la")
	}
	defer clear(raw)
	id, err := backup.ParseIdentity(raw)
	if err != nil {
		return vaultKeys{}, err
	}
	return vaultKeys{id: id, db: ks.Key(server.DBKey), byCode: byCode}, nil
}

func databaseKey(dbPath string, stdin io.Reader, stderr io.Writer) ([]byte, error) {
	enc, err := sqlitedriver.Encrypted(dbPath)
	if err != nil || !enc {
		return nil, err
	}
	keys, err := openVaultKeys(dbPath, []string{server.DBKey}, fmt.Sprintf("o banco %s é cifrado", dbPath), stdin, stderr)
	if err != nil {
		return nil, fmt.Errorf("o banco %s é cifrado e o chaveiro não abriu: %w", dbPath, err)
	}
	key := keys[server.DBKey]
	if len(key) == 0 {
		return nil, fmt.Errorf("o chaveiro %s.keys não tem a chave do banco", dbPath)
	}
	return key, nil
}

func runExportKey(o exportKeyOptions, stdin io.Reader, out, stderr io.Writer) error {
	dbPath, keyPath, _ := backupPaths(o.DB, o.Key, "")
	var id *age.HybridIdentity
	if o.Key == "" && keystore.Exists(dbPath+".keys") {
		keys, err := openVaultKeys(dbPath, []string{backup.VaultKey}, "", stdin, stderr)
		if err != nil {
			return err
		}
		defer clearKeyMap(keys)
		raw := keys[backup.VaultKey]
		if len(raw) == 0 {
			return errors.New("o chaveiro não tem chave de backup: destrave o Paprika uma vez (paprika serve --login) para criá-la")
		}
		id, err = backup.ParseIdentity(raw)
		if err != nil {
			return err
		}
	} else {
		var err error
		if id, err = backup.LoadIdentity(keyPath); err != nil {
			return fmt.Errorf("chave de backup %s: %w", keyPath, err)
		}
	}
	_, err := fmt.Fprintf(out, "# public key: %s\n%s\n", id.Recipient(), id)
	return err
}

func restoreIdentity(o restoreOptions, keyPath string, h backup.Header, stdin io.Reader, stderr io.Writer) (vaultKeys, error) {
	switch {
	case o.Key == "-":
		raw, err := io.ReadAll(io.LimitReader(stdin, 64*1024))
		if err != nil {
			return vaultKeys{}, err
		}
		id, err := backup.ParseIdentity(raw)
		return vaultKeys{id: id}, err
	case o.Key != "" || len(h.Keystore) == 0:
		id, err := backup.LoadIdentity(keyPath)
		if err != nil {
			return vaultKeys{}, fmt.Errorf("chave de backup %s: %w (passe --key com a cópia que você guardou)", keyPath, err)
		}
		return vaultKeys{id: id}, nil
	}
	sealed, err := keystore.Parse(h.Keystore)
	if err != nil {
		return vaultKeys{}, fmt.Errorf("chaveiro no cabeçalho do backup: %w", err)
	}
	return vaultIdentity(sealed, stdin, stderr)
}

func runRestore(o restoreOptions, stdin io.Reader, stderr io.Writer) error {
	dbPath, keyPath, teamDir := backupPaths(o.DB, o.Key, o.TeamDir)
	h, err := backup.Inspect(o.File)
	if err != nil {
		return err
	}
	keys, err := restoreIdentity(o, keyPath, h, stdin, stderr)
	if err != nil {
		return err
	}
	byCode := keys.byCode
	m, err := backup.Restore(o.File, keys.id, backup.Target{DB: dbPath, Key: keys.db, Keys: dbPath + ".keys", Publisher: dbPath + libpkg.KeySuffix, TeamDir: teamDir})
	if err != nil {
		return err
	}
	logf(fmt.Sprintf("restaurado em %s: backup de %s (paprika %s, %d arquivos)", dbPath, m.CreatedAt.Local().Format("2006-01-02 15:04"), m.Version, len(m.Files)))
	if byCode {
		logf("aberto com um código de recuperação: destrave o Paprika com esse mesmo código e escolha uma senha nova; o código deixa de valer")
	}
	return nil
}

func ensureBackupKey(v backup.KeyVault, dbPath string) {
	res, err := backup.EnsureVaultIdentity(v, backup.KeyPath(dbPath), backup.PubPath(dbPath))
	switch {
	case err != nil:
		logf("backup: não deu para guardar a chave de backup no chaveiro: " + err.Error())
	case res.Imported:
		logf(fmt.Sprintf("backup: a chave de %s foi para o chaveiro; os próximos backups abrem com a senha ou um código de recuperação. Os antigos ainda precisam desse arquivo: apague-o só se não precisar mais deles", backup.KeyPath(dbPath)))
	case res.Created:
		logf("backup: chave de backup criada no chaveiro; um backup abre com a senha ou um código de recuperação")
	}
}

func humanSize(n int64) string {
	switch {
	case n >= 1<<30:
		return fmt.Sprintf("%.1f GiB", float64(n)/(1<<30))
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MiB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.1f KiB", float64(n)/(1<<10))
	}
	return fmt.Sprintf("%d B", n)
}
