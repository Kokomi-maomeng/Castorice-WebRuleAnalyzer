//go:build windows

package desktop

import (
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	getWindowPlacement  = user32.NewProc("GetWindowPlacement")
	monitorFromWindow   = user32.NewProc("MonitorFromWindow")
	enumDisplayMonitors = user32.NewProc("EnumDisplayMonitors")
	setWindowPos        = user32.NewProc("SetWindowPos")
)

// Normal bounds are offsets from the work area of one display, even when
// that display is to the left of or above the primary display.
type windowState struct {
	Monitor             string
	X, Y, Width, Height int32
	Maximized           bool
}

type windowPlacement struct {
	Length, Flags, ShowCmd   uint32
	MinPosition, MaxPosition windowPoint
	Normal                   windowRect
}

func loadWindowState(path string) windowState {
	file, err := os.Open(path)
	if err != nil {
		return windowState{}
	}
	defer file.Close()
	var state windowState
	data, err := io.ReadAll(io.LimitReader(file, 4097))
	if err != nil || len(data) > 4096 || json.Unmarshal(data, &state) != nil || state.Width <= 0 || state.Height <= 0 {
		return windowState{}
	}
	return state
}

func (s windowState) bounds(area monitorInfo) windowRect {
	work := area.Work
	availableW, availableH := work.Right-work.Left, work.Bottom-work.Top
	width, height := s.Width, s.Height
	if width <= 0 || height <= 0 {
		width, height = windowWidth, windowHeight
	}
	width = min(max(width, minWindowWidth), availableW)
	height = min(max(height, minWindowHeight), availableH)
	dx, dy := availableW-width, availableH-height
	x, y := dx/2, dy/2
	if s.Monitor != "" && s.Monitor == windows.UTF16ToString(area.Device[:]) {
		x, y = min(max(s.X, 0), dx), min(max(s.Y, 0), dy)
	}
	left, top := work.Left+x, work.Top+y
	return windowRect{left, top, left + width, top + height}
}

func displayInfo(monitor uintptr) (monitorInfo, bool) {
	var area monitorInfo
	area.Size = uint32(unsafe.Sizeof(area))
	ok, _, _ := getMonitorInfo.Call(monitor, uintptr(unsafe.Pointer(&area)))
	return area, ok != 0 && area.Work.Right > area.Work.Left && area.Work.Bottom > area.Work.Top
}

// Called once during startup, before WebView2 shows the native window.
func (s windowState) startupBounds() windowRect {
	var chosen, primary monitorInfo
	callback := windows.NewCallback(func(monitor, dc, rect, data uintptr) uintptr {
		area, ok := displayInfo(monitor)
		if ok {
			if area.Flags&1 != 0 {
				primary = area
			}
			if s.Monitor != "" && windows.UTF16ToString(area.Device[:]) == s.Monitor {
				chosen = area
			}
		}
		return 1
	})
	enumDisplayMonitors.Call(0, 0, callback, 0)
	if chosen.Size == 0 {
		chosen = primary
	}
	if chosen.Size == 0 {
		return windowRect{}
	}
	return s.bounds(chosen)
}

func (f *windowsFrame) savePlacement() {
	var p windowPlacement
	p.Length = uint32(unsafe.Sizeof(p))
	if ok, _, _ := getWindowPlacement.Call(f.hwnd, uintptr(unsafe.Pointer(&p))); ok == 0 {
		return
	}
	monitor, _, _ := monitorFromWindow.Call(f.hwnd, 2)
	area, ok := displayInfo(monitor)
	if !ok {
		return
	}
	// WINDOWPLACEMENT is in workspace coordinates. GetWindowRect is in
	// screen coordinates and also preserves the current snapped size.
	r := p.Normal
	origin := area.Monitor
	minimized, _, _ := isIconic.Call(f.hwnd)
	zoomed, _, _ := isZoomed.Call(f.hwnd)
	if minimized == 0 && zoomed == 0 {
		if ok, _, _ := getWindowRect.Call(f.hwnd, uintptr(unsafe.Pointer(&r))); ok == 0 {
			return
		}
		origin = area.Work
	}
	if r.Right <= r.Left || r.Bottom <= r.Top {
		return
	}
	state := windowState{
		Monitor:   windows.UTF16ToString(area.Device[:]),
		X:         r.Left - origin.Left,
		Y:         r.Top - origin.Top,
		Width:     r.Right - r.Left,
		Height:    r.Bottom - r.Top,
		Maximized: zoomed != 0 || minimized != 0 && (f.maximized || p.Flags&2 != 0),
	}
	if err := state.store(f.statePath); err != nil {
		slog.Warn("window_state_save", "error", err)
	}
}

func (s windowState) store(path string) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".window-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	err = json.NewEncoder(file).Encode(s)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

// Keep the title bar reachable after a display is disconnected or its
// resolution, scaling or taskbar changes while the application is open.
func (f *windowsFrame) fitWindow(r windowRect) {
	if f.view == nil || f.closing {
		return
	}
	if iconic, _, _ := isIconic.Call(f.hwnd); iconic != 0 {
		return
	}
	if zoomed, _, _ := isZoomed.Call(f.hwnd); zoomed != 0 {
		return
	}
	monitor, _, _ := getMonitor.Call(uintptr(unsafe.Pointer(&r)), 2)
	area, ok := displayInfo(monitor)
	if !ok {
		return
	}
	state := windowState{
		Monitor: windows.UTF16ToString(area.Device[:]),
		X:       r.Left - area.Work.Left,
		Y:       r.Top - area.Work.Top,
		Width:   max(f.minimumWidth, r.Right-r.Left),
		Height:  r.Bottom - r.Top,
	}
	next := state.bounds(area)
	const keepZOrderAndFocus = 0x0004 | 0x0010
	setWindowPos.Call(f.hwnd, 0, uintptr(next.Left), uintptr(next.Top), uintptr(next.Right-next.Left), uintptr(next.Bottom-next.Top), keepZOrderAndFocus)
}
