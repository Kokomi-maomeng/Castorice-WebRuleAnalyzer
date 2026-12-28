package scanner

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"image/png"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
)

// Use only the current scan's disposable Chromium profile. The browser converts
// icons (including SVG and ICO) into PNG thumbnails. Reading its cache after
// shutdown requires no extra requests, cookies, remote image URLs or page bodies.
// Missing or incompatible browser caches must never change a scan's outcome.
func (r *runtimeTask) readPageIcons(profile string) {
	path := filepath.Join(profile, "Default", "Favicons")
	if stat, err := os.Lstat(filepath.Dir(path)); err != nil || !stat.IsDir() {
		return
	}
	if stat, err := os.Lstat(path); err != nil || !stat.Mode().IsRegular() {
		return
	}
	uri := url.URL{Path: filepath.ToSlash(path)}
	db, err := sql.Open("sqlite", "file:"+uri.EscapedPath()+"?mode=ro")
	if err != nil {
		return
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
	defer cancel()
	rows, err := db.QueryContext(ctx, `SELECT m.page_url, b.image_data FROM icon_mapping m
  JOIN favicon_bitmaps b ON b.icon_id=m.icon_id
  WHERE b.width BETWEEN 8 AND 48 AND b.height BETWEEN 8 AND 48
  AND length(b.image_data) BETWEEN 1 AND 12288 AND length(m.page_url)<=8192
  ORDER BY abs(b.width-32), b.last_updated DESC LIMIT 800`)
	if err != nil {
		return
	}
	defer rows.Close()
	// Chromium keys icons by the final URL, including for redirects.
	r.mu.Lock()
	current := iconPage(r.task.CurrentPage)
	allowed := map[string]bool{current: true}
	for i, p := range r.task.Pages {
		if p.Visits > 0 || p.Status == "visited" {
			allowed[iconPage(p.URL)] = true
			allowed[iconPage(r.pageDestinations[i])] = true
		}
	}
	r.mu.Unlock()
	delete(allowed, "")
	lookup := make(map[string]int)
	ids := make(map[string]int)
	icons := []string{}
	total := 0
	for rows.Next() {
		var raw string
		var data []byte
		if rows.Scan(&raw, &data) != nil {
			return
		}
		page := iconPage(security.RedactPageURL(raw))
		if !allowed[page] || lookup[page] != 0 {
			continue
		}
		key := string(data)
		id := ids[key]
		if id == 0 {
			encoded := iconThumbnail(data)
			if encoded == "" || total+len(encoded) > 96<<10 {
				continue
			}
			total += len(encoded)
			icons = append(icons, encoded)
			id = len(icons)
			ids[key] = id
		}
		lookup[page] = id
	}
	if len(icons) == 0 {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.task.Favicons = icons
	r.task.CurrentFavicon = lookup[current]
	for i := range r.task.Pages {
		p := &r.task.Pages[i]
		if p.Visits > 0 || p.Status == "visited" {
			p.Favicon = lookup[iconPage(r.pageDestinations[i])]
			if p.Favicon == 0 {
				p.Favicon = lookup[iconPage(p.URL)]
			}
		}
	}
	r.revision++
}

// Re-encode pixels rather than storing arbitrary bytes or metadata.
func iconThumbnail(raw []byte) string {
	if len(raw) > 12288 {
		return ""
	}
	size, err := png.DecodeConfig(bytes.NewReader(raw))
	if err != nil || size.Width < 8 || size.Height < 8 || size.Width > 48 || size.Height > 48 {
		return ""
	}
	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return ""
	}
	var buf bytes.Buffer
	if png.Encode(&buf, img) != nil {
		return ""
	}
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}
