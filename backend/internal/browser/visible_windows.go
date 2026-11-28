package browser

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var windowStation = windows.NewLazySystemDLL("user32.dll").NewProc("GetProcessWindowStation")
var userObjectInfo = windows.NewLazySystemDLL("user32.dll").NewProc("GetUserObjectInformationW")

func VisibleSupported() bool {
	handle, _, _ := windowStation.Call()
	if handle == 0 {
		return false
	}
	var size uint32
	var flags struct {
		Inherit, Reserved int32
		Flags             uint32
	}
	// UOI_FLAGS (1), WSF_VISIBLE (1). Services can have a separate invisible
	// window station even on a computer with a signed-in desktop user.
	ok, _, _ := userObjectInfo.Call(handle, 1, uintptr(unsafe.Pointer(&flags)), unsafe.Sizeof(flags), uintptr(unsafe.Pointer(&size)))
	return ok != 0 && flags.Flags&1 != 0
}
