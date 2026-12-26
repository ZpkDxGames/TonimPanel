package contracts

type AccessCapabilities struct {
	WhitelistInstanceID   *string `json:"whitelist_instance_id"`
	PermissionsInstanceID *string `json:"permissions_instance_id"`
}
