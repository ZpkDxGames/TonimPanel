package panel

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"
	c "tonimpanel/daemon/internal/contracts"
)

func (p *Panel) audit(w http.ResponseWriter, r *http.Request) {
	q, e := url.ParseQuery(r.URL.RawQuery)
	if e != nil {
		reject(w, 400)
		return
	}
	for key, v := range q {
		if len(v) != 1 || len(v[0]) > 128 || key != "view" && key != "before" && key != "instance_id" && key != "action" && key != "outcome" {
			reject(w, 400)
			return
		}
	}
	if q.Has("view") && q.Get("view") != "operations" {
		reject(w, 400)
		return
	}
	before := int64(1<<63 - 1)
	if q.Has("before") {
		before, e = strconv.ParseInt(q.Get("before"), 10, 64)
		if e != nil || before <= 0 {
			reject(w, 400)
			return
		}
	}
	id, a, o := q.Get("instance_id"), q.Get("action"), q.Get("outcome")
	rows, e := p.db.DB.QueryContext(r.Context(), `SELECT id,timestamp,coalesce(instance_id,''),action,summary,outcome,stage.request_id FROM audit_logs LEFT JOIN audit_operation_stages AS stage ON stage.audit_id=id WHERE id<? AND (?='' OR instance_id=?) AND (?='' OR action=?) AND (?='' OR outcome=?) ORDER BY id DESC LIMIT 21`, before, id, id, a, a, o, o)
	if e != nil {
		reject(w, 500)
		return
	}
	defer rows.Close()
	page := c.AuditPage{Items: []c.ApiAuditEvent{}}
	for rows.Next() {
		if len(page.Items) == 20 {
			page.More = true
			break
		}
		var item c.ApiAuditEvent
		if rows.Scan(&item.Id, &item.Timestamp, &item.InstanceId, &item.Action, &item.Summary, &item.Outcome, &item.OperationId) != nil {
			reject(w, 500)
			return
		}
		if !q.Has("view") {
			item.OperationId = nil
		}
		for _, s := range []*string{&item.Summary, &item.Action, &item.InstanceId} {
			if strings.Contains(*s, "mcp6_") || strings.Contains(strings.ToLower(*s), "bearer ") {
				*s = "[redacted]"
			}
		}
		page.Items = append(page.Items, item)
	}
	if rows.Err() != nil {
		reject(w, 500)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	output(w, 200, page)
}
