package scanner

import (
	"errors"
	"os"
	"time"
)

// Chrome children may finish asynchronous writes just after the main process
// exits. Require an absent, quiet period, instead of returning on the first
// successful RemoveAll (which also succeeds when late writers recreate it).
func removeProfile(profile string) error {
	deadline := time.Now().Add(3 * time.Second)
	var quietSince time.Time
	quietChecks := 0
	for {
		_, err := os.Stat(profile)
		if !errors.Is(err, os.ErrNotExist) {
			// Time spent removing a locked directory is not evidence that
			// the browser has stopped writing to it.
			quietSince = time.Time{}
			quietChecks = 0
			err = os.RemoveAll(profile)
		} else {
			err = nil
		}
		if err == nil && quietSince.IsZero() {
			quietSince = time.Now()
		}
		quietChecks++
		if quietChecks >= 6 && !quietSince.IsZero() && time.Since(quietSince) >= 300*time.Millisecond {
			if _, e := os.Stat(profile); errors.Is(e, os.ErrNotExist) {
				return nil
			}
		}
		if time.Now().After(deadline) {
			if err != nil {
				return err
			}
			return errors.New("浏览器 Profile 仍在写入，未完成清理")
		}
		time.Sleep(25 * time.Millisecond)
	}
}
