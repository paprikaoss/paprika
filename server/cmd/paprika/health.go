package main

import (
	"context"
	"fmt"
	"io"
	"net"
	"os"
	"strconv"
	"time"

	"github.com/spf13/cobra"
)

type healthOptions struct {
	Port int
}

const healthProbeTimeout = 4 * time.Second

func newHealthCmd(h handlers) *cobra.Command {
	var port int
	cmd := &cobra.Command{
		Use:   "health [porta]",
		Short: "Verifica se o servidor responde em /api/health",
		Long: "Sonda GET /api/health em localhost e sai com 0 quando recebe HTTP 200 (usado no HEALTHCHECK do Docker).\n" +
			"A porta vem do argumento, de --port, de $PAPRIKA_HEALTH_PORT ou 4777.",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) > 1 {
				return usageError{message: "uso: paprika health [porta]"}
			}
			return nil
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			portSet := cmd.Flags().Changed("port")
			if portSet && len(args) == 1 {
				return usageError{message: "use --port ou o argumento de porta, não ambos"}
			}
			resolved := port
			if len(args) == 1 {
				p, ok := parseHealthPort(args[0])
				if !ok {
					return usageError{message: fmt.Sprintf("porta inválida: %s", args[0])}
				}
				resolved = p
			} else if !portSet {
				if envPort := os.Getenv("PAPRIKA_HEALTH_PORT"); envPort != "" {
					p, ok := parseHealthPort(envPort)
					if !ok {
						return usageError{message: fmt.Sprintf("PAPRIKA_HEALTH_PORT inválida: %s", envPort)}
					}
					resolved = p
				}
			}
			if resolved < 1 || resolved > 65535 {
				return usageError{message: fmt.Sprintf("porta inválida: %d", resolved)}
			}
			return h.health(healthOptions{Port: resolved})
		},
	}
	cmd.Flags().IntVarP(&port, "port", "p", 4777, "Porta HTTP do servidor (padrão: $PAPRIKA_HEALTH_PORT ou 4777)")
	return cmd
}

func runHealth(o healthOptions) error {
	if !probeHealth(o.Port) {
		return fmt.Errorf("servidor não respondeu 200 em localhost:%d/api/health", o.Port)
	}
	return nil
}

func parseHealthPort(arg string) (int, bool) {
	if arg == "" {
		return 4777, true
	}
	port := 0
	for i := 0; i < len(arg); i++ {
		c := arg[i]
		if c < '0' || c > '9' {
			return 0, false
		}
		port = port*10 + int(c-'0')
		if port > 65535 {
			return 0, false
		}
	}
	if port < 1 {
		return 0, false
	}
	return port, true
}

func buildHealthRequest(port int) string {
	// The server accepts only Host: localhost:<its port> (DNS-rebinding protection).
	return "GET /api/health HTTP/1.0\r\nHost: localhost:" + strconv.Itoa(port) + "\r\nConnection: close\r\n\r\n"
}

func isHealthOKResponse(buf []byte) bool {
	// "HTTP/1.x 200"
	return len(buf) >= 12 &&
		string(buf[:7]) == "HTTP/1." &&
		(buf[7] == '0' || buf[7] == '1') &&
		string(buf[8:12]) == " 200"
}

func probeHealth(port int) bool {
	p := strconv.Itoa(port)
	for _, host := range []string{"127.0.0.1", "::1"} {
		if probeHealthHost(net.JoinHostPort(host, p), port) {
			return true
		}
	}
	return false
}

func probeHealthHost(addr string, port int) bool {
	ctx, cancel := context.WithTimeout(context.Background(), healthProbeTimeout)
	defer cancel()
	conn, err := (&net.Dialer{Timeout: healthProbeTimeout}).DialContext(ctx, "tcp", addr)
	if err != nil {
		return false
	}
	defer func() { _ = conn.Close() }()
	_ = conn.SetDeadline(time.Now().Add(healthProbeTimeout))
	if _, err := io.WriteString(conn, buildHealthRequest(port)); err != nil {
		return false
	}
	var buf [12]byte
	n, _ := io.ReadFull(conn, buf[:])
	return isHealthOKResponse(buf[:n])
}
