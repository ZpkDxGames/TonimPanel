package panel

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"net/http"
	"net/mail"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
	"tonimpanel/daemon/internal/storage"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

const googleIssuer = "https://accounts.google.com"
const googleCallback = "/api/auth/google/callback"
const googleStateCookie = "__Secure-mcpanel_google_tx"
const googleTxnLifetime = 5 * time.Minute
const googleTxnLimit = 64

var googleClientID = regexp.MustCompile(`^[A-Za-z0-9._-]{1,160}\.apps\.googleusercontent\.com$`)
var gmailExact = regexp.MustCompile(`^[a-z0-9][a-z0-9.+_-]{0,63}@gmail\.com$`)
var googleSubject = regexp.MustCompile(`^[A-Za-z0-9._-]{1,255}$`)
var googleFailure = errors.New("Google authentication could not be verified")

type GoogleConfig struct {
	ClientID, ClientSecret, OwnerEmail, OwnerSubject, OwnerLoginEmail string
}

type googleClaims struct {
	Subject         string
	Email           string `json:"email"`
	Verified        bool   `json:"email_verified"`
	Picture         string `json:"picture"`
	accessToken     string
	Nonce           string `json:"nonce"`
	AuthorizedParty string `json:"azp"`
}

type googleTxn struct {
	nonce, verifier, cookie string
	expires                 time.Time
	link                    *storage.OwnerSessionRef
}

type googleAuth struct {
	avatarClient *http.Client
	avatarSlot   chan struct{}
	config       GoogleConfig
	oauth        oauth2.Config
	client       *http.Client
	mu           sync.Mutex
	pending      map[string]googleTxn
	verifier     *oidc.IDTokenVerifier
	exchange     func(context.Context, string, googleTxn) (googleClaims, error)
}

func (p *Panel) ConfigureGoogle(cfg GoogleConfig) error {
	cfg.OwnerEmail = strings.ToLower(strings.TrimSpace(cfg.OwnerEmail))
	if gmailExact.MatchString(cfg.OwnerEmail) {
		p.googleAlias = cfg.OwnerEmail
	}
	if cfg.OwnerLoginEmail != "" {
		email := strings.ToLower(strings.TrimSpace(cfg.OwnerLoginEmail))
		parsed, err := mail.ParseAddress(email)
		if err != nil || parsed.Address != email || len(email) > 254 {
			return errors.New("invalid local owner email alias")
		}
		p.googleAlias = email
	}
	if cfg.ClientID == "" && cfg.ClientSecret == "" && cfg.OwnerSubject == "" {
		return nil
	}
	if !strings.HasPrefix(p.origin, "https://") || !p.secure ||
		!gmailExact.MatchString(cfg.OwnerEmail) || !googleClientID.MatchString(cfg.ClientID) ||
		strings.TrimSpace(cfg.ClientSecret) != cfg.ClientSecret || cfg.ClientSecret == "" || len(cfg.ClientSecret) > 1024 ||
		(cfg.OwnerSubject != "" && !googleSubject.MatchString(cfg.OwnerSubject)) {
		return errors.New("invalid Google owner sign-in configuration")
	}
	if cfg.OwnerSubject == "" {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if err := p.db.PrepareGoogleIdentity(ctx); err != nil {
			return errors.New("failed to prepare Google owner identity")
		}
	}
	g := &googleAuth{
		config: cfg, pending: make(map[string]googleTxn), client: &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		oauth: oauth2.Config{
			ClientID: cfg.ClientID, ClientSecret: cfg.ClientSecret, RedirectURL: p.origin + googleCallback,
			Scopes: []string{oidc.ScopeOpenID, "email"},
			Endpoint: oauth2.Endpoint{
				AuthURL: googleIssuer + "/o/oauth2/v2/auth", TokenURL: "https://oauth2.googleapis.com/token",
				AuthStyle: oauth2.AuthStyleInParams,
			},
		},
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if p.db.PrepareGoogleAvatar(ctx) == nil {
		g.oauth.Scopes = append(g.oauth.Scopes, "profile")
		g.avatarClient = avatarHTTPClient()
		g.avatarSlot = make(chan struct{}, 1)
	}
	g.exchange = g.exchangeCode
	p.google = g
	return nil
}

func (p *Panel) googleOwner(ctx context.Context) (string, error) {
	if p.google.config.OwnerSubject != "" {
		return p.google.config.OwnerSubject, nil
	}
	return p.db.GoogleSubject(ctx)
}

func (p *Panel) googleOptions(w http.ResponseWriter, r *http.Request) {
	result := struct {
		Google     bool `json:"google"`
		Local      bool `json:"local"`
		GoogleLink bool `json:"google_link"`
		LocalEmail bool `json:"local_email"`
	}{Local: true, LocalEmail: p.googleAlias != ""}
	if p.google != nil {
		if subject, err := p.googleOwner(r.Context()); err == nil {
			result.Google = googleSubject.MatchString(subject)
			result.GoogleLink = subject == ""
		}
	}
	output(w, http.StatusOK, result)
}

func freshGoogleValue() (string, error) {
	var v [32]byte
	if _, err := rand.Read(v[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(v[:]), nil
}

func (g *googleAuth) begin(now time.Time, link *storage.OwnerSessionRef) (string, googleTxn, error) {
	state, err := freshGoogleValue()
	if err != nil {
		return "", googleTxn{}, err
	}
	nonce, err := freshGoogleValue()
	if err != nil {
		return "", googleTxn{}, err
	}
	cookie, err := freshGoogleValue()
	if err != nil {
		return "", googleTxn{}, err
	}
	v := googleTxn{nonce: nonce, verifier: oauth2.GenerateVerifier(), cookie: cookie, expires: now.Add(googleTxnLifetime), link: link}
	g.mu.Lock()
	defer g.mu.Unlock()
	for key, record := range g.pending {
		if !now.Before(record.expires) {
			delete(g.pending, key)
		}
	}
	if len(g.pending) >= googleTxnLimit {
		return "", googleTxn{}, googleFailure
	}
	g.pending[state] = v
	return state, v, nil
}

func (g *googleAuth) take(state, cookie string, now time.Time) (googleTxn, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	v, ok := g.pending[state]
	if !ok || subtle.ConstantTimeCompare([]byte(v.cookie), []byte(cookie)) != 1 {
		return googleTxn{}, false
	}
	delete(g.pending, state)
	if !now.Before(v.expires) {
		return googleTxn{}, false
	}
	return v, true
}

func googleCookie(w http.ResponseWriter, value string, age int) {
	http.SetCookie(w, &http.Cookie{Name: googleStateCookie, Value: value, Path: googleCallback,
		Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode, MaxAge: age})
}

func (p *Panel) googleStart(w http.ResponseWriter, r *http.Request, now time.Time, link *storage.OwnerSessionRef) {
	if p.google == nil {
		reject(w, http.StatusNotFound)
		return
	}
	if subject, err := p.googleOwner(r.Context()); err != nil || (link == nil && !googleSubject.MatchString(subject)) || (link != nil && subject != "") {
		reject(w, http.StatusNotFound)
		return
	}
	state, tx, err := p.google.begin(now, link)
	if err != nil {
		reject(w, http.StatusTooManyRequests)
		return
	}
	googleCookie(w, tx.cookie, int(googleTxnLifetime.Seconds()))
	http.Redirect(w, r, p.google.oauth.AuthCodeURL(state, oidc.Nonce(tx.nonce), oauth2.S256ChallengeOption(tx.verifier),
		oauth2.SetAuthURLParam("prompt", "select_account")), http.StatusSeeOther)
}

func googleLinkResult(w http.ResponseWriter, r *http.Request, ok bool) {
	target := "/?auth=google_link_failed#preferences"
	if ok {
		target = "/?auth=google_linked#preferences"
	}
	http.Redirect(w, r, target, http.StatusSeeOther)
}

func (p *Panel) beginGoogleLink(w http.ResponseWriter, r *http.Request, now time.Time) {
	if p.google == nil {
		reject(w, http.StatusNotFound)
		return
	}
	if sub, err := p.googleOwner(r.Context()); err != nil || sub != "" {
		reject(w, http.StatusNotFound)
		return
	}
	cookie, err := r.Cookie("mcpanel_session")
	if err != nil {
		reject(w, http.StatusUnauthorized)
		return
	}
	if _, err := p.db.Identity(cookie.Value, now); err != nil {
		reject(w, http.StatusUnauthorized)
		return
	}
	if !p.allow(now) {
		w.Header().Set("Retry-After", "60")
		reject(w, http.StatusTooManyRequests)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if err := r.ParseForm(); err != nil || len(r.PostForm) != 2 || len(r.PostForm["password"]) != 1 || len(r.PostForm["totp"]) != 1 {
		p.trace("auth.google.link", "failure")
		googleLinkResult(w, r, false)
		return
	}
	link, err := p.db.ConfirmGoogleLink(r.Context(), cookie.Value, r.PostForm.Get("password"), r.PostForm.Get("totp"), now)
	if err != nil {
		p.trace("auth.google.link", "failure")
		googleLinkResult(w, r, false)
		return
	}
	p.googleStart(w, r, now, &link)
}

func (g *googleAuth) verifierFor(ctx context.Context) (*oidc.IDTokenVerifier, error) {
	g.mu.Lock()
	current := g.verifier
	g.mu.Unlock()
	if current != nil {
		return current, nil
	}
	provider, err := oidc.NewProvider(ctx, googleIssuer)
	if err != nil {
		return nil, err
	}
	candidate := provider.Verifier(&oidc.Config{ClientID: g.config.ClientID})
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.verifier == nil {
		g.verifier = candidate
	}
	return g.verifier, nil
}

func (g *googleAuth) exchangeCode(ctx context.Context, authCode string, tx googleTxn) (googleClaims, error) {
	ctx = oidc.ClientContext(ctx, g.client)
	verifier, err := g.verifierFor(ctx)
	if err != nil {
		return googleClaims{}, googleFailure
	}
	token, err := g.oauth.Exchange(ctx, authCode, oauth2.VerifierOption(tx.verifier))
	if err != nil {
		return googleClaims{}, googleFailure
	}
	raw, ok := token.Extra("id_token").(string)
	if !ok || raw == "" {
		return googleClaims{}, googleFailure
	}
	id, err := verifier.Verify(ctx, raw)
	if err != nil {
		return googleClaims{}, googleFailure
	}
	var claims googleClaims
	if err := id.Claims(&claims); err != nil {
		return googleClaims{}, googleFailure
	}
	if (len(id.Audience) != 1 || claims.AuthorizedParty != "") && claims.AuthorizedParty != g.config.ClientID {
		return googleClaims{}, googleFailure
	}
	claims.Subject = id.Subject
	claims.accessToken = token.AccessToken
	return claims, nil
}

func (p *Panel) googleFinish(w http.ResponseWriter, r *http.Request, now time.Time) {
	if p.google == nil {
		reject(w, http.StatusNotFound)
		return
	}
	w.Header().Set("Referrer-Policy", "no-referrer")
	query, err := url.ParseQuery(r.URL.RawQuery)
	cookie, cookieErr := r.Cookie(googleStateCookie)
	g := p.google
	rejected := func() { http.Redirect(w, r, "/?auth=google_failed", http.StatusSeeOther) }
	if err != nil || cookieErr != nil || len(query["state"]) != 1 || len(query.Get("state")) != 43 {
		rejected()
		return
	}
	tx, ok := g.take(query.Get("state"), cookie.Value, now)
	if !ok {
		rejected()
		return
	}
	googleCookie(w, "", -1)
	fail := func() {
		p.trace("auth.google.login", "failure")
		rejected()
	}
	if tx.link != nil {
		fail = func() {
			p.trace("auth.google.link", "failure")
			googleLinkResult(w, r, false)
		}
	}
	if query.Has("error") || len(query["code"]) != 1 || len(query.Get("code")) == 0 || len(query.Get("code")) > 2048 {
		fail()
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	claims, err := g.exchange(ctx, query.Get("code"), tx)
	if err != nil || !claims.Verified || !strings.EqualFold(claims.Email, g.config.OwnerEmail) ||
		!googleSubject.MatchString(claims.Subject) || subtle.ConstantTimeCompare([]byte(claims.Nonce), []byte(tx.nonce)) != 1 {
		fail()
		return
	}
	finished := time.Now()
	if !finished.Before(tx.expires) {
		fail()
		return
	}
	if tx.link != nil {
		if err := p.db.PinGoogleSubject(ctx, *tx.link, claims.Subject, finished); err != nil {
			fail()
			return
		}
		p.trace("auth.google.link", "success")
		p.refreshGoogleAvatar(ctx, claims)
		googleLinkResult(w, r, true)
		return
	}
	sub, err := p.googleOwner(ctx)
	if err != nil || sub == "" || subtle.ConstantTimeCompare([]byte(sub), []byte(claims.Subject)) != 1 {
		fail()
		return
	}
	session, err := p.db.IssueGoogleSession(ctx, finished, r.UserAgent())
	if err != nil {
		fail()
		return
	}
	p.trace("auth.google.login", "success")
	p.refreshGoogleAvatar(ctx, claims)
	p.cookie(w, session, int(storage.Lifetime.Seconds()), finished.Add(storage.Lifetime))
	http.Redirect(w, r, "/", http.StatusSeeOther)
}

func (p *Panel) passiveGoogleOrigin(r *http.Request) bool {
	sites, origins := r.Header.Values("Sec-Fetch-Site"), r.Header.Values("Origin")
	return len(sites) == 1 && sites[0] == "same-origin" && (len(origins) == 0 || (len(origins) == 1 && origins[0] == p.origin))
}
