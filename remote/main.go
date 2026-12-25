// 手机远程连接的可行性测试（feat/mobile 第一步）：用 tsnet 在本进程里起一个 Tailscale 节点，
// 只提供一个测速页。不装虚拟网卡、不改路由和 DNS，也不接触阅读器。
package main

import (
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"flag"
	"io"
	"log"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"time"

	"tailscale.com/envknob"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
)

//go:embed test.html
var page []byte

func main() {
	dir := flag.String("dir", "", "状态目录（登录凭据存这里）")
	verbose := flag.Bool("v", false, "输出 Tailscale 内部日志")
	flag.Parse()
	if *dir == "" {
		log.Fatal("要给 -dir")
	}
	if err := os.MkdirAll(*dir, 0o700); err != nil {
		log.Fatal(err)
	}
	envknob.SetNoLogsNoSupport() // 不向 Tailscale 上传运行日志

	s := &tsnet.Server{Dir: *dir, Hostname: "ccreader", UserLogf: log.Printf}
	if *verbose {
		f, err := os.Create(filepath.Join(*dir, "debug.log"))
		if err != nil {
			log.Fatal(err)
		}
		s.Logf = log.New(f, "", log.LstdFlags).Printf
	}
	defer s.Close()
	st, err := s.Up(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("READY ips=%v dns=%s relay=%s", st.TailscaleIPs, st.Self.DNSName, st.Self.Relay)

	lc, err := s.LocalClient()
	if err != nil {
		log.Fatal(err)
	}
	blob := make([]byte, 1<<20)
	rand.Read(blob) // 随机数据，压缩不了

	// 这台手机现在走直连还是中继
	route := func(r *http.Request) map[string]any {
		out := map[string]any{"route": "unknown"}
		ap, err := netip.ParseAddrPort(r.RemoteAddr)
		if err != nil {
			return out
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		p, err := lc.Ping(ctx, ap.Addr(), tailcfg.PingDisco)
		if err != nil {
			out["error"] = err.Error()
			return out
		}
		if p.Endpoint != "" {
			out["route"] = "direct"
		} else {
			out["route"] = "relay " + p.DERPRegionCode
		}
		out["ms"] = int(p.LatencySeconds * 1000)
		return out
	}
	js := func(w http.ResponseWriter, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(v)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		log.Print("页面打开")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(page)
	})
	mux.HandleFunc("GET /ping", func(w http.ResponseWriter, r *http.Request) { js(w, true) })
	mux.HandleFunc("GET /route", func(w http.ResponseWriter, r *http.Request) { js(w, route(r)) })
	mux.HandleFunc("GET /blob", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(blob)
	})
	mux.HandleFunc("POST /result", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(io.LimitReader(r.Body, 4096))
		log.Printf("RESULT %q", b)
		js(w, true)
	})
	ln, err := s.Listen("tcp", ":80") // 只在 Tailscale 网内监听，本机网卡上不开端口
	if err != nil {
		log.Fatal(err)
	}
	log.Fatal(http.Serve(ln, mux))
}
