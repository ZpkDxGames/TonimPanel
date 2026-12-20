import { z } from "zod";

// The production proxy forbids eval. Zod validates without its optional JIT.
z.config({ jitless: true });

const timestamp = z
	.string()
	.datetime()
	.regex(/^(?:[^.]+|[^.]+\.\d{1,9})Z$/);

export const ApiAuditEvent = z
	.object({
		id: z.number().int().nonnegative().safe(),
		timestamp: timestamp,
		instance_id: z.string(),
		action: z.string(),
		summary: z.string(),
		outcome: z.enum(["success", "failure", "requested"]),
	})
	.strict();

export const ApiAuthLoginRequest = z
	.object({
		username: z.string(),
		password: z.string(),
		totp: z.string().regex(/^\d{6}$/),
	})
	.strict();

export const Sessions = z
	.object({
		sessions: z.array(
			z
				.object({
					id: z.string().regex(/^[0-9a-f]{32}$/),
					current: z.boolean(),
					created_at: timestamp,
					last_active_at: timestamp,
					expires_at: timestamp,
					idle_expires_at: timestamp,
					user_agent: z.string().refine((v) => Array.from(v).length <= 160),
				})
				.strict(),
		),
	})
	.strict();
export const ApiAuthMe = z
	.object({
		username: z.string(),
	})
	.strict();

export const ApiErrorError = z
	.object({
		code: z.string(),
		message: z.string(),
		request_id: z.string(),
	})
	.strict();

export const ApiError = z
	.object({
		error: ApiErrorError,
	})
	.strict();

export const ApiInstanceActionRequest = z
	.object({
		action: z.enum(["start", "stop", "restart", "kill"]),
		confirm: z.boolean(),
		confirm_name: z.string().nullable(),
		countdown_seconds: z.number().int().nonnegative().safe(),
		reason: z.string(),
	})
	.strict();

export const ApiInstanceSummaryPlayers = z
	.object({
		online: z.number().int().nonnegative().safe().nullable(),
		max: z.number().int().nonnegative().safe().nullable(),
	})
	.strict();

export const ApiInstanceSummaryResources = z
	.object({
		cpu_percent: z.number().nonnegative().nullable(),
		ram_used_bytes: z.number().int().nonnegative().safe().nullable(),
		ram_allocated_bytes: z.number().int().nonnegative().safe(),
	})
	.strict();

export const ApiInstanceSummaryCapabilities = z
	.object({
		management_protocol: z.boolean(),
		deep_metrics_adapter: z.boolean(),
	})
	.strict();

export const ApiInstanceSummaryGameMetrics = z
	.object({
		tps: z.number().nonnegative().nullable(),
		mspt_avg: z.number().nonnegative().nullable(),
		mspt_p95: z.number().nonnegative().nullable(),
		loaded_chunks: z.number().int().safe().nonnegative().nullable(),
		entity_count: z.number().int().safe().nonnegative().nullable(),
		configured_tick_rate: z.number().int().nonnegative().safe().nullable(),
	})
	.strict();

export const CrashRecord = z
	.object({
		exit_code: z.number().int().nonnegative().safe().nullable(),
		signal: z.string().nullable(),
		crashed_at: timestamp,
		lines: z.array(z.string()),
	})
	.strict();

export const ApiInstanceSummary = z
	.object({
		pid: z.number().int().positive().nullable(),
		headroom_warning: z.boolean(),
		id: z.string(),
		name: z.string(),
		edition: z.enum(["java", "bedrock"]),
		software: z.enum(["vanilla", "paper", "fabric", "neoforge", "velocity", "bds"]),
		version: z.string(),
		runtime_driver: z.enum(["local_process"]),
		status: z.enum([
			"offline",
			"starting",
			"online",
			"degraded",
			"stopping",
			"restarting",
			"crashed",
		]),
		status_reason: z.string().nullable(),
		exposure: z.enum(["private", "public"]),
		address: z.string(),
		uptime_seconds: z.number().int().nonnegative().safe(),
		players: ApiInstanceSummaryPlayers,
		resources: ApiInstanceSummaryResources,
		capabilities: ApiInstanceSummaryCapabilities,
		game_metrics: ApiInstanceSummaryGameMetrics,
		last_crash: CrashRecord.nullable(),
  })
  .strict().refine(v => (v.edition === "bedrock") === (v.software === "bds"));

export const ApiShellHealth = z
	.object({
		status: z.enum(["running"]),
		hostname: z.string(),
		version: z.string(),
		uptime_seconds: z.number().int().nonnegative().safe(),
	})
	.strict();

export const ApiTelemetryHistoryPointsItem = z
	.object({
		timestamp: timestamp,
		cpu_avg_percent: z.number().nonnegative().nullable(),
		cpu_min_percent: z.number().nonnegative().nullable(),
		cpu_max_percent: z.number().nonnegative().nullable(),
		ram_used_avg_bytes: z.number().int().nonnegative().safe().nullable(),
		ram_used_max_bytes: z.number().int().nonnegative().safe().nullable(),
		net_rx_avg_bps: z.number().int().nonnegative().safe().nullable(),
		net_tx_avg_bps: z.number().int().nonnegative().safe().nullable(),
	})
	.strict();

export const ApiTelemetryHistoryMarkersItem = z
	.object({
		timestamp: timestamp,
		kind: z.enum(["restart", "crash"]),
		instance_id: z.string(),
		label: z.string(),
	})
	.strict();

export const ApiTelemetryHistory = z
	.object({
		range: z.enum(["15m", "1h", "6h", "24h", "7d"]),
		bucket_seconds: z.number().int().nonnegative().safe(),
		points: z.array(ApiTelemetryHistoryPointsItem),
		markers: z.array(ApiTelemetryHistoryMarkersItem),
	})
	.strict();

export const WsConsoleBatchPayloadLinesItem = z
	.object({
		seq: z.number().int().nonnegative().safe(),
		timestamp: timestamp,
		stream: z.enum(["stdout", "stderr"]),
		level: z.enum(["DEBUG", "INFO", "WARN", "ERROR", "FATAL"]),
		source: z.string(),
		message: z.string(),
	})
	.strict();

export const WsConsoleBatchPayload = z
	.object({
		instance_id: z.string(),
		dropped_count: z.number().int().nonnegative().safe(),
		lines: z.array(WsConsoleBatchPayloadLinesItem),
	})
	.strict();

export const WsConsoleBatch = z
	.object({
		type: z.enum(["instance.console.batch"]),
		timestamp: timestamp,
		payload: WsConsoleBatchPayload,
	})
	.strict();

export const WsVpsTelemetryPayloadCpu = z
	.object({
		total_percent: z.number().nonnegative().nullable(),
		core_count: z.number().int().nonnegative().safe(),
		cores_percent: z.array(z.number().nonnegative().nullable()),
		load_avg: z.array(z.number().nonnegative().nullable()),
	})
	.strict();

export const WsVpsTelemetryPayloadMemory = z
	.object({
		used_bytes: z.number().int().nonnegative().safe().nullable(),
		available_bytes: z.number().int().nonnegative().safe().nullable(),
		total_bytes: z.number().int().nonnegative().safe().nullable(),
		swap_used_bytes: z.number().int().nonnegative().safe().nullable(),
		swap_total_bytes: z.number().int().nonnegative().safe().nullable(),
		swap_in_bps: z.number().int().nonnegative().safe().nullable(),
		swap_out_bps: z.number().int().nonnegative().safe().nullable(),
	})
	.strict();

export const WsVpsTelemetryPayloadDisk = z
	.object({
		mount: z.string(),
		used_bytes: z.number().int().nonnegative().safe().nullable(),
		total_bytes: z.number().int().nonnegative().safe().nullable(),
		read_bps: z.number().int().nonnegative().safe().nullable(),
		write_bps: z.number().int().nonnegative().safe().nullable(),
	})
	.strict();

export const WsVpsTelemetryPayloadNetwork = z
	.object({
		interface: z.string(),
		rx_bps: z.number().int().nonnegative().safe().nullable(),
		tx_bps: z.number().int().nonnegative().safe().nullable(),
	})
	.strict();

export const WsVpsTelemetryPayloadInstancesSummary = z
	.object({
		online: z.number().int().nonnegative().safe(),
		degraded: z.number().int().nonnegative().safe(),
		transitioning: z.number().int().nonnegative().safe(),
		offline: z.number().int().nonnegative().safe(),
		crashed: z.number().int().nonnegative().safe(),
		total_players: z.number().int().nonnegative().safe().nullable(),
	})
	.strict();

export const WsVpsTelemetryPayload = z
	.object({
		hostname: z.string(),
		uptime_seconds: z.number().int().nonnegative().safe().nullable(),
		cpu: WsVpsTelemetryPayloadCpu,
		memory: WsVpsTelemetryPayloadMemory,
		disk: WsVpsTelemetryPayloadDisk,
		network: WsVpsTelemetryPayloadNetwork,
		instances_summary: WsVpsTelemetryPayloadInstancesSummary.nullable(),
	})
	.strict();

export const WsVpsTelemetry = z
	.object({
		type: z.enum(["vps.telemetry"]),
		timestamp: timestamp,
		payload: WsVpsTelemetryPayload,
	})
	.strict();

export const CpuTrend = z
	.object({
		points: z.array(
			z
				.object({ timestamp, percent: z.number().nonnegative().nullable() })
				.strict(),
		),
	})
	.strict();
export const ConsoleSubscription = z
	.object({
		type: z.enum(["subscribe", "unsubscribe"]),
		instance_id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/),
	})
	.strict();
export const ApiInstanceCreate = z
	.object({
		id: z.string(),
		name: z.string(),
		edition: z.enum(["java", "bedrock"]),
		software: z.enum(["vanilla", "paper", "fabric", "neoforge", "velocity", "bds"]),
		version: z.string(),
		jar_file: z.string(),
		min_ram_mb: z.number().int().nonnegative().safe(),
		max_ram_mb: z.number().int().nonnegative().safe(),
		extra_args: z.array(z.string()),
		port: z.number().int().nonnegative().safe(),
		exposure: z.enum(["private", "public"]),
		auto_restart: z.boolean(),
	})
 .strict().refine(v => v.edition === "java" ? v.software !== "bds" :
   v.software === "bds" && v.jar_file === "" && !v.extra_args.length && !v.min_ram_mb && !v.max_ram_mb &&
   v.exposure === "public" && v.port >= 1024 && v.port <= 65534 && /^\d{1,4}(\.\d{1,4}){2,3}$/.test(v.version));
export const BedrockPilot = z.object({
 id: z.literal("tonimbedrock"),
 version: z.string().regex(/^\d{1,4}(\.\d{1,4}){2,3}$/),
 status: z.enum(["offline", "starting", "online", "degraded", "stopping", "restarting", "crashed"]),
 observed_at: timestamp,
 players: z.object({
  online: z.number().int().min(0).max(65535).nullable(),
  max: z.number().int().min(1).max(65535).nullable(),
 }).strict(),
 rtt_ms: z.number().nonnegative().nullable(),
 cpu_percent: z.number().nonnegative().nullable(),
 rss_bytes: z.number().int().nonnegative().safe().nullable(),
 auto_updates: z.literal("disabled"),
}).strict().refine(({status,players:{online,max},rtt_ms,cpu_percent,rss_bytes}) =>
 (status === "online"
   ? ((online === null && max === null && rtt_ms === null) || (online !== null && max !== null && online <= max))
   : online === null && max === null && rtt_ms === null) &&
 (status === "online" || status === "degraded" || (cpu_percent === null && rss_bytes === null))
);
export const InstanceProfiles = z.object({
  bedrock_version: z.union([z.literal(""), z.string().regex(/^\d{1,4}(\.\d{1,4}){2,3}$/)]),
  bedrock_ports: z.array(z.number().int().min(1024).max(65534)).max(64),
  bedrock_rejected: z.boolean(),
}).strict().refine(({bedrock_version,bedrock_ports,bedrock_rejected}) =>
  bedrock_version
    ? !bedrock_rejected && bedrock_ports.every((port,i) => i===0 || port > (bedrock_ports[i-1] ?? 0)+1)
    : bedrock_ports.length === 0
);
export const ApiInstanceList = z
	.object({
		instances: z.array(ApiInstanceSummary),
	})
	.strict();
export const ApiInstanceCommand = z
	.object({
		command: z.string(),
	})
	.strict();
export const ApiInstanceUpdate = z
	.object({
		name: z.string(),
		min_ram_mb: z.number().int().nonnegative().safe(),
		max_ram_mb: z.number().int().nonnegative().safe(),
		auto_restart: z.boolean(),
	})
	.strict();
export const ApiInstanceDelete = z
	.object({
		confirm_name: z.string(),
	})
	.strict();
export const Player = z
	.object({
		id: z
			.string()
			.regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/),
		name: z.string().regex(/^[A-Za-z0-9_]{1,16}$/),
	})
	.strict();
const ruleKey = z.string().regex(/^[a-zA-Z0-9_:.]{1,100}$/);
export const Roster = z
	.object({
		connected: z.boolean(),
		online: z.array(Player),
		allowlist: z.array(Player),
		operators: z.array(Player),
		bans: z.array(Player),
		history: z.array(
			z
				.object({ timestamp, count: z.number().int().nonnegative().safe() })
				.strict(),
		),
	})
	.strict();
export const Action = z
	.object({
		action: z.enum([
			"kick",
			"ban",
			"unban",
			"op",
			"deop",
			"allowlist_add",
			"allowlist_remove",
		]),
		player: Player,
		confirm: z.boolean(),
	})
	.strict();
export const Change = z.object({ key: ruleKey, value: z.string() }).strict();
export const Rules = z
	.object({
		connected: z.boolean(),
		rules: z.array(Change.extend({ type: z.enum(["boolean", "integer"]) })),
	})
	.strict();
const fileSize = z.number().int().safe().nonnegative();
const property = z.object({ key: z.string(), value: z.string() }).strict();
export const FileListing = z
	.object({
		entries: z.array(
			z
				.object({
					name: z.string(),
					directory: z.boolean(),
					size: fileSize,
					editable: z.boolean(),
				})
				.strict(),
		),
	})
	.strict();
export const FileText = z
	.object({ path: z.string(), content: z.string() })
	.strict();
const FileDelete = z
	.object({ path: z.string(), confirm: z.boolean() })
	.strict();
export const FileSettings = z
	.object({
		revision: z.string(),
		entries: z.array(property),
		locked: z.array(z.string()),
		eula: z.boolean(),
		restart_required: z.boolean(),
	})
	.strict();
const FilePatch = z
	.object({ revision: z.string(), changes: z.array(property) })
	.strict();
const FileAcceptance = z.object({ accept: z.boolean() }).strict();
export const FileMods = z
	.object({
		folder: z.string(),
		restart_required: z.boolean(),
		items: z.array(
			z
				.object({
					name: z.string(),
					version: z.string(),
					enabled: z.boolean(),
					size: fileSize,
				})
				.strict(),
		),
	})
	.strict();
const FileToggle = z.object({ name: z.string() }).strict();
export const FileBackups = z
	.object({
		worlds: z.array(z.string()),
		items: z.array(
			z
				.object({
					name: z.string(),
					world: z.string(),
					sha256: z.string(),
					size: fileSize,
					timestamp,
					verified_at: timestamp,
				})
				.strict(),
		),
	})
	.strict();
export const V6Backups = FileBackups.extend({
	items: z.array(
		FileBackups.shape.items.element.extend({ label: z.string() }).strict(),
	),
	vault: z.string(),
}).strict();
export const V6BackupAction = z
	.object({
		operation: z.enum(["create", "verify", "clone", "rename", "delete"]),
		name: z.string(),
		confirm_name: z.string(),
		label: z.string(),
	})
	.strict();
const FileBackupAction = z
	.object({
		operation: z.enum(["create", "verify", "delete", "restore"]),
		name: z.string(),
		confirm_name: z.string(),
	})
	.strict();
const AdapterMetrics = z
	.object({
		instance_id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/),
		tps: z.number().min(0).max(10000),
		mspt_avg: z.number().min(0).max(3600000),
		mspt_p95: z.number().min(0).max(3600000),
		loaded_chunks: z.number().int().safe().nonnegative(),
		entity_count: z.number().int().safe().nonnegative(),
	})
	.strict();
export const AuditPage = z
	.object({ items: z.array(ApiAuditEvent), more: z.boolean() })
	.strict();
export const InstanceRuntimeList = z
	.object({
		instances: z.array(
			z
				.object({
					instance_id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/),
					java_version: z
						.string()
						.regex(/^[0-9][0-9A-Za-z._+-]{0,63}$/)
						.nullable(),
					jvm_launch_flags: z.array(z.string()),
					bedrock_status: z.object({
          sampled_at:timestamp, online:z.number().int().nonnegative().max(65535),
          max:z.number().int().positive().max(65535), loopback_ping_ms:z.number().nonnegative()
         }).strict().nullable().optional(),
         proxy_status: z
						.object({
							sampled_at: timestamp,
							online: z.number().int().nonnegative().max(1_000_000).nullable(),
							max: z.number().int().nonnegative().max(1_000_000).nullable(),
							loopback_ping_ms: z.number().nonnegative().nullable(),
						})
						.strict()
						.nullable(),
				})
				.strict(),
		),
	})
	.strict();
export const InstanceStorageList = z
	.object({
		instances: z.array(
			z
				.object({
					instance_id: z.string(),
					sampled_at: timestamp.nullable(),
					size_bytes: z.number().int().nonnegative().safe().nullable(),
					filesystem_available_bytes: z
						.number()
						.int()
						.nonnegative()
						.safe()
						.nullable(),
					worlds: z
						.array(
							z
								.object({
									name: z.string(),
									size_bytes: z.number().int().nonnegative().safe().nullable(),
								})
								.strict(),
						)
						.nullable(),
				})
				.strict(),
		),
	})
	.strict();

const DetailWorld = z
	.object({
		folder: z.string().min(1).max(100),
		dimension: z.string().min(1).max(128),
		loaded_chunks: z.number().int().nonnegative().max(10_000_000),
		players: z.number().int().nonnegative().max(1_000_000),
	})
	.strict();
const DetailPlayer = z
	.object({
		uuid: z
			.string()
			.regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/),
		world_folder: z.string().min(1).max(100),
		ping_ms: z.number().int().nonnegative().max(3_600_000),
		x: z.number().min(-30_000_000).max(30_000_000),
		y: z.number().min(-4096).max(4096),
		z: z.number().min(-30_000_000).max(30_000_000),
	})
	.strict();
const detailFields = {
	worlds_complete: z.boolean(),
	worlds: z.array(DetailWorld).max(32),
	players: z.array(DetailPlayer).max(128),
};
export const InstanceWorldRuntime = z
	.object({ sampled_at: timestamp.nullable(), ...detailFields })
	.strict();
const AdapterDetails = z
	.object({
		instance_id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/),
		...detailFields,
	})
	.strict();
export const ApiChatSegment = z.object({
	text: z.string(),
	color: z.string().nullable(),
	bold: z.boolean(),
	italic: z.boolean(),
	underlined: z.boolean(),
	strikethrough: z.boolean(),
}).strict();
const chatPeerDelivery = z.enum([
	"queued", "sending", "delivered", "no_recipients", "unavailable", "denied", "unknown",
]);
const chatTarget = z.object({ id: z.string(), name: z.string(), connected: z.boolean() }).strict();
export const ApiChatMessage = z.object({
	id: z.union([z.string(), z.number()]),
	at: z.string(),
	kind: z.enum(["player", "dashboard", "announcement"]),
	author: z.string(),
	player_uuid: z.string().nullish(),
	server_id: z.string().nullable(),
	server_name: z.string().nullable(),
	target: z.string().nullable(),
	channel: z.enum(["global", "universal"]).nullish(),
	segments: z.array(ApiChatSegment).max(64),
	delivery: z.enum(["received", "partial", "failed", ...chatPeerDelivery.options]),
	destinations: z.array(z.object({ id: z.string(), name: z.string(), status: chatPeerDelivery }).strict()).max(16).nullish(),
	retryable: z.boolean().optional(),
}).strict();
export const ApiChatSnapshot = z.object({
	available: z.boolean(),
	can_send: z.boolean(),
	can_announce: z.boolean(),
	targets: z.array(chatTarget).max(16),
	messages: z.array(ApiChatMessage).max(100),
}).strict();
export const ApiChatClearResult = z.object({ cleared: z.number().int().nonnegative() }).strict();
const ApiChatClearRequest = z.object({ confirm: z.literal(true) }).strict();
const ApiChatSendRequest = z.object({
	target: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/),
	kind: z.enum(["chat", "announcement"]),
	message: z.string().min(1).max(800),
}).strict();

export const fixtures = {
 api_bedrock_pilot: BedrockPilot,
	api_chat: ApiChatSnapshot,
	api_chat_send: ApiChatSendRequest,
	api_chat_clear_request: ApiChatClearRequest,
	api_chat_clear: ApiChatClearResult,
	api_adapter_details: AdapterDetails,
	api_instance_runtime_details: InstanceWorldRuntime,
	api_instance_storage: InstanceStorageList,
	api_instance_runtime: InstanceRuntimeList,
	api_adapter_metrics: AdapterMetrics,
	api_files_listing: FileListing,
	api_files_text: FileText,
	api_files_delete: FileDelete,
	api_files_settings: FileSettings,
	api_files_patch: FilePatch,
	api_files_acceptance: FileAcceptance,
	api_files_mods: FileMods,
	api_files_toggle: FileToggle,
	api_files_backups: FileBackups,
	api_v6_backups: V6Backups,
	api_v6_backup_action: V6BackupAction,
	api_files_backup_action: FileBackupAction,
	api_players: Roster,
	api_player_action: Action,
	api_gamerules: Rules,
	api_gamerule_change: Change,
	api_instance_velocity: ApiInstanceCreate,
	api_instance_create: ApiInstanceCreate,
 api_instance_bedrock: ApiInstanceCreate,
 api_instance_bedrock_summary: ApiInstanceSummary,
 api_instance_profiles: InstanceProfiles,
 api_instance_profiles_rejected: InstanceProfiles,
	api_instance_list: ApiInstanceList,
	api_instance_command: ApiInstanceCommand,
	api_instance_update: ApiInstanceUpdate,
	api_instance_delete: ApiInstanceDelete,

	ws_console_subscription: ConsoleSubscription,
	api_cpu_trend: CpuTrend,
	api_audit_page: AuditPage,
	api_audit_event: ApiAuditEvent,
	api_auth_login_request: ApiAuthLoginRequest,
	api_auth_me: ApiAuthMe,
	api_sessions: Sessions,
	api_error: ApiError,
	api_instance_action_request: ApiInstanceActionRequest,
	api_instance_summary: ApiInstanceSummary,
	api_shell_health: ApiShellHealth,
	api_telemetry_history: ApiTelemetryHistory,
	ws_console_batch: WsConsoleBatch,
	ws_vps_telemetry: WsVpsTelemetry,
};
