package panel

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const googleDriveBase = "https://www.googleapis.com/drive/v3/"
const googleDriveUpload = "https://www.googleapis.com/upload/drive/v3/files"
const driveFields = "id,name,mimeType,parents,ownedByMe,shared,trashed,size,sha256Checksum,appProperties"
const driveFolderMime = "application/vnd.google-apps.folder"
const driveChunk = 1 << 20

var driveID = regexp.MustCompile(`^[a-zA-Z0-9_-]{8,200}$`)
var remoteDigest = regexp.MustCompile(`^[a-fA-F0-9]{64}$`)
var errDriveRequest = errors.New("Drive request failed; retry after checking Google authorization and storage.")
var errDriveDestination = errors.New("The pinned Drive folder is unavailable or no longer private.")
var errDriveVerify = errors.New("Cloud copy did not match the verified local archive; retained local copy.")
var errDriveInterrupted = errors.New("Upload could not be confirmed; retry to reconcile its existing Drive ID.")
var errDriveArchive = errors.New("Verified local archive is unavailable or changed.")
var errDriveState = errors.New("Upload progress could not be recorded safely.")

type driveFile struct {
	ID            string            `json:"id"`
	Name          string            `json:"name"`
	MimeType      string            `json:"mimeType"`
	Parents       []string          `json:"parents"`
	Owned         *bool             `json:"ownedByMe"`
	Shared        *bool             `json:"shared"`
	Trashed       *bool             `json:"trashed"`
	Size          string            `json:"size"`
	SHA           string            `json:"sha256Checksum"`
	AppProperties map[string]string `json:"appProperties"`
}

func (f driveFile) private() bool {
	return driveID.MatchString(f.ID) && f.Owned != nil && *f.Owned && f.Shared != nil && !*f.Shared && f.Trashed != nil && !*f.Trashed
}
func (d *driveService) send(ctx context.Context, ts oauth2.TokenSource, method, target string, body io.Reader, headers map[string]string) (*http.Response, error) {
	req, e := http.NewRequestWithContext(ctx, method, target, body)
	if e != nil {
		return nil, errDriveRequest
	}
	token, e := ts.Token()
	if e != nil {
		return nil, errDriveRequest
	}
	token.SetAuthHeader(req)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, e := d.client.Do(req)
	if e != nil {
		return nil, errDriveRequest
	}
	return res, nil
}
func readDriveJSON(r *http.Response, target interface{}) error {
	defer r.Body.Close()
	b, e := io.ReadAll(io.LimitReader(r.Body, (128<<10)+1))
	if e != nil || len(b) > 128<<10 || json.Unmarshal(b, target) != nil {
		return errDriveRequest
	}
	return nil
}
func discardDrive(r *http.Response) {
	if r != nil {
		r.Body.Close()
	}
}
func (d *driveService) getFile(ctx context.Context, ts oauth2.TokenSource, id string) (f driveFile, found bool, e error) {
	if !driveID.MatchString(id) {
		return f, false, errDriveRequest
	}
	res, e := d.send(ctx, ts, http.MethodGet, googleDriveBase+"files/"+id+"?fields="+url.QueryEscape(driveFields), nil, nil)
	if e != nil {
		return f, false, e
	}
	if res.StatusCode == 404 {
		discardDrive(res)
		return f, false, nil
	}
	if res.StatusCode != 200 {
		discardDrive(res)
		return f, false, errDriveRequest
	}
	if e = readDriveJSON(res, &f); e != nil {
		return f, false, e
	}
	return f, true, nil
}
func pinnedFolder(f driveFile, id string) bool {
	return f.ID == id && f.private() && f.MimeType == driveFolderMime && f.Name == driveFolder && f.AppProperties["tonimpanelRoot"] == "v1"
}
func (d *driveService) ensureFolder(ctx context.Context, ts oauth2.TokenSource, pin string) (string, error) {
	if pin != "" {
		f, found, e := d.getFile(ctx, ts, pin)
		if e != nil || !found || !pinnedFolder(f, pin) {
			return "", errDriveDestination
		}
		return pin, nil
	}
	// Reconcile the app-owned marker in case a prior consent was interrupted
	// after creating the folder but before saving the local pin.
	params := url.Values{"q": {`trashed = false and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='tonimpanelRoot' and value='v1' }`}, "fields": {"nextPageToken,files(" + driveFields + ")"}, "pageSize": {"3"}, "spaces": {"drive"}}
	res, e := d.send(ctx, ts, http.MethodGet, googleDriveBase+"files?"+params.Encode(), nil, nil)
	if e != nil {
		return "", e
	}
	if res.StatusCode != 200 {
		discardDrive(res)
		return "", errDriveDestination
	}
	var result struct {
		Next  string      `json:"nextPageToken"`
		Files []driveFile `json:"files"`
	}
	if readDriveJSON(res, &result) != nil || result.Next != "" || len(result.Files) > 1 {
		return "", errDriveDestination
	}
	if len(result.Files) == 1 {
		f := result.Files[0]
		if !pinnedFolder(f, f.ID) {
			return "", errDriveDestination
		}
		return f.ID, nil
	}
	payload, _ := json.Marshal(map[string]interface{}{"name": driveFolder, "mimeType": driveFolderMime, "appProperties": map[string]string{"tonimpanelRoot": "v1"}})
	res, e = d.send(ctx, ts, http.MethodPost, googleDriveBase+"files?fields="+url.QueryEscape(driveFields), bytes.NewReader(payload), map[string]string{"Content-Type": "application/json"})
	if e != nil {
		return "", e
	}
	if res.StatusCode != 200 && res.StatusCode != 201 {
		discardDrive(res)
		return "", errDriveDestination
	}
	var f driveFile
	if readDriveJSON(res, &f) != nil || !pinnedFolder(f, f.ID) {
		return "", errDriveDestination
	}
	return f.ID, nil
}
func (d *driveService) generateID(ctx context.Context, ts oauth2.TokenSource) (string, error) {
	res, e := d.send(ctx, ts, http.MethodGet, googleDriveBase+"files/generateIds?count=1&space=drive&type=files", nil, nil)
	if e != nil {
		return "", e
	}
	if res.StatusCode != 200 {
		discardDrive(res)
		return "", errDriveRequest
	}
	var v struct {
		IDs []string `json:"ids"`
	}
	if readDriveJSON(res, &v) != nil || len(v.IDs) != 1 || !driveID.MatchString(v.IDs[0]) {
		return "", errDriveRequest
	}
	return v.IDs[0], nil
}
func validUploadLocation(raw string) bool {
	if len(raw) > 4096 {
		return false
	}
	u, e := url.Parse(raw)
	return e == nil && u.Scheme == "https" && u.Host == "www.googleapis.com" && u.User == nil && u.Fragment == "" && u.RawPath == "" && u.Path == "/upload/drive/v3/files" && u.Query().Get("upload_id") != ""
}
func verifiedRemote(f driveFile, j driveRecord, folder string) bool {
	size, e := strconv.ParseUint(f.Size, 10, 64)
	return e == nil && f.ID == j.remote && f.private() && f.Name == j.InstanceID+"-"+j.Archive && f.MimeType == "application/zstd" && len(f.Parents) == 1 && f.Parents[0] == folder && size == j.TotalBytes && remoteDigest.MatchString(f.SHA) && strings.EqualFold(f.SHA, j.hash)
}
func (d *driveService) reconcile(ctx context.Context, ts oauth2.TokenSource, j driveRecord, folder string) (bool, error) {
	if _, e := d.ensureFolder(ctx, ts, folder); e != nil {
		return false, errDriveDestination
	}
	f, found, e := d.getFile(ctx, ts, j.remote)
	if e != nil {
		return false, e
	}
	if !found {
		return false, nil
	}
	if !verifiedRemote(f, j, folder) {
		return false, errDriveVerify
	}
	return true, nil
}
func (d *driveService) beginUpload(ctx context.Context, ts oauth2.TokenSource, j driveRecord, folder string) (string, error) {
	payload, _ := json.Marshal(map[string]interface{}{"id": j.remote, "name": j.InstanceID + "-" + j.Archive, "mimeType": "application/zstd", "parents": []string{folder}})
	res, e := d.send(ctx, ts, http.MethodPost, googleDriveUpload+"?uploadType=resumable&fields="+url.QueryEscape(driveFields), bytes.NewReader(payload), map[string]string{"Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "application/zstd", "X-Upload-Content-Length": strconv.FormatUint(j.TotalBytes, 10)})
	if e != nil {
		return "", e
	}
	defer res.Body.Close()
	if res.StatusCode != 200 && res.StatusCode != 201 {
		return "", errDriveInterrupted
	}
	raw := res.Header.Get("Location")
	if !validUploadLocation(raw) {
		return "", errDriveRequest
	}
	return raw, nil
}
func acceptedRange(r *http.Response, max uint64) (uint64, error) {
	v := r.Header.Get("Range")
	if v == "" {
		return 0, nil
	}
	if !strings.HasPrefix(v, "bytes=0-") {
		return 0, errDriveInterrupted
	}
	n, e := strconv.ParseUint(strings.TrimPrefix(v, "bytes=0-"), 10, 64)
	if e != nil || n >= max {
		return 0, errDriveInterrupted
	}
	return n + 1, nil
}
func pauseDrive(ctx context.Context, duration time.Duration) error {
	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return errDriveInterrupted
	}
}
func (d *driveService) queryUpload(ctx context.Context, ts oauth2.TokenSource, target string, total uint64) (next uint64, done bool, e error) {
	res, e := d.send(ctx, ts, http.MethodPut, target, bytes.NewReader(nil), map[string]string{"Content-Range": fmt.Sprintf("bytes */%d", total), "Content-Type": "application/zstd"})
	if e != nil {
		return 0, false, e
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 200, 201:
		return total, true, nil
	case 308:
		n, e := acceptedRange(res, total)
		return n, false, e
	default:
		return 0, false, errDriveInterrupted
	}
}
func (d *driveService) upload(ctx context.Context, j driveRecord) error {
	sub, folder, refresh, e := d.connection(ctx)
	if e != nil {
		return errDriveRequest
	}
	// Refresh only the explicitly granted Drive token. Strip all provider data
	// from public errors; auth and upload responses are never logged.
	ts := &driveTokenSource{base: d.oauth.TokenSource(oidc.ClientContext(ctx, d.client), &oauth2.Token{RefreshToken: refresh}), d: d, subject: sub, refresh: refresh}
	if _, e = d.ensureFolder(ctx, ts, folder); e != nil {
		return errDriveDestination
	}
	if sub == "" {
		return errDriveRequest
	}
	// Hold only the verified, jailed archive descriptor while streaming. No
	// instance supervisor lock remains held during remote requests.
	b, f, e := d.panel.driveArchive(ctx, j.InstanceID, j.Archive, "", false)
	if e != nil || f == nil {
		return errDriveArchive
	}
	defer f.Close()
	if b.SHA != j.hash || b.Size != j.TotalBytes {
		return errDriveArchive
	}
	// The local digest can take time; recheck immediately before transfer.
	if _, e = d.ensureFolder(ctx, ts, folder); e != nil {
		return errDriveDestination
	}

	if j.remote == "" {
		id, e := d.generateID(ctx, ts)
		if e != nil {
			return errDriveRequest
		}
		// Persist before initiating any upload, so retries cannot create duplicates.
		res, e := d.panel.db.DB.Exec("UPDATE drive_jobs SET remote=? WHERE instance_id=? AND archive=? AND remote=''", id, j.InstanceID, j.Archive)
		if e != nil {
			return errDriveState
		}
		n, e := res.RowsAffected()
		if e != nil || n != 1 {
			return errDriveState
		}
		j.remote = id
	}
	if done, e := d.reconcile(ctx, ts, j, folder); done {
		return nil
	} else if e != nil {
		return e
	}
	target, e := d.beginUpload(ctx, ts, j, folder)
	if e != nil {
		if done, e := d.reconcile(ctx, ts, j, folder); done && e == nil {
			return nil
		}
		return errDriveInterrupted
	}
	buf := make([]byte, driveChunk)
	position := uint64(0)
	retry := 0
	for position < j.TotalBytes {
		if ctx.Err() != nil {
			return errDriveInterrupted
		}
		n := min(uint64(len(buf)), j.TotalBytes-position)
		if _, e = f.ReadAt(buf[:n], int64(position)); e != nil {
			return errDriveArchive
		}
		res, requestErr := d.send(ctx, ts, http.MethodPut, target, bytes.NewReader(buf[:n]), map[string]string{"Content-Type": "application/zstd", "Content-Range": fmt.Sprintf("bytes %d-%d/%d", position, position+n-1, j.TotalBytes)})
		next := position
		done := false
		if requestErr == nil {
			switch {
			case res.StatusCode == 200 || res.StatusCode == 201:
				done = true
				next = j.TotalBytes
			case res.StatusCode == 308:
				next, requestErr = acceptedRange(res, j.TotalBytes)
				if next > position+n || next < position {
					requestErr = errDriveInterrupted
				}
			case res.StatusCode == 429 || res.StatusCode >= 500:
				requestErr = errDriveInterrupted
			default:
				discardDrive(res)
				return errDriveInterrupted
			}
			discardDrive(res)
		}
		if requestErr != nil || next == position && !done {
			retry++
			if retry > 3 {
				return errDriveInterrupted
			}
			if pauseDrive(ctx, time.Duration(1<<retry)*time.Second) != nil {
				return errDriveInterrupted
			}
			next, done, e = d.queryUpload(ctx, ts, target, j.TotalBytes)
			if e != nil {
				if done, e := d.reconcile(ctx, ts, j, folder); done && e == nil {
					return nil
				}
				return errDriveInterrupted
			}
			if next < position || next > position+n {
				return errDriveInterrupted
			}
		} else {
			retry = 0
		}
		if e = d.progress(j, next); e != nil {
			return errDriveState
		}
		position = next
		if done {
			break
		}
		// Single worker, <=4MiB/s transfer pacing, no compression or full-file
		// buffering beyond the already verified immutable archive.
		if pauseDrive(ctx, 250*time.Millisecond) != nil {
			return errDriveInterrupted
		}
	}
	if done, e := d.reconcile(ctx, ts, j, folder); done && e == nil {
		return nil
	} else if e != nil {
		return e
	}
	return errDriveInterrupted
}

// A confirmed provider invalid_grant (revocation/expiry) invalidates our
// stored credential, not the independent login or the immutable folder pin.
type driveTokenSource struct {
	base             oauth2.TokenSource
	d                *driveService
	subject, refresh string
}

func (s *driveTokenSource) Token() (*oauth2.Token, error) {
	t, e := s.base.Token()
	if e != nil {
		var retrieval *oauth2.RetrieveError
		if errors.As(e, &retrieval) && retrieval.ErrorCode == "invalid_grant" {
			_, _ = s.d.panel.db.DB.Exec("UPDATE drive_connection SET refresh=X'' WHERE owner_id=1 AND subject=?", s.subject)
		}
		return nil, errDriveRequest
	}
	if t.RefreshToken != "" && t.RefreshToken != s.refresh {
		b, e := s.d.seal(s.subject, t.RefreshToken)
		if e != nil {
			return nil, errDriveState
		}
		if _, e = s.d.panel.db.DB.Exec("UPDATE drive_connection SET refresh=? WHERE owner_id=1 AND subject=?", b, s.subject); e != nil {
			return nil, errDriveState
		}
		s.refresh = t.RefreshToken
	}
	return t, nil
}
