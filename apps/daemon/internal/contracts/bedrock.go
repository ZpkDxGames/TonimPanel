package contracts

type InstanceProfiles struct {
	Rejected bool     `json:"bedrock_rejected"`
	Version  string   `json:"bedrock_version"`
	Ports    []uint64 `json:"bedrock_ports"`
}
