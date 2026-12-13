package webui

import (
	"io/fs"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestServing(t *testing.T) {
	files, err := fs.Glob(assets, "dist/assets/*.js")
	if err != nil || len(files) == 0 {
		t.Fatal("missing production build")
	}
	for _, tc := range []struct {
		path   string
		status int
		cache  string
	}{
		{"/", 200, "no-cache"}, {"/overview", 200, "no-cache"}, {"/index.html", 200, "no-cache"},
		{strings.TrimPrefix(files[0], "dist"), 200, "public, max-age=31536000, immutable"},
		{"/assets/missing.js", 404, ""}, {"/../deploy/.env.example", 404, ""}, {"/assets/%2e%2e/index.html", 404, ""}, {"/assets/%00", 404, ""},
	} {
		w := httptest.NewRecorder()
		Handler().ServeHTTP(w, httptest.NewRequest("GET", tc.path, nil))
		if w.Code != tc.status || w.Header().Get("Cache-Control") != tc.cache {
			t.Error(tc.path, w.Code)
		}
	}
}
