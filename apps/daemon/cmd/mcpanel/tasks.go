package main

import (
	"context"
	"time"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/panel"
	"tonimpanel/daemon/internal/telemetry"
)

// Existing manager.List exposes the authoritative supervised child PID, and
// the sampler verifies that it still belongs to this daemon across the scan.
// Project only approved metadata; none of the address, launch flags, crash
// lines or management credentials is included in a task response.
func taskOptions(handler *panel.Panel) telemetry.TaskOptions {
	opt := telemetry.TaskOptions{}
	if handler.Telemetry != nil {
		opt.Host = handler.Telemetry.Ring.Latest
	}
	if manager := handler.Instances; manager != nil {
		opt.Managed = func() []telemetry.TaskManaged {
			rows := manager.List("localhost").Instances
			runtimeRows := manager.RuntimeTelemetry(time.Now()).Instances
			runtime := make(map[string]contracts.InstanceRuntime, len(runtimeRows))
			for _, row := range runtimeRows {
				runtime[row.ID] = row
			}
			out := make([]telemetry.TaskManaged, 0, len(rows))
			for _, row := range rows {
				v := telemetry.TaskManaged{ID: row.Id, Label: row.Name, Edition: row.Edition, Software: row.Software, Version: row.Version, State: row.Status,
					PID: row.PID, Online: row.Players.Online, Max: row.Players.Max, TPS: row.GameMetrics.Tps, MSPT: row.GameMetrics.MsptAvg}
				if row.Resources.RamAllocatedBytes > 0 {
					v.MemoryLimit = &row.Resources.RamAllocatedBytes
				}
				reading := runtime[row.Id].ProxyStatus
				if row.Edition == "bedrock" {
					reading = runtime[row.Id].BedrockStatus
				}
				if reading != nil {
					v.Latency = reading.LoopbackPingMS
					v.Online = reading.Online
					v.Max = reading.Max
				}
				out = append(out, v)
			}
			return out
		}
	}
	if handler.Pilot != nil || handler.BedrockInspector != nil {
		opt.Independent = func(ctx context.Context) *telemetry.TaskManaged {
			row := &telemetry.TaskManaged{ID: contracts.PilotID, Label: "TonimBedrock", Edition: "bedrock", Software: "bds", State: "unknown", Independent: true}
			if inspector := handler.BedrockInspector; inspector != nil {
				if view, e := inspector(ctx); e == nil && view.Telemetry.SampledAt != nil && view.Telemetry.State != nil {
					v := view.Telemetry
					row.State = *v.State
					row.ObservedAt = v.SampledAt
					row.ContainerCPUPerCore = v.CPU
					row.ContainerMemory = v.Memory
					row.MemoryLimit = v.Limit
					row.Online = v.Online
					row.Max = v.Max
					// The paired status feed can supply version/RTT. Accept
					// only the same observed generation, and stay within
					// the sampler's existing short deadline.
					if handler.Pilot != nil && ctx.Err() == nil {
						if status, err := handler.Pilot(ctx); err == nil && status.ID == contracts.PilotID && status.ObservedAt == *v.SampledAt && status.Status == *v.State {
							row.Version = status.Version
							row.Latency = status.RTT
							row.ObservedRSS = status.RSS
						}
					}
					return row
				}
			}
			if handler.Pilot != nil && ctx.Err() == nil {
				if v, e := handler.Pilot(ctx); e == nil && v.ID == contracts.PilotID {
					row.Version = v.Version
					row.State = v.Status
					row.ObservedAt = &v.ObservedAt
					row.ContainerCPUPerCore = v.CPU
					row.ObservedRSS = v.RSS
					row.Online = v.Players.Online
					row.Max = v.Players.Max
					row.Latency = v.RTT
				}
			}
			return row
		}
	}
	return opt
}
