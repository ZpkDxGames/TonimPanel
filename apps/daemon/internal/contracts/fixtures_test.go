package contracts

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
	"tonimpanel/daemon/internal/files"
	"tonimpanel/daemon/internal/mcproto"
)

func TestFixtures(t *testing.T) {
	for name, target := range map[string]interface{}{
		"api_access_capabilities":        &AccessCapabilities{},
		"api_drive_status":               &DriveStatus{},
		"api_drive_job":                  &DriveJob{},
		"api_drive_jobs":                 &DriveJobs{},
		"api_drive_upload_request":       &DriveUploadRequest{},
		"api_drive_create_request":       &DriveCreateRequest{},
		"api_drive_disconnect_request":   &DriveDisconnectRequest{},
		"api_vps_tasks_latest":           &TaskSnapshot{},
		"api_vps_tasks_history":          &TaskHistory{},
		"api_bedrock_pilot":              &PilotStatus{},
		"api_instance_bedrock":           &ApiInstanceCreate{},
		"api_instance_bedrock_summary":   &ApiInstanceSummary{},
		"api_instance_profiles_rejected": &InstanceProfiles{},
		"api_instance_profiles":          &InstanceProfiles{},
		"api_cpu_footprint":              &CPUFootprint{},
		"api_adapter_details":            &AdapterDetails{},
		"api_instance_runtime_details":   &InstanceWorldRuntime{},
		"api_instance_runtime":           &InstanceRuntimeList{},
		"api_adapter_metrics":            &AdapterMetrics{},
		"api_files_listing":              &files.Listing{},
		"api_files_text":                 &files.Text{},
		"api_files_studio_listing":       &files.StudioListing{},
		"api_files_studio_text":          &files.TextStudio{},
		"api_files_studio_write":         &files.TextWrite{},
		"api_files_studio_create":        &files.TextWrite{},
		"api_files_delete":               &files.Delete{},
		"api_files_settings":             &files.Settings{},
		"api_files_patch":                &files.Patch{},
		"api_files_acceptance":           &files.Acceptance{},
		"api_files_mods":                 &files.Mods{},
		"api_files_toggle":               &files.Toggle{},
		"api_v6_backups":                 &files.Inventory{},
		"api_v6_backup_action":           &files.V6BackupAction{},
		"api_files_backups":              &files.Backups{},
		"api_files_backup_action":        &files.BackupAction{},
		"api_players":                    &mcproto.Roster{},
		"api_player_action":              &mcproto.Action{},
		"api_gamerules":                  &mcproto.Rules{},
		"api_gamerule_change":            &mcproto.Change{},
		"api_cpu_trend":                  &CpuTrend{},
		"api_instance_velocity":          &ApiInstanceCreate{},
		"api_instance_create":            &ApiInstanceCreate{},
		"api_instance_list":              &ApiInstanceList{},
		"api_instance_storage":           &StorageOverview{},
		"api_instance_command":           &ApiInstanceCommand{},
		"api_instance_update":            &ApiInstanceUpdate{},
		"api_instance_delete":            &ApiInstanceDelete{},
		"api_audit_page":                 &AuditPage{},
		"api_audit_event":                &ApiAuditEvent{},
		"api_auth_login_request":         &ApiAuthLoginRequest{},
		"api_sessions":                   &Sessions{},
		"api_auth_me":                    &ApiAuthMe{},
		"api_error":                      &ApiError{},
		"api_instance_action_request":    &ApiInstanceActionRequest{},
		"api_instance_summary":           &ApiInstanceSummary{},
		"api_shell_health":               &ApiShellHealth{},
		"api_telemetry_history":          &ApiTelemetryHistory{},
		"ws_console_subscription":        &ConsoleSubscription{},
		"ws_console_batch":               &WsConsoleBatch{},
		"ws_vps_telemetry":               &WsVpsTelemetry{},
	} {
		t.Run(name, func(t *testing.T) {
			data, err := os.ReadFile("../../../../contracts/fixtures/" + name + ".json")
			if err != nil {
				t.Fatal(err)
			}
			if err := Decode(data, target); err != nil {
				t.Fatal(err)
			}
			encoded, err := json.Marshal(target)
			if err != nil {
				t.Fatal(err)
			}
			var a, b interface{}
			if err = json.Unmarshal(data, &a); err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(encoded, &b); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(a, b) {
				t.Fatal("fixture round trip changed")
			}
		})
	}
}

func TestInvalidSummary(t *testing.T) {
	data, err := os.ReadFile("../../../../contracts/fixtures/api_instance_summary.json")
	if err != nil {
		t.Fatal(err)
	}
	for key, v := range map[string]interface{}{"status": "unknown", "edition": "pocket", "status_reason": 7, "other": true, "last_crash": false, "name": nil} {
		var fields map[string]interface{}
		if err := json.Unmarshal(data, &fields); err != nil {
			t.Fatal(err)
		}
		fields[key] = v
		b, err := json.Marshal(fields)
		if err != nil {
			t.Fatal(err)
		}
		if Decode(b, &ApiInstanceSummary{}) == nil {
			t.Fatal(key)
		}
	}
}

func TestStudioContractShapes(t *testing.T) {
	read := func(name string) []byte {
		t.Helper()
		v, err := os.ReadFile("../../../../contracts/fixtures/" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	var snap files.TextStudio
	var update, create files.TextWrite
	if Decode(read("api_files_studio_text"), &snap) != nil || Decode(read("api_files_studio_write"), &update) != nil || Decode(read("api_files_studio_create"), &create) != nil {
		t.Fatal("invalid golden studio fixture")
	}
	if update.Path != snap.Path || update.ExpectedRevision != snap.Revision || update.CreateIfAbsent || !create.CreateIfAbsent || create.ExpectedRevision != "" {
		t.Fatal("golden preconditions are inconsistent")
	}
	for _, tc := range []struct {
		raw    string
		target interface{}
	}{
		{`{"path":"x.txt","content":"x"}`, &files.TextStudio{}},
		{`{"path":"x.txt","content":"x","revision":null}`, &files.TextStudio{}},
		{`{"path":"x.txt","content":"x","revision":"bad"}`, &files.TextStudio{}},
		{`{"entries":[{"name":"x.txt","directory":false,"size":1,"editable":true}]}`, &files.StudioListing{}},
		{`{"entries":[{"name":"x.txt","directory":false,"size":1,"editable":true,"modified_at":"bad"}]}`, &files.StudioListing{}},
		{`{"path":"x.txt","content":"x"}`, &files.TextWrite{}},
		{`{"path":"x.txt","content":"x","expected_revision":"","create_if_absent":false}`, &files.TextWrite{}},
		{`{"path":"x.txt","content":"x","expected_revision":null,"create_if_absent":true}`, &files.TextWrite{}},
		{`{"path":"x.txt","content":"x","expected_revision":"ABC","create_if_absent":false}`, &files.TextWrite{}},
		{`{"path":"x.txt","content":"x","expected_revision":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","create_if_absent":true}`, &files.TextWrite{}},
		{`{"path":"x.txt","content":"x","expected_revision":"","create_if_absent":true,"extra":0}`, &files.TextWrite{}},
		{`{"path":"x.txt","content":"x","expected_revision":"","Create_if_absent":true}`, &files.TextWrite{}},
		{`{"path":"x.txt","content":"x","expected_revision":"","create_if_absent":"true"}`, &files.TextWrite{}},
	} {
		if Decode([]byte(tc.raw), tc.target) == nil {
			t.Fatalf("invalid studio payload accepted: %s", tc.raw)
		}
	}
}

func TestOptionalAuditCorrelation(t *testing.T) {
	data, err := os.ReadFile("../../../../contracts/fixtures/api_audit_event.json")
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]interface{}
	if err := json.Unmarshal(data, &fields); err != nil {
		t.Fatal(err)
	}
	decode := func(wantValid bool) {
		t.Helper()
		b, e := json.Marshal(fields)
		if e != nil {
			t.Fatal(e)
		}
		var event ApiAuditEvent
		if e = Decode(b, &event); (e == nil) != wantValid {
			t.Fatalf("unexpected audit validation for %s: %v", b, e)
		}
	}
	decode(true)
	delete(fields, "operation_id")
	decode(true)
	fields["unexpected"] = 1
	decode(false)
	delete(fields, "unexpected")
	for _, invalid := range []interface{}{nil, 0, -1, 1.5, "88", true, []int{88}, int64(9007199254740992)} {
		fields["operation_id"] = invalid
		decode(false)
	}
	fields["operation_id"] = 88
	decode(true)
	fields["unexpected"] = 1
	decode(false)
	delete(fields, "unexpected")
	delete(fields, "summary")
	decode(false)
}

func BenchmarkHealthContract(b *testing.B) {
	data, err := os.ReadFile("../../../../contracts/fixtures/api_shell_health.json")
	if err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		var value ApiShellHealth
		if err := Decode(data, &value); err != nil {
			b.Fatal(err)
		}
	}
}
