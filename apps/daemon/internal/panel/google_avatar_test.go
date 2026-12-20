package panel

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
	"tonimpanel/daemon/internal/storage"
)

const fixturePhotoURL = "https://lh3.googleusercontent.com/a/fixture_123=s96-c"

func TestGooglePhotoURLAllowlist(t *testing.T) {
	if _, err := googlePhotoURL(fixturePhotoURL); err != nil {
		t.Fatal("valid Google photo URL rejected")
	}
	for _, raw := range []string{
		"http://lh3.googleusercontent.com/a/fixture",
		"https://lh3.googleusercontent.com:443/a/fixture",
		"https://lh3.googleusercontent.com.evil.example/a/fixture",
		"https://lh3.googleusercontent.com@evil.example/a/fixture",
		"https://user@lh3.googleusercontent.com/a/fixture",
		"https://lh3.googleusercontent.com:9999/a/fixture",
		"https://lh3.googleusercontent.com/a/../fixture",
		"https://lh3.googleusercontent.com/a/fixture?token=x",
		"https://lh3.googleusercontent.com/a/%2Ffixture",
		"https://lh3.googleusercontent.com/a/fixture#fragment",
		"https://lh3.googleusercontent.com/other/fixture",
	} {
		if _, err := googlePhotoURL(raw); err == nil {
			t.Fatal("unexpectedly accepted photo URL", raw)
		}
	}
}

func fixtureAvatar(t *testing.T, width, height int, asJPEG bool) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	img.Set(1, 1, color.RGBA{R: 255, G: 128, A: 255})
	var data bytes.Buffer
	var err error
	if asJPEG {
		err = jpeg.Encode(&data, img, nil)
	} else {
		err = png.Encode(&data, img)
	}
	if err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}

func TestGooglePhotoNormalizesAndRejectsUntrustedContent(t *testing.T) {
	u, err := googlePhotoURL(fixturePhotoURL)
	if err != nil {
		t.Fatal(err)
	}
	const rawBytes = avatarBodyLimit + 1
	const freshSize = 400
	large := fixtureAvatar(t, 1025, 2, false)
	valid := fixtureAvatar(t, freshSize, 2, true)
	type testcase struct {
		name, media string
		body        []byte
		status      int
		ok          bool
	}
	for _, tc := range []testcase{
		{"normalize jpeg", "image/jpeg", valid, 200, true},
		{"normalize png", "image/png", fixtureAvatar(t, 3, 5, false), 200, true},
		{"unknown content-type", "image/gif", valid, 200, false},
		{"mislabeled data", "image/png", valid, 200, false},
		{"over pixel limit", "image/png", large, 200, false},
		{"over byte limit", "image/jpeg", bytes.Repeat([]byte("x"), rawBytes), 200, false},
		{"redirect", "image/jpeg", valid, 302, false},
		{"missing image", "image/jpeg", []byte("no photo"), 404, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requests := 0
			client := avatarHTTPClient()
			client.Transport = googleRoundTrip(func(r *http.Request) (*http.Response, error) {
				requests++
				if r.URL.String() != fixturePhotoURL || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.Header.Get("Referer") != "" {
					t.Fatal("unexpected photo request metadata")
				}
				return &http.Response{StatusCode: tc.status, Header: http.Header{"Content-Type": {tc.media}, "Location": {"https://other.example/never"}}, Body: io.NopCloser(bytes.NewReader(tc.body)), ContentLength: -1, Request: r}, nil
			})
			output, err := readGooglePhoto(context.Background(), client, u)
			if tc.ok != (err == nil) || requests != 1 {
				t.Fatal("wrong photo admission or redirect count", err, requests)
			}
			if tc.ok {
				conf, err := png.DecodeConfig(bytes.NewReader(output))
				if err != nil || conf.Width > avatarEdge || conf.Height > avatarEdge || len(output) > storage.AvatarMaxBytes {
					t.Fatal("image not safely normalized", err)
				}
			}
		})
	}
}

func TestGoogleAvatarProtectedCurrentOwnerOnly(t *testing.T) {
	p := googleLab(t, googleLabSubject, true)
	ownerToken, err := p.db.IssueGoogleSession(context.Background(), time.Now(), "fixture")
	if err != nil {
		t.Fatal(err)
	}
	session := &http.Cookie{Name: "mcpanel_session", Value: ownerToken}
	read := func(site string, cookies ...*http.Cookie) *http.Response {
		return googleHTTP(p, http.MethodGet, googleAvatarPath, site, cookies...).Result()
	}
	if got := read("same-origin").StatusCode; got != 401 {
		t.Fatal("avatar without auth", got)
	}
	if got := read("cross-site", session).StatusCode; got != 403 {
		t.Fatal("cross-site avatar", got)
	}
	if got := read("same-origin", session).StatusCode; got != 404 {
		t.Fatal("missing avatar", got)
	}
	now := time.Now()
	img := fixtureAvatar(t, 5, 5, false)
	set := func(subject string, at time.Time) {
		t.Helper()
		if err := p.db.SetGoogleAvatar(context.Background(), subject, img, at); err != nil {
			t.Fatal(err)
		}
	}
	set("wrong-owner", now)
	if got := read("same-origin", session).StatusCode; got != 404 {
		t.Fatal("cached photo for different owner returned", got)
	}
	set(googleLabSubject, now.Add(-storage.AvatarMaxAge-time.Second))
	if got := read("same-origin", session).StatusCode; got != 404 {
		t.Fatal("stale avatar returned", got)
	}
	set(googleLabSubject, now)
	res := read("same-origin", session)
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil || !bytes.Equal(body, img) || res.StatusCode != 200 || res.Header.Get("Content-Type") != "image/png" ||
		res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("Cross-Origin-Resource-Policy") != "same-origin" ||
		res.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("unsafe or incorrect avatar response", err)
	}
	p.google = nil
	if got := read("same-origin", session).StatusCode; got != 404 {
		t.Fatal("cached picture when Google disabled", got)
	}
}

func TestGoogleAvatarUserInfoMustMatchVerifiedSubject(t *testing.T) {
	p := googleLab(t, googleLabSubject, true)
	for _, sub := range []string{"other-subject", googleLabSubject} {
		p.google.client.Transport = googleRoundTrip(func(r *http.Request) (*http.Response, error) {
			if r.URL.String() != googleUserInfoURL || r.Header.Get("Authorization") != "Bearer fixture-ephemeral" || r.Header.Get("Cookie") != "" {
				t.Fatal("bad transient userinfo request")
			}
			body := `{"sub":"` + sub + `","picture":"` + fixturePhotoURL + `"}`
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
		})
		picture, err := p.google.avatarUserInfo(context.Background(), googleClaims{Subject: googleLabSubject, accessToken: "fixture-ephemeral"})
		if sub == googleLabSubject {
			if err != nil || picture != fixturePhotoURL {
				t.Fatal("matched userinfo lost photo", err)
			}
		} else if err == nil || picture != "" {
			t.Fatal("accepted unmatched userinfo subject")
		}
	}
}

func TestGoogleCallbackPhotoFailureNeverBlocksSignIn(t *testing.T) {
	p := googleLab(t, googleLabSubject, true)
	p.google.exchange = func(_ context.Context, _ string, tx googleTxn) (googleClaims, error) {
		return googleClaims{Subject: googleLabSubject, Email: googleLabEmail, Verified: true, Nonce: tx.nonce, Picture: fixturePhotoURL}, nil
	}
	for _, status := range []int{503, 200} {
		imageData := fixtureAvatar(t, 12, 12, true)
		p.google.avatarClient.Transport = googleRoundTrip(func(r *http.Request) (*http.Response, error) {
			if r.Header.Get("Authorization") != "" {
				t.Fatal("token forwarded to image server")
			}
			return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {"image/jpeg"}}, Body: io.NopCloser(bytes.NewReader(imageData)), Request: r}, nil
		})
		state, tx, err := p.google.begin(time.Now(), nil)
		if err != nil {
			t.Fatal(err)
		}
		w := callback(p, state, &http.Cookie{Name: googleStateCookie, Value: tx.cookie})
		owner := cookieNamed(w, "mcpanel_session")
		if w.Code != 303 || owner == nil || w.Header().Get("Location") != "/" {
			t.Fatal("avatar outcome changed login outcome")
		}
		avatarResponse := googleHTTP(p, http.MethodGet, googleAvatarPath, "same-origin", owner)
		if status != 200 && avatarResponse.Code != 404 {
			t.Fatal("failure returned an avatar")
		}
		if status == 200 && avatarResponse.Code != 200 {
			t.Fatal("photo not immediately available after callback")
		}
	}
}

func TestGoogleProfileScopeRequiresAvailableAvatarCache(t *testing.T) {
	p := googleLab(t, googleLabSubject, false)
	if _, err := p.db.DB.Exec("PRAGMA query_only=ON"); err != nil {
		t.Fatal(err)
	}
	if err := p.ConfigureGoogle(GoogleConfig{ClientID: "fixture.apps.googleusercontent.com", ClientSecret: "fixture-only", OwnerEmail: googleLabEmail, OwnerSubject: googleLabSubject}); err != nil {
		t.Fatal("unavailable avatar cache should not disable Google sign-in", err)
	}
	if p.google == nil || p.google.avatarClient != nil || strings.Join(p.google.oauth.Scopes, " ") != "openid email" {
		t.Fatal("photo capability and profile scope should stay off when the cache is unavailable")
	}
}
