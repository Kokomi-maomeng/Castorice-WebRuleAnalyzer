package scanner

import (
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"
)

func TestProfileCleanupHandlesLateChildWrites(t *testing.T) {
	profile := filepath.Join(t.TempDir(), "scan-owned")
	if err := os.Mkdir(profile, 0700); err != nil {
		t.Fatal(err)
	}
	// A late writer must run within the cleanup window. A wall-clock
	// goroutine may not be scheduled until after cleanup on a busy build host.
	// Use real files and a virtual clock to exercise two distinct rewrites,
	// including one near the end of the new quiet period.
	synctest.Test(t, func(t *testing.T) {
		done := make(chan error, 1)
		go func() { done <- removeProfile(profile) }()
		for _, delay := range []time.Duration{time.Millisecond, 275 * time.Millisecond} {
			time.Sleep(delay)
			if err := os.Mkdir(profile, 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(profile, "late-write"), []byte("test"), 0600); err != nil {
				t.Fatal(err)
			}
		}
		lastWrite := time.Now()
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(profile); !os.IsNotExist(err) {
			t.Fatal("profile was recreated after cleanup", err)
		}
		if quiet := time.Since(lastWrite); quiet < 300*time.Millisecond {
			t.Fatalf("quiet period after the last write was too short: %v", quiet)
		}
	})
}
