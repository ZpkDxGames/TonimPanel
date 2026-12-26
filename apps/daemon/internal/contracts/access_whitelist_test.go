package contracts

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
)

func TestAccessWhitelistFixtures(t *testing.T) {
	for _, item := range []struct {
		name  string
		value interface{ Validate() error }
	}{
		{"api_access_whitelist", &AccessWhitelistSnapshot{}},
		{"api_access_whitelist_disabled", &AccessWhitelistSnapshot{}},
		{"api_access_whitelist_mutation", &AccessWhitelistMutation{}},
	} {
		t.Run(item.name, func(t *testing.T) {
			raw, err := os.ReadFile("../../../../contracts/fixtures/" + item.name + ".json")
			if err != nil {
				t.Fatal(err)
			}
			if err := Decode(raw, item.value); err != nil {
				t.Fatal(err)
			}
			if err := item.value.Validate(); err != nil {
				t.Fatal(err)
			}
			encoded, err := json.Marshal(item.value)
			if err != nil {
				t.Fatal(err)
			}
			var a, b interface{}
			if json.Unmarshal(raw, &a) != nil || json.Unmarshal(encoded, &b) != nil || !reflect.DeepEqual(a, b) {
				t.Fatal("fixture round trip changed")
			}
		})
	}
}

func TestAccessWhitelistValidation(t *testing.T) {
	rev := strings.Repeat("0", 64)
	good := AccessWhitelistMutation{Operation: "add", Nickname: "FixtureName_1", Revision: rev, Confirm: true}
	if good.Validate() != nil {
		t.Fatal("valid request rejected")
	}
	for _, bad := range []AccessWhitelistMutation{
		{Operation: "remove", Nickname: good.Nickname, Revision: rev}, {Operation: "write", Nickname: good.Nickname, Revision: rev, Confirm: true},
		{Operation: "add", Nickname: "name\nOther", Revision: rev, Confirm: true}, {Operation: "add", Nickname: "../path", Revision: rev, Confirm: true},
		{Operation: "add", Nickname: good.Nickname, Revision: "A" + rev[1:], Confirm: true},
	} {
		if bad.Validate() == nil {
			t.Fatal("invalid mutation accepted", bad)
		}
	}
	if !ValidWhitelistConfig("fixture-proxy", []string{"FixtureOwner"}) {
		t.Fatal("valid configuration rejected")
	}
	for _, names := range [][]string{nil, {""}, {"FixtureOwner", "fixtureowner"}, {"../bad"}} {
		if ValidWhitelistConfig("fixture-proxy", names) {
			t.Fatal("unsafe config", names)
		}
	}
	if ValidWhitelistConfig("../proxy", []string{"FixtureOwner"}) {
		t.Fatal("invalid instance")
	}
	id := "fixture-proxy"
	reason := "Unavailable"
	available := AccessWhitelistSnapshot{Available: true, InstanceID: &id, Revision: &rev, Players: []AccessWhitelistEntry{{Name: "FixtureOwner", Protected: true}}}
	if available.Validate() != nil {
		t.Fatal("invalid available fixture")
	}
	for _, bad := range []AccessWhitelistSnapshot{
		{Available: true, InstanceID: &id, Revision: &rev, Players: []AccessWhitelistEntry{}},
		{Available: true, InstanceID: &id, Revision: &rev, Players: []AccessWhitelistEntry{{Name: "FixtureOwner", Protected: true}, {Name: "fixtureowner"}}},
		{Available: false, InstanceID: &id, Revision: &rev, Players: []AccessWhitelistEntry{}, Reason: &reason},
		{Available: false, Players: []AccessWhitelistEntry{}},
		{Available: false, Reason: &reason},
	} {
		if bad.Validate() == nil {
			t.Fatal("invalid snapshot accepted", bad)
		}
	}
}

func TestWhitelistMutationRejectsAmbiguousJSON(t *testing.T) {
	valid := `{"operation":"add","nickname":"FixtureFriend","revision":"` + strings.Repeat("a", 64) + `","confirm":true}`
	for _, raw := range []string{strings.Replace(valid, `"confirm":true`, `"confirm":false,"confirm":true`, 1), valid + ` {}`, strings.Replace(valid, `"operation":"add"`, `"operation":"remove","operation":"add"`, 1)} {
		var v AccessWhitelistMutation
		if DecodeAccessWhitelistMutation([]byte(raw), &v) == nil {
			t.Fatal("accepted ambiguous request")
		}
	}
}
