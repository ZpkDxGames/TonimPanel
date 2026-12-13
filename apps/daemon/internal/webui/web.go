package webui

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

//go:embed dist
var assets embed.FS

func Handler() http.Handler {
	root, err := fs.Sub(assets, "dist")
	if err != nil {
		panic(err)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		if name != "" && (!fs.ValidPath(name) || strings.ContainsAny(name, "\\\x00")) {
			http.NotFound(w, r)
			return
		}
		file := "index.html"
		cache := "no-cache"
		if name == "theme.js" || name == "sw.js" || name == "manifest.webmanifest" || name == "icon.svg" || name == "icon-192.png" || name == "icon-512.png" {
			file = name
		} else if strings.HasPrefix(name, "assets/") {
			file = name
			cache = "public, max-age=31536000, immutable"
		} else if name == "assets" || name != "index.html" && path.Ext(name) != "" {
			http.NotFound(w, r)
			return
		}
		data, err := fs.ReadFile(root, file)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", cache)
		switch path.Ext(file) {
		case ".webmanifest":
			w.Header().Set("Content-Type", "application/manifest+json")
		case ".svg":
			w.Header().Set("Content-Type", "image/svg+xml")
		case ".png":
			w.Header().Set("Content-Type", "image/png")
		case ".html":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
		case ".js":
			w.Header().Set("Content-Type", "text/javascript")
		case ".css":
			w.Header().Set("Content-Type", "text/css")
		case ".woff2":
			w.Header().Set("Content-Type", "font/woff2")
		}
		if r.Method != "HEAD" {
			w.Write(data)
		}
	})
}
