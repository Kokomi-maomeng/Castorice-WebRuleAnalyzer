package scanner

import (
	"context"
	"errors"
	"io"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/browser"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	"github.com/chromedp/chromedp"
)

var devToolsPath = regexp.MustCompile(`(?i)^/devtools/browser/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)

func readDevToolsPort(profile string) (uint16, string) {
	f, err := os.Open(filepath.Join(profile, "DevToolsActivePort"))
	if err != nil {
		return 0, ""
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 256))
	fields := strings.Fields(string(data))
	if err != nil || len(data) == 256 || len(fields) != 2 || !devToolsPath.MatchString(fields[1]) {
		return 0, ""
	}
	port, err := strconv.ParseUint(fields[0], 10, 16)
	if err != nil {
		return 0, ""
	}
	return uint16(port), fields[1]
}

type scanBrowser struct {
	endpoint  string
	tab       context.Context
	close     func() error
	cleanExit func() bool
}

type browserLaunch struct {
	executable, profile, crashDir, proxy string
	headless                             bool
}

func (b browserLaunch) flags() []string {
	flags := []string{
		"--user-data-dir=" + b.profile,
		"--proxy-server=http://" + b.proxy,
		"--proxy-bypass-list=<-loopback>",
		"--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
		"--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
		"--disable-quic",
		"--disable-extensions",
		"--disable-background-networking",
		"--disable-sync",
		"--window-size=1360,900",
		"--crash-dumps-dir=" + b.crashDir,
		"--disable-crash-reporter",
	}
	if b.headless {
		flags = append(flags, "--headless")
	}
	return flags
}

// Protocol diagnostics may contain unredacted URLs. Task failures are logged separately.
var quietBrowser = chromedp.WithErrorf(func(string, ...any) {})

func browserFailure(code, message string, err error) *security.Failure {
	if errors.Is(err, browser.ErrPermission) || errors.Is(err, os.ErrPermission) {
		return security.Fail("browser_permission", "browser", "采集浏览器没有执行权限", "请确认当前用户有权运行所选浏览器。", "", err)
	}
	if runtime.GOOS == "linux" && err != nil {
		detail := strings.ToLower(err.Error())
		if strings.Contains(detail, "missing x server") || strings.Contains(detail, "cannot open display") || strings.Contains(detail, "authorization required") {
			return security.Fail("visible_browser_unavailable", "browser", "当前进程没有可见图形会话", "请在服务端实际图形会话运行预检，或使用后台采集。", "", err)
		}
		if strings.Contains(detail, "sandbox") || strings.Contains(detail, "new namespace") || strings.Contains(detail, "zygote") {
			return security.Fail("browser_sandbox", "browser", "采集浏览器无法启用 Linux 沙箱",
				"请使用普通用户，检查宿主机用户命名空间。Docker 可按部署说明启用随包 AppArmor 配置。", "", err)
		}
	}
	return security.Fail(code, "browser", message, "请在设置中确认采集浏览器可用，或选择其他已安装的浏览器。", "", err)
}

// CheckBrowser opens an empty tab with the same allocator and sandbox used for
// scans. Outbound connections are disabled and the profile is disposable.
func CheckBrowser(ctx context.Context, dir, managedPath string, visible bool) model.BrowserCheck {
	result := model.BrowserCheck{Version: model.Version, VisibleSupported: browser.VisibleSupported()}
	failed := func(err error) model.BrowserCheck {
		result.Diagnostic = security.Explain(err)
		return result
	}
	if err := browser.CheckSandboxUser(); err != nil {
		return failed(security.Fail("browser_sandbox", "browser", err.Error(), "请以采集服务的普通用户执行预检。", "", nil))
	}
	if visible && !result.VisibleSupported {
		return failed(security.Fail("visible_browser_unavailable", "browser", "当前进程没有可见图形会话", "请在服务端实际图形会话运行预检，或使用后台采集。", "", nil))
	}
	executable, err := browser.ManagedPath(managedPath)
	if err == nil && executable == "" {
		executable, err = browser.Find("")
	}
	if err != nil {
		return failed(browserFailure("browser_start_failed", "未找到可用的采集浏览器", err))
	}
	result.Browser = filepath.Base(executable)
	profile, err := os.MkdirTemp(dir, "doctor-")
	if err != nil {
		return failed(browserFailure("profile_error", "无法创建预检目录，请检查权限", err))
	}
	defer removeProfile(profile)
	proxy, err := security.StartProxy(ctx, security.Policy{
		Blocked: []netip.Prefix{netip.MustParsePrefix("0.0.0.0/0"), netip.MustParsePrefix("::/0")},
		Resolver: &net.Resolver{PreferGo: true, Dial: func(context.Context, string, string) (net.Conn, error) {
			return nil, errors.New("浏览器预检关闭联网")
		}},
	}, nil)
	if err != nil {
		return failed(browserFailure("proxy_error", "无法启动预检代理", err))
	}
	defer proxy.Close()
	session, err := openScanBrowser(ctx, browserLaunch{
		executable: executable, profile: profile, crashDir: profile, proxy: proxy.Address, headless: !visible,
	})
	if err != nil {
		return failed(err)
	}
	defer session.close()
	if _, err := chromedp.Run(session.tab, chromedp.Title()); err != nil {
		return failed(browserFailure("browser_cdp_failed", "采集浏览器预检未就绪", err))
	}
	result.Ready = true
	return result
}
