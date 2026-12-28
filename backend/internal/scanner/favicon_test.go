package scanner

import (
	"bytes"
	"database/sql"
	"encoding/base64"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"testing"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
)

func testIcon(t *testing.T, size int) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, size, size))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestReadPageIcons(t *testing.T) {
	profile := filepath.Join(t.TempDir(), "测试 # browser")
	dir := filepath.Join(profile, "Default")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	r := newRuntime(model.ScanTask{})
	const original = "https://example.com/"
	const final = "https://example.org/start"
	const next = "https://example.org/next"
	const skipped = "https://example.org/skipped"
	const invalid = "https://example.org/invalid"
	r.page(original, 0, "visiting", "")
	r.task.CurrentPage = final + "#section"
	r.page(original, 0, "visited", "")
	r.page(next, 1, "visiting", "")
	r.page(next, 1, "visited", "")
	r.page(skipped, 1, "skipped", "")
	r.page(invalid, 1, "visiting", "")
	r.page(invalid, 1, "visited", "")
	r.task.CurrentPage = next
	r.readPageIcons(profile)
	if len(r.task.Favicons) != 0 {
		t.Fatal("missing cache should be optional")
	}
	cache := filepath.Join(dir, "Favicons")
	db, err := sql.Open("sqlite", cache)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE TABLE icon_mapping (page_url TEXT,icon_id INTEGER)")
	exec("CREATE TABLE favicon_bitmaps (icon_id INTEGER,width INTEGER,height INTEGER,last_updated INTEGER,image_data BLOB)")
	for i, row := range []struct {
		page string
		data []byte
	}{
		{final, testIcon(t, 16)}, {next, testIcon(t, 16)},
		{skipped, testIcon(t, 17)}, {"https://example.net/", testIcon(t, 18)}, {invalid, []byte("invalid png")},
	} {
		exec("INSERT INTO icon_mapping VALUES(?,?)", row.page, i)
		exec("INSERT INTO favicon_bitmaps VALUES(?,16,16,0,?)", i, row.data)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	r.readPageIcons(profile)
	result := r.snapshot()
	if len(result.Favicons) != 1 || result.CurrentFavicon != 1 {
		t.Fatalf("expected one shared image and a current icon, got %d, %d", len(result.Favicons), result.CurrentFavicon)
	}
	for i, want := range []int{1, 1, 0, 0} {
		if got := result.Pages[i].Favicon; got != want {
			t.Errorf("page %d: got %d want %d", i, got, want)
		}
	}
	data, err := base64.StdEncoding.DecodeString(result.Favicons[0])
	if err != nil {
		t.Fatal(err)
	}
	if _, err := png.Decode(bytes.NewReader(data)); err != nil {
		t.Fatal(err)
	}
}

func TestIconThumbnailRejectsUnexpectedData(t *testing.T) {
	for _, bad := range [][]byte{nil, []byte("<svg/>"), testIcon(t, 1), testIcon(t, 64), append(testIcon(t, 16), make([]byte, 12288)...)} {
		if iconThumbnail(bad) != "" {
			t.Fatal("retained an invalid or oversized thumbnail")
		}
	}
}
