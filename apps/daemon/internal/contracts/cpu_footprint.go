package contracts

type CPUFootprint struct {
	SampledAt        *string                `json:"sampled_at"`
	WindowSeconds    *float64               `json:"window_seconds"`
	HostPercent      *float64               `json:"host_percent"`
	Instances        []InstanceCPUFootprint `json:"instances"`
	UntrackedPercent *float64               `json:"untracked_percent"`
	Complete         bool                   `json:"complete"`
}

type InstanceCPUFootprint struct {
	InstanceID string   `json:"instance_id"`
	CPUPercent *float64 `json:"cpu_percent"`
}
