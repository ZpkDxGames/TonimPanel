package instances

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/files"
)

func whitelistFixture(t *testing.T, software string) (*Manager, string, string) {
	t.Helper()
	m, c := testManager(t)
	c.Software = software
	if err := m.Create(c); err != nil {
		t.Fatal(err)
	}
	base := filepath.Join(m.layout.path, c.ID, "plugins")
	if err := os.MkdirAll(filepath.Join(base, "tonimnamewhitelist"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(base, "TonimNameWhitelist.jar"), []byte("fixture jar"), 0600); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(base, "tonimnamewhitelist", "players.txt")
	if err := os.WriteFile(file, []byte("# hello\r\nFixtureOwner\r\n\r\n  FixtureFriend  \r\n# footer"), 0600); err != nil {
		t.Fatal(err)
	}
	return m, c.ID, file
}

func TestAccessWhitelistMutations(t *testing.T) {
	m, id, file := whitelistFixture(t, "velocity")
	protected := []string{"fixtureowner"}
	first, err := m.AccessWhitelist(id, protected)
	if err != nil || first.Validate() != nil || len(first.Players) != 2 || !first.Players[0].Protected || first.Players[1].Protected {
		t.Fatal(first, err)
	}
	mutate := func(op, name, rev string) (contracts.AccessWhitelistSnapshot, error) {
		return m.MutateAccessWhitelist(id, protected, contracts.AccessWhitelistMutation{Operation: op, Nickname: name, Revision: rev, Confirm: true})
	}
	if _, err = mutate("remove", "FIXTUREOWNER", *first.Revision); !errors.Is(err, ErrWhitelistProtected) {
		t.Fatal("owner removal accepted", err)
	}
	if _, err = mutate("add", "fixturefriend", *first.Revision); !errors.Is(err, files.Conflict) {
		t.Fatal("duplicate addition accepted", err)
	}
	added, err := mutate("add", "NewFriend", *first.Revision)
	if err != nil || added.Revision == nil || *added.Revision == *first.Revision || len(added.Players) != 3 {
		t.Fatal(added, err)
	}
	wantAdded := []byte("# hello\r\nFixtureOwner\r\n\r\n  FixtureFriend  \r\n# footer\r\nNewFriend\r\n")
	if actual, err := os.ReadFile(file); err != nil || !bytes.Equal(actual, wantAdded) {
		t.Fatal("list syntax changed", string(actual), err)
	}
	if _, err = mutate("remove", "FixtureFriend", *first.Revision); !errors.Is(err, files.Conflict) {
		t.Fatal("stale accepted", err)
	}
	removed, err := mutate("remove", "fixtureFRIEND", *added.Revision)
	if err != nil || len(removed.Players) != 2 {
		t.Fatal(removed, err)
	}
	wantRemoved := []byte("# hello\r\nFixtureOwner\r\n\r\n# footer\r\nNewFriend\r\n")
	if actual, err := os.ReadFile(file); err != nil || !bytes.Equal(actual, wantRemoved) {
		t.Fatal("untargeted syntax changed", string(actual), err)
	}
	var requests, success, failure int
	if err = m.db.QueryRow(`SELECT count(CASE WHEN outcome='requested' THEN 1 END),count(CASE WHEN outcome='success' THEN 1 END),count(CASE WHEN outcome='failure' THEN 1 END) FROM audit_logs WHERE action LIKE 'access.whitelist.%'`).Scan(&requests, &success, &failure); err != nil || requests != 5 || success != 2 || failure != 3 {
		t.Fatal(requests, success, failure, err)
	}
	if m.items[id].dirty {
		t.Fatal("incorrectly marked dynamic nickname file as restart-required")
	}
	if _, err = m.AccessWhitelist(id, []string{"MissingOwner"}); err == nil {
		t.Fatal("missing protected identity accepted")
	}
	if _, err = m.AccessWhitelist(id, nil); err == nil {
		t.Fatal("disabled configuration accepted")
	}
}

func TestAccessWhitelistConcurrentRevision(t *testing.T) {
	m, id, _ := whitelistFixture(t, "velocity")
	protected := []string{"FixtureOwner"}
	first, err := m.AccessWhitelist(id, protected)
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for _, name := range []string{"CandidateA", "CandidateB"} {
		wg.Add(1)
		go func(name string) {
			defer wg.Done()
			_, e := m.MutateAccessWhitelist(id, protected, contracts.AccessWhitelistMutation{Operation: "add", Nickname: name, Revision: *first.Revision, Confirm: true})
			results <- e
		}(name)
	}
	wg.Wait()
	close(results)
	successes := 0
	for e := range results {
		if e == nil {
			successes++
		} else if !errors.Is(e, files.Conflict) {
			t.Fatal(e)
		}
	}
	last, err := m.AccessWhitelist(id, protected)
	if err != nil || successes != 1 || len(last.Players) != 3 {
		t.Fatal(successes, last, err)
	}
}

func TestAccessWhitelistOnlyVelocityAndSafeSyntax(t *testing.T) {
	m, id, _ := whitelistFixture(t, "paper")
	if _, err := m.AccessWhitelist(id, []string{"FixtureOwner"}); !errors.Is(err, files.Denied) {
		t.Fatal("non-Velocity accepted", err)
	}
	for _, raw := range []string{"FixtureOwner\nFixtureOwner\n", "FixtureOwner\nfriend # inline\n", "FixtureOwner\rFriend\n", "FixtureOwner\nfriend/other\n", "Friend\n"} {
		if _, err := parseNicknameWhitelist([]byte(raw), []string{"FixtureOwner"}); err == nil {
			t.Fatal("ambiguous or malformed list accepted", raw)
		}
	}
}
