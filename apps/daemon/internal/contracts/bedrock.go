package contracts

type InstanceProfiles struct {
	Version string   `json:"bedrock_version"`
	Ports   []uint64 `json:"bedrock_ports"`
}
