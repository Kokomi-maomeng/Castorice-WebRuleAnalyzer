package browser

import (
	"os"
	"syscall"
)

func VisibleSupported() bool {
	console, err := os.Stat("/dev/console")
	if err != nil || os.Geteuid() == 0 {
		return false
	}
	owner, ok := console.Sys().(*syscall.Stat_t)
	return ok && uint32(os.Geteuid()) == owner.Uid
}
