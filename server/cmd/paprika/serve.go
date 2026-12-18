package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"filippo.io/age"
	"github.com/spf13/cobra"

	"github.com/paprikaoss/paprika/server/internal/backup"
	"github.com/paprikaoss/paprika/server/internal/explore"
	"github.com/paprikaoss/paprika/server/internal/federation/ap"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/keystore"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
	"github.com/paprikaoss/paprika/server/internal/render"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/sqlitedriver"
	"github.com/paprikaoss/paprika/server/internal/team"
)

type serveOptions struct {
	DB          string
	Doc         string
	Port        int
	Host        string
	Web         string
	Team        bool
	TeamDir     string
	TeamName    string
	TeamNoRelay bool
	TeamBind    string
	ExitOnStdin bool
	TokenStdin  bool
	Desktop     bool
	Insecure    bool
	Login       bool
	BackupTo    string
	BackupEvery time.Duration
	KeyFile     string
	Federation  string
}

type mcpOptions struct {
	DB       string
	Doc      string
	Port     int
	Host     string
	Web      string
	NoUI     bool
	Insecure bool
	URL      string
}

func newServeCmd(h handlers) *cobra.Command {
	var o serveOptions
	cmd := &cobra.Command{
		Use:   "serve",
		Short: "Sobe o canvas, a API HTTP, o MCP via HTTP e o sync ao vivo",
		Long: "Canvas em http://host:port, MCP Streamable HTTP em /mcp, sync ao vivo em /ws.\n" +
			"Com --team, sobe o sidecar paprika-sync e sincroniza com o time P2P (docs/en-US/team-sync.md).",
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := validPort(o.Port); err != nil {
				return err
			}
			if o.BackupEvery < 0 || (o.BackupEvery > 0 && o.BackupEvery < time.Minute) {
				return usageError{message: "--backup-every precisa ser 0 (desliga) ou pelo menos 1m"}
			}
			return h.serve(o)
		},
	}
	addDBFlag(cmd, &o.DB)
	addDocFlag(cmd, &o.Doc)
	addUIFlags(cmd, &o.Port, &o.Host, &o.Web)
	cmd.Flags().BoolVar(&o.Team, "team", false, "Entra no modo time: Iroh + CRDT via sidecar paprika-sync ($PAPRIKA_SYNC ou ao lado do binário)")
	cmd.Flags().StringVar(&o.TeamDir, "team-dir", "", "Pasta da chave, do arquivo de time e do log de operações; sem ela, <db>.team/")
	cmd.Flags().StringVar(&o.TeamName, "team-name", os.Getenv("USER"), "Seu nome para o time; o padrão vem de $USER")
	cmd.Flags().BoolVar(&o.TeamNoRelay, "team-no-relay", false, "Sem relays públicos nem busca de endereço (só rede local; testes)")
	cmd.Flags().StringVar(&o.TeamBind, "team-bind", "", "Endereço UDP do endpoint Iroh (ex.: 127.0.0.1:0)")
	cmd.Flags().BoolVar(&o.ExitOnStdin, "exit-on-stdin-close", false, "Encerra (com saída limpa) quando o stdin fecha: para quem sobe o servidor como processo filho (app desktop)")
	cmd.Flags().BoolVar(&o.TokenStdin, "token-stdin", false, "Lê a credencial de acesso da primeira linha do stdin (no lugar de $PAPRIKA_TOKEN): para o app desktop")
	cmd.Flags().BoolVar(&o.Desktop, "desktop-stdin", false, "Lê da segunda linha do stdin os dados do app desktop (janela, chaveiro e chave lembrada); exige --token-stdin e --login")
	_ = cmd.Flags().MarkHidden("desktop-stdin")
	addInsecureFlag(cmd, &o.Insecure)
	cmd.Flags().BoolVar(&o.Login, "login", os.Getenv("PAPRIKA_LOGIN") == "1", "Experimental: exige o perfil do dono com senha (chaveiro <db>.keys); a API fica travada (423) até destravar ($PAPRIKA_LOGIN=1)")
	cmd.Flags().StringVar(&o.BackupTo, "backup-to", defaultBackupDir(), "Backup automático para uma pasta ou s3://bucket/pasta; o padrão vem de $PAPRIKA_BACKUP_TO ($PAPRIKA_BACKUP_DIR)")
	cmd.Flags().DurationVar(&o.BackupEvery, "backup-every", 24*time.Hour, "Intervalo do backup automático (0 desliga)")
	cmd.Flags().StringVar(&o.Federation, "federation-listen", os.Getenv("PAPRIKA_FEDERATION_LISTEN"), "Liga o listener de federação ActivityPub neste endereço (ex.: 127.0.0.1:4778), com $PAPRIKA_FEDERATION_URL; só depois de paprika federation consent ($PAPRIKA_FEDERATION_LISTEN)")
	cmd.Flags().StringVar(&o.KeyFile, "key-file", os.Getenv("PAPRIKA_KEY_FILE"), "Sobe destravado com o arquivo de chave de paprika key-file (0600; só instância configurada, com --login); o navegador ainda pede a senha ($PAPRIKA_KEY_FILE)")
	return cmd
}

func newMCPCmd(h handlers) *cobra.Command {
	var o mcpOptions
	cmd := &cobra.Command{
		Use:   "mcp",
		Short: "Serve o MCP via stdio (para agentes que só falam stdio)",
		Long:  "MCP via stdio (para agentes que só falam stdio). Sobe o canvas na porta, se livre.",
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := validPort(o.Port); err != nil {
				return err
			}
			return h.mcp(o)
		},
	}
	addDBFlag(cmd, &o.DB)
	addDocFlag(cmd, &o.Doc)
	addUIFlags(cmd, &o.Port, &o.Host, &o.Web)
	cmd.Flags().BoolVar(&o.NoUI, "no-ui", false, "Não sobe o canvas HTTP")
	cmd.Flags().StringVar(&o.URL, "url", "", "Repassa o MCP ao servidor que já está rodando neste endereço (ex.: http://127.0.0.1:4777/mcp), com $PAPRIKA_AGENT_TOKEN; é o padrão quando o banco tem login (<db>.keys)")
	addInsecureFlag(cmd, &o.Insecure)
	return cmd
}

type serverRun struct {
	store       *server.Store
	shot        *server.Chrome
	teamSvc     *team.Service
	teamHTTP    server.TeamRoutes
	teamOpts    team.Options
	teamEnabled bool
	teamLazy    bool
	http        *server.RunningServer
	host        string
	port        int
	web         string
	token       string
	login       *server.LoginOptions
	backup      *backup.Schedule
	dbPath      string
	doc         string

	teamKeys *teamKeys
	vault    server.Vault

	keyMu sync.Mutex
	dbKey []byte

	federation     *ap.Listener
	federationStop context.CancelFunc
	exploreStop    func()

	// fed and explore back the MCP tools for libraries from outside (follow_library, install_library); read under keyMu.
	fed     *server.Federation
	explore *explore.Service
}

func (r *serverRun) key() []byte {
	r.keyMu.Lock()
	defer r.keyMu.Unlock()
	return r.dbKey
}

func (r *serverRun) startUI() error {
	var err error
	web := webRoot(r.web)
	opts := server.HTTPOptions{Host: r.host, Port: r.port, WebRoot: web, Log: logf, Shot: r.shot, Team: r.teamHTTP, AccessToken: r.token, Login: r.login}
	if r.backup != nil {
		opts.Backup = r.backup
	}
	srv, err := server.StartHTTP(r.store, opts)
	if err != nil {
		return err
	}
	r.keyMu.Lock()
	r.http = srv
	r.keyMu.Unlock()
	logf(accessLine(r.token, r.host, r.teamEnabled && !r.teamLazy))
	if r.login != nil {
		writeServeInfo(r.dbPath, r.http.Port)
		line := loginLine(r.login.KeysPath, r.login.VaultKey != nil)
		if r.login.Desktop != nil && r.login.Desktop.Key != nil && r.http.LoginState() == server.StateUnlocked {
			line = "login: ligado (experimental) · destravado pela chave lembrada no app desktop; o navegador ainda pede a senha · chaveiro " + r.login.KeysPath
		}
		logf(line)
		clear(r.login.VaultKey)
		r.login.VaultKey = nil
	}
	served := web
	if served == "" {
		served = "nenhum app construído"
	}
	logf(fmt.Sprintf("canvas: %s (%s)  ·  MCP HTTP: %s/mcp", r.http.URL, served, r.http.URL))
	return nil
}

const shutdownGrace = 5 * time.Second

func (r *serverRun) shutdown() {
	if r.exploreStop != nil {
		r.exploreStop()
	}
	if r.federationStop != nil {
		r.federationStop()
	}
	if r.federation != nil {
		ctx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
		_ = r.federation.Shutdown(ctx)
		cancel()
	}
	if r.http != nil {
		ctx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
		if err := r.http.Shutdown(ctx); err != nil {
			logf("encerramento: requisições ainda abertas após " + shutdownGrace.String() + "; fechadas à força")
		}
		cancel()
	}
	if r.login != nil {
		removeServeInfo(r.dbPath)
	}
	if r.teamSvc != nil {
		r.teamSvc.Close()
	}
	r.shot.Close()
	r.keyMu.Lock()
	store := r.store
	r.keyMu.Unlock()
	if store != nil {
		store.Close()
	}
}

func openRun(db, doc, host, web string, port int) (*serverRun, string, error) {
	r, dbPath := newRun(db, doc, host, web, port)
	if err := refuseEncrypted(dbPath); err != nil {
		return nil, dbPath, err
	}
	if _, err := r.openStore(nil); err != nil {
		return nil, dbPath, err
	}
	return r, dbPath, nil
}

func newRun(db, doc, host, web string, port int) (*serverRun, string) {
	dbPath, _ := filepath.Abs(db)
	shot := &server.Chrome{Fonts: server.NewWebFonts(filepath.Join(filepath.Dir(dbPath), "font-cache")), Shapes: fonts.FromEnv(filepath.Dir(dbPath)), Log: logf}
	if bin, err := render.FindBinary(); err == nil {
		shot.Render = render.New(bin)
		shot.Render.Stderr = os.Stderr
		shot.Render.FontData = shot.FontData
	}
	return &serverRun{shot: shot, host: host, port: port, web: web, dbPath: dbPath, doc: doc}, dbPath
}

func refuseEncrypted(dbPath string) error {
	enc, err := sqlitedriver.Encrypted(dbPath)
	if err != nil {
		return err
	}
	if enc {
		return fmt.Errorf("o banco %s é cifrado: suba com --login e destrave com a senha do dono", dbPath)
	}
	return nil
}

func (r *serverRun) openStore(key []byte) (*server.Store, error) {
	store, err := server.OpenStore(r.dbPath, server.OpenOptions{Key: key, DocID: r.doc, Log: logf})
	if err != nil {
		return nil, err
	}
	store.OnError(func(e error) { logf(e.Error()) })
	store.SetOutside(r.outside())
	mode := ""
	if key != nil {
		mode = " · cifrado"
	}
	logf(fmt.Sprintf("banco: %s%s · documento %q (%s)", r.dbPath, mode, store.Doc().Str("name"), store.DocID()))
	r.keyMu.Lock()
	r.store = store
	r.dbKey = key
	r.keyMu.Unlock()
	return store, nil
}

func encryptedMode(dbPath string, login bool) (bool, error) {
	enc, err := sqlitedriver.Encrypted(dbPath)
	if err != nil {
		return false, err
	}
	if !login {
		return false, refuseEncrypted(dbPath)
	}
	if enc {
		if !keystore.Exists(dbPath + ".keys") {
			return false, fmt.Errorf("o banco %s é cifrado e o chaveiro %s.keys não existe: sem ele não há como abrir; restaure um backup (paprika restore)", dbPath, dbPath)
		}
		return true, nil
	}
	_, err = os.Stat(dbPath)
	if errors.Is(err, os.ErrNotExist) {
		return true, nil
	}
	return false, err
}

func runServe(o serveOptions) error {
	var stdin io.Reader = os.Stdin
	token, err := envToken()
	if err != nil {
		return err
	}
	var (
		desk  *server.DesktopOptions
		shell *shellKeychain
	)
	if o.Desktop && (!o.TokenStdin || !o.Login || o.KeyFile != "") {
		return errors.New("--desktop-stdin precisa de --token-stdin e --login, e não combina com --key-file")
	}
	if o.TokenStdin {
		buffered := bufio.NewReader(os.Stdin)
		if token, err = readTokenLine(buffered); err != nil {
			return err
		}
		if o.Desktop {
			if desk, shell, err = readDesktopHello(buffered, os.Stdout); err != nil {
				return err
			}
		}
		stdin = buffered
	}
	if err := checkExposure(o.Host, token, o.Insecure); err != nil {
		return err
	}
	r, dbPath := newRun(o.DB, o.Doc, o.Host, o.Web, o.Port)
	encrypted, err := encryptedMode(dbPath, o.Login)
	if err != nil {
		return err
	}
	if !encrypted {
		if _, err := r.openStore(nil); err != nil {
			return err
		}
	}
	r.token = token
	vaultKey, err := serveVaultKey(o, dbPath)
	if err != nil {
		return err
	}
	if o.Login {
		r.login = &server.LoginOptions{KeysPath: dbPath + ".keys", OnUnlock: func(v server.Vault) { r.unlocked(v, dbPath) }, VaultKey: vaultKey, Desktop: desk}
	}
	if o.Team {
		if err := r.setupTeam(o, dbPath, encrypted, false); err != nil {
			return err
		}
	} else if _, err := team.FindBinary(); err == nil {
		lazy := !teamExists(teamDirFor(o, dbPath))
		if err := r.setupTeam(o, dbPath, encrypted, lazy); err != nil {
			logf("time: desativado (" + err.Error() + ")")
		}
	}
	if encrypted {
		r.login.Open = func(key []byte) (*server.Store, server.TeamRoutes, error) { return r.openEncrypted(o, dbPath, key) }
		logf(fmt.Sprintf("banco: %s · cifrado; abre quando o dono destravar", dbPath))
	} else if o.Login {
		r.login.Encrypt = func(ctx context.Context, key []byte) (*server.Store, server.TeamRoutes, string, error) {
			return r.encryptLive(ctx, o, dbPath, key)
		}
	}
	if err := r.scheduleBackup(o, dbPath, encrypted); err != nil {
		r.shutdown()
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if r.backup != nil {
		go r.backup.Run(ctx)
	}
	if o.ExitOnStdin {
		signal.Ignore(syscall.SIGPIPE)
		if shell != nil {
			go shell.replies(stdin, stop)
		} else {
			go stopOnEOF(stdin, stop)
		}
	} else if shell != nil {
		go shell.replies(stdin, func() {})
	}
	go server.WatchMemory(ctx, server.ApplyMemoryLimit(logf), logf)
	if err := r.startUI(); err != nil {
		return err
	}
	if o.Federation != "" {
		if err := r.startFederation(o.Federation, encrypted); err != nil {
			r.shutdown()
			return err
		}
	} else if err := r.startFollowWorker(); err != nil {
		r.shutdown()
		return err
	}
	r.startExplore()
	<-ctx.Done()
	stop()
	logf("encerrando…")
	r.shutdown()
	logf("encerrado")
	return nil
}

func teamExists(dir string) bool {
	st, err := os.Stat(filepath.Join(dir, "team.json"))
	return err == nil && !st.IsDir()
}

func teamDirFor(o serveOptions, dbPath string) string {
	if o.TeamDir != "" {
		return o.TeamDir
	}
	return strings.TrimSuffix(dbPath, filepath.Ext(dbPath)) + ".team"
}

func (r *serverRun) wireTeamOnDemand(svc *team.Service, dir string, loginMode bool) {
	svc.SetOnDemand(func(ctx context.Context) error {
		r.keyMu.Lock()
		keys := r.teamKeys
		v := r.vault
		r.keyMu.Unlock()
		if loginMode {
			if v == nil || keys == nil {
				return team.ErrNotStarted
			}
			if err := keys.beginErr(ctx, svc, v); err != nil {
				return err
			}
			r.keyMu.Lock()
			r.teamLazy = false
			r.keyMu.Unlock()
			return nil
		}
		if err := svc.Begin(ctx); err != nil {
			return err
		}
		r.keyMu.Lock()
		r.teamLazy = false
		r.keyMu.Unlock()
		logf(fmt.Sprintf("time: chave %s · dados em %s", svc.Sidecar().ID, dir))
		return nil
	})
}

func resolveTeamName(store *server.Store, cliName string, loginMode bool) string {
	if store != nil {
		if prof := store.ProfileName(); prof != "" {
			if loginMode || cliName == "" || cliName == os.Getenv("USER") {
				return prof
			}
		}
	}
	return cliName
}

func (r *serverRun) setupTeam(o serveOptions, dbPath string, encrypted, lazy bool) error {
	dir := teamDirFor(o, dbPath)
	topts := team.Options{DataDir: dir, Name: o.TeamName, NoRelay: o.TeamNoRelay, Bind: o.TeamBind, Stderr: os.Stderr}
	r.teamEnabled = true
	r.teamLazy = lazy
	if r.login == nil {
		topts.Name = resolveTeamName(r.store, o.TeamName, false)
		r.teamOpts = topts
		if lazy {
			svc := team.NewDeferred(r.store, topts, logf)
			r.wireTeamOnDemand(svc, dir, false)
			r.teamSvc, r.teamHTTP = svc, svc
			return nil
		}
		svc, err := team.New(context.Background(), r.store, topts, logf)
		if err != nil {
			r.store.Close()
			return fmt.Errorf("time: %w", err)
		}
		logf(fmt.Sprintf("time: chave %s · dados em %s", svc.Sidecar().ID, dir))
		r.teamSvc, r.teamHTTP = svc, svc
		return nil
	}
	keys := &teamKeys{dir: dir, log: logf, encrypt: encrypted}
	r.teamKeys = keys
	topts.Keys = keys.source()
	r.teamOpts = topts
	if !encrypted {
		svc := team.NewDeferred(r.store, topts, logf)
		if lazy {
			r.wireTeamOnDemand(svc, dir, true)
		}
		r.teamSvc = svc
		r.teamHTTP = svc
	}
	r.login.OnUnlock = func(v server.Vault) {
		r.unlocked(v, dbPath)
		r.keyMu.Lock()
		svc := r.teamSvc
		isLazy := r.teamLazy
		store := r.store
		fallback := r.teamOpts.Name
		r.keyMu.Unlock()
		if svc != nil {
			if name := resolveTeamName(store, fallback, true); name != "" {
				r.keyMu.Lock()
				r.teamOpts.Name = name
				r.keyMu.Unlock()
				svc.SetOptionName(name)
			}
			if !isLazy || teamExists(dir) {
				keys.begin(svc, v)
			}
		}
	}
	r.login.OnProfileChange = func(name string) {
		r.keyMu.Lock()
		r.teamOpts.Name = name
		svc := r.teamSvc
		r.keyMu.Unlock()
		if svc == nil {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := svc.SetName(ctx, name); err != nil {
			logf("time: não foi possível atualizar o nome no time: " + err.Error())
		}
	}
	if !lazy {
		logf("time: sobe quando o dono destravar (a chave do membro fica no chaveiro)")
	}
	return nil
}

func (r *serverRun) openEncrypted(o serveOptions, dbPath string, key []byte) (*server.Store, server.TeamRoutes, error) {
	store, err := r.openStore(key)
	if err != nil {
		return nil, nil, err
	}
	if !r.teamEnabled {
		return store, nil, nil
	}
	r.keyMu.Lock()
	r.teamOpts.Name = resolveTeamName(store, r.teamOpts.Name, true)
	opts := r.teamOpts
	svc := team.NewDeferred(store, opts, logf)
	if r.teamLazy {
		r.wireTeamOnDemand(svc, teamDirFor(o, dbPath), true)
	}
	r.teamSvc = svc
	r.teamHTTP = svc
	r.keyMu.Unlock()
	return store, svc, nil
}

func (r *serverRun) unlocked(v server.Vault, dbPath string) {
	r.keyMu.Lock()
	r.vault = v
	r.keyMu.Unlock()
	ensureBackupKey(v, dbPath)
	importPublisherKey(v, dbPath)
	if r.backup != nil {
		r.backup.Wake()
	}
}

func (r *serverRun) scheduleBackup(o serveOptions, dbPath string, encrypted bool) error {
	if o.BackupTo == "" || o.BackupEvery == 0 {
		return nil
	}
	dest, err := backup.ParseDestination(o.BackupTo, backup.S3ConfigFromEnv())
	if err != nil {
		return fmt.Errorf("backup: %w", err)
	}
	teamDir := o.TeamDir
	if teamDir == "" {
		teamDir = backup.TeamDir(dbPath)
	}
	r.backup = &backup.Schedule{
		Destination: dest,
		Every:       o.BackupEvery,
		Retention:   backup.DefaultRetention,
		Source:      backup.Source{DB: dbPath, Keys: dbPath + ".keys", Publisher: dbPath + libpkg.KeySuffix, TeamDir: teamDir, Version: server.Version},
		Key:         r.key,
		Recipient: func() (*age.HybridRecipient, error) {
			if o.Login && !keystore.Exists(dbPath+".keys") {
				return nil, fmt.Errorf("%w: o Paprika ainda não tem dono; o primeiro backup sai depois da primeira configuração", backup.ErrNotReady)
			}
			if encrypted && r.key() == nil {
				return nil, fmt.Errorf("%w: o banco é cifrado e abre quando o dono destravar", backup.ErrNotReady)
			}
			return backupRecipient(dbPath, backup.KeyPath(dbPath))
		},
		Log: logf,
	}
	logf(fmt.Sprintf("backup: automático para %s a cada %s", dest, o.BackupEvery))
	return nil
}

func stopOnEOF(r io.Reader, stop func()) {
	_, _ = io.Copy(io.Discard, r)
	stop()
}

func mcpProxyURL(o mcpOptions) (string, error) {
	if o.URL != "" {
		return o.URL, nil
	}
	dbPath, _ := filepath.Abs(o.DB)
	if _, err := os.Stat(dbPath + ".keys"); err != nil {
		return "", nil //nolint:nilerr // absence of .keys simply means login mode is off
	}
	return fmt.Sprintf("http://127.0.0.1:%d/mcp", o.Port), nil
}

func runMCPProxy(url string, stdin io.Reader, stdout io.Writer) error {
	token := strings.TrimSpace(os.Getenv("PAPRIKA_AGENT_TOKEN"))
	if token == "" {
		token, _ = envToken()
	}
	if token == "" {
		return fmt.Errorf("este Paprika tem login: crie um token para o agente (Configurações › Agentes, ou POST /api/auth/agents) e defina PAPRIKA_AGENT_TOKEN; o MCP vai para %s", url)
	}
	logf("mcp: repassando o stdio para " + url)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return server.StdioProxy{URL: url, Token: token}.Serve(ctx, stdin, stdout)
}

func runMCP(o mcpOptions) error {
	url, err := mcpProxyURL(o)
	if err != nil {
		return err
	}
	if url != "" {
		return runMCPProxy(url, os.Stdin, os.Stdout)
	}
	token, err := envToken()
	if err != nil {
		return err
	}
	if !o.NoUI {
		if err := checkExposure(o.Host, token, o.Insecure); err != nil {
			return err
		}
	}
	r, _, err := openRun(o.DB, o.Doc, o.Host, o.Web, o.Port)
	if err != nil {
		return err
	}
	r.token = token
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if !o.NoUI {
		if err := r.startUI(); err != nil {
			if strings.Contains(err.Error(), "address already in use") {
				logf(fmt.Sprintf("porta %d ocupada; seguindo sem canvas (o banco continua sincronizado)", o.Port))
			} else {
				logf("canvas indisponível: " + err.Error())
			}
		}
	}
	done := make(chan error, 1)
	go func() {
		done <- server.ServeStdio(ctx, server.NewMCP(r.store, "agent:stdio", r.shot), os.Stdin, os.Stdout)
	}()
	select {
	case err = <-done:
	case <-ctx.Done():
	}
	r.shutdown()
	return err
}

func addInsecureFlag(cmd *cobra.Command, insecure *bool) {
	cmd.Flags().BoolVar(insecure, "insecure-no-auth", false, "Aceita --host fora do loopback sem credencial de acesso (qualquer um na rede abre e altera os dados)")
}

func isLoopback(host string) bool {
	return host == "127.0.0.1" || host == "localhost" || host == "::1"
}

func envToken() (string, error) {
	token := strings.TrimSpace(os.Getenv("PAPRIKA_TOKEN"))
	legacy := strings.TrimSpace(os.Getenv("PAPRIKA_MCP_TOKEN"))
	if token != "" && legacy != "" && token != legacy {
		return "", fmt.Errorf("PAPRIKA_TOKEN e PAPRIKA_MCP_TOKEN têm valores diferentes; defina só PAPRIKA_TOKEN")
	}
	if token == "" {
		token = legacy
	}
	return token, nil
}

func readTokenLine(r *bufio.Reader) (string, error) {
	line, err := r.ReadString('\n')
	token := strings.TrimSpace(line)
	if token == "" {
		if err == nil {
			err = io.ErrUnexpectedEOF
		}
		return "", fmt.Errorf("--token-stdin: a primeira linha do stdin deve ter a credencial: %w", err)
	}
	return token, nil
}

func checkExposure(host, token string, insecure bool) error {
	if token != "" || insecure || isLoopback(host) || os.Getenv("PAPRIKA_BIND_INTERNAL") == "1" {
		return nil
	}
	return fmt.Errorf("--host %s expõe o Paprika fora do loopback sem credencial: defina PAPRIKA_TOKEN (ou use --insecure-no-auth, que deixa qualquer um na rede abrir e alterar os dados)", host)
}

func loginLine(keys string, keyFile bool) string {
	if keyFile {
		return "login: ligado (experimental) · destravado pelo arquivo de chave; o navegador ainda pede a senha · chaveiro " + keys
	}
	if _, err := os.Stat(keys); err == nil {
		return "login: ligado (experimental) · travado até o dono entrar com a senha · chaveiro " + keys
	}
	how := "abra o canvas neste computador ou rode paprika setup-link"
	if os.Getenv("PAPRIKA_INSTALL") == "docker" {
		how = "rode docker compose exec paprika /app/paprika setup-link e abra o link"
	}
	return "login: ligado (experimental) · sem perfil: para a primeira configuração, " + how + " · chaveiro " + keys
}

func accessLine(token, host string, team bool) string {
	if token != "" {
		return "acesso: credencial exigida em /api, /ws, /mcp e no app (Authorization: Bearer, ou abra o app uma vez com ?token=)"
	}
	if team || !isLoopback(host) {
		return "AVISO: sem credencial de acesso; defina PAPRIKA_TOKEN para exigir Authorization: Bearer em /api, /ws e /mcp"
	}
	return "acesso: sem credencial (só localhost); defina PAPRIKA_TOKEN para exigir uma"
}
