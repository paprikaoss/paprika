package main

import (
	"bufio"
	"context"
	"crypto/ed25519"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/paprikaoss/paprika/server/internal/explore"
	"github.com/paprikaoss/paprika/server/internal/federation/ap"
	"github.com/paprikaoss/paprika/server/internal/jsonv"
	"github.com/paprikaoss/paprika/server/internal/libpkg"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/team"
)

// exploreRisks is the consent text for Explore, version server.ExploreConsentVersion (ADR 0020 section 7).
const exploreRisks = `Explorar (Comunidade): o que você liga

- Enquanto o serve roda, este Paprika entra num tópico público de gossip (Iroh) para descobrir bibliotecas
  de outras pessoas. Os pares diretos veem o id do nó do Explorar (diferente do id do time) e o seu
  endereço IP; um relay esconde o IP.
- As bibliotecas que você anunciar (paprika explore publish) vão para o tópico: nome, descrição, tags,
  licença, número de componentes e a sua chave de publicador. O pacote fica disponível para quem tiver o
  ticket Iroh enquanto o serve roda. Anunciar é um ato por biblioteca.
- O que chega de fora é não confiável: entradas sem assinatura válida são descartadas, mas o conteúdo pode
  trazer instruções para agentes e licenças diferentes. Não existe remoção central.
- Retirar (paprika explore withdraw) para de anunciar; entradas que já saíram expiram em até 7 dias.
- As listas de bloqueio que você assina (paprika explore blocklist add), e a do projeto quando ela existir,
  são buscadas por https a cada 24 horas: o servidor da lista vê o seu endereço IP. Dá para remover qualquer uma.
- Para desligar: Configurações > Comunidade ou paprika explore off (o nó sai do tópico em segundos).
`

type exploreOptions struct {
	DB      string
	Action  string
	Library string
	Tags    []string
	License string
	Yes     bool
	// search, block and blocklist
	Args   []string
	Tag    string
	Limit  int
	Reason string
	Key    string
	Out    string
}

func newExploreCmd(h handlers) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "explore",
		Short: "Liga, desliga e anuncia bibliotecas no Explorar (Comunidade, gossip P2P, opt-in)",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			return usageError{message: "uso: paprika explore consent|off|status|publish|withdraw|list|search|block|unblock|blocks|blocklist (veja paprika explore --help)"}
		},
	}
	// subIn builds a subcommand of the group prefix ("" for explore itself); nargs < 0 takes any number of arguments.
	subIn := func(prefix, use, short, long string, nargs int, extra func(*cobra.Command, *exploreOptions)) *cobra.Command {
		var o exploreOptions
		c := &cobra.Command{
			Use:   use,
			Short: short,
			Long:  long,
			Args: func(cmd *cobra.Command, args []string) error {
				if nargs >= 0 && len(args) != nargs {
					return usageError{message: "uso: paprika explore " + strings.TrimSpace(prefix+" "+use)}
				}
				return nil
			},
			RunE: func(cmd *cobra.Command, args []string) error {
				o.Action = strings.TrimPrefix(prefix+"-"+strings.Fields(use)[0], "-")
				if nargs == 1 {
					o.Library = args[0]
				}
				o.Args = args
				return h.explore(o)
			},
		}
		addDBFlag(c, &o.DB)
		if extra != nil {
			extra(c, &o)
		}
		return c
	}
	sub := func(use, short, long string, nargs int, extra func(*cobra.Command, *exploreOptions)) *cobra.Command {
		return subIn("", use, short, long, nargs, extra)
	}
	blocklist := &cobra.Command{
		Use:   "blocklist",
		Short: "Assina, lista e deixa de assinar listas de bloqueio assinadas",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			return usageError{message: "uso: paprika explore blocklist add|remove|list|sign (veja paprika explore blocklist --help)"}
		},
	}
	blocklist.AddCommand(
		subIn("blocklist", "add URL", "Assina uma lista de bloqueio (https), presa à chave que a assina",
			"O serve busca a lista em seguida e a cada 24 horas; só aceita a lista assinada pela chave dada e\n"+
				"nunca uma mais velha que a que já tem.", 1,
			func(c *cobra.Command, o *exploreOptions) {
				c.Flags().StringVar(&o.Key, "key", "", "Chave que assina a lista (ed25519:…), obrigatória")
			}),
		subIn("blocklist", "remove URL", "Deixa de assinar uma lista; os bloqueios dela saem junto", "", 1, nil),
		subIn("blocklist", "list", "Lista as listas assinadas, quando vieram e o último erro", "", 0, nil),
		subIn("blocklist", "sign ARQUIVO", "Assina uma lista de bloqueio para publicar",
			"Lê {\"name\": …, \"entries\": [{\"kind\": \"publisher\"|\"library\", \"value\": …, \"reason\": …}]}, marca a\n"+
				"hora e grava a lista assinada. Quem assina a lista prende a chave impressa na saída.", 1,
			func(c *cobra.Command, o *exploreOptions) {
				c.Flags().StringVar(&o.Key, "key", "", "Chave ed25519 (PEM) que assina a lista, obrigatória; use uma chave só para a lista")
				c.Flags().StringVarP(&o.Out, "output", "o", "", "Arquivo de saída (sem ele, a saída padrão)")
			}),
	)
	cmd.AddCommand(
		sub("consent", "Mostra os riscos e liga o Explorar depois do seu aceite",
			"Mostra o que o Explorar expõe e pede que você digite \""+consentPhrase+"\". O aceite fica registrado no\n"+
				"banco (quem, quando e a versão do texto); com ele, o serve entra no tópico sozinho.", 0,
			func(c *cobra.Command, o *exploreOptions) {
				c.Flags().BoolVar(&o.Yes, "i-understand-the-risks", false, "Aceita sem perguntar (para scripts); o texto dos riscos ainda é mostrado")
			}),
		sub("off", "Desliga o Explorar (apaga o aceite)", "Desliga o Explorar: o serve sai do tópico em segundos e não volta até um novo aceite.", 0, nil),
		sub("status", "Mostra o aceite, as bibliotecas anunciadas e quantas entradas este Paprika conhece", "", 0, nil),
		sub("publish ID_DA_BIBLIOTECA", "Anuncia uma biblioteca local no Explorar",
			"Anuncia no tópico a versão mais nova de uma biblioteca local já publicada: uma entrada assinada com a\n"+
				"sua chave de publicador e o pacote servido por ticket Iroh. O serve anuncia de novo a cada 24 horas\n"+
				"e a cada versão nova.", 1,
			func(c *cobra.Command, o *exploreOptions) {
				c.Flags().StringSliceVar(&o.Tags, "tags", nil, "Até 8 tags (letras minúsculas, dígitos ou -), separadas por vírgula")
				c.Flags().StringVar(&o.License, "license", "", "Licença em expressão SPDX (ex.: MIT); sem ela, vale a da federação, se houver")
			}),
		sub("withdraw ID_DA_BIBLIOTECA", "Para de anunciar uma biblioteca (as entradas expiram em 7 dias)", "", 1, nil),
		sub("list", "Lista as bibliotecas que este Paprika ouviu no tópico", "", 0, nil),
		sub("search [PALAVRAS...]", "Busca nas bibliotecas que este Paprika ouviu (índice local, funciona offline)",
			"Busca por prefixo, sem acento, no nome, na descrição e nas tags das entradas ainda válidas; o que\n"+
				"casa melhor vem primeiro. Nada sai deste computador.", -1,
			func(c *cobra.Command, o *exploreOptions) {
				c.Flags().StringVar(&o.Tag, "tag", "", "Só entradas com esta tag")
				c.Flags().IntVar(&o.Limit, "limit", 50, "Quantas entradas no máximo (1 a 200)")
			}),
		sub("block publisher|library VALOR", "Bloqueia um publicador (ed25519:…) ou uma biblioteca (<publicador>/<biblioteca>)",
			"O que o bloqueio esconde sai do índice, não é guardado de novo e o nó deste Paprika para de reanunciar.", 2,
			func(c *cobra.Command, o *exploreOptions) {
				c.Flags().StringVar(&o.Reason, "reason", "", "Motivo, para você lembrar (até 200 caracteres)")
			}),
		sub("unblock publisher|library VALOR", "Tira um bloqueio seu (os de uma lista saem com a lista)", "", 2, nil),
		sub("blocks", "Lista os bloqueios: os seus e os das listas que você assina", "", 0, nil),
		blocklist,
	)
	return cmd
}

func runExplore(o exploreOptions, stdin io.Reader, stdout, stderr io.Writer) error {
	if o.Action == "blocklist-sign" {
		return signBlocklist(o, stdout, stderr)
	}
	dbPath, _ := filepath.Abs(o.DB)
	conn, err := openKeyed(dbPath, stdin, stderr)
	if err != nil {
		return err
	}
	defer conn.Close()
	switch o.Action {
	case "consent":
		return exploreConsent(conn, o, stdin, stderr)
	case "off":
		if err := server.RevokeExploreConsent(conn); err != nil {
			return err
		}
		fmt.Fprintln(stderr, "Explorar desligado: o serve sai do tópico e não volta até um novo paprika explore consent")
		return nil
	case "status":
		c, err := server.ReadExploreConsent(conn)
		if err != nil {
			return err
		}
		pubs, err := server.ListExplorePublished(conn)
		if err != nil {
			return err
		}
		entries, err := server.ListExploreEntries(conn, time.Now())
		if err != nil {
			return err
		}
		consent := any(nil)
		if c != nil {
			consent = jsonv.NewObject("by", c.By, "at", float64(c.At), "version", float64(c.Version), "current", c.Current())
		}
		bootstrap, err := server.ReadExploreBootstrap(conn)
		if err != nil {
			return err
		}
		out := jsonv.NewObject("on", c.Current(), "consent", consent, "bootstrap", bootstrap,
			"published", jsonv.FromGo(pubs), "entries", float64(len(entries)))
		_, err = fmt.Fprintln(stdout, jsonv.Stringify(out, "  "))
		return err
	case "list":
		entries, err := server.ListExploreEntries(conn, time.Now())
		if err != nil {
			return err
		}
		_, err = fmt.Fprintln(stdout, jsonv.Stringify(jsonv.FromGo(entries), "  "))
		return err
	case "publish":
		if err := server.PublishToExplore(conn, o.Library, o.Tags, o.License); err != nil {
			if errors.Is(err, server.ErrBadExploreTag) {
				return errors.New("--tags: cada tag tem de 1 a 32 letras minúsculas, dígitos ou -")
			}
			return federationError(o.Library, err)
		}
		fmt.Fprintf(stderr, "%s anunciada no Explorar (sai com o serve ligado e o aceite em dia; de novo a cada 24 horas)\n", o.Library)
		return nil
	case "withdraw":
		if err := server.WithdrawFromExplore(conn, o.Library); err != nil {
			if errors.Is(err, server.ErrNotInExplore) {
				return fmt.Errorf("a biblioteca %q não está anunciada no Explorar", o.Library)
			}
			return err
		}
		fmt.Fprintf(stderr, "%s não é mais anunciada; as entradas que já saíram expiram em até 7 dias\n", o.Library)
		return nil
	}
	return runExploreBlocks(conn, o, stdout, stderr)
}

func printJSON(stdout io.Writer, v any) error {
	_, err := fmt.Fprintln(stdout, jsonv.Stringify(jsonv.FromGo(v), "  "))
	return err
}

// runExploreBlocks runs search, the blocks and the block list subscriptions (PAP-A-172).
func runExploreBlocks(conn *sql.DB, o exploreOptions, stdout, stderr io.Writer) error {
	now := time.Now()
	switch o.Action {
	case "search":
		entries, err := server.SearchExploreEntries(conn, server.ExploreSearch{Query: strings.Join(o.Args, " "), Tag: o.Tag, Limit: o.Limit}, now)
		if err != nil {
			return err
		}
		return printJSON(stdout, entries)
	case "block", "unblock":
		kind, value := o.Args[0], o.Args[1]
		if kind != server.BlockPublisher && kind != server.BlockLibrary {
			return usageError{message: "uso: paprika explore " + o.Action + " publisher|library VALOR"}
		}
		if o.Action == "unblock" {
			ok, err := server.RemoveExploreBlock(conn, kind, value)
			if err != nil {
				return err
			}
			if !ok {
				return fmt.Errorf("%s %q não está bloqueado por você (bloqueios de uma lista saem com a lista)", kind, value)
			}
			fmt.Fprintf(stderr, "%s %s desbloqueado\n", kind, value)
			return nil
		}
		if err := server.AddExploreBlock(conn, server.ExploreBlock{Kind: kind, Value: value, Reason: o.Reason}, now); err != nil {
			return err
		}
		fmt.Fprintf(stderr, "%s %s bloqueado: some do índice, e o serve avisa o nó do Explorar\n", kind, value)
		return nil
	case "blocks":
		blocks, err := server.ListExploreBlocks(conn)
		if err != nil {
			return err
		}
		return printJSON(stdout, blocks)
	case "blocklist-add":
		if o.Key == "" {
			return usageError{message: "uso: paprika explore blocklist add URL --key ed25519:…"}
		}
		if err := server.SubscribeBlocklist(conn, o.Library, o.Key, now); err != nil {
			return err
		}
		fmt.Fprintf(stderr, "lista %s assinada; o serve a busca em seguida e a cada 24 horas\n", o.Library)
		return nil
	case "blocklist-remove":
		if err := server.UnsubscribeBlocklist(conn, o.Library); err != nil {
			if errors.Is(err, server.ErrNoBlocklist) {
				return fmt.Errorf("a lista %q não está assinada", o.Library)
			}
			return err
		}
		fmt.Fprintf(stderr, "lista %s removida com os bloqueios dela\n", o.Library)
		return nil
	case "blocklist-list":
		lists, err := server.ListBlocklists(conn)
		if err != nil {
			return err
		}
		return printJSON(stdout, lists)
	}
	return usageError{message: "uso: paprika explore consent|off|status|publish|withdraw|list|search|block|unblock|blocks|blocklist"}
}

// signBlocklist signs a block list for publishing; it needs no database.
func signBlocklist(o exploreOptions, stdout, stderr io.Writer) error {
	if o.Key == "" {
		return usageError{message: "uso: paprika explore blocklist sign ARQUIVO --key CHAVE.pem [-o SAIDA]"}
	}
	key, err := libpkg.LoadKey(o.Key)
	if err != nil {
		return fmt.Errorf("chave %s: %w", o.Key, err)
	}
	raw, err := os.ReadFile(o.Library)
	if err != nil {
		return err
	}
	var l server.Blocklist
	if err := json.Unmarshal(raw, &l); err != nil {
		return fmt.Errorf("%s: %w", o.Library, err)
	}
	l.Issued = time.Now().Unix()
	signed, err := server.SignBlocklist(l, key)
	if err != nil {
		return err
	}
	signed = append(signed, '\n')
	if o.Out == "" {
		_, err = stdout.Write(signed)
	} else {
		err = os.WriteFile(o.Out, signed, 0o644)
	}
	if err != nil {
		return err
	}
	fmt.Fprintf(stderr, "lista %q assinada com %d bloqueios pela chave %s\n", l.Name, len(l.Entries), libpkg.PublisherID(key.Public().(ed25519.PublicKey)))
	return nil
}

func exploreConsent(conn *sql.DB, o exploreOptions, stdin io.Reader, stderr io.Writer) error {
	fmt.Fprint(stderr, exploreRisks)
	if !o.Yes {
		fmt.Fprintf(stderr, "\nPara ligar, digite %q: ", consentPhrase)
		line, err := bufio.NewReader(stdin).ReadString('\n')
		if err != nil && !errors.Is(err, io.EOF) {
			return err
		}
		if strings.ToLower(strings.TrimSpace(line)) != consentPhrase {
			return errors.New("o Explorar não foi ligado: o aceite não foi digitado")
		}
	}
	by := os.Getenv("USER")
	if by == "" {
		by = "cli"
	}
	c, err := server.RecordExploreConsent(conn, "cli:"+by)
	if err != nil {
		return err
	}
	fmt.Fprintf(stderr, "Explorar ligado por %s em %s (texto v%d); o serve entra no tópico sozinho\n",
		c.By, time.UnixMilli(c.At).UTC().Format(time.RFC3339), c.Version)
	return nil
}

func (r *serverRun) stopExplore() {
	r.exploreMu.Lock()
	stop := r.exploreStop
	r.exploreStop = nil
	r.exploreBootstrap = ""
	r.exploreMu.Unlock()
	if stop != nil {
		stop()
	}
	r.keyMu.Lock()
	r.explore = nil
	r.keyMu.Unlock()
}

// startExplore runs Explore beside the server: idle until a current consent, then on the gossip topic through a
// paprika-sync sidecar in Explore mode using bootstrap nodes configured in SQLite (or project defaults).
func (r *serverRun) startExplore() {
	r.exploreMu.Lock()
	defer r.exploreMu.Unlock()
	r.startExploreLocked("")
}

func (r *serverRun) startExploreLocked(bootstrapRaw string) {
	if bootstrapRaw == "" {
		if s := r.unlockedStore(); s != nil {
			if raw, err := server.ReadExploreBootstrap(s.DB()); err == nil {
				bootstrapRaw = raw
			}
		}
	}
	src := r.federationSource()
	svc := &explore.Service{
		DB: func() *sql.DB {
			s := r.unlockedStore()
			if s == nil {
				return nil
			}
			return s.DB()
		},
		Publisher: func() (ed25519.PrivateKey, []libpkg.Rotation, error) { return src.Publisher() },
		Actor: func(id string) string {
			r.fedMu.Lock()
			base := r.federationURL
			r.fedMu.Unlock()
			if base == "" {
				return ""
			}
			for _, f := range mustFederated(r) {
				if f.LibraryID == id && f.WithdrawnAt == 0 {
					return base + "/fed/libraries/" + f.Handle
				}
			}
			return ""
		},
		Sidecar: team.Options{
			DataDir:   strings.TrimSuffix(r.dbPath, filepath.Ext(r.dbPath)) + ".explore",
			Bootstrap: explore.Bootstrap(bootstrapRaw),
			Stderr:    os.Stderr,
		},
		Log:               logf,
		DefaultBlocklists: explore.DefaultBlocklists,
		FetchList:         blocklistFetcher(),
	}
	r.keyMu.Lock()
	r.explore = svc
	r.keyMu.Unlock()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	r.exploreBootstrap = bootstrapRaw
	r.exploreStop = func() {
		cancel()
		select {
		case <-done:
		case <-time.After(shutdownGrace + time.Second):
		}
	}
	go func() {
		defer close(done)
		svc.Run(ctx)
	}()
}

// reconfigureExplore hot-restarts the Explore sidecar when custom bootstrap nodes change, or nudges it after consent changes.
func (r *serverRun) reconfigureExplore() error {
	r.exploreMu.Lock()
	defer r.exploreMu.Unlock()
	s := r.unlockedStore()
	if s == nil {
		return nil
	}
	bootstrapRaw, err := server.ReadExploreBootstrap(s.DB())
	if err != nil {
		return err
	}
	if r.exploreStop != nil && r.exploreBootstrap == bootstrapRaw {
		r.keyMu.Lock()
		svc := r.explore
		r.keyMu.Unlock()
		if svc != nil {
			go svc.Tick(context.Background())
		}
		return nil
	}
	if r.exploreStop != nil {
		r.exploreStop()
		r.exploreStop = nil
	}
	r.startExploreLocked(bootstrapRaw)
	return nil
}

func mustFederated(r *serverRun) []server.FederatedLibrary {
	r.keyMu.Lock()
	s := r.store
	r.keyMu.Unlock()
	if s == nil {
		return nil
	}
	libs, _ := server.ListFederatedLibraries(s.DB())
	return libs
}

// blocklistFetcher fetches subscribed block lists over https, from public addresses only.
func blocklistFetcher() func(ctx context.Context, url string) ([]byte, error) {
	c := &ap.Client{HTTP: ap.NewHTTPClient(nil, nil), UserAgent: "Paprika/" + server.Version + " (+https://paprikaspice.org)"}
	return func(ctx context.Context, url string) ([]byte, error) {
		raw, _, err := c.Get(ctx, url, "application/json", server.MaxBlocklist)
		return raw, err
	}
}
