package panel

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"time"
	"tonimpanel/daemon/internal/pilot"
)

type capabilityCommand struct {
	Probe, Submit func(context.Context) bool
}

func (p *Panel) EnableBedrockList() {
	p.BedrockList = capabilityCommand{Probe: pilot.ProbeList, Submit: pilot.SubmitList}
}
func (p *Panel) bedrockInspection(w http.ResponseWriter, r *http.Request, console bool) {
	if r.URL.RawPath != "" || r.URL.RawQuery != "" {
		reject(w, 400)
		return
	}
	view := pilot.EmptyInspector()
	if p.BedrockInspector != nil {
		if data, e := p.BedrockInspector(r.Context()); e == nil {
			view = data
		}
	}
	if console {
		output(w, 200, view.Console)
		return
	}
	if view.Telemetry.State != nil && *view.Telemetry.State == "online" && p.BedrockList.Probe != nil {
		view.Telemetry.CommandsAvailable = p.BedrockList.Probe(r.Context())
	}
	output(w, 200, view.Telemetry)
}
func (p *Panel) bedrockCommand(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawPath != "" || r.URL.RawQuery != "" || r.Header.Get("Content-Type") != "application/json" {
		reject(w, 400)
		return
	}
	// Only explicitly enabled native list reaches the separate command broker.
	// The exact other reserved enum operation never opens a command socket.
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128))
	start, e := decoder.Token()
	if e != nil || start != json.Delim('{') {
		reject(w, 400)
		return
	}
	key, e := decoder.Token()
	if e != nil || key != "action" {
		reject(w, 400)
		return
	}
	action, e := decoder.Token()
	if e != nil || (action != "list" && action != "time") {
		reject(w, 400)
		return
	}
	end, e := decoder.Token()
	if e != nil || end != json.Delim('}') || decoder.Decode(new(any)) != io.EOF {
		reject(w, 400)
		return
	}
	type result struct {
		Accepted bool   `json:"accepted"`
		ID       string `json:"request_id,omitempty"`
	}
	if action == "list" && p.BedrockList.Submit != nil && p.BedrockList.Submit(r.Context()) {
		id := rand.Text()
		if _, e := p.db.DB.Exec("INSERT INTO audit_logs(timestamp,instance_id,action,summary,outcome) VALUES(?,?,?,?,?)", time.Now().UTC().Format(time.RFC3339Nano), "tonimbedrock", "bedrock.command.list", "List submitted to private Bedrock stdin", "accepted"); e != nil {
			log.Print("Bedrock command audit write failed")
		}
		output(w, http.StatusAccepted, result{Accepted: true, ID: id})
		return
	}
	output(w, http.StatusServiceUnavailable, result{})
}
