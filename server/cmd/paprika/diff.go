package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"

	"github.com/paprikaoss/paprika/server/internal/core"
	"github.com/paprikaoss/paprika/server/internal/fonts"
	"github.com/paprikaoss/paprika/server/internal/render"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/versiondiff"
)

type diffOptions struct {
	Args               []string
	GitRef             string
	DB                 string
	Doc                string
	From               string
	To                 string
	Roots              []string
	Modes              []string
	Scale              float64
	MinSimilarity      float64
	PixelThreshold     float64
	IncludeAA          bool
	FailOnAddedRemoved bool
	Renderer           string
	OutDir             string
	WriteAllImages     bool
	Markdown           string
	JSON               bool
}

func newDiffCmd(h handlers) *cobra.Command {
	var o diffOptions
	cmd := &cobra.Command{
		Use:   "diff [BASE.paprika.json HEAD.paprika.json | --git REF ARQUIVO.paprika.json | --db BANCO --from PASSO]",
		Short: "Diff visual entre versões de documentos (para CI)",
		Long: "Renderiza e compara visualmente duas versões de um documento Paprika quadro a quadro, sem Chromium.\n" +
			"Três modos de entrada:\n" +
			"  1. Arquivos:  paprika diff base.paprika.json head.paprika.json\n" +
			"  2. Git:       paprika diff --git origin/main design/landing.paprika.json (ou --git origin/main..HEAD)\n" +
			"  3. Histórico: paprika diff --db paprika.db [--doc ID] --from -1 [--to current]\n" +
			"Retorna código 0 quando todos os quadros atingem --min-similarity, 1 em regressão visual e 2 em erro de uso.",
		RunE: func(cmd *cobra.Command, args []string) error {
			o.Args = args
			return h.diff(o, os.Stdin, cmd.OutOrStdout(), cmd.ErrOrStderr())
		},
	}
	cmd.Flags().StringVar(&o.GitRef, "git", "", "Referência git base (ex.: origin/main) ou intervalo BASE..HEAD para comparar um arquivo .paprika.json versionado")
	cmd.Flags().StringVar(&o.DB, "db", "", "Banco SQLite para comparar versões do histórico (combine com --from)")
	addDocFlag(cmd, &o.Doc)
	cmd.Flags().StringVar(&o.From, "from", "", "Versão base no histórico do banco: 0/initial, -N (passos atrás) ou id do passo")
	cmd.Flags().StringVar(&o.To, "to", "current", "Versão alvo no histórico do banco (padrão: current)")
	cmd.Flags().StringSliceVar(&o.Roots, "root", nil, "Filtra ids específicos de frames/páginas (repetível ou separado por vírgula)")
	cmd.Flags().StringSliceVar(&o.Modes, "mode", nil, "Modos de tema a renderizar (ex.: light,dark)")
	cmd.Flags().Float64Var(&o.Scale, "scale", 1, "Escala de renderização (0.1 a 4)")
	cmd.Flags().Float64Var(&o.MinSimilarity, "min-similarity", 1.0, "Similaridade mínima exigida por quadro (0 a 1; padrão: 1.0)")
	cmd.Flags().Float64Var(&o.PixelThreshold, "pixel-threshold", versiondiff.DefaultPixelThreshold, "Limiar perceptual YIQ por pixel (0 a 1)")
	cmd.Flags().BoolVar(&o.IncludeAA, "include-aa", false, "Conta pixels de anti-aliasing como diferença")
	cmd.Flags().BoolVar(&o.FailOnAddedRemoved, "fail-on-added-removed", false, "Reprova a execução quando quadros forem adicionados ou removidos")
	cmd.Flags().StringVar(&o.Renderer, "renderer", "auto", "Motor de renderização: auto (paprika-render com fallback pure-go), sidecar ou pure-go")
	cmd.Flags().StringVarP(&o.OutDir, "out", "o", "", "Pasta de saída para report.json, summary.md e PNGs (base, head e diff)")
	cmd.Flags().BoolVar(&o.WriteAllImages, "write-all-images", false, "Grava PNGs em --out mesmo para quadros sem diferença")
	cmd.Flags().StringVar(&o.Markdown, "markdown", "", "Grava o resumo em Markdown no caminho indicado (ex.: $GITHUB_STEP_SUMMARY)")
	cmd.Flags().BoolVar(&o.JSON, "json", false, "Imprime o relatório JSON estruturado em stdout")
	return cmd
}

func runDiff(o diffOptions, stdin io.Reader, stdout, stderr io.Writer, overrideRenderer versiondiff.Renderer) error {
	baseDoc, headDoc, baseLabel, headLabel, dataDir, err := loadDiffDocs(o, stdin, stderr)
	if err != nil {
		return err
	}

	renderer := overrideRenderer
	rendererName := "custom"
	var ownedShot *server.Chrome
	if renderer == nil {
		switch strings.ToLower(strings.TrimSpace(o.Renderer)) {
		case "", "auto":
			if shot, ok := tryOpenDiffSidecar(dataDir, stderr); ok {
				ownedShot = shot
				renderer = shot
				rendererName = "paprika-render"
			} else {
				renderer = versiondiff.PureGoRenderer{}
				rendererName = "pure-go"
			}
		case "sidecar":
			shot, err := openVerifyRenderer(dataDir, stderr)
			if err != nil {
				return err
			}
			ownedShot = shot
			renderer = shot
			rendererName = "paprika-render"
		case "pure-go":
			renderer = versiondiff.PureGoRenderer{}
			rendererName = "pure-go"
		default:
			return usageError{message: fmt.Sprintf("renderer inválido %q: use auto, sidecar ou pure-go", o.Renderer)}
		}
	}
	if ownedShot != nil {
		defer ownedShot.Close()
	}

	report, err := versiondiff.Run(context.Background(), versiondiff.Options{
		Base:                baseDoc,
		Head:                headDoc,
		BaseLabel:           baseLabel,
		HeadLabel:           headLabel,
		Roots:               o.Roots,
		Modes:               o.Modes,
		Scale:               o.Scale,
		MinSimilarity:       o.MinSimilarity,
		PixelThreshold:      o.PixelThreshold,
		IncludeAntiAliasing: o.IncludeAA,
		FailOnAddedRemoved:  o.FailOnAddedRemoved,
		OutDir:              o.OutDir,
		WriteAllImages:      o.WriteAllImages,
		Renderer:            renderer,
		RendererName:        rendererName,
	})
	if err != nil {
		return err
	}

	if o.Markdown != "" {
		if dir := filepath.Dir(o.Markdown); dir != "" && dir != "." {
			if err := os.MkdirAll(dir, 0o750); err != nil {
				return err
			}
		}
		if err := os.WriteFile(o.Markdown, []byte(versiondiff.FormatMarkdown(report)), 0o644); err != nil {
			return err
		}
	}

	if o.JSON {
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(report); err != nil {
			return err
		}
	} else {
		for _, e := range report.Entries {
			state := "PASS"
			if !e.OK {
				state = "FAIL"
			}
			modeSuffix := ""
			if e.Mode != "" {
				modeSuffix = " (" + e.Mode + ")"
			}
			switch e.Status {
			case versiondiff.StatusAdded, versiondiff.StatusRemoved:
				fmt.Fprintf(stdout, "%-5s %-9s %s%s %dx%d\n", state, e.Status, e.RootID, modeSuffix, e.Width, e.Height)
			default:
				extra := ""
				if e.DiffPath != "" {
					extra = " diff=" + e.DiffPath
				}
				fmt.Fprintf(stdout, "%-5s %-9s %s%s %.2f%% (%d px)%s\n", state, e.Status, e.RootID, modeSuffix, e.Similarity*100, e.DiffPixels, extra)
			}
		}
		fmt.Fprintf(stdout, "diff: %d/%d passed (%d unchanged, %d changed, %d added, %d removed) renderer=%s\n",
			report.Summary.Passed, report.Summary.Total, report.Summary.Unchanged, report.Summary.Changed, report.Summary.Added, report.Summary.Removed, report.Renderer)
	}

	if !report.OK {
		return fmt.Errorf("diff visual reprovado (%d/%d quadros falharam; similaridade mínima %.2f%% < %.2f%%)",
			report.Summary.Failed, report.Summary.Total, report.Summary.MinSimilaritySeen*100, report.MinSimilarity*100)
	}
	return nil
}

func tryOpenDiffSidecar(dataDir string, stderr io.Writer) (*server.Chrome, bool) {
	bin, err := render.FindBinary()
	if err != nil {
		return nil, false
	}
	shot := &server.Chrome{
		Shapes: fonts.FromEnv(dataDir),
		Log:    func(m string) { fmt.Fprintf(stderr, "[paprika] %s\n", m) },
	}
	shot.Render = render.New(bin)
	shot.Render.Stderr = stderr
	shot.Render.FontData = shot.FontData
	return shot, true
}

func loadDiffDocs(o diffOptions, stdin io.Reader, stderr io.Writer) (base, head *core.Document, baseLabel, headLabel, dataDir string, err error) {
	usingGit := strings.TrimSpace(o.GitRef) != ""
	usingDB := strings.TrimSpace(o.DB) != "" || strings.TrimSpace(o.From) != ""

	if usingGit && usingDB {
		return nil, nil, "", "", "", usageError{message: "não combine --git com --db/--from"}
	}

	switch {
	case usingGit:
		if len(o.Args) != 1 {
			return nil, nil, "", "", "", usageError{message: "uso: paprika diff --git REF ARQUIVO.paprika.json [opções]"}
		}
		return loadGitDiffDocs(o.GitRef, o.Args[0])

	case usingDB:
		if len(o.Args) != 0 {
			return nil, nil, "", "", "", usageError{message: "uso: paprika diff --db BANCO [--doc ID] --from PASSO [--to PASSO]"}
		}
		if strings.TrimSpace(o.From) == "" {
			return nil, nil, "", "", "", usageError{message: "--from é obrigatório no modo --db (ex.: --from -1 ou --from 0)"}
		}
		dbPath := o.DB
		if dbPath == "" {
			dbPath = defaultDB()
		}
		return loadHistoryDiffDocs(dbPath, o.Doc, o.From, o.To, stdin, stderr)

	default:
		if len(o.Args) != 2 {
			return nil, nil, "", "", "", usageError{message: "uso: paprika diff BASE.paprika.json HEAD.paprika.json (ou use --git REF ARQUIVO / --db BANCO --from PASSO)"}
		}
		baseRaw, err := os.ReadFile(o.Args[0])
		if err != nil {
			return nil, nil, "", "", "", err
		}
		headRaw, err := os.ReadFile(o.Args[1])
		if err != nil {
			return nil, nil, "", "", "", err
		}
		base, err = versiondiff.ParseDocumentJSON(baseRaw)
		if err != nil {
			return nil, nil, "", "", "", fmt.Errorf("%s: %w", o.Args[0], err)
		}
		head, err = versiondiff.ParseDocumentJSON(headRaw)
		if err != nil {
			return nil, nil, "", "", "", fmt.Errorf("%s: %w", o.Args[1], err)
		}
		absHead, _ := filepath.Abs(o.Args[1])
		return base, head, o.Args[0], o.Args[1], filepath.Dir(absHead), nil
	}
}

func loadGitDiffDocs(refSpec, filePath string) (*core.Document, *core.Document, string, string, string, error) {
	ctx := context.Background()
	absFile, err := filepath.Abs(filePath)
	if err != nil {
		return nil, nil, "", "", "", err
	}
	dir := filepath.Dir(absFile)
	repoRootBytes, err := exec.CommandContext(ctx, "git", "-C", dir, "rev-parse", "--show-toplevel").Output() //nolint:gosec // dir comes from operator CLI path
	if err != nil {
		return nil, nil, "", "", "", fmt.Errorf("git rev-parse em %s falhou: %w", dir, err)
	}
	repoRoot := strings.TrimSpace(string(repoRootBytes))
	rel, err := filepath.Rel(repoRoot, absFile)
	if err != nil {
		return nil, nil, "", "", "", err
	}
	gitRel := filepath.ToSlash(rel)

	baseRef := strings.TrimSpace(refSpec)
	headRef := ""
	if idx := strings.Index(baseRef, ".."); idx >= 0 {
		rest := strings.TrimPrefix(baseRef[idx+2:], ".")
		headRef = strings.TrimSpace(rest)
		baseRef = strings.TrimSpace(baseRef[:idx])
	}
	if baseRef == "" {
		return nil, nil, "", "", "", usageError{message: "--git precisa de uma referência base (ex.: --git origin/main ou --git HEAD~1..HEAD)"}
	}
	if strings.HasPrefix(baseRef, "-") || strings.HasPrefix(headRef, "-") {
		return nil, nil, "", "", "", usageError{message: "referência git inválida (não pode começar com '-')"}
	}

	baseRaw, err := gitShowFile(ctx, repoRoot, baseRef, gitRel)
	if err != nil {
		return nil, nil, "", "", "", err
	}
	var headRaw []byte
	headLabel := filePath
	if headRef != "" {
		headRaw, err = gitShowFile(ctx, repoRoot, headRef, gitRel)
		if err != nil {
			return nil, nil, "", "", "", err
		}
		headLabel = headRef + ":" + gitRel
	} else {
		headRaw, err = os.ReadFile(absFile)
		if err != nil {
			return nil, nil, "", "", "", err
		}
	}

	base, err := versiondiff.ParseDocumentJSON(baseRaw)
	if err != nil {
		return nil, nil, "", "", "", fmt.Errorf("%s:%s: %w", baseRef, gitRel, err)
	}
	head, err := versiondiff.ParseDocumentJSON(headRaw)
	if err != nil {
		return nil, nil, "", "", "", fmt.Errorf("%s: %w", headLabel, err)
	}
	return base, head, baseRef + ":" + gitRel, headLabel, dir, nil
}

func gitShowFile(ctx context.Context, repoRoot, ref, gitRel string) ([]byte, error) {
	spec := ref + ":" + gitRel
	cmd := exec.CommandContext(ctx, "git", "-C", repoRoot, "show", spec) //nolint:gosec // ref validated not to start with '-'; CLI operator controls git revision
	out, err := cmd.Output()
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) && len(ee.Stderr) > 0 {
			return nil, fmt.Errorf("git show %s: %s", spec, strings.TrimSpace(string(ee.Stderr)))
		}
		return nil, fmt.Errorf("git show %s: %w", spec, err)
	}
	return out, nil
}

func loadHistoryDiffDocs(dbPath, docID, fromSpec, toSpec string, stdin io.Reader, stderr io.Writer) (*core.Document, *core.Document, string, string, string, error) {
	absDB, _ := filepath.Abs(dbPath)
	conn, err := openKeyed(absDB, stdin, stderr)
	if err != nil {
		return nil, nil, "", "", "", err
	}
	defer conn.Close()

	id := docID
	if id == "" {
		docs, err := server.ListDocuments(conn)
		if err != nil {
			return nil, nil, "", "", "", err
		}
		if len(docs) == 0 {
			return nil, nil, "", "", "", fmt.Errorf("nenhum documento em %s", absDB)
		}
		id = docs[0].ID
	}

	cur, undo, _, err := server.LoadDocumentWithHistory(conn, id)
	if err != nil {
		return nil, nil, "", "", "", err
	}
	base, baseLabel, err := versiondiff.RewindDocument(cur, undo, fromSpec)
	if err != nil {
		return nil, nil, "", "", "", err
	}
	head, headLabel, err := versiondiff.RewindDocument(cur, undo, toSpec)
	if err != nil {
		return nil, nil, "", "", "", err
	}
	return base, head, id + "@" + baseLabel, id + "@" + headLabel, filepath.Dir(absDB), nil
}
