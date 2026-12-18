package main

import (
	"bufio"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/paprikaoss/paprika/server/internal/federation/ap"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/server"
)

// federationRisks is the consent text, version server.FederationConsentVersion (ADR 0020 section 7). A change to what
// federation exposes raises the version and changes this text.
const federationRisks = `Federação (F2P): o que você liga

- Quando você define um endereço público em Configurações > Comunidade, qualquer pessoa ou servidor da
  internet lê as bibliotecas que você publicar fora: nome, descrição, notas de versão e os pacotes
  .paprika-lib com os componentes. Publicar fora é um ato por biblioteca (paprika federation publish).
- O listener de federação é separado do app: o canvas, /api, /ws e /mcp continuam só neste computador.
  Ele recebe tráfego da internet; ponha um proxy reverso com TLS (ou um túnel) na frente.
- Quem segue uma biblioteca guarda as versões que já recebeu. Retirar (withdraw) avisa e responde 410,
  mas não apaga cópias que já saíram. Não existe remoção central.
- A caixa de entrada (inbox) aceita atividades assinadas de qualquer servidor: pedidos para seguir, novas
  versões das bibliotecas que você segue. Bloqueie domínios ou atores com paprika federation block.
- Seguir uma biblioteca de fora faz este Paprika buscar documentos e pacotes naquele servidor, que vê o
  seu endereço (público ou IP). Só https e só endereços públicos são buscados.
- Conteúdo de fora é não confiável: pode trazer instruções para agentes e licenças diferentes. Bibliotecas
  que chegam de fora ficam só leitura e só aceitam versões assinadas pela mesma chave.
- Para desligar: Configurações > Comunidade ou paprika federation off (o listener para de responder na hora).
`

const consentPhrase = "entendo os riscos"

type federationOptions struct {
	DB      string
	Action  string
	Library string
	Handle  string
	License string
	Author  string
	Yes     bool
	Kind    string
}

func newFederationCmd(h handlers) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "federation",
		Short: "Liga, desliga e publica bibliotecas na federação ActivityPub (F2P, opt-in)",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			return usageError{message: "uso: paprika federation consent|off|status|publish|withdraw|follow|unfollow|poll|block|unblock (veja paprika federation --help)"}
		},
	}
	sub := func(use, short, long string, nargs int, extra func(*cobra.Command, *federationOptions)) *cobra.Command {
		var o federationOptions
		c := &cobra.Command{
			Use:   use,
			Short: short,
			Long:  long,
			Args: func(cmd *cobra.Command, args []string) error {
				if len(args) != nargs {
					return usageError{message: "uso: paprika federation " + use}
				}
				return nil
			},
			RunE: func(cmd *cobra.Command, args []string) error {
				o.Action = strings.Fields(use)[0]
				switch nargs {
				case 1:
					o.Library = args[0]
				case 2:
					o.Kind, o.Library = args[0], args[1]
				}
				return h.federation(o)
			},
		}
		addDBFlag(c, &o.DB)
		if extra != nil {
			extra(c, &o)
		}
		return c
	}
	cmd.AddCommand(
		sub("consent", "Mostra os riscos e liga a federação depois do seu aceite",
			"Mostra o que a federação expõe e pede que você digite \""+consentPhrase+"\". O aceite fica registrado\n"+
				"no banco (quem, quando e a versão do texto); configure o endereço público em Configurações > Comunidade.", 0,
			func(c *cobra.Command, o *federationOptions) {
				c.Flags().BoolVar(&o.Yes, "i-understand-the-risks", false, "Aceita sem perguntar (para scripts); o texto dos riscos ainda é mostrado")
			}),
		sub("off", "Desliga a federação (apaga o aceite)", "Desliga a federação: o listener para de responder na hora e não sobe mais até um novo aceite.", 0, nil),
		sub("status", "Mostra o aceite e as bibliotecas publicadas fora", "", 0, nil),
		sub("publish ID_DA_BIBLIOTECA", "Publica uma biblioteca local como ator @handle@domínio",
			"Publica fora uma biblioteca local já publicada: vira o ator @handle@domínio no listener de federação,\n"+
				"com as versões no outbox e os pacotes assinados. Uma biblioteca que veio de fora não é publicada de novo.", 1,
			func(c *cobra.Command, o *federationOptions) {
				c.Flags().StringVar(&o.Handle, "handle", "", "Nome do ator (1 a 30 letras minúsculas, dígitos ou _)")
				c.Flags().StringVar(&o.License, "license", "", "Licença em expressão SPDX (ex.: MIT, CC-BY-4.0)")
				c.Flags().StringVar(&o.Author, "author", "", "Nome do autor nos pacotes")
			}),
		sub("withdraw ID_DA_BIBLIOTECA", "Retira uma biblioteca da federação (responde 410)", "", 1, nil),
		sub("follow @HANDLE@SERVIDOR", "Segue uma biblioteca publicada em outro servidor",
			"Acha o ator pelo WebFinger, traz a versão mais nova pelo outbox (só leitura, checada pela assinatura)\n"+
				"e passa a receber as próximas: por Follow quando o endereço público está configurado em Configurações > Comunidade,\n"+
				"ou lendo o outbox a cada 30 minutos enquanto serve roda, sem endereço público.", 1, nil),
		sub("unfollow @HANDLE@SERVIDOR", "Deixa de seguir (a biblioteca fica, só leitura)", "", 1, nil),
		sub("poll", "Lê agora o outbox de todas as bibliotecas seguidas", "", 0, nil),
		sub("block domain|actor VALOR", "Bloqueia um domínio (e subdomínios) ou um ator",
			"Recusa as atividades do domínio ou do ator, tira eles dos seguidores das suas bibliotecas e para de\n"+
				"seguir o que eles publicam.", 2, nil),
		sub("unblock domain|actor VALOR", "Desfaz um bloqueio", "", 2, nil),
	)
	return cmd
}

func runFederation(o federationOptions, stdin io.Reader, stdout, stderr io.Writer) error {
	dbPath, _ := filepath.Abs(o.DB)
	conn, err := openKeyed(dbPath, stdin, stderr)
	if err != nil {
		return err
	}
	defer conn.Close()
	switch o.Action {
	case "consent":
		return federationConsent(conn, o, stdin, stdout, stderr)
	case "off":
		if err := server.RevokeFederationConsent(conn); err != nil {
			return err
		}
		fmt.Fprintln(stderr, "federação desligada: o listener para de responder e não sobe até um novo paprika federation consent")
		return nil
	case "status":
		return federationStatus(conn, stdout)
	case "publish":
		if o.Handle == "" {
			return usageError{message: "uso: paprika federation publish ID_DA_BIBLIOTECA --handle NOME [--license SPDX] [--author NOME]"}
		}
		f, err := server.PublishOutside(conn, o.Library, o.Handle, o.License, o.Author)
		if err != nil {
			return federationError(o.Library, err)
		}
		fmt.Fprintf(stderr, "%q publicada fora como @%s (fica acessível quando o endereço público estiver configurado em Configurações > Comunidade)\n", f.Name, f.Handle)
		fmt.Fprintln(stdout, f.Handle)
		return nil
	case "withdraw":
		f, err := server.WithdrawOutside(conn, o.Library)
		if err != nil {
			return federationError(o.Library, err)
		}
		fmt.Fprintf(stderr, "%q retirada: @%s responde 410 Gone a partir de agora; cópias que já saíram não são apagadas\n", f.Name, f.Handle)
		return nil
	case "follow", "unfollow", "poll":
		return federationFollow(conn, o, stdout, stderr)
	case "block", "unblock":
		var err error
		if o.Action == "block" {
			err = server.Block(conn, o.Kind, o.Library)
		} else {
			err = server.Unblock(conn, o.Kind, o.Library)
		}
		if err != nil {
			return err
		}
		fmt.Fprintf(stderr, "%s: %s %s\n", map[string]string{"block": "bloqueado", "unblock": "desbloqueado"}[o.Action], o.Kind, o.Library)
		return nil
	}
	return usageError{message: "uso: paprika federation consent|off|status|publish|withdraw|follow|unfollow|poll|block|unblock"}
}

// federationFollow follows, unfollows or reads the outboxes now, from the command line. It needs a current consent.
func federationFollow(conn *sql.DB, o federationOptions, stdout, stderr io.Writer) error {
	if c, err := server.ReadFederationConsent(conn); err != nil {
		return err
	} else if !c.Current() {
		return errors.New("a federação não foi ligada; leia os riscos e aceite com paprika federation consent")
	}
	if o.Action == "unfollow" {
		if err := server.UnfollowLibrary(conn, o.Library); err != nil {
			return err
		}
		fmt.Fprintf(stderr, "deixou de seguir %s; a biblioteca fica aqui, só leitura (o Undo sai com serve)\n", o.Library)
		return nil
	}
	src := &server.FederationSource{DB: func() *sql.DB { return conn }}
	var h *ap.Handler
	if cfg, err := server.ReadFederationConfig(conn); err == nil && cfg.PublicURL != "" {
		if base, err := ap.ParseBase(cfg.PublicURL); err == nil {
			h = &ap.Handler{Base: base, Source: src}
		}
	}
	fed := newFederation(src, h)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	if o.Action == "poll" {
		libs, err := server.ListFollowing(conn)
		if err != nil {
			return err
		}
		total := 0
		for _, l := range libs {
			if l.State == "unfollow" || l.WithdrawnAt != 0 {
				continue
			}
			n, err := fed.Poll(ctx, conn, l.Actor)
			if err != nil {
				fmt.Fprintf(stderr, "%s: %v\n", l.Acct, err)
			}
			total += n
		}
		fmt.Fprintf(stderr, "%d versão(ões) nova(s)\n", total)
		return nil
	}
	l, n, err := fed.FollowLibrary(ctx, conn, o.Library)
	if err != nil {
		return err
	}
	how := "lendo o outbox a cada 30 minutos enquanto serve roda"
	if h != nil {
		how = "por Follow, enquanto serve roda com endereço público configurado"
	}
	fmt.Fprintf(stderr, "seguindo %s (%d versão(ões) trazida(s)); as próximas chegam %s\n", l.Acct, n, how)
	fmt.Fprintln(stdout, l.LibraryID)
	return nil
}

func federationError(id string, err error) error {
	switch {
	case errors.Is(err, server.ErrNoWorkspace):
		return fmt.Errorf("a biblioteca %q não existe", id)
	case errors.Is(err, server.ErrNotLibrary):
		return fmt.Errorf("%q é um workspace, não uma biblioteca", id)
	case errors.Is(err, server.ErrForeignExport):
		return fmt.Errorf("a biblioteca %q veio de fora e não é publicada de novo aqui", id)
	case errors.Is(err, server.ErrNotPublished):
		return fmt.Errorf("a biblioteca %q ainda não tem versão publicada: publique antes", id)
	case errors.Is(err, server.ErrBadHandle):
		return errors.New("--handle tem de 1 a 30 letras minúsculas, dígitos ou _")
	case errors.Is(err, server.ErrHandleTaken):
		return errors.New("outra biblioteca já usa esse --handle")
	case errors.Is(err, server.ErrNotPublishedOutside):
		return fmt.Errorf("a biblioteca %q não está publicada fora", id)
	}
	return err
}

func federationConsent(conn *sql.DB, o federationOptions, stdin io.Reader, stdout, stderr io.Writer) error {
	fmt.Fprint(stderr, federationRisks)
	if !o.Yes {
		fmt.Fprintf(stderr, "\nPara ligar, digite %q: ", consentPhrase)
		line, err := bufio.NewReader(stdin).ReadString('\n')
		if err != nil && !errors.Is(err, io.EOF) {
			return err
		}
		if strings.ToLower(strings.TrimSpace(line)) != consentPhrase {
			return errors.New("federação não ligada: o aceite não foi digitado")
		}
	}
	by := os.Getenv("USER")
	if by == "" {
		by = "cli"
	}
	c, err := server.RecordFederationConsent(conn, "cli:"+by)
	if err != nil {
		return err
	}
	fmt.Fprintf(stderr, "federação ligada por %s em %s (texto v%d); configure o endereço público em Configurações > Comunidade quando quiser publicar fora\n",
		c.By, time.UnixMilli(c.At).UTC().Format(time.RFC3339), c.Version)
	return nil
}

func federationStatus(conn *sql.DB, stdout io.Writer) error {
	c, err := server.ReadFederationConsent(conn)
	if err != nil {
		return err
	}
	cfg, err := server.ReadFederationConfig(conn)
	if err != nil {
		return err
	}
	libs, err := server.ListFederatedLibraries(conn)
	if err != nil {
		return err
	}
	consent := any(nil)
	if c != nil {
		consent = jsonv.NewObject("by", c.By, "at", float64(c.At), "version", float64(c.Version), "current", c.Current())
	}
	following, err := server.ListFollowing(conn)
	if err != nil {
		return err
	}
	blocks, err := server.ListBlocks(conn)
	if err != nil {
		return err
	}
	queued, err := server.QueuedDeliveries(conn)
	if err != nil {
		return err
	}
	out := jsonv.NewObject("on", c.Current(), "consent", consent, "publicUrl", cfg.PublicURL, "listenAddr", cfg.ListenAddr,
		"libraries", jsonv.FromGo(libs), "following", jsonv.FromGo(following), "blocks", jsonv.FromGo(blocks), "queuedDeliveries", float64(queued))
	_, err = fmt.Fprintln(stdout, jsonv.Stringify(out, "  "))
	return err
}

func (r *serverRun) stopFederationListener() {
	r.fedMu.Lock()
	l := r.federation
	r.federation = nil
	r.federationURL = ""
	r.federationListenCfg = ""
	r.federationErr = ""
	r.fedMu.Unlock()
	r.keyMu.Lock()
	fed := r.fed
	r.keyMu.Unlock()
	if fed != nil {
		fed.SetAP(nil)
	}
	if l != nil {
		ctx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
		_ = l.Shutdown(ctx)
		cancel()
	}
}

// reconfigureFederation aligns the ActivityPub HTTP listener with the consent and UI configuration in SQLite.
// Changes in Settings > Community take effect immediately without restarting the server.
func (r *serverRun) reconfigureFederation() error {
	r.fedMu.Lock()
	defer r.fedMu.Unlock()

	s := r.unlockedStore()
	if s == nil {
		return nil
	}
	db := s.DB()
	c, err := server.ReadFederationConsent(db)
	if err != nil {
		return err
	}
	cfg, err := server.ReadFederationConfig(db)
	if err != nil {
		return err
	}
	r.keyMu.Lock()
	fed := r.fed
	r.keyMu.Unlock()

	wantListener := c.Current() && cfg.PublicURL != ""
	if !wantListener {
		if r.federation != nil {
			ctx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
			_ = r.federation.Shutdown(ctx)
			cancel()
			r.federation = nil
			logf("federação: listener desligado")
		}
		r.federationURL = ""
		r.federationListenCfg = ""
		r.federationErr = ""
		if fed != nil {
			fed.SetAP(nil)
		}
		return nil
	}

	addr := cfg.ListenAddr
	if addr == "" {
		addr = server.DefaultFederationListen()
	}
	if r.federation != nil && r.federationURL == cfg.PublicURL && r.federationListenCfg == addr {
		r.federationErr = ""
		return nil
	}

	base, err := ap.ParseBase(cfg.PublicURL)
	if err != nil {
		r.federationErr = err.Error()
		return err
	}
	host := addr
	if h, _, err := net.SplitHostPort(addr); err == nil {
		host = h
	}
	if !isLoopback(host) && !server.AllowNonLoopbackFederationListen() {
		err = fmt.Errorf("endereço de escuta %s: o listener escuta só no loopback; ponha um proxy reverso com TLS na frente", addr)
		r.federationErr = err.Error()
		return err
	}

	if r.federation != nil {
		ctx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
		_ = r.federation.Shutdown(ctx)
		cancel()
		r.federation = nil
	}

	src := r.federationSource()
	h := &ap.Handler{Base: base, Source: src, Log: logf}
	if fed == nil {
		fed = newFederation(src, h)
		r.startFederationWorker(fed)
	} else {
		fed.SetAP(h)
	}
	h.Inbox = fed
	l, err := ap.Listen(addr, h)
	if err != nil {
		fed.SetAP(nil)
		r.federationErr = err.Error()
		logf("federação: não foi possível escutar em " + addr + ": " + err.Error())
		return err
	}
	r.federation = l
	r.federationURL = base.String()
	r.federationListenCfg = addr
	r.federationErr = ""
	logf(fmt.Sprintf("federação: listener em %s · público em %s (só rotas ActivityPub; o app e o MCP seguem locais)", l.Addr, base))
	return nil
}

func (r *serverRun) unlockedStore() *server.Store {
	r.keyMu.Lock()
	s := r.store
	srv := r.http
	r.keyMu.Unlock()
	if s == nil {
		return nil
	}
	if r.login != nil && (srv == nil || srv.LoginState() != server.StateUnlocked) {
		return nil
	}
	return s
}

// federationSource reads the open store; it answers as locked while the database is locked or consent is off.
func (r *serverRun) federationSource() *server.FederationSource {
	return &server.FederationSource{
		DB: func() *sql.DB {
			s := r.unlockedStore()
			if s == nil {
				return nil
			}
			db := s.DB()
			if c, err := server.ReadFederationConsent(db); err != nil || !c.Current() {
				return nil
			}
			return db
		},
		Publisher: r.publisherKey,
	}
}

// newFederation builds the side that talks to other servers. h is nil without a public address.
func newFederation(src *server.FederationSource, h *ap.Handler) *server.Federation {
	return &server.Federation{
		Source: src,
		AP:     h,
		Client: &ap.Client{HTTP: ap.NewHTTPClient(nil, nil), UserAgent: "Paprika/" + server.Version + " (+https://paprikaspice.org)"},
		Log:    logf,
	}
}

// startFederationWorker runs the delivery queue and the outbox reads until shutdown.
func (r *serverRun) startFederationWorker(fed *server.Federation) {
	if r.federationStop != nil {
		return
	}
	r.keyMu.Lock()
	r.fed = fed
	r.keyMu.Unlock()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	// Stopping waits for the tick in progress: a query still running when the store closes keeps its connection open,
	// and the database is left with its WAL (TestServeExitsCleanlyWhenParentPipesClose).
	r.federationStop = func() {
		cancel()
		select {
		case <-done:
		case <-time.After(shutdownGrace + time.Second):
		}
	}
	go func() {
		defer close(done)
		fed.Run(ctx)
	}()
}

// startFollowWorker reads the outboxes of the libraries followed from here when the listener is off.
func (r *serverRun) startFollowWorker() error {
	r.startFederationWorker(newFederation(r.federationSource(), nil))
	return nil
}

// outside gives the MCP tools and Settings API what they need from this run.
func (r *serverRun) outside() server.Outside {
	o := server.Outside{
		ReconfigureFederation: r.reconfigureFederation,
		ReconfigureExplore:    r.reconfigureExplore,
	}
	o.Status = func() server.RuntimeStatus {
		r.fedMu.Lock()
		l, pubURL, listenErr := r.federation, r.federationURL, r.federationErr
		r.fedMu.Unlock()
		r.keyMu.Lock()
		svc := r.explore
		r.keyMu.Unlock()
		st := server.RuntimeStatus{
			DefaultListenAddr: server.DefaultFederationListen(),
			ListenError:       listenErr,
		}
		if l != nil {
			st.Listening = l.Addr
			st.PublicURL = pubURL
		}
		if svc != nil {
			st.ExploreRunning, st.Neighbors = svc.Running(), svc.Neighbors()
		}
		return st
	}
	o.Poll = func(ctx context.Context, actor string) (int, error) {
		r.keyMu.Lock()
		fed, s := r.fed, r.store
		r.keyMu.Unlock()
		if fed == nil || s == nil {
			return 0, errors.New("a federação não está rodando neste servidor")
		}
		return fed.Poll(ctx, s.DB(), actor)
	}
	o.Follow = func(ctx context.Context, acct string) (server.FollowedLibrary, int, error) {
		r.keyMu.Lock()
		fed, s := r.fed, r.store
		r.keyMu.Unlock()
		if fed == nil || s == nil {
			return server.FollowedLibrary{}, 0, errors.New("a federação não está rodando neste servidor")
		}
		return fed.FollowLibrary(ctx, s.DB(), acct)
	}
	o.FetchExplore = func(ctx context.Context, ticket, path string, max int64) error {
		r.keyMu.Lock()
		svc := r.explore
		r.keyMu.Unlock()
		if svc == nil {
			return errors.New("o Explorar não está rodando neste servidor")
		}
		return svc.Fetch(ctx, ticket, path, max)
	}
	return o
}
