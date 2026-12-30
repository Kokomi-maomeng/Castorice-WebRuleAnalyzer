package browser

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func VisibleSupported() bool {
	if display := os.Getenv("WAYLAND_DISPLAY"); display != "" {
		if !filepath.IsAbs(display) {
			if runtimeDir := os.Getenv("XDG_RUNTIME_DIR"); runtimeDir != "" {
				display = filepath.Join(runtimeDir, display)
			} else {
				display = ""
			}
		}
		if info, err := os.Stat(display); err == nil && info.Mode()&os.ModeSocket != 0 {
			return true
		}
	}
	display := strings.TrimPrefix(os.Getenv("DISPLAY"), "unix/")
	host, screen, valid := strings.Cut(display, ":")
	number, _, _ := strings.Cut(screen, ".")
	id, err := strconv.Atoi(number)
	if !valid || err != nil || id < 0 {
		return false
	}
	// A forwarded DISPLAY string alone says nothing about authorization.
	// Probe as the service user when X11 utilities are installed.
	const probe = "/usr/bin/xdpyinfo"
	if _, err := exec.LookPath(probe); err == nil {
		ctx, cancel := context.WithTimeout(context.Background(), 1200*time.Millisecond)
		defer cancel()
		return exec.CommandContext(ctx, probe).Run() == nil
	}
	if host != "" && host != "unix" {
		return false
	}
	info, err := os.Stat(filepath.Join("/tmp/.X11-unix", "X"+strconv.Itoa(id)))
	return err == nil && info.Mode()&os.ModeSocket != 0
}
