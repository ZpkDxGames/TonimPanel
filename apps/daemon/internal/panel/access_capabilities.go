package panel

import (
	"net/http"
	"tonimpanel/daemon/internal/contracts"
)

func (p *Panel) accessCapabilities(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet || r.URL.RawQuery != "" {
		reject(w, 400)
		return
	}
	result := contracts.AccessCapabilities{}
	if p.Instances != nil && contracts.ValidWhitelistConfig(p.WhitelistInstanceID, p.WhitelistProtectedNames) {
		id := p.WhitelistInstanceID
		result.WhitelistInstanceID = &id
	}
	if p.Instances != nil && p.LuckPerms != nil {
		id := p.LuckPerms.InstanceID()
		result.PermissionsInstanceID = &id
	}
	output(w, 200, result)
}
