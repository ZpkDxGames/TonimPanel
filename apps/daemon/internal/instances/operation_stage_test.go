package instances

import "testing"

func TestOperationStagesPreserveRequestAndOutcome(t *testing.T) {
	m, c := testManager(t)
	if err := m.Create(c); err != nil {
		t.Fatal(err)
	}
	// Offline command must fail but both redacted stages must be durably linked.
	for i := 0; i < 2; i++ {
		if err := m.Command(c.ID, "say private sentinel"); err == nil {
			t.Fatal("offline command accepted")
		}
	}
	rows, err := m.db.Query("SELECT a.id,s.request_id,a.summary,a.outcome FROM audit_operation_stages s JOIN audit_logs a ON a.id=s.audit_id ORDER BY a.id")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	counts := map[int64]int{}
	n := 0
	for rows.Next() {
		var id, op int64
		var summary, outcome string
		if err = rows.Scan(&id, &op, &summary, &outcome); err != nil {
			t.Fatal(err)
		}
		if summary != "Console submission (contents redacted)" || (outcome == "requested") != (op == id) {
			t.Fatalf("invalid stage %d %d %s", id, op, outcome)
		}
		counts[op]++
		n++
	}
	if rows.Err() != nil || n != 4 || len(counts) != 2 {
		t.Fatalf("rows=%d groups=%v err=%v", n, counts, rows.Err())
	}
	for _, n := range counts {
		if n != 2 {
			t.Fatal("wrong stage count")
		}
	}
}
