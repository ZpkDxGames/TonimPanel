package contracts

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
)

func TestPermissionFixtures(t *testing.T) {
	for name, target := range map[string]interface{}{
		"api_permissions_view":     &PermissionsView{},
		"api_permissions_mutation": &PermissionsMutation{},
		"api_permissions_result":   &PermissionsResult{},
	} {
		t.Run(name, func(t *testing.T) {
			data, err := os.ReadFile("../../../../contracts/fixtures/" + name + ".json")
			if err != nil {
				t.Fatal(err)
			}
			if err = DecodePermissions(data, target); err != nil {
				t.Fatal(err)
			}
			encoded, err := json.Marshal(target)
			if err != nil {
				t.Fatal(err)
			}
			var a, b interface{}
			if json.Unmarshal(data, &a) != nil || json.Unmarshal(encoded, &b) != nil || !reflect.DeepEqual(a, b) {
				t.Fatal("fixture changed")
			}
		})
	}
}
func TestPermissionMutationsRejectUnconfirmedAndMalformed(t *testing.T) {
	data, err := os.ReadFile("../../../../contracts/fixtures/api_permissions_mutation.json")
	if err != nil {
		t.Fatal(err)
	}
	s := string(data)
	for _, bad := range []string{
		strings.Replace(s, `"confirm":true`, `"confirm":false`, 1),
		strings.Replace(s, `"role":"friend"`, `"role":"owner"`, 1),
		strings.Replace(s, `"role":"friend"`, `"role":"visitor","role":"friend"`, 1),
		strings.Replace(s, `"role":"friend"`, `"role":"friend","command":"lp user"`, 1),
		strings.Replace(s, "FixturePlayer", "bad name", 1),
		strings.Replace(s, "fixture-towny", "../other", 1),
		strings.Replace(s, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "stale", 1),
		s + "{}",
	} {
		var target PermissionsMutation
		if DecodePermissions([]byte(bad), &target) == nil {
			t.Fatalf("accepted invalid mutation: %s", bad)
		}
	}
}
func TestPermissionViewUnverifiedCannotClaimSuccess(t *testing.T) {
	var out PermissionsResult
	if DecodePermissions([]byte(`{"outcome":"applied","message":"Applied","view":null}`), &out) == nil {
		t.Fatal("false success")
	}
	data, err := os.ReadFile("../../../../contracts/fixtures/api_permissions_view.json")
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{
		strings.Replace(string(data), `"expires_at":null`, `"extra":null`, 1),
		strings.Replace(string(data), `"status": "ready"`, `"status": "unavailable"`, 1),
		strings.Replace(string(data), `"group":"fixture-friend"`, `"group":"fixture-visitor"`, 1),
		strings.Replace(string(data), `"label":"Friend"`, `"label":"Owner"`, 1),
	} {
		var target PermissionsView
		if DecodePermissions([]byte(bad), &target) == nil {
			t.Fatalf("invalid view accepted")
		}
	}
}
