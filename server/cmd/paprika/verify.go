package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"

	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/render"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/verify"
)

type verifyRunOptions struct {
	Target                 string
	OutDir                 string
	Previous               string
	ExpectedComparatorHash string
	URL                    string
	Seed                   string
	Workspace              string
	PublishURL             string
	Token                  string
	JSON                   bool
}

type verifyLoopOptions struct {
	Target                 string
	OutDir                 string
	SessionPath            string
	ExpectedComparatorHash string
	URL                    string
	Seed                   string
	Workspace              string
	GeneratorCmd           string
	MaxRounds              int
	PublishURL             string
	Token                  string
	JSON                   bool
}

type verifyPublishOptions struct {
	Path      string
	URL       string
	Workspace string
	Token     string
}

type verifyRefsOptions struct {
	Target   string
	Write    bool
	Rerender bool
	JSON     bool
}

type verifyRefsReport struct {
	OK      bool               `json:"ok"`
	Results []verify.RefStatus `json:"results"`
}

func newVerifyCmd(h handlers) *cobra.Command {
	var o verifyRunOptions
	cmd := &cobra.Command{
		Use:   "verify MANIFESTO_OU_PASTA",
		Short: "Verificação visual contra pranchas de design",
		Long: "Executa o discriminador de verificação visual do zero (PAP-A-152): re-renderiza referências com paprika-render,\n" +
			"captura as telas reais via Playwright, roda visualdiff + contraste WCAG e aplica a guarda anti-trapaça\n" +
			"(hash de referência, máscaras com motivo, integridade do comparador e regressão contra a rodada anterior).\n" +
			"Gera report.json e PNGs anotados de diff em --out.",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) != 1 {
				return errors.New("uso: paprika verify MANIFESTO_OU_PASTA [--out PASTA] [--previous REPORT.json] [--json] (ou paprika verify refs ...)")
			}
			return nil
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			o.Target = args[0]
			return h.verifyRun(o, cmd.OutOrStdout(), cmd.ErrOrStderr())
		},
	}
	cmd.Flags().StringVarP(&o.OutDir, "out", "o", "", "Pasta de saída para report.json, referências, capturas e diffs PNG (padrão: pasta temporária)")
	cmd.Flags().StringVar(&o.Previous, "previous", "", "Relatório JSON da rodada anterior para detectar regressões e alteração no comparador")
	cmd.Flags().StringVar(&o.ExpectedComparatorHash, "comparator-hash", "", "Hash sha256 esperado do pacote server/internal/visualdiff")
	cmd.Flags().StringVar(&o.URL, "url", "", "URL de um servidor Paprika já em execução para as capturas Playwright")
	cmd.Flags().StringVar(&o.Seed, "seed", "", "Arquivo .paprika.json para semear o servidor efêmero durante a captura")
	cmd.Flags().StringVar(&o.Workspace, "workspace", "", "Id do workspace a abrir nas capturas Playwright")
	cmd.Flags().StringVar(&o.PublishURL, "publish", "", "Publica o relatório e os PNGs de diff no servidor Paprika indicado para exibir no canvas")
	cmd.Flags().StringVar(&o.Token, "token", "", "Token bearer opcional para --publish (padrão: PAPRIKA_AGENT_TOKEN)")
	cmd.Flags().BoolVar(&o.JSON, "json", false, "Imprime o relatório JSON completo em stdout")
	cmd.AddCommand(newVerifyRefsCmd(h), newVerifyLoopCmd(h), newVerifyPublishCmd(h))
	return cmd
}

func newVerifyLoopCmd(h handlers) *cobra.Command {
	var o verifyLoopOptions
	cmd := &cobra.Command{
		Use:   "loop MANIFESTO_OU_PASTA",
		Short: "Executa até 3 rodadas gerador × discriminador (PAP-A-153)",
		Long: "Orquestra até 3 rodadas de verificação visual, encadeando o relatório anterior entre rodadas\n" +
			"e acionando --generator-cmd entre falhas. Após 3 rodadas sem aprovação, encerra com status\n" +
			"needs_human para decisão de uma pessoa. Aceita --session para continuar uma sessão incremental.",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) != 1 {
				return errors.New("uso: paprika verify loop MANIFESTO_OU_PASTA [--out PASTA] [--max-rounds 3] [--session SESSION.json] [--generator-cmd CMD] [--publish URL] [--json]")
			}
			return nil
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			o.Target = args[0]
			return h.verifyLoop(o, cmd.OutOrStdout(), cmd.ErrOrStderr())
		},
	}
	cmd.Flags().StringVarP(&o.OutDir, "out", "o", "", "Pasta de saída para session.json e round-1..3 (padrão: pasta temporária)")
	cmd.Flags().StringVar(&o.SessionPath, "session", "", "Sessão JSON anterior para continuar na próxima rodada (até 3)")
	cmd.Flags().IntVar(&o.MaxRounds, "max-rounds", verify.MaxRounds, "Limite de rodadas (1 a 3)")
	cmd.Flags().StringVar(&o.GeneratorCmd, "generator-cmd", "", "Comando shell executado entre rodadas reprovadas (recebe PAPRIKA_VERIFY_ROUND e PAPRIKA_VERIFY_REPORT)")
	cmd.Flags().StringVar(&o.ExpectedComparatorHash, "comparator-hash", "", "Hash sha256 esperado do pacote server/internal/visualdiff")
	cmd.Flags().StringVar(&o.URL, "url", "", "URL de um servidor Paprika já em execução para as capturas Playwright")
	cmd.Flags().StringVar(&o.Seed, "seed", "", "Arquivo .paprika.json para semear o servidor efêmero durante a captura")
	cmd.Flags().StringVar(&o.Workspace, "workspace", "", "Id do workspace a abrir nas capturas e ao publicar")
	cmd.Flags().StringVar(&o.PublishURL, "publish", "", "Publica a sessão e os PNGs de diff no servidor Paprika indicado para exibir no canvas")
	cmd.Flags().StringVar(&o.Token, "token", "", "Token bearer opcional para --publish (padrão: PAPRIKA_AGENT_TOKEN)")
	cmd.Flags().BoolVar(&o.JSON, "json", false, "Imprime a sessão JSON completa em stdout")
	return cmd
}

func newVerifyPublishCmd(h handlers) *cobra.Command {
	var o verifyPublishOptions
	cmd := &cobra.Command{
		Use:   "publish ARQUIVO_JSON",
		Short: "Publica um report.json ou session.json no canvas de um servidor Paprika",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) != 1 {
				return errors.New("uso: paprika verify publish ARQUIVO_JSON --url http://127.0.0.1:4777 [--workspace ID]")
			}
			return nil
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			o.Path = args[0]
			return h.verifyPublish(o, cmd.OutOrStdout(), cmd.ErrOrStderr())
		},
	}
	cmd.Flags().StringVar(&o.URL, "url", "http://127.0.0.1:4777", "URL do servidor Paprika")
	cmd.Flags().StringVar(&o.Workspace, "workspace", "", "Id do workspace alvo (padrão: workspace ativo)")
	cmd.Flags().StringVar(&o.Token, "token", "", "Token bearer opcional (padrão: PAPRIKA_AGENT_TOKEN)")
	return cmd
}

func newVerifyRefsCmd(h handlers) *cobra.Command {
	var o verifyRefsOptions
	cmd := &cobra.Command{
		Use:   "refs MANIFESTO_OU_PASTA",
		Short: "Renderiza ou confere PNGs de referência a partir dos manifestos",
		Long: "Lê um arquivo *.manifest.json ou todos os manifestos de uma pasta.\n" +
			"Com --write, renderiza cada frame pelo paprika-render, grava o PNG de referência e atualiza os hashes.\n" +
			"Sem --write, confere os hashes do frame na prancha e do PNG em disco (use --rerender para re-renderizar do zero).",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) != 1 {
				return errors.New("uso: paprika verify refs MANIFESTO_OU_PASTA [--write] [--rerender] [--json]")
			}
			return nil
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			o.Target = args[0]
			if o.Write && o.Rerender {
				return usageError{message: "não combine --write e --rerender"}
			}
			return h.verifyRefs(o, cmd.OutOrStdout(), cmd.ErrOrStderr())
		},
	}
	cmd.Flags().BoolVar(&o.Write, "write", false, "Renderiza os PNGs de referência com paprika-render e atualiza os manifestos")
	cmd.Flags().BoolVar(&o.Rerender, "rerender", false, "Na conferência, re-renderiza do zero com paprika-render e compara pixel a pixel")
	cmd.Flags().BoolVar(&o.JSON, "json", false, "Imprime o relatório estruturado em JSON")
	return cmd
}

func openVerifyRenderer(dataDir string, stderr io.Writer) (*server.Chrome, error) {
	bin, err := render.FindBinary()
	if err != nil {
		return nil, fmt.Errorf("paprika-render não encontrado: %w (compile com 'cargo build --release --features server' em crates/render ou defina PAPRIKA_RENDER)", err)
	}
	shot := &server.Chrome{
		Shapes: fonts.FromEnv(dataDir),
		Log:    func(m string) { fmt.Fprintf(stderr, "[paprika] %s\n", m) },
	}
	shot.Render = render.New(bin)
	shot.Render.Stderr = stderr
	shot.Render.FontData = shot.FontData
	return shot, nil
}

func runVerify(o verifyRunOptions, stdout, stderr io.Writer, renderer verify.Renderer, capturer verify.Capturer) error {
	outDir := o.OutDir
	if outDir == "" {
		tmp, err := os.MkdirTemp("", "paprika-verify-*")
		if err != nil {
			return err
		}
		outDir = tmp
	}

	var ownedShot *server.Chrome
	if renderer == nil {
		absTarget, _ := filepath.Abs(o.Target)
		dataDir := filepath.Dir(absTarget)
		if info, statErr := os.Stat(absTarget); statErr == nil && info.IsDir() {
			dataDir = absTarget
		}
		var err error
		ownedShot, err = openVerifyRenderer(dataDir, stderr)
		if err != nil {
			return err
		}
		defer ownedShot.Close()
		renderer = ownedShot
	}

	cwd, _ := os.Getwd()
	repoRoot := verify.FindRepoRoot(cwd)
	if capturer == nil {
		capturer = verify.ExecCapturer{
			RepoRoot:  repoRoot,
			BaseURL:   o.URL,
			Seed:      o.Seed,
			Workspace: o.Workspace,
		}
	}

	report, err := verify.Run(context.Background(), verify.RunOptions{
		Target:                 o.Target,
		OutDir:                 outDir,
		PreviousReportPath:     o.Previous,
		ExpectedComparatorHash: o.ExpectedComparatorHash,
		RepoRoot:               repoRoot,
		Renderer:               renderer,
		Capturer:               capturer,
	})
	if err != nil {
		return err
	}

	if o.PublishURL != "" {
		tok := o.Token
		if tok == "" {
			tok = os.Getenv("PAPRIKA_AGENT_TOKEN")
		}
		if pErr := verify.PublishSession(context.Background(), o.PublishURL, tok, o.Workspace, verify.SessionFromReport(report)); pErr != nil {
			return pErr
		}
	}

	if o.JSON {
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(report); err != nil {
			return err
		}
	} else {
		for _, gf := range report.GlobalFailures {
			fmt.Fprintf(stdout, "FAIL  [global/%s] %s: %s\n", gf.Kind, gf.Code, gf.Message)
		}
		for _, s := range report.Screens {
			status := "PASS"
			if !s.OK {
				status = "FAIL"
			}
			fmt.Fprintf(stdout, "%-5s %s (%s) %.2f%% diff=%s\n", status, s.Screen, s.Mode, s.Similarity*100, s.DiffPath)
			for _, f := range s.Failures {
				fmt.Fprintf(stdout, "      - [%s/%s] %s\n", f.Kind, f.Code, f.Message)
			}
		}
		fmt.Fprintf(stdout, "report: %s (round %d: %d/%d passed)\n", report.ReportPath, report.Round, report.Summary.Passed, report.Summary.Total)
	}

	if !report.OK {
		return fmt.Errorf("verificação visual reprovada (rodada %d: %d falhas, %d trapaças, %d regressões, %d contraste; veja %s)",
			report.Round, report.Summary.Failed, report.Summary.Cheating, report.Summary.Regressions, report.Summary.ContrastFailures, report.ReportPath)
	}
	return nil
}

func runVerifyLoop(o verifyLoopOptions, stdout, stderr io.Writer, renderer verify.Renderer, capturer verify.Capturer, generator verify.Generator) error {
	outDir := o.OutDir
	if outDir == "" {
		tmp, err := os.MkdirTemp("", "paprika-verify-loop-*")
		if err != nil {
			return err
		}
		outDir = tmp
	}

	var ownedShot *server.Chrome
	if renderer == nil {
		absTarget, _ := filepath.Abs(o.Target)
		dataDir := filepath.Dir(absTarget)
		if info, statErr := os.Stat(absTarget); statErr == nil && info.IsDir() {
			dataDir = absTarget
		}
		var err error
		ownedShot, err = openVerifyRenderer(dataDir, stderr)
		if err != nil {
			return err
		}
		defer ownedShot.Close()
		renderer = ownedShot
	}

	cwd, _ := os.Getwd()
	repoRoot := verify.FindRepoRoot(cwd)
	if capturer == nil {
		capturer = verify.ExecCapturer{
			RepoRoot:  repoRoot,
			BaseURL:   o.URL,
			Seed:      o.Seed,
			Workspace: o.Workspace,
		}
	}
	if generator == nil && strings.TrimSpace(o.GeneratorCmd) != "" {
		generator = verify.ExecGenerator{
			Command: o.GeneratorCmd,
			Dir:     cwd,
			OutDir:  outDir,
			Stdout:  stderr,
			Stderr:  stderr,
		}
	}

	session, err := verify.RunLoop(context.Background(), verify.LoopOptions{
		Target:                 o.Target,
		OutDir:                 outDir,
		PreviousSessionPath:    o.SessionPath,
		ExpectedComparatorHash: o.ExpectedComparatorHash,
		RepoRoot:               repoRoot,
		MaxRounds:              o.MaxRounds,
		Renderer:               renderer,
		Capturer:               capturer,
		Generator:              generator,
	})
	if err != nil {
		return err
	}

	if o.PublishURL != "" {
		tok := o.Token
		if tok == "" {
			tok = os.Getenv("PAPRIKA_AGENT_TOKEN")
		}
		if pErr := verify.PublishSession(context.Background(), o.PublishURL, tok, o.Workspace, session); pErr != nil {
			return pErr
		}
	}

	if o.JSON {
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(session); err != nil {
			return err
		}
	} else {
		for _, r := range session.Rounds {
			fmt.Fprintf(stdout, "round %d/%d: %d/%d passed (ok=%v)\n", r.Round, session.MaxRounds, r.Summary.Passed, r.Summary.Total, r.OK)
			for _, s := range r.Screens {
				status := "PASS"
				if !s.OK {
					status = "FAIL"
				}
				fmt.Fprintf(stdout, "  %-5s %s (%s) %.2f%% diff=%s\n", status, s.Screen, s.Mode, s.Similarity*100, s.DiffPath)
			}
		}
		fmt.Fprintf(stdout, "session: %s (status=%s rounds=%d/%d)\n", session.SessionPath, session.Status, len(session.Rounds), session.MaxRounds)
	}

	if session.Status != verify.StatusPassed {
		return fmt.Errorf("verificação visual aguarda decisão humana (%d/%d rodadas; veja %s)", len(session.Rounds), session.MaxRounds, session.SessionPath)
	}
	return nil
}

func runVerifyPublish(o verifyPublishOptions, stdout, _ io.Writer) error {
	sess, err := verify.LoadSession(o.Path)
	if err != nil {
		return err
	}
	tok := o.Token
	if tok == "" {
		tok = os.Getenv("PAPRIKA_AGENT_TOKEN")
	}
	if err := verify.PublishSession(context.Background(), o.URL, tok, o.Workspace, sess); err != nil {
		return err
	}
	fmt.Fprintf(stdout, "publicado: %d rodada(s) em %s\n", len(sess.Rounds), o.URL)
	return nil
}

func runVerifyRefs(o verifyRefsOptions, stdout, stderr io.Writer, renderer verify.Renderer) error {
	manifests, err := verify.LoadManifests(o.Target)
	if err != nil {
		return err
	}

	var ownedShot *server.Chrome
	if (o.Write || o.Rerender) && renderer == nil {
		absTarget, _ := filepath.Abs(o.Target)
		dataDir := filepath.Dir(absTarget)
		if info, statErr := os.Stat(absTarget); statErr == nil && info.IsDir() {
			dataDir = absTarget
		}
		ownedShot, err = openVerifyRenderer(dataDir, stderr)
		if err != nil {
			return err
		}
		defer ownedShot.Close()
		renderer = ownedShot
	}

	ctx := context.Background()
	report := verifyRefsReport{
		OK:      true,
		Results: make([]verify.RefStatus, 0, len(manifests)),
	}
	for _, lm := range manifests {
		var st verify.RefStatus
		switch {
		case o.Write:
			st, err = verify.RenderReference(ctx, lm, renderer, true)
		case o.Rerender:
			st, err = verify.CheckReferenceFresh(ctx, lm, renderer)
		default:
			st, err = verify.CheckReference(lm)
		}
		if err != nil {
			return err
		}
		if !st.OK {
			report.OK = false
		}
		report.Results = append(report.Results, st)
	}

	if o.JSON {
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(report); err != nil {
			return err
		}
	} else {
		for _, r := range report.Results {
			status := "OK"
			if !r.OK {
				status = "FAIL"
			} else if r.Wrote {
				status = "WROTE"
			}
			fmt.Fprintf(stdout, "%-5s %s (%s) %dx%d %s\n", status, r.Screen, r.Mode, r.Width, r.Height, r.FrameHash)
			for _, issue := range r.Issues {
				fmt.Fprintf(stdout, "      - %s\n", issue)
			}
		}
	}

	if !report.OK {
		var failed []string
		for _, r := range report.Results {
			if !r.OK {
				failed = append(failed, r.Screen+"/"+r.Mode)
			}
		}
		return fmt.Errorf("verificação de referências falhou (%s)", strings.Join(failed, ", "))
	}
	return nil
}
