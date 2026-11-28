//go:build !windows && !linux && !darwin

package browser

func VisibleSupported() bool { return false }
