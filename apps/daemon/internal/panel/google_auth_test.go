package panel

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base32"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
	"tonimpanel/daemon/internal/storage"

	jose "github.com/go-jose/go-jose/v4"
)

const googleLabEmail = "owner-fixture@gmail.com"
const googleLabSubject = "100012345678901234567"
const googleLabPassword = "disposable fixture password"
const googleLabSession = "disposable-owner-session"

var googleLabSeed = []byte("disposable fixture seed")

func googleLab(t *testing.T, subject string, configure bool) *Panel {
	t.Helper()
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	db, err := storage.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.DB.Close() })
	if err := db.CreateOwner("local-owner", []byte(googleLabPassword), base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(googleLabSeed)); err != nil {
		t.Fatal(err)
	}
	p, err := New(db, "https://panel.example.com", false, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	if configure {
		if err := p.ConfigureGoogle(GoogleConfig{ClientID: "fixture.apps.googleusercontent.com", ClientSecret: "testing-only", OwnerEmail: googleLabEmail, OwnerSubject: subject}); err != nil {
			t.Fatal(err)
		}
	}
	return p
}

func googleHTTP(p *Panel, method, path, site string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, nil)
	if site != "" {
		r.Header.Set("Sec-Fetch-Site", site)
	}
	for _, cookie := range cookies {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(w, r)
	return w
}
func cookieNamed(w *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, c := range w.Result().Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}
func callback(p *Panel, state string, cookie *http.Cookie) *httptest.ResponseRecorder {
	return googleHTTP(p, http.MethodGet, googleCallback+"?code=fixture-code&state="+state, "cross-site", cookie)
}

func TestGoogleOptionsAndStrictSession(t *testing.T) {
	p := googleLab(t, googleLabSubject, true)
	options := googleHTTP(p, http.MethodGet, "/api/auth/options", "same-origin")
	if options.Code != 200 || options.Body.String() != `{"google":true,"local":true,"google_link":false,"local_email":true}`+"\n" {
		t.Fatal("options must expose capabilities only", options.Code)
	}
	if got := googleHTTP(p, http.MethodGet, "/api/auth/options", "cross-site").Code; got != 403 {
		t.Fatal("cross-origin options allowed", got)
	}
	if got := googleHTTP(p, http.MethodGet, "/api/auth/google/start", "cross-site").Code; got != 403 {
		t.Fatal("cross-site start allowed", got)
	}
	start := googleHTTP(p, http.MethodGet, "/api/auth/google/start", "same-origin")
	stateCookie := cookieNamed(start, googleStateCookie)
	if start.Code != 303 || stateCookie == nil || !stateCookie.Secure || !stateCookie.HttpOnly || stateCookie.SameSite != http.SameSiteLaxMode || stateCookie.Path != googleCallback || stateCookie.MaxAge != 300 {
		t.Fatal("state cookie or redirect was not narrowly protected")
	}
	location, err := url.Parse(start.Header().Get("Location"))
	if err != nil || location.Scheme != "https" || location.Host != "accounts.google.com" {
		t.Fatal("redirect didn't use Google")
	}
	state := location.Query().Get("state")
	tx := p.google.pending[state]
	checksum := sha256.Sum256([]byte(tx.verifier))
	challenge := base64.RawURLEncoding.EncodeToString(checksum[:])
	q := location.Query()
	if len(state) != 43 || tx.nonce == "" || q.Get("nonce") != tx.nonce || q.Get("code_challenge_method") != "S256" ||
		q.Get("code_challenge") != challenge || q.Get("scope") != "openid email profile" || q.Get("redirect_uri") != p.origin+googleCallback {
		t.Fatal("missing required scope, nonce, state or PKCE")
	}
	configureGoogleLabTransport(t, p, tx)
	w := callback(p, state, stateCookie)
	session := cookieNamed(w, "mcpanel_session")
	if w.Code != 303 || w.Header().Get("Location") != "/" || session == nil || !session.HttpOnly || !session.Secure || session.SameSite != http.SameSiteStrictMode || session.MaxAge != int(storage.Lifetime.Seconds()) {
		t.Fatal("no native authenticated session", w.Code, w.Header().Get("Location"))
	}
	if identity, err := p.db.Identity(session.Value, time.Now()); err != nil || identity != "local-owner" {
		t.Fatal("session did not resolve to existing owner")
	}
	if w := callback(p, state, stateCookie); cookieNamed(w, "mcpanel_session") != nil || w.Header().Get("Location") != "/?auth=google_failed" {
		t.Fatal("reused OAuth state issued session")
	}
}

type googleRoundTrip func(*http.Request) (*http.Response, error)

func (f googleRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func configureGoogleLabTransport(t *testing.T, p *Panel, tx googleTxn) {
	t.Helper()
	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	sign, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: rsaKey}, (&jose.SignerOptions{}).WithType("JWT"))
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	payload, err := json.Marshal(map[string]any{"iss": googleIssuer, "sub": googleLabSubject, "aud": p.google.config.ClientID, "iat": now.Unix(), "exp": now.Add(time.Minute).Unix(), "nonce": tx.nonce, "email": googleLabEmail, "email_verified": true})
	if err != nil {
		t.Fatal(err)
	}
	signed, err := sign.Sign(payload)
	if err != nil {
		t.Fatal(err)
	}
	idToken, err := signed.CompactSerialize()
	if err != nil {
		t.Fatal(err)
	}
	p.google.client.Transport = googleRoundTrip(func(r *http.Request) (*http.Response, error) {
		var data any
		switch r.URL.String() {
		case googleIssuer + "/.well-known/openid-configuration":
			data = map[string]any{"issuer": googleIssuer, "authorization_endpoint": googleIssuer + "/o/oauth2/v2/auth", "token_endpoint": "https://oauth2.googleapis.com/token", "jwks_uri": "https://www.googleapis.com/oauth2/v3/certs", "id_token_signing_alg_values_supported": []string{"RS256"}}
		case "https://www.googleapis.com/oauth2/v3/certs":
			data = jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &rsaKey.PublicKey, Algorithm: "RS256", Use: "sig"}}}
		case "https://oauth2.googleapis.com/token":
			if err := r.ParseForm(); err != nil {
				return nil, err
			}
			if r.Form.Get("code_verifier") != tx.verifier || r.Form.Get("code") != "fixture-code" || r.Form.Get("redirect_uri") != p.origin+googleCallback {
				return nil, fmt.Errorf("wrong exchange binding")
			}
			data = map[string]any{"access_token": "fixture-never-persisted", "id_token": idToken, "token_type": "Bearer", "expires_in": 60}
		default:
			return nil, fmt.Errorf("unexpected test provider request")
		}
		raw, err := json.Marshal(data)
		if err != nil {
			return nil, err
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(bytes.NewReader(raw)), Request: r}, nil
	})
}

func TestGoogleRejectsWrongBrowserAndOwnerProof(t *testing.T) {
	p := googleLab(t, googleLabSubject, true)
	for _, tc := range []struct {
		name   string
		modify func(*googleClaims)
	}{
		{"wrong subject with same verified email", func(c *googleClaims) { c.Subject = "9000" }},
		{"wrong email with same subject", func(c *googleClaims) { c.Email = "anyone-else@gmail.com" }},
		{"unverified email", func(c *googleClaims) { c.Verified = false }},
		{"wrong nonce", func(c *googleClaims) { c.Nonce = "different" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			state, tx, err := p.google.begin(time.Now(), nil)
			if err != nil {
				t.Fatal(err)
			}
			used := 0
			p.google.exchange = func(_ context.Context, _ string, tx googleTxn) (googleClaims, error) {
				used++
				c := googleClaims{Subject: googleLabSubject, Email: googleLabEmail, Verified: true, Nonce: tx.nonce}
				tc.modify(&c)
				return c, nil
			}
			for _, value := range []string{"other-browser", tx.cookie} {
				w := callback(p, state, &http.Cookie{Name: googleStateCookie, Value: value})
				if cookieNamed(w, "mcpanel_session") != nil || w.Header().Get("Location") != "/?auth=google_failed" {
					t.Fatal("invalid proof issued a session")
				}
			}
			if used != 1 {
				t.Fatal("wrong browser consumed/exchanged transaction", used)
			}
		})
	}
	state, tx, err := p.google.begin(time.Now().Add(-googleTxnLifetime-time.Second), nil)
	if err != nil {
		t.Fatal(err)
	}
	p.google.exchange = func(context.Context, string, googleTxn) (googleClaims, error) {
		t.Fatal("expired transaction was exchanged")
		return googleClaims{}, nil
	}
	w := callback(p, state, &http.Cookie{Name: googleStateCookie, Value: tx.cookie})
	if w.Header().Get("Location") != "/?auth=google_failed" || cookieNamed(w, "mcpanel_session") != nil {
		t.Fatal("expired transaction")
	}
}

func googleFixtureTOTP(now time.Time) string {
	var count [8]byte
	binary.BigEndian.PutUint64(count[:], uint64(now.Unix()/30))
	h := hmac.New(sha1.New, googleLabSeed)
	h.Write(count[:])
	sum := h.Sum(nil)
	i := sum[19] & 15
	return fmt.Sprintf("%06d", (binary.BigEndian.Uint32(sum[i:i+4])&0x7fffffff)%1000000)
}
func TestGoogleLinkIsAuthenticatedAndNotEmailOnly(t *testing.T) {
	p := googleLab(t, "", true)
	if w := googleHTTP(p, http.MethodGet, "/api/auth/google/start", "same-origin"); w.Code != 404 {
		t.Fatal("email got Google login without bound subject")
	}
	now := time.Now()
	hashed := sha256.Sum256([]byte(googleLabSession))
	if _, err := p.db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", hashed[:], now.Add(time.Hour).Unix(), now.Add(time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	form := url.Values{"password": {googleLabPassword}, "totp": {googleFixtureTOTP(now)}}
	request := func(auth bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "/api/auth/google/link", strings.NewReader(form.Encode()))
		r.Header.Set("Origin", p.origin)
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		if auth {
			r.AddCookie(&http.Cookie{Name: "mcpanel_session", Value: googleLabSession})
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		return w
	}
	if got := request(false).Code; got != 401 {
		t.Fatal("unauthenticated link", got)
	}
	start := request(true)
	location, err := url.Parse(start.Header().Get("Location"))
	if err != nil || start.Code != 303 || location.Host != "accounts.google.com" {
		t.Fatal("authenticated local step-up did not start provider flow")
	}
	state := location.Query().Get("state")
	p.google.exchange = func(_ context.Context, _ string, tx googleTxn) (googleClaims, error) {
		return googleClaims{Subject: googleLabSubject, Email: googleLabEmail, Verified: true, Nonce: tx.nonce}, nil
	}
	w := callback(p, state, cookieNamed(start, googleStateCookie))
	sub, err := p.db.GoogleSubject(context.Background())
	if w.Header().Get("Location") != "/?auth=google_linked#preferences" || sub != googleLabSubject || err != nil || cookieNamed(w, "mcpanel_session") != nil {
		t.Fatal("link didn't pin exactly once without starting another session", w.Code, err)
	}
	if got := request(true).Code; got != 404 {
		t.Fatal("existing Google link may be overwritten", got)
	}
	bootOption := googleHTTP(p, http.MethodGet, "/api/auth/options", "same-origin")
	if !strings.Contains(bootOption.Body.String(), `"google":true`) || !strings.Contains(bootOption.Body.String(), `"google_link":false`) {
		t.Fatal("link did not activate login")
	}
}

func TestGoogleLinkOriginalSessionMustRemainActive(t *testing.T) {
	p := googleLab(t, "", true)
	now := time.Now()
	h := sha256.Sum256([]byte(googleLabSession))
	if _, err := p.db.DB.Exec("INSERT INTO sessions(hash,owner_id,expires,idle) VALUES(?,1,?,?)", h[:], now.Add(time.Hour).Unix(), now.Add(time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	ref, err := p.db.ConfirmGoogleLink(context.Background(), googleLabSession, googleLabPassword, googleFixtureTOTP(now), now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.db.ConfirmGoogleLink(context.Background(), googleLabSession, googleLabPassword, googleFixtureTOTP(now), now); err == nil {
		t.Fatal("native TOTP replay allowed")
	}
	state, tx, err := p.google.begin(now, &ref)
	if err != nil {
		t.Fatal(err)
	}
	if err := p.db.Logout(googleLabSession); err != nil {
		t.Fatal(err)
	}
	p.google.exchange = func(_ context.Context, _ string, tx googleTxn) (googleClaims, error) {
		return googleClaims{Subject: googleLabSubject, Email: googleLabEmail, Verified: true, Nonce: tx.nonce}, nil
	}
	w := callback(p, state, &http.Cookie{Name: googleStateCookie, Value: tx.cookie})
	if w.Header().Get("Location") != "/?auth=google_link_failed#preferences" || cookieNamed(w, "mcpanel_session") != nil {
		t.Fatal("revoked original session could still link")
	}
	if sub, err := p.db.GoogleSubject(context.Background()); err != nil || sub != "" {
		t.Fatal("subject pinned despite revoked original session", err)
	}
}

func TestNativeEmailAliasWithoutGoogleClient(t *testing.T) {
	p := googleLab(t, "", false)
	if err := p.ConfigureGoogle(GoogleConfig{OwnerLoginEmail: "owner@example.net"}); err != nil {
		t.Fatal(err)
	}
	options := googleHTTP(p, http.MethodGet, "/api/auth/options", "same-origin")
	if !strings.Contains(options.Body.String(), `"google":false`) || !strings.Contains(options.Body.String(), `"local_email":true`) || strings.Contains(options.Body.String(), "@") {
		t.Fatal("email alias exposed or Google unintentionally configured")
	}
	body := fmt.Sprintf(`{"username":"OWNER@example.net","password":%s,"totp":%s}`, strconv.Quote(googleLabPassword), strconv.Quote(googleFixtureTOTP(time.Now())))
	r := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(body))
	r.Header.Set("Origin", p.origin)
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	w := httptest.NewRecorder()
	p.ServeHTTP(w, r)
	if w.Code != 200 || w.Body.String() != `{"username":"local-owner"}`+"\n" {
		t.Fatal("native email alias did not return established identity", w.Code)
	}
}
