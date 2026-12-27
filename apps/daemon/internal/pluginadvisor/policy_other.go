//go:build !linux

package pluginadvisor

import "errors"

// The daemon and its pinned filesystem policy are Linux-only. Provider
// configuration remains disabled on unsupported hosts.
func readOperatorPolicy(configPath, managedRoot string) ([]byte, error) {
	return nil, errors.New("operator policy unavailable")
}
