package desktop

import (
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
	"path/filepath"
	"testing"
)

func TestStartupLanguage(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "临时 data")
	if savedLanguage(dir) != "" {
		t.Fatal("missing folder has settings")
	}
	db, err := storage.Open(filepath.Join(dir, "castorice.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.DB.Close()
	s := model.DefaultSettings()
	for lang, want := range map[string]string{"en": "Show version", "zh-CN": "显示版本"} {
		s.Language = lang
		if err = db.SaveSettings(s); err != nil {
			t.Fatal(err)
		}
		if got := StartupText(dir)("显示版本"); got != want || savedLanguage(dir) != lang {
			t.Fatal(lang, got, savedLanguage(dir))
		}
	}
	if got := translateNative("软件目录不可写: D:/测试"); got != "The app folder is read-only. D:/测试" {
		t.Fatal(got)
	}
}
