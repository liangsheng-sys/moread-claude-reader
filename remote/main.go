// 手机远程连接：用 tsnet 在本进程里起一个 Tailscale 节点，把请求转给本机阅读器的手机入口（server/remote.js）。
// 不装虚拟网卡、不改系统路由 / DNS / 代理，本机网卡上也不开端口：只有同一个 Tailscale 账号下的设备能连。
// 由阅读器启动，状态一行一条 JSON 写到标准输出；标准输入关闭（阅读器退出）时自己结束。
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/envknob"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
)

var outMu sync.Mutex

func emit(v map[string]any) {
	outMu.Lock()
	defer outMu.Unlock()
	json.NewEncoder(os.Stdout).Encode(v)
}

func fatal(err error) {
	emit(map[string]any{"type": "error", "message": err.Error()})
	os.Exit(1)
}

var loginURL = regexp.MustCompile(`https://login\.tailscale\.com/\S+`)

func main() {
	dir := flag.String("dir", "", "状态目录（登录凭据存这里）")
	target := flag.String("target", "", "阅读器手机入口，如 http://127.0.0.1:8849")
	host := flag.String("hostname", "ccreader", "设备名")
	flag.Parse()
	token := os.Getenv("CCREADER_REMOTE_TOKEN")
	backend, err := url.Parse(*target)
	if *dir == "" || token == "" || err != nil || backend.Hostname() != "127.0.0.1" {
		fatal(errors.New("参数不对"))
	}
	if err := os.MkdirAll(*dir, 0o700); err != nil {
		fatal(err)
	}
	envknob.SetNoLogsNoSupport() // 不向 Tailscale 上传运行日志
	log.SetOutput(os.Stderr)

	go func() { // 阅读器退出（哪怕是崩掉）就跟着退出
		io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	}()

	lastURL := ""
	s := &tsnet.Server{Dir: *dir, Hostname: *host}
	s.UserLogf = func(format string, args ...any) {
		// tsnet 每 5 秒重复一次登录地址，只报一次
		for _, a := range args {
			if v, ok := a.(string); ok {
				if u := loginURL.FindString(v); u != "" && u != lastURL {
					lastURL = u
					emit(map[string]any{"type": "login", "url": u})
				}
			}
		}
	}
	st, err := s.Up(context.Background())
	if err != nil {
		fatal(err)
	}
	lc, err := s.LocalClient()
	if err != nil {
		fatal(err)
	}
	me := st.Self.UserID
	dns := strings.TrimSuffix(st.Self.DNSName, ".")
	// 只认自己的名字和地址：别的网站把域名指到这个地址上时（DNS 重绑定），Host 对不上就拒绝
	hosts := map[string]bool{strings.ToLower(dns): true, strings.ToLower(strings.Split(dns, ".")[0]): true}
	ips := []string{}
	for _, ip := range st.TailscaleIPs {
		ips = append(ips, ip.String())
		if ip.Is6() {
			hosts["["+ip.String()+"]"] = true
		} else {
			hosts[ip.String()] = true
		}
	}

	proxy := &httputil.ReverseProxy{
		// 直接连本机，不走系统代理；压缩由阅读器做好了，原样转
		Transport:     &http.Transport{Proxy: nil, DisableCompression: true, MaxIdleConnsPerHost: 16, IdleConnTimeout: 90 * time.Second},
		FlushInterval: -1, // 服务端推送要立刻发出去
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(backend)
			r.Out.Host = r.In.Host
			r.Out.Header.Set("X-CCReader-Remote", token)
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			http.Error(w, "电脑上的阅读器没有响应", http.StatusBadGateway)
		},
	}
	ln, err := s.Listen("tcp", ":80")
	if err != nil {
		fatal(err)
	}
	emit(map[string]any{"type": "ready", "ips": ips, "dns": dns})
	srv := &http.Server{
		ReadHeaderTimeout: 20 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !hosts[strings.ToLower(strings.TrimSuffix(r.Host, ":80"))] {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			who, err := lc.WhoIs(r.Context(), r.RemoteAddr)
			// 别人分享进来的设备、打了标签的设备都不算自己的
			if err != nil || who.Node == nil || who.Node.User != me || who.Node.IsTagged() {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			if r.URL.Path == "/__route" {
				w.Header().Set("Content-Type", "application/json")
				json.NewEncoder(w).Encode(route(r, lc))
				return
			}
			proxy.ServeHTTP(w, r)
		}),
	}
	fatal(srv.Serve(ln))
}

// 这台手机现在走直连还是中继（排查慢的时候用）
func route(r *http.Request, lc *local.Client) map[string]any {
	ap, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return map[string]any{"route": "unknown"}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	p, err := lc.Ping(ctx, ap.Addr(), tailcfg.PingDisco)
	if err != nil {
		return map[string]any{"route": "unknown"}
	}
	if p.Endpoint != "" {
		return map[string]any{"route": "direct", "ms": int(p.LatencySeconds * 1000)}
	}
	return map[string]any{"route": "relay", "region": p.DERPRegionCode, "ms": int(p.LatencySeconds * 1000)}
}
