package desktop

import (
	"database/sql"
	_ "embed"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
)

//go:embed messages.json
var messagesJSON []byte

var nativeMessages = sync.OnceValue(func() map[string]string {
	var messages map[string]string
	if err := json.Unmarshal(messagesJSON, &messages); err != nil {
		panic(err)
	}
	return messages
})

// Startup errors may occur before WebView2 or the service is available.
// Only consult an existing, regular database. Do not initialize an app folder.
func savedLanguage(dir string) string {
	if dir == "" {
		exe, err := os.Executable()
		if err != nil {
			return ""
		}
		dir = filepath.Join(filepath.Dir(exe), "data")
	}
	path, err := filepath.Abs(filepath.Join(dir, "castorice.db"))
	if err != nil {
		return ""
	}
	if info, err := os.Lstat(filepath.Dir(path)); err != nil || !info.IsDir() {
		return ""
	}
	if info, err := os.Lstat(path); err != nil || !info.Mode().IsRegular() {
		return ""
	}
	// SQLite expects a local Windows drive path as file:D:/... or file:///D:/...
	// Passing it as the authority (file://D:/...) makes it a remote host.
	uri := url.URL{Path: filepath.ToSlash(path)}
	db, err := sql.Open("sqlite", "file:"+uri.EscapedPath()+"?mode=ro")
	if err != nil {
		return ""
	}
	defer db.Close()
	store := storage.Store{DB: db}
	settings, err := store.Settings()
	if err != nil {
		return ""
	}
	return settings.Language
}

func useEnglish(preference string) bool {
	switch preference {
	case "zh-CN":
		return false
	case "en":
		return true
	}
	if systemLanguage != "" {
		return systemLanguage == "en"
	}
	for _, env := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if value := os.Getenv(env); value != "" {
			return !strings.HasPrefix(strings.ToLower(value), "zh")
		}
	}
	return true
}

func translateNative(message string) string {
	messages := nativeMessages()
	if text, ok := messages[message]; ok {
		return text
	}
	const hint = "\n\n详细记录位于软件目录 data/logs。"
	if before, ok := strings.CutSuffix(message, hint); ok {
		return translateNative(before) + messages[hint]
	}
	for key, text := range messages {
		for _, token := range []string{"%v", "%w", "%s", "%d"} {
			if prefix, ok := strings.CutSuffix(key, token); ok && strings.HasPrefix(message, prefix) {
				return strings.TrimSuffix(text, token) + strings.TrimPrefix(message, prefix)
			}
		}
	}
	return message
}

// StartupText localizes console and native dialog text without changing
// machine-readable output, error identities or the stored settings.
func StartupText(dir string) func(string) string {
	if useEnglish(savedLanguage(dir)) {
		return translateNative
	}
	return func(s string) string { return s }
}
