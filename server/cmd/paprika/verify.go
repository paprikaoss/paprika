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
	cmd := &cobra.Command{
		Use:   "verify",
		Short: "Verificação visual contra pranchas de design",
		Long:  "Renderiza e confere referências visuais a partir de manifestos de pranchas (PAP-A-150).",
	}
	cmd.AddCommand(newVerifyRefsCmd(h))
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
