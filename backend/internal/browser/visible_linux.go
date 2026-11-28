package browser

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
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
	if host != "" && host != "unix" {
		// Forwarded X11 sessions may use TCP and have no local socket file.
		// The browser preflight can verify that session's actual access.
		return true
	}
	info, err := os.Stat(filepath.Join("/tmp/.X11-unix", "X"+strconv.Itoa(id)))
	return err == nil && info.Mode()&os.ModeSocket != 0
}
