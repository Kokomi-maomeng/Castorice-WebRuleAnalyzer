package browser

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

type Candidate struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

func macCandidates(home string) []Candidate {
	roots := []string{"/Applications"}
	if home != "" {
		roots = append(roots, filepath.Join(home, "Applications"))
	}
	var choices []Candidate
	for _, root := range roots {
		for _, app := range []string{"Google Chrome", "Microsoft Edge", "Chromium"} {
			choices = append(choices, Candidate{app, filepath.Join(root, app+".app", "Contents", "MacOS", app)})
		}
	}
	return choices
}
func Detect() []Candidate { paths, _ := detect(); return paths }
func detect() ([]Candidate, bool) {
	denied := false
	paths := []Candidate{}
	switch runtime.GOOS {
	case "windows":
		for _, root := range []string{os.Getenv("PROGRAMFILES"), os.Getenv("PROGRAMFILES(X86)"), os.Getenv("LOCALAPPDATA")} {
			if root != "" {
				paths = append(paths, Candidate{"Google Chrome", filepath.Join(root, "Google", "Chrome", "Application", "chrome.exe")}, Candidate{"Microsoft Edge", filepath.Join(root, "Microsoft", "Edge", "Application", "msedge.exe")}, Candidate{"Chromium", filepath.Join(root, "Chromium", "Application", "chrome.exe")})
			}
		}
	case "darwin":
		home, _ := os.UserHomeDir()
		paths = append(paths, macCandidates(home)...)
	}
	for _, name := range []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "msedge", "chrome"} {
		if p, err := exec.LookPath(name); err == nil {
			paths = append(paths, Candidate{name, p})
		} else if errors.Is(err, os.ErrPermission) {
			denied = true
		} else if runtime.GOOS != "windows" {
			for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
				if !filepath.IsAbs(dir) {
					continue
				}
				if file, e := os.Stat(filepath.Join(dir, name)); errors.Is(e, os.ErrPermission) || (e == nil && file.Mode().IsRegular()) {
					denied = true
					break
				}
			}
		}
	}
	result := []Candidate{}
	seen := map[string]bool{}
	for _, c := range paths {
		if seen[c.Path] {
			continue
		}
		info, err := os.Stat(c.Path)
		if err != nil || !info.Mode().IsRegular() {
			denied = denied || errors.Is(err, os.ErrPermission)
			continue
		}
		if _, err = exec.LookPath(c.Path); err != nil {
			denied = true
			continue
		}
		result = append(result, c)
		seen[c.Path] = true
	}
	return result, denied
}

var ErrPermission = errors.New("采集浏览器没有执行权限")

func Find(explicit string) (string, error) {
	found, denied := detect()
	if explicit != "" {
		for _, candidate := range found {
			if explicit == candidate.Path || runtime.GOOS == "windows" && strings.EqualFold(explicit, candidate.Path) {
				return candidate.Path, nil
			}
		}
		return "", errors.New("所选浏览器不在已检测列表中，请在设置中选择自动检测")
	}
	if len(found) == 0 {
		if denied {
			return "", ErrPermission
		}
		return "", errors.New("未检测到 Chrome、Edge 或 Chromium，请安装其中一个后重试")
	}
	return found[0].Path, nil
}

// ManagedPath is for the process owner (CLI), never for settings or API requests.
func ManagedPath(path string) (string, error) {
	if path == "" {
		return "", nil
	}
	if !filepath.IsAbs(path) {
		return "", errors.New("--browser-path 需要 Chrome、Edge 或 Chromium 的绝对路径")
	}
	name := strings.TrimSuffix(strings.ToLower(filepath.Base(path)), ".exe")
	switch name {
	case "chrome", "google chrome", "google-chrome", "google-chrome-stable", "msedge", "microsoft edge", "microsoft-edge", "microsoft-edge-stable", "chromium", "chromium-browser":
		if info, err := os.Stat(path); errors.Is(err, os.ErrPermission) || (err == nil && info.Mode().IsRegular() && runtime.GOOS != "windows" && info.Mode().Perm()&0111 == 0) {
			return "", ErrPermission
		}
		if found, err := exec.LookPath(path); errors.Is(err, os.ErrPermission) {
			return "", ErrPermission
		} else if err == nil {
			if info, err := os.Stat(found); err == nil && info.Mode().IsRegular() {
				return found, nil
			}
		}
	}
	return "", errors.New("--browser-path 必须指向可执行的 Chrome、Edge 或 Chromium")
}

func CheckSandboxUser() error {
	if runtime.GOOS == "linux" && os.Geteuid() == 0 {
		return errors.New("请使用普通用户启动 Linux 服务或桌面窗口，以启用 Chromium 沙箱")
	}
	return nil
}

func OpenURL(url string) error {
	switch runtime.GOOS {
	case "windows":
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	case "darwin":
		return exec.Command("open", url).Start()
	default:
		return exec.Command("xdg-open", url).Start()
	}
}
