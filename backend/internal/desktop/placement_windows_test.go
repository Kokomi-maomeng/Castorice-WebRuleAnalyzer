//go:build windows

package desktop

import (
	"math"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows"
)

func TestRestoredWindowFitsWorkArea(t *testing.T) {
	area := monitorInfo{Work: windowRect{-1920, -200, 0, 800}}
	device, _ := windows.UTF16FromString("second")
	copy(area.Device[:], device)
	for _, tt := range []struct {
		name  string
		state windowState
		want  windowRect
	}{
		{"same display", windowState{"second", 10, 30, 903, 642, false}, windowRect{-1910, -170, -1007, 472}},
		{"disconnected", windowState{"gone", -1900, 50, 1000, 600, true}, windowRect{-1460, 0, -460, 600}},
		{"oversized", windowState{"second", 200, 0, 3840, 2160, false}, area.Work},
		{"corrupt offsets", windowState{"second", math.MaxInt32, math.MinInt32, 1, 10, false}, windowRect{-600, -200, 0, 220}},
		{"first run", windowState{}, windowRect{-1600, -100, -320, 700}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := tt.state.bounds(area); got != tt.want {
				t.Fatalf("got %+v, want %+v", got, tt.want)
			}
		})
	}
	area.Work = windowRect{10, 60, 567, 400}
	if got := (windowState{}).bounds(area); got != area.Work {
		t.Fatal("small monitor", got)
	}
}

func TestTitleBarMinimumWidthUsesDisplayDPI(t *testing.T) {
	for dpi, want := range map[uintptr]int32{0: 600, 96: 600, 120: 750, 144: 900, 192: 1200} {
		if got := minimumWidthAtDPI(dpi); got != want {
			t.Errorf("dpi %d: got %d want %d", dpi, got, want)
		}
	}
}

func TestWindowStateRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "window.json")
	for _, bad := range []string{"{", "null", "{}", `{"Width":-10,"Height":20,"Maximized":true}`, `{"Width":2147483648,"Height":200}`} {
		if err := os.WriteFile(path, []byte(bad), 0600); err != nil {
			t.Fatal(err)
		}
		if got := loadWindowState(path); got != (windowState{}) {
			t.Fatal("accepted invalid state", got)
		}
	}
	for _, maximized := range []bool{true, false} {
		state := windowState{"display", 120, 250, 863, 590, maximized}
		if err := state.store(path); err != nil {
			t.Fatal(err)
		}
		if got := loadWindowState(path); got != state {
			t.Fatalf("got %+v want %+v", got, state)
		}
	}
}
