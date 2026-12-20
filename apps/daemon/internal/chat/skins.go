package chat

import (
	"bytes"
	"context"
	"errors"
	"image/png"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

type skin struct {
	bytes   []byte
	expires time.Time
}
type skinCache struct {
	mu      sync.Mutex
	entries map[string]skin
	client  *http.Client
	pending chan struct{}
}

const skinBytes = 48 * 1024

func newSkinCache() *skinCache {
	return &skinCache{
		entries: make(map[string]skin), pending: make(chan struct{}, 4),
		client: &http.Client{
			Timeout:       1800 * time.Millisecond,
			Transport:     &http.Transport{ForceAttemptHTTP2: true, IdleConnTimeout: 30 * time.Second, MaxConnsPerHost: 4},
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}
func (s *Service) Skin(ctx context.Context, id string, now time.Time) ([]byte, error) {
	if !s.avatars || (!namePattern.MatchString(id) && !idPattern.MatchString(id)) {
		return nil, errors.New("skin unavailable")
	}
	// Browser cannot specify an upstream URL, format, size, or redirect target.
	id = strings.ToLower(id)
	c := s.skins
	c.mu.Lock()
	previous, ok := c.entries[id]
	c.mu.Unlock()
	if ok && now.Before(previous.expires) {
		return previous.bytes, nil
	}
	select {
	case c.pending <- struct{}{}:
		defer func() { <-c.pending }()
	default:
		return nil, errors.New("skin queue busy")
	}
	req, e := http.NewRequestWithContext(ctx, http.MethodGet, "https://mc-heads.net/avatar/"+id+"/48", nil)
	if e != nil {
		return nil, e
	}
	res, e := c.client.Do(req)
	if e != nil {
		return nil, e
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || res.ContentLength > skinBytes {
		return nil, errors.New("skin unavailable")
	}
	raw, e := io.ReadAll(io.LimitReader(res.Body, skinBytes+1))
	if e != nil || len(raw) > skinBytes {
		return nil, errors.New("size limit")
	}
	size, e := png.DecodeConfig(bytes.NewReader(raw))
	if e != nil || size.Width < 1 || size.Height < 1 || size.Width > 64 || size.Height > 64 {
		return nil, errors.New("invalid avatar size")
	}
	decoded, e := png.Decode(bytes.NewReader(raw))
	if e != nil {
		return nil, e
	}
	var output bytes.Buffer
	if e = png.Encode(&output, decoded); e != nil || output.Len() > skinBytes {
		return nil, errors.New("invalid avatar")
	}
	c.mu.Lock()
	if len(c.entries) >= 128 {
		var earliest string
		oldest := now.Add(2 * time.Hour)
		for key, value := range c.entries {
			if value.expires.Before(oldest) {
				oldest = value.expires
				earliest = key
			}
		}
		delete(c.entries, earliest)
	}
	c.entries[id] = skin{output.Bytes(), now.Add(20 * time.Minute)}
	c.mu.Unlock()
	return output.Bytes(), nil
}
