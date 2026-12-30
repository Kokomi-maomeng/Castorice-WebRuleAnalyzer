package browser

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestMacBrowserLocations(t *testing.T) {
	home := t.TempDir()
	apps := macCandidates(home)
	if len(apps) != 6 || apps[3].Path != filepath.Join(home, "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome") {
		t.Fatal(apps)
	}
	if len(macCandidates("")) != 3 {
		t.Fatal("relative application search")
	}
}
func TestManagedBrowserPermission(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix executable bits")
	}
	path := filepath.Join(t.TempDir(), "chrome")
	if err := os.WriteFile(path, []byte("example"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := ManagedPath(path); !errors.Is(err, ErrPermission) {
		t.Fatal(err)
	}
}
