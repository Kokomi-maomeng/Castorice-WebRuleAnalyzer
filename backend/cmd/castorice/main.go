package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/app"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/browser"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/desktop"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/scanner"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
)

func main() {
	serverMode := flag.Bool("server", false, "开发/独立 HTTP 服务；默认启动 Windows 桌面窗口")
	desktopMode := flag.Bool("desktop", false, "启动原生桌面窗口")
	worker := flag.String("desktop-worker", "", "内部监督进程使用")
	address := flag.String("listen", "127.0.0.1:19110", "服务模式回环地址")
	dataDir := flag.String("data-dir", "", "仅独立服务模式可指定；桌面模式固定在 EXE 旁 data")
	noOpen := flag.Bool("no-open", false, "服务模式不打开外部浏览器")
	devOrigin := flag.String("dev-origin", "", "Vite 开发来源")
	publicURL := flag.String("public-url", "", "容器/反向代理的精确界面来源，启用单用户访问认证")
	accessFile := flag.String("access-password-file", "", "服务访问密码文件；设定 public-url 时默认自动生成到数据目录")
	browserPath := flag.String("browser-path", "", "由服务管理员指定 Chrome、Edge 或 Chromium 的绝对路径")
	denyCIDRs := flag.String("deny-cidr", "", "额外禁止采集的组织地址范围，逗号分隔的 CIDR")
	testAllow := flag.String("test-allow-loopback", "", "仅测试：精确回环 IP:端口")
	testMap := flag.String("test-map-loopback", "", "仅测试：精确 *.test:端口=回环IP")
	version := flag.Bool("version", false, "显示版本")
	doctor := flag.Bool("doctor", false, "启动空白采集浏览器，检查可用性和沙箱")
	doctorVisible := flag.Bool("doctor-visible", false, "以可见模式运行浏览器预检")
	if len(os.Args) > 1 && (os.Args[1] == "-h" || os.Args[1] == "-help" || os.Args[1] == "--help") {
		localize := desktop.StartupText("")
		flag.VisitAll(func(f *flag.Flag) { f.Usage = localize(f.Usage) })
	}
	flag.Parse()
	if *version {
		fmt.Println("Castorice-WebRuleAnalyzer " + model.Version)
		return
	}
	if *doctor {
		if err := runDoctor(*dataDir, *browserPath, *doctorVisible); err != nil {
			fmt.Fprintln(os.Stderr, desktop.StartupText(*dataDir)(err.Error()))
			os.Exit(1)
		}
		return
	}
	var err error
	if *worker != "" {
		err = desktop.Worker(*worker)
	} else if *serverMode || !*desktopMode && runtime.GOOS != "windows" {
		err = runServer(app.Options{Address: *address, DataDir: *dataDir, DevOrigin: *devOrigin, PublicURL: *publicURL, AccessPasswordFile: *accessFile, BrowserPath: *browserPath}, *testAllow, *testMap, *denyCIDRs, *noOpen)
	} else {
		err = desktop.Supervisor()
	}
	if err != nil {
		if *worker != "" {
			fmt.Fprintln(os.Stderr, err.Error())
			desktop.RecordWorkerError(err)
		}
		localize := desktop.StartupText(*dataDir)
		slog.Error(localize("应用退出"), "error", localize(err.Error()))
		if !*serverMode && *worker == "" {
			desktop.Alert(localize(err.Error()))
		}
		os.Exit(1)
	}
}

func runDoctor(dataDir, browserPath string, visible bool) error {
	if dataDir == "" {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		dataDir = filepath.Join(filepath.Dir(exe), "data")
	}
	dir, err := storage.PrepareDataDir(dataDir)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	result := scanner.CheckBrowser(ctx, dir, browserPath, visible)
	if err := json.NewEncoder(os.Stdout).Encode(result); err != nil {
		return err
	}
	if !result.Ready {
		return errors.New("采集浏览器未通过预检")
	}
	return nil
}
func runServer(options app.Options, testAllow, testMap, denyCIDRs string, noOpen bool) error {
	if options.DataDir == "" {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		options.DataDir = filepath.Join(filepath.Dir(exe), "data")
	}
	policy := security.Policy{TestAllow: map[string]bool{}, TestMappings: map[string]netip.Addr{}}
	if denyCIDRs != "" {
		for _, raw := range strings.Split(denyCIDRs, ",") {
			prefix, err := netip.ParsePrefix(strings.TrimSpace(raw))
			if err != nil || prefix.Addr().Is4In6() {
				return errors.New("--deny-cidr 需要逗号分隔的 IPv4 或 IPv6 CIDR")
			}
			policy.Blocked = append(policy.Blocked, prefix.Masked())
		}
	}
	if testMap != "" {
		for _, entry := range strings.Split(testMap, ",") {
			name, rawIP, ok := strings.Cut(entry, "=")
			host, port, e := net.SplitHostPort(name)
			ip, pe := netip.ParseAddr(rawIP)
			if !ok || e != nil || pe != nil || !ip.IsLoopback() || !strings.HasSuffix(host, ".test") || strings.Contains(host, "*") || port == "" {
				return errors.New("测试映射必须是精确 *.test:端口=回环IP")
			}
			policy.TestMappings[name] = ip
		}
	}
	if testAllow != "" {
		for _, entry := range strings.Split(testAllow, ",") {
			host, port, e := net.SplitHostPort(entry)
			ip, pe := netip.ParseAddr(host)
			if e != nil || pe != nil || !ip.IsLoopback() || port == "" {
				return errors.New("测试白名单必须是精确回环 IP:端口")
			}
			policy.TestAllow[entry] = true
		}
	}
	options.Policy = policy
	s, err := app.Start(options)
	if err != nil {
		return err
	}
	defer s.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	localize := desktop.StartupText(options.DataDir)
	fmt.Printf(localize("Castorice-WebRuleAnalyzer %s · Web分流规则分析器\n界面: %s\n数据: %s\n"), model.Version, s.URL, options.DataDir)
	if s.AccessConfigured {
		fmt.Println(localize("访问用户为 castorice。密码位于数据目录的 access-password 或启动参数指定的文件。"))
	}
	if !noOpen {
		if err = browser.OpenURL(s.URL); err != nil {
			slog.Warn(localize("自动打开失败"), "error", err)
		}
	}
	select {
	case <-ctx.Done():
		return nil
	case err = <-s.Done():
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	}
}
