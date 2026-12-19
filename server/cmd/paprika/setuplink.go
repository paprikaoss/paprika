package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/paprikaoss/paprika/server/internal/server"
)

type setupLinkOptions struct {
	Port int
	Open string
}

func newSetupLinkCmd(h handlers) *cobra.Command {
	var o setupLinkOptions
	cmd := &cobra.Command{
		Use:   "setup-link",
		Short: "Mostra um link de uso único para a primeira configuração do login (Docker)",
		Long: "Pede ao servidor que está rodando neste computador um link de uso único, válido por 10 minutos, que\n" +
			"reserva a primeira configuração do login para o navegador que abrir. Só responde a um\n" +
			"processo no loopback do servidor: no Docker, rode dentro do container\n" +
			"(docker compose exec paprika /app/paprika setup-link) e abra o link no navegador do host. Nada vai para o log.",
		Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := validPort(o.Port); err != nil || o.Port == 0 {
				return usageError{message: fmt.Sprintf("porta inválida: %d", o.Port)}
			}
			return h.setupLink(o)
		},
	}
	cmd.Flags().IntVarP(&o.Port, "port", "p", 4777, "Porta do servidor neste computador (no Docker, a de dentro do container)")
	cmd.Flags().StringVar(&o.Open, "open", "", "Endereço que o navegador usa para abrir o Paprika (padrão: http://localhost:<porta>)")
	return cmd
}

var errNoLogin = errors.New("o servidor não respondeu ao estado de autenticação esperado: não há primeira configuração para reservar")

func loginIsOn(client *http.Client, base string) error {
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, base+"/api/auth/state", nil)
	if err != nil {
		return err
	}
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("não achei o Paprika em %s: ele está rodando? No Docker, rode este comando dentro do container (docker compose exec paprika /app/paprika setup-link)", base)
	}
	defer res.Body.Close()
	var state struct {
		Login bool `json:"login"`
	}
	if res.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&state) != nil || !state.Login {
		return errNoLogin
	}
	return nil
}

func runSetupLink(o setupLinkOptions, stdout, stderr io.Writer, client *http.Client) error {
	base := "http://127.0.0.1:" + strconv.Itoa(o.Port)
	if err := loginIsOn(client, base); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, base+server.SetupLinkPath, nil)
	if err != nil {
		return err
	}
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("não achei o Paprika em %s: ele está rodando? No Docker, rode este comando dentro do container (docker compose exec paprika /app/paprika setup-link)", base)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	var body struct {
		Path      string `json:"path"`
		ExpiresAt string `json:"expiresAt"`
		Error     string `json:"error"`
	}
	_ = json.Unmarshal(data, &body)
	switch {
	case res.StatusCode == http.StatusOK && strings.HasPrefix(body.Path, "/?"):
	case body.Error != "":
		return fmt.Errorf("o servidor recusou o link (%d): %s", res.StatusCode, body.Error)
	default:
		return fmt.Errorf("resposta inesperada do servidor: %d", res.StatusCode)
	}
	open := strings.TrimRight(o.Open, "/")
	if open == "" {
		open = "http://localhost:" + strconv.Itoa(o.Port)
	}
	until := body.ExpiresAt
	if t, err := time.Parse(time.RFC3339, body.ExpiresAt); err == nil {
		until = t.Local().Format("15:04 MST")
	}
	fmt.Fprintf(stderr, "Abra este link no navegador para criar o perfil do dono. Ele funciona uma vez e vale 10 minutos (até %s):\n", until)
	fmt.Fprintln(stdout, open+body.Path)
	return nil
}
