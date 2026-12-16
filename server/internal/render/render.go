package render

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/paprikaoss/paprika/server/internal/render/renderv1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/backoff"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/status"
)

const BinaryName = "paprika-render"

const (
	readyTimeout   = 10 * time.Second
	defaultTimeout = 60 * time.Second
	maxMessage     = 256 * 1024 * 1024
	tokenHeader    = "x-paprika-token"
	listenPrefix   = "listen "
)

var ErrNoBinary = errors.New("paprika-render not found: build crates/render (cargo build --release --features server) and put paprika-render next to paprika, or set PAPRIKA_RENDER")

var ErrNoBinaryInDesktop = errors.New("paprika-render not found next to paprika in the desktop app: reinstall Paprika or set PAPRIKA_RENDER")

func binaryFileName() string {
	if runtime.GOOS == "windows" {
		return BinaryName + ".exe"
	}
	return BinaryName
}

func FindBinary() (string, error) {
	if p := os.Getenv("PAPRIKA_RENDER"); p != "" {
		if _, err := os.Stat(p); err != nil {
			return "", fmt.Errorf("PAPRIKA_RENDER=%s: %w", p, err)
		}
		return p, nil
	}
	if exe, err := os.Executable(); err == nil {
		p := filepath.Join(filepath.Dir(exe), binaryFileName())
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p, nil
		}
	}
	if p, err := exec.LookPath(BinaryName); err == nil {
		return p, nil
	}
	if os.Getenv("PAPRIKA_INSTALL") == "desktop" {
		return "", ErrNoBinaryInDesktop
	}
	return "", ErrNoBinary
}

type Client struct {
	Bin      string
	Stderr   io.Writer
	FontData func(id string) []byte

	useTCP bool

	mu   sync.Mutex
	proc *process
}

type process struct {
	cmd      *exec.Cmd
	stdin    io.WriteCloser
	dir      string
	addr     string
	conn     *grpc.ClientConn
	client   renderv1.RenderServiceClient
	done     chan struct{}
	stopOnce sync.Once
}

type tokenCreds struct{ token string }

func (t tokenCreds) GetRequestMetadata(context.Context, ...string) (map[string]string, error) {
	return map[string]string{tokenHeader: t.token}, nil
}

func (tokenCreds) RequireTransportSecurity() bool { return false }

func New(bin string) *Client { return &Client{Bin: bin} }

func (c *Client) Render(ctx context.Context, req *renderv1.RenderRequest) (*renderv1.RenderResponse, error) {
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, defaultTimeout)
		defer cancel()
	}
	for attempt := 0; ; attempt++ {
		p, err := c.running(ctx)
		if err != nil {
			return nil, err
		}
		res, err := p.client.Render(ctx, req)
		if err == nil {
			return res, nil
		}
		if missing := MissingFonts(err); missing != nil && attempt < 2 {
			if lerr := c.loadFonts(ctx, p, missing); lerr != nil {
				return nil, lerr
			}
			continue
		}
		if status.Code(err) != codes.Unavailable || attempt > 0 || ctx.Err() != nil {
			return nil, err
		}
		c.drop(p)
	}
}

const missingFontsPrefix = "fonts not loaded: "

func MissingFonts(err error) []string {
	st, ok := status.FromError(err)
	if !ok || st.Code() != codes.NotFound || !strings.HasPrefix(st.Message(), missingFontsPrefix) {
		return nil
	}
	return strings.Split(strings.TrimPrefix(st.Message(), missingFontsPrefix), ",")
}

func (c *Client) loadFonts(ctx context.Context, p *process, ids []string) error {
	for _, id := range ids {
		var data []byte
		if c.FontData != nil {
			data = c.FontData(id)
		}
		if data == nil {
			return fmt.Errorf("font %s is not known to the server", id)
		}
		if _, err := p.client.LoadFont(ctx, &renderv1.LoadFontRequest{Id: id, Data: data}); err != nil {
			return fmt.Errorf("load font %s: %w", id, err)
		}
	}
	return nil
}

func (c *Client) Close() {
	c.mu.Lock()
	p := c.proc
	c.proc = nil
	c.mu.Unlock()
	if p != nil {
		p.stop()
	}
}

func (c *Client) running(ctx context.Context) (*process, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.proc != nil {
		select {
		case <-c.proc.done:
			c.proc.stop()
			c.proc = nil
		default:
			return c.proc, nil
		}
	}
	p, err := c.start(ctx)
	if err != nil {
		return nil, err
	}
	c.proc = p
	return p, nil
}

func (c *Client) drop(p *process) {
	c.mu.Lock()
	if c.proc == p {
		c.proc = nil
	}
	c.mu.Unlock()
	p.stop()
}

func (c *Client) start(ctx context.Context) (*process, error) {
	bin := c.Bin
	if bin == "" {
		var err error
		if bin, err = FindBinary(); err != nil {
			return nil, err
		}
	}
	if c.useTCP || runtime.GOOS == "windows" {
		return c.startTCP(ctx, bin)
	}
	return c.startSocket(ctx, bin)
}

func (c *Client) startSocket(ctx context.Context, bin string) (*process, error) {
	dir, err := os.MkdirTemp("", "paprika-render-")
	if err != nil {
		return nil, err
	}
	sock := filepath.Join(dir, "render.sock")
	cmd := exec.CommandContext(context.Background(), bin, "--socket", sock)
	cmd.Stderr = c.Stderr
	stdin, err := cmd.StdinPipe()
	if err != nil {
		_ = os.RemoveAll(dir)
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		_ = os.RemoveAll(dir)
		return nil, fmt.Errorf("starting %s: %w", bin, err)
	}
	p := &process{cmd: cmd, stdin: stdin, dir: dir, done: make(chan struct{})}
	go func() { _ = cmd.Wait(); close(p.done) }()
	conn, err := grpc.NewClient("unix://"+sock,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithDefaultCallOptions(grpc.MaxCallRecvMsgSize(maxMessage), grpc.MaxCallSendMsgSize(maxMessage)),
		grpc.WithConnectParams(grpc.ConnectParams{Backoff: backoff.Config{BaseDelay: 10 * time.Millisecond, Multiplier: 1.6, MaxDelay: time.Second}, MinConnectTimeout: readyTimeout}),
	)
	if err != nil {
		p.stop()
		return nil, err
	}
	p.conn = conn
	p.client = renderv1.NewRenderServiceClient(conn)
	if err := p.waitReady(ctx, bin); err != nil {
		p.stop()
		return nil, err
	}
	return p, nil
}

func randomToken() (string, error) {
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw[:]), nil
}

func (c *Client) startTCP(ctx context.Context, bin string) (*process, error) {
	token, err := randomToken()
	if err != nil {
		return nil, err
	}
	cmd := exec.CommandContext(context.Background(), bin, "--tcp", "127.0.0.1:0", "--token-stdin")
	cmd.Stderr = c.Stderr
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("starting %s: %w", bin, err)
	}
	p := &process{cmd: cmd, stdin: stdin, done: make(chan struct{})}
	go func() { _ = cmd.Wait(); close(p.done) }()

	if _, err := io.WriteString(stdin, token+"\n"); err != nil {
		p.stop()
		return nil, fmt.Errorf("sending auth token to %s: %w", bin, err)
	}

	addrCh := make(chan string, 1)
	errCh := make(chan error, 1)
	go func() {
		sc := bufio.NewScanner(stdout)
		for sc.Scan() {
			line := strings.TrimSpace(sc.Text())
			if rest, ok := strings.CutPrefix(line, listenPrefix); ok {
				select {
				case addrCh <- strings.TrimSpace(rest):
				default:
				}
				break
			}
		}
		if err := sc.Err(); err != nil {
			select {
			case errCh <- err:
			default:
			}
		}
		_, _ = io.Copy(io.Discard, stdout)
	}()

	waitCtx, cancel := context.WithTimeout(ctx, readyTimeout)
	defer cancel()
	var addr string
	select {
	case addr = <-addrCh:
	case err := <-errCh:
		p.stop()
		return nil, fmt.Errorf("reading %s address: %w", bin, err)
	case <-p.done:
		p.stop()
		return nil, fmt.Errorf("%s exited before reporting its address", bin)
	case <-waitCtx.Done():
		p.stop()
		return nil, fmt.Errorf("%s did not report its address in %s: %w", bin, readyTimeout, waitCtx.Err())
	}

	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		p.stop()
		return nil, fmt.Errorf("%s reported invalid address %q: %w", bin, addr, err)
	}
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
		p.stop()
		return nil, fmt.Errorf("%s reported non-loopback address %q", bin, addr)
	}
	p.addr = addr

	conn, err := grpc.NewClient("passthrough:///"+addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithPerRPCCredentials(tokenCreds{token: token}),
		grpc.WithDefaultCallOptions(grpc.MaxCallRecvMsgSize(maxMessage), grpc.MaxCallSendMsgSize(maxMessage)),
		grpc.WithConnectParams(grpc.ConnectParams{Backoff: backoff.Config{BaseDelay: 10 * time.Millisecond, Multiplier: 1.6, MaxDelay: time.Second}, MinConnectTimeout: readyTimeout}),
	)
	if err != nil {
		p.stop()
		return nil, err
	}
	p.conn = conn
	p.client = renderv1.NewRenderServiceClient(conn)
	if err := p.waitReady(ctx, bin); err != nil {
		p.stop()
		return nil, err
	}
	return p, nil
}

func (p *process) waitReady(ctx context.Context, bin string) error {
	ctx, cancel := context.WithTimeout(ctx, readyTimeout)
	defer cancel()
	health := healthpb.NewHealthClient(p.conn)
	for {
		res, err := health.Check(ctx, &healthpb.HealthCheckRequest{Service: renderv1.RenderService_ServiceDesc.ServiceName})
		if err == nil && res.GetStatus() == healthpb.HealthCheckResponse_SERVING {
			return nil
		}
		select {
		case <-p.done:
			return fmt.Errorf("%s exited before it was ready", bin)
		case <-ctx.Done():
			return fmt.Errorf("%s did not get ready in %s: %w", bin, readyTimeout, ctx.Err())
		case <-time.After(20 * time.Millisecond):
		}
	}
}

func (p *process) stop() {
	p.stopOnce.Do(func() {
		if p.conn != nil {
			_ = p.conn.Close()
		}
		_ = p.stdin.Close()
		select {
		case <-p.done:
		case <-time.After(2 * time.Second):
			_ = p.cmd.Process.Kill()
			<-p.done
		}
		if p.dir != "" {
			_ = os.RemoveAll(p.dir)
		}
	})
}
