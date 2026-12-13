package main

import "testing"

func TestCookieSecureSetting(t *testing.T) {
	for _, tc := range []struct {
		value            string
		set, want, valid bool
	}{
		{"", false, true, true}, {"true", true, true, true}, {"false", true, false, true}, {"", true, false, false}, {"FALSE", true, false, false}, {"0", true, false, false}, {" true", true, false, false},
	} {
		got, err := cookieSecure(tc.value, tc.set)
		if got != tc.want || (err == nil) != tc.valid {
			t.Fatal(tc)
		}
	}
}
