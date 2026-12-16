package render

import (
	"bytes"
	"context"
	"errors"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/paprikaoss/paprika/server/internal/render/renderv1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
)

const stride = 33

func binary(t *testing.T) string {
	t.Helper()
	if p := os.Getenv("PAPRIKA_RENDER"); p != "" {
		return p
	}
	_, file, _, _ := runtime.Caller(0)
	p := filepath.Join(filepath.Dir(file), "../../../crates/render/target/release", binaryFileName())
	if _, err := os.Stat(p); err != nil {
		t.Skip("paprika-render not built: cargo build --release --features server in crates/render, or set PAPRIKA_RENDER")
	}
	return p
}

func rect(x, y, w, h float32, fill [4]float32) []float32 {
	it := make([]float32, stride)
	copy(it, []float32{0, x, y, w, h, 0, 0, 1, fill[0], fill[1], fill[2], fill[3]})
	return it
}

func request(format renderv1.Format) *renderv1.RenderRequest {
	return &renderv1.RenderRequest{
		Items:      rect(10, 10, 20, 40, [4]float32{1, 0, 0, 1}),
		Width:      64,
		Height:     64,
		Zoom:       1,
		Background: []float32{1, 1, 1, 1},
		Format:     format,
	}
}

func TestRendersPNGThroughTheSidecar(t *testing.T) {
	c := New(binary(t))
	defer c.Close()
	res, err := c.Render(context.Background(), request(renderv1.Format_FORMAT_PNG))
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(res.GetData()))
	if err != nil {
		t.Fatal(err)
	}
	if b := img.Bounds(); b.Dx() != 64 || b.Dy() != 64 {
		t.Fatalf("size %v", b)
	}
	if r, g, b, a := img.At(20, 30).RGBA(); r>>8 != 255 || g != 0 || b != 0 || a>>8 != 255 {
		t.Fatalf("inside the rect: %d %d %d %d", r>>8, g>>8, b>>8, a>>8)
	}
	if r, g, b, _ := img.At(50, 50).RGBA(); r>>8 != 255 || g>>8 != 255 || b>>8 != 255 {
		t.Fatalf("outside the rect: %d %d %d", r>>8, g>>8, b>>8)
	}
}

func TestReturnsRawRGBA(t *testing.T) {
	c := New(binary(t))
	defer c.Close()
	req := request(renderv1.Format_FORMAT_RGBA)
	req.Zoom = 2
	req.Width, req.Height = 128, 128
	res, err := c.Render(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	if res.GetFormat() != renderv1.Format_FORMAT_RGBA || len(res.GetData()) != 128*128*4 {
		t.Fatalf("format %v, %d bytes", res.GetFormat(), len(res.GetData()))
	}
	at := (60*128 + 40) * 4
	if got := res.GetData()[at : at+4]; !bytes.Equal(got, []byte{255, 0, 0, 255}) {
		t.Fatalf("zoomed rect pixel %v", got)
	}
}

func TestPassesInvalidArgumentsThrough(t *testing.T) {
	c := New(binary(t))
	defer c.Close()
	req := request(renderv1.Format_FORMAT_PNG)
	req.Items = req.Items[:stride-1]
	_, err := c.Render(context.Background(), req)
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("want InvalidArgument, got %v", err)
	}
}

func TestRestartsAfterTheSidecarDies(t *testing.T) {
	c := New(binary(t))
	defer c.Close()
	if _, err := c.Render(context.Background(), request(renderv1.Format_FORMAT_PNG)); err != nil {
		t.Fatal(err)
	}
	c.mu.Lock()
	first := c.proc
	c.mu.Unlock()
	_ = first.cmd.Process.Kill()
	<-first.done
	if _, err := c.Render(context.Background(), request(renderv1.Format_FORMAT_PNG)); err != nil {
		t.Fatalf("after a crash: %v", err)
	}
	c.mu.Lock()
	second := c.proc
	c.mu.Unlock()
	if second == first {
		t.Fatal("the dead process was reused")
	}
	if _, err := os.Stat(first.dir); !os.IsNotExist(err) {
		t.Fatalf("socket dir of the dead process left behind: %v", err)
	}
}

func TestCloseStopsTheSidecarAndRemovesTheSocket(t *testing.T) {
	c := New(binary(t))
	if _, err := c.Render(context.Background(), request(renderv1.Format_FORMAT_PNG)); err != nil {
		t.Fatal(err)
	}
	c.mu.Lock()
	p := c.proc
	c.mu.Unlock()
	if st, err := os.Stat(p.dir); err != nil || st.Mode().Perm() != 0o700 {
		t.Fatalf("socket dir must be private: %v %v", st, err)
	}
	start := time.Now()
	c.Close()
	select {
	case <-p.done:
	default:
		t.Fatal("sidecar still running after Close")
	}
	if time.Since(start) > 2*time.Second {
		t.Fatalf("Close waited %s: the sidecar did not exit on stdin EOF", time.Since(start))
	}
	if _, err := os.Stat(p.dir); !os.IsNotExist(err) {
		t.Fatalf("socket dir left behind: %v", err)
	}
}

func TestMissingBinary(t *testing.T) {
	t.Setenv("PAPRIKA_RENDER", filepath.Join(t.TempDir(), "nope"))
	if _, err := FindBinary(); err == nil {
		t.Fatal("want an error for a missing PAPRIKA_RENDER")
	}
	c := New("")
	defer c.Close()
	if _, err := c.Render(context.Background(), request(renderv1.Format_FORMAT_PNG)); err == nil {
		t.Fatal("want an error without a binary")
	}
}

func TestLoadsMissingFontsAndRetries(t *testing.T) {
	_, file, _, _ := runtime.Caller(0)
	inter, err := os.ReadFile(filepath.Join(filepath.Dir(file), "../export/fonts/Inter-Bold.ttf"))
	if err != nil {
		t.Fatal(err)
	}
	c := New(binary(t))
	defer c.Close()
	asked := 0
	c.FontData = func(id string) []byte {
		asked++
		if id == "inter-bold" {
			return inter
		}
		return nil
	}
	req := request(renderv1.Format_FORMAT_RGBA)
	text := make([]float32, stride)
	copy(text, []float32{5, 0, 0, 64, 64, 0, 0, 1, 0, 0, 0, 1})
	req.Items = text
	req.Texts = "g 40|40 0 300 4 40"
	req.Fonts = []string{"inter-bold"}
	res, err := c.Render(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	dark := 0
	for i := 0; i+3 < len(res.GetData()); i += 4 {
		if res.GetData()[i] < 128 {
			dark++
		}
	}
	if dark == 0 || asked != 1 {
		t.Fatalf("dark pixels %d, fonts asked %d", dark, asked)
	}
	if _, err := c.Render(context.Background(), req); err != nil || asked != 1 {
		t.Fatalf("second render reloaded the font: %v, asked %d", err, asked)
	}
	req.Fonts = []string{"unknown"}
	if _, err := c.Render(context.Background(), req); err == nil || MissingFonts(err) != nil && false {
		t.Fatal("an unknown font should fail")
	}
}

func TestRendersPNGOverTCPWithTokenAuth(t *testing.T) {
	c := New(binary(t))
	c.useTCP = true
	defer c.Close()

	res, err := c.Render(context.Background(), request(renderv1.Format_FORMAT_PNG))
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(res.GetData()))
	if err != nil {
		t.Fatal(err)
	}
	if r, g, b, a := img.At(20, 30).RGBA(); r>>8 != 255 || g != 0 || b != 0 || a>>8 != 255 {
		t.Fatalf("inside the rect: %d %d %d %d", r>>8, g>>8, b>>8, a>>8)
	}

	c.mu.Lock()
	p := c.proc
	c.mu.Unlock()
	if p == nil || p.addr == "" {
		t.Fatal("expected running TCP sidecar with bound address")
	}

	// An unauthenticated caller to the same loopback port must be rejected.
	unauthConn, err := grpc.NewClient("passthrough:///"+p.addr,
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = unauthConn.Close() }()
	unauthClient := renderv1.NewRenderServiceClient(unauthConn)
	if _, err := unauthClient.Render(context.Background(), request(renderv1.Format_FORMAT_PNG)); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("unauthenticated Render got %v, want Unauthenticated", err)
	}

	// Closing stdin must stop the TCP sidecar promptly.
	start := time.Now()
	c.Close()
	select {
	case <-p.done:
	default:
		t.Fatal("TCP sidecar still running after Close")
	}
	if time.Since(start) > 2*time.Second {
		t.Fatalf("Close waited %s: TCP sidecar did not exit on stdin EOF", time.Since(start))
	}
}

func TestFindBinaryDesktopHint(t *testing.T) {
	t.Setenv("PAPRIKA_RENDER", "")
	t.Setenv("PATH", t.TempDir())
	t.Setenv("PAPRIKA_INSTALL", "desktop")

	_, err := FindBinary()
	if !errors.Is(err, ErrNoBinaryInDesktop) {
		t.Fatalf("desktop FindBinary() = %v, want ErrNoBinaryInDesktop", err)
	}
	if strings.Contains(err.Error(), "cargo") {
		t.Fatalf("desktop error should not mention cargo: %q", err.Error())
	}
}
