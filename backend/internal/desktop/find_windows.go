//go:build windows

package desktop

import (
	"log/slog"

	"golang.org/x/sys/windows"
)

var (
	getForegroundWindow = user32.NewProc("GetForegroundWindow")
	getAsyncKeyState    = user32.NewProc("GetAsyncKeyState")
	getAppModule        = windows.NewLazySystemDLL("kernel32.dll").NewProc("GetModuleHandleW")
)

// WebView2 handles its own find shortcut before the DOM sees the keystroke.
// Route those keys to the shared UI while this frame owns keyboard focus.
func (f *windowsFrame) bindFindKeys() func() {
	const (
		keyboardLowLevel = 13
		wmKeyDown        = 0x0100
		wmKeyUp          = 0x0101
		keyShift         = 0x10
		keyControl       = 0x11
		keyAlt           = 0x12
		keyF             = 0x46
		keyF3            = 0x72
	)
	pressed := func(key uintptr) bool {
		state, _, _ := getAsyncKeyState.Call(key)
		return state&0x8000 != 0
	}
	callback := windows.NewCallback(func(code int32, message, data uintptr) uintptr {
		if code == 0 && data != 0 && (message == wmKeyDown || message == wmKeyUp) {
			key := *windowMessageData[uint32](data) // KBDLLHOOKSTRUCT.vkCode
			if key == keyF || key == keyF3 {
				foreground, _, _ := getForegroundWindow.Call()
				if foreground == f.hwnd && !f.closing && !pressed(keyAlt) {
					script := ""
					switch {
					case key == keyF && pressed(keyControl) && !pressed(keyShift):
						script = `window.dispatchEvent(new KeyboardEvent("keydown", {key:"f",ctrlKey:true,cancelable:true}))`
					case key == keyF3 && !pressed(keyControl):
						script = `window.dispatchEvent(new KeyboardEvent("keydown", {key:"F3",cancelable:true}))`
						if pressed(keyShift) {
							script = `window.dispatchEvent(new KeyboardEvent("keydown", {key:"F3",shiftKey:true,cancelable:true}))`
						}
					}
					if script != "" {
						if message == wmKeyDown {
							f.view.Dispatch(func() { f.view.Eval(script) })
						}
						return 1
					}
				}
			}
		}
		result, _, _ := callNextHook.Call(0, uintptr(code), message, data)
		return result
	})
	module, _, _ := getAppModule.Call(0)
	hook, _, err := setWindowsHook.Call(keyboardLowLevel, callback, module, 0)
	if hook == 0 {
		slog.Warn("desktop_find_shortcut_unavailable", "err", err)
		return func() {}
	}
	return func() { unhookWindowsHook.Call(hook) }
}
