package contracts

type ApiAuditEvent struct {
	OperationId *int64 `json:"operation_id,omitempty"`
	Id          uint64 `json:"id"`
	Timestamp   string `json:"timestamp"`
	InstanceId  string `json:"instance_id"`
	Action      string `json:"action"`
	Summary     string `json:"summary"`
	Outcome     string `json:"outcome"`
}

type ApiAuthLoginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Totp     string `json:"totp"`
}

type ApiAuthMe struct {
	Username string `json:"username"`
}

type ApiErrorError struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	RequestId string `json:"request_id"`
}

type ApiError struct {
	Error ApiErrorError `json:"error"`
}

type ApiInstanceActionRequest struct {
	Action           string  `json:"action"`
	Confirm          bool    `json:"confirm"`
	ConfirmName      *string `json:"confirm_name"`
	CountdownSeconds uint64  `json:"countdown_seconds"`
	Reason           string  `json:"reason"`
}

type ApiInstanceSummaryPlayers struct {
	Online *uint64 `json:"online"`
	Max    *uint64 `json:"max"`
}

type ApiInstanceSummaryResources struct {
	CpuPercent        *float64 `json:"cpu_percent"`
	RamUsedBytes      *uint64  `json:"ram_used_bytes"`
	RamAllocatedBytes uint64   `json:"ram_allocated_bytes"`
}

type ApiInstanceSummaryCapabilities struct {
	ManagementProtocol bool `json:"management_protocol"`
	DeepMetricsAdapter bool `json:"deep_metrics_adapter"`
}

type ApiInstanceSummaryGameMetrics struct {
	P95                *float64 `json:"mspt_p95"`
	Chunks             *uint64  `json:"loaded_chunks"`
	Entities           *uint64  `json:"entity_count"`
	Tps                *float64 `json:"tps"`
	MsptAvg            *float64 `json:"mspt_avg"`
	ConfiguredTickRate *uint64  `json:"configured_tick_rate"`
}

type CrashRecord struct {
	ExitCode  *uint64  `json:"exit_code"`
	Signal    *string  `json:"signal"`
	CrashedAt string   `json:"crashed_at"`
	Lines     []string `json:"lines"`
}

type ApiInstanceSummary struct {
	PID             *uint64                        `json:"pid"`
	HeadroomWarning bool                           `json:"headroom_warning"`
	Id              string                         `json:"id"`
	Name            string                         `json:"name"`
	Edition         string                         `json:"edition"`
	Software        string                         `json:"software"`
	Version         string                         `json:"version"`
	RuntimeDriver   string                         `json:"runtime_driver"`
	Status          string                         `json:"status"`
	StatusReason    *string                        `json:"status_reason"`
	Exposure        string                         `json:"exposure"`
	Address         string                         `json:"address"`
	UptimeSeconds   uint64                         `json:"uptime_seconds"`
	Players         ApiInstanceSummaryPlayers      `json:"players"`
	Resources       ApiInstanceSummaryResources    `json:"resources"`
	Capabilities    ApiInstanceSummaryCapabilities `json:"capabilities"`
	GameMetrics     ApiInstanceSummaryGameMetrics  `json:"game_metrics"`
	LastCrash       *CrashRecord                   `json:"last_crash"`
}

type ApiShellHealth struct {
	Status        string `json:"status"`
	Hostname      string `json:"hostname"`
	Version       string `json:"version"`
	UptimeSeconds uint64 `json:"uptime_seconds"`
}

type ApiTelemetryHistoryPointsItem struct {
	Timestamp       string   `json:"timestamp"`
	CpuAvgPercent   *float64 `json:"cpu_avg_percent"`
	CpuMinPercent   *float64 `json:"cpu_min_percent"`
	CpuMaxPercent   *float64 `json:"cpu_max_percent"`
	RamUsedAvgBytes *uint64  `json:"ram_used_avg_bytes"`
	RamUsedMaxBytes *uint64  `json:"ram_used_max_bytes"`
	NetRxAvgBps     *uint64  `json:"net_rx_avg_bps"`
	NetTxAvgBps     *uint64  `json:"net_tx_avg_bps"`
}

type ApiTelemetryHistoryMarkersItem struct {
	Timestamp  string `json:"timestamp"`
	Kind       string `json:"kind"`
	InstanceId string `json:"instance_id"`
	Label      string `json:"label"`
}

type ApiTelemetryHistory struct {
	Range         string                           `json:"range"`
	BucketSeconds uint64                           `json:"bucket_seconds"`
	Points        []ApiTelemetryHistoryPointsItem  `json:"points"`
	Markers       []ApiTelemetryHistoryMarkersItem `json:"markers"`
}

type WsConsoleBatchPayloadLinesItem struct {
	Seq       uint64 `json:"seq"`
	Timestamp string `json:"timestamp"`
	Stream    string `json:"stream"`
	Level     string `json:"level"`
	Source    string `json:"source"`
	Message   string `json:"message"`
}

type WsConsoleBatchPayload struct {
	InstanceId   string                           `json:"instance_id"`
	DroppedCount uint64                           `json:"dropped_count"`
	Lines        []WsConsoleBatchPayloadLinesItem `json:"lines"`
}

type WsConsoleBatch struct {
	Type      string                `json:"type"`
	Timestamp string                `json:"timestamp"`
	Payload   WsConsoleBatchPayload `json:"payload"`
}

type WsVpsTelemetryPayloadCpu struct {
	TotalPercent *float64   `json:"total_percent"`
	CoreCount    uint64     `json:"core_count"`
	CoresPercent []*float64 `json:"cores_percent"`
	LoadAvg      []*float64 `json:"load_avg"`
}

type WsVpsTelemetryPayloadMemory struct {
	UsedBytes      *uint64 `json:"used_bytes"`
	AvailableBytes *uint64 `json:"available_bytes"`
	TotalBytes     *uint64 `json:"total_bytes"`
	SwapUsedBytes  *uint64 `json:"swap_used_bytes"`
	SwapTotalBytes *uint64 `json:"swap_total_bytes"`
	SwapInBps      *uint64 `json:"swap_in_bps"`
	SwapOutBps     *uint64 `json:"swap_out_bps"`
}

type WsVpsTelemetryPayloadDisk struct {
	Mount      string  `json:"mount"`
	UsedBytes  *uint64 `json:"used_bytes"`
	TotalBytes *uint64 `json:"total_bytes"`
	ReadBps    *uint64 `json:"read_bps"`
	WriteBps   *uint64 `json:"write_bps"`
}

type WsVpsTelemetryPayloadNetwork struct {
	Interface string  `json:"interface"`
	RxBps     *uint64 `json:"rx_bps"`
	TxBps     *uint64 `json:"tx_bps"`
}

type WsVpsTelemetryPayloadInstancesSummary struct {
	Online        uint64  `json:"online"`
	Degraded      uint64  `json:"degraded"`
	Transitioning uint64  `json:"transitioning"`
	Offline       uint64  `json:"offline"`
	Crashed       uint64  `json:"crashed"`
	TotalPlayers  *uint64 `json:"total_players"`
}

type WsVpsTelemetryPayload struct {
	Hostname         string                                 `json:"hostname"`
	UptimeSeconds    *uint64                                `json:"uptime_seconds"`
	Cpu              WsVpsTelemetryPayloadCpu               `json:"cpu"`
	Memory           WsVpsTelemetryPayloadMemory            `json:"memory"`
	Disk             WsVpsTelemetryPayloadDisk              `json:"disk"`
	Network          WsVpsTelemetryPayloadNetwork           `json:"network"`
	InstancesSummary *WsVpsTelemetryPayloadInstancesSummary `json:"instances_summary"`
}

type WsVpsTelemetry struct {
	Type      string                `json:"type"`
	Timestamp string                `json:"timestamp"`
	Payload   WsVpsTelemetryPayload `json:"payload"`
}

type CpuPoint struct {
	Timestamp string   `json:"timestamp"`
	Percent   *float64 `json:"percent"`
}
type CpuTrend struct {
	Points []CpuPoint `json:"points"`
}

type ConsoleSubscription struct {
	Type       string `json:"type"`
	InstanceID string `json:"instance_id"`
}

type ApiInstanceCreate struct {
	Id          string   `json:"id"`
	Name        string   `json:"name"`
	Edition     string   `json:"edition"`
	Software    string   `json:"software"`
	Version     string   `json:"version"`
	JarFile     string   `json:"jar_file"`
	MinRamMb    uint64   `json:"min_ram_mb"`
	MaxRamMb    uint64   `json:"max_ram_mb"`
	ExtraArgs   []string `json:"extra_args"`
	Port        uint64   `json:"port"`
	Exposure    string   `json:"exposure"`
	AutoRestart bool     `json:"auto_restart"`
}

type ApiInstanceList struct {
	Instances []ApiInstanceSummary `json:"instances"`
}

type ApiInstanceCommand struct {
	Command string `json:"command"`
}

type ApiInstanceUpdate struct {
	Name        string `json:"name"`
	MinRamMb    uint64 `json:"min_ram_mb"`
	MaxRamMb    uint64 `json:"max_ram_mb"`
	AutoRestart bool   `json:"auto_restart"`
}

type ApiInstanceDelete struct {
	ConfirmName string `json:"confirm_name"`
}

type AdapterMetrics struct {
	ID       string  `json:"instance_id"`
	TPS      float64 `json:"tps"`
	Avg      float64 `json:"mspt_avg"`
	P95      float64 `json:"mspt_p95"`
	Chunks   uint64  `json:"loaded_chunks"`
	Entities uint64  `json:"entity_count"`
}
type AuditPage struct {
	Items []ApiAuditEvent `json:"items"`
	More  bool            `json:"more"`
}

type Sessions struct {
	Sessions []Session `json:"sessions"`
}
type Session struct {
	ID      string `json:"id"`
	Current bool   `json:"current"`
	Created string `json:"created_at"`
	Active  string `json:"last_active_at"`
	Expires string `json:"expires_at"`
	Idle    string `json:"idle_expires_at"`
	Agent   string `json:"user_agent"`
}

// Separate companion read keeps legacy instance-summary clients compatible.
type InstanceRuntimeList struct {
	Instances []InstanceRuntime `json:"instances"`
}
type InstanceRuntime struct {
	ID             string              `json:"instance_id"`
	JavaVersion    *string             `json:"java_version"`
	JVMLaunchFlags []string            `json:"jvm_launch_flags"`
	BedrockStatus  *ProxyStatusReading `json:"bedrock_status"`
	ProxyStatus    *ProxyStatusReading `json:"proxy_status"`
}
type ProxyStatusReading struct {
	SampledAt      string   `json:"sampled_at"`
	Online         *uint64  `json:"online"`
	Max            *uint64  `json:"max"`
	LoopbackPingMS *float64 `json:"loopback_ping_ms"`
}

type AdapterDetails struct {
	ID             string                `json:"instance_id"`
	WorldsComplete bool                  `json:"worlds_complete"`
	Worlds         []AdapterWorldDetail  `json:"worlds"`
	Players        []AdapterPlayerDetail `json:"players"`
}
type AdapterWorldDetail struct {
	Folder       string `json:"folder"`
	Dimension    string `json:"dimension"`
	LoadedChunks uint64 `json:"loaded_chunks"`
	Players      uint64 `json:"players"`
}
type AdapterPlayerDetail struct {
	UUID        string  `json:"uuid"`
	WorldFolder string  `json:"world_folder"`
	PingMS      uint64  `json:"ping_ms"`
	X           float64 `json:"x"`
	Y           float64 `json:"y"`
	Z           float64 `json:"z"`
}
type InstanceWorldRuntime struct {
	SampledAt      *string               `json:"sampled_at"`
	WorldsComplete bool                  `json:"worlds_complete"`
	Worlds         []AdapterWorldDetail  `json:"worlds"`
	Players        []AdapterPlayerDetail `json:"players"`
}
