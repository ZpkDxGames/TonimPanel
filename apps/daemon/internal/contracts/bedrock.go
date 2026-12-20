package contracts

type InstanceProfiles struct {
	Rejected bool     `json:"bedrock_rejected"`
	Version  string   `json:"bedrock_version"`
	Ports    []uint64 `json:"bedrock_ports"`
}

const PilotID = "tonimbedrock"

// PilotStatus is deliberately separate from the local supervisor's instance list.
// No PID, path, port, user-supplied strings or mutable control capability crosses the socket.
type PilotStatus struct {
	ID         string                    `json:"id"`
	Version    string                    `json:"version"`
	Status     string                    `json:"status"`
	ObservedAt string                    `json:"observed_at"`
	Players    ApiInstanceSummaryPlayers `json:"players"`
	RTT        *float64                  `json:"rtt_ms"`
	CPU        *float64                  `json:"cpu_percent"`
	RSS        *uint64                   `json:"rss_bytes"`
	Updates    string                    `json:"auto_updates"`
}
