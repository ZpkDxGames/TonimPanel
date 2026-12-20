package panel

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image"
	_ "image/jpeg"
	"image/png"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"time"
	"tonimpanel/daemon/internal/storage"
)

const googleAvatarPath = "/api/auth/avatar"
const googleUserInfoURL = "https://openidconnect.googleapis.com/v1/userinfo"
const avatarBudget = 1500 * time.Millisecond
const avatarBodyLimit = 2 * 1024 * 1024
const avatarDecodeLimit = 1024
const avatarEdge = 256

var photoPath = regexp.MustCompile(`^/a-?/[A-Za-z0-9=_-]+$`)
var errAvatar = errors.New("no usable Google avatar")

func avatarHTTPClient() *http.Client {
	// Photos require neither an OAuth token, a browser session nor a cookie.
	// Never send photos through environment-selected proxies or redirects.
	transport := &http.Transport{ForceAttemptHTTP2: true, IdleConnTimeout: time.Minute, MaxIdleConns: 1, MaxConnsPerHost: 1}
	return &http.Client{Transport: transport, Timeout: avatarBudget, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func googlePhotoURL(raw string) (*url.URL, error) {
	if len(raw) > 1700 {
		return nil, errAvatar
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host != "lh3.googleusercontent.com" || u.User != nil ||
		u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawPath != "" || !photoPath.MatchString(u.Path) {
		return nil, errAvatar
	}
	return u, nil
}

func readGooglePhoto(ctx context.Context, client *http.Client, u *url.URL) ([]byte, error) {
	if u == nil {
		return nil, errAvatar
	}
	if _, err := googlePhotoURL(u.String()); err != nil {
		return nil, errAvatar
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, errAvatar
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, errAvatar
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || res.ContentLength > avatarBodyLimit {
		return nil, errAvatar
	}
	media, _, err := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if err != nil || (media != "image/jpeg" && media != "image/png") {
		return nil, errAvatar
	}
	raw, err := io.ReadAll(io.LimitReader(res.Body, avatarBodyLimit+1))
	if err != nil || len(raw) > avatarBodyLimit {
		return nil, errAvatar
	}
	conf, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || ("image/"+format) != media || conf.Width < 1 || conf.Height < 1 ||
		conf.Width > avatarDecodeLimit || conf.Height > avatarDecodeLimit {
		return nil, errAvatar
	}
	img, format, err := image.Decode(bytes.NewReader(raw))
	if err != nil || ("image/"+format) != media {
		return nil, errAvatar
	}
	b := img.Bounds()
	if b.Dx() != conf.Width || b.Dy() != conf.Height {
		return nil, errAvatar
	}
	width, height := b.Dx(), b.Dy()
	if edge := max(width, height); edge > avatarEdge {
		width, height = max(1, width*avatarEdge/edge), max(1, height*avatarEdge/edge)
	}
	pixels := image.NewNRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		if ctx.Err() != nil {
			return nil, errAvatar
		}
		for x := 0; x < width; x++ {
			pixels.Set(x, y, img.At(b.Min.X+(2*x+1)*b.Dx()/(2*width), b.Min.Y+(2*y+1)*b.Dy()/(2*height)))
		}
	}
	var normalized bytes.Buffer
	if err := png.Encode(&normalized, pixels); err != nil || normalized.Len() > storage.AvatarMaxBytes {
		return nil, errAvatar
	}
	return normalized.Bytes(), nil
}

func (g *googleAuth) avatarUserInfo(ctx context.Context, claims googleClaims) (string, error) {
	if claims.accessToken == "" {
		return "", nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, googleUserInfoURL, nil)
	if err != nil {
		return "", errAvatar
	}
	req.Header.Set("Authorization", "Bearer "+claims.accessToken)
	res, err := g.client.Do(req)
	if err != nil {
		return "", errAvatar
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return "", errAvatar
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 8193))
	if err != nil || len(body) > 8192 {
		return "", errAvatar
	}
	var value struct {
		Sub     string `json:"sub"`
		Picture string `json:"picture"`
	}
	if json.Unmarshal(body, &value) != nil || value.Sub != claims.Subject {
		return "", errAvatar
	}
	return value.Picture, nil
}

// Refresh only follows a verified owner callback. The single slot and short
// deadline keep this best-effort photo request out of authentication's trust
// decision, with no new lookups when rendering an avatar or using local login.
func (p *Panel) refreshGoogleAvatar(parent context.Context, claims googleClaims) {
	g := p.google
	if g.avatarClient == nil {
		return
	}
	select {
	case g.avatarSlot <- struct{}{}:
		defer func() { <-g.avatarSlot }()
	default:
		return
	}
	ctx, cancel := context.WithTimeout(parent, avatarBudget)
	defer cancel()
	picture := claims.Picture
	if picture == "" {
		var err error
		picture, err = g.avatarUserInfo(ctx, claims)
		if err != nil {
			return
		} // Keep a still-fresh, same-owner cached photo on provider failure.
	}
	u, err := googlePhotoURL(picture)
	if err != nil {
		_ = p.db.ClearGoogleAvatar(ctx, claims.Subject)
		return
	}
	body, err := readGooglePhoto(ctx, g.avatarClient, u)
	if err == nil {
		_ = p.db.SetGoogleAvatar(ctx, claims.Subject, body, time.Now())
	}
}

func (p *Panel) ownerAvatar(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if p.google == nil || p.google.avatarClient == nil {
		reject(w, http.StatusNotFound)
		return
	}
	sub, err := p.googleOwner(r.Context())
	if err != nil || sub == "" {
		reject(w, http.StatusNotFound)
		return
	}
	data, err := p.db.GoogleAvatar(r.Context(), sub, time.Now())
	if err != nil || len(data) < 8 || !bytes.Equal(data[:8], []byte{137, 80, 78, 71, 13, 10, 26, 10}) {
		reject(w, http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}
