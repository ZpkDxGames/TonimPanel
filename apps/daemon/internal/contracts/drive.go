package contracts

import (
	"errors"
	"regexp"
	"time"
)

type DriveStatus struct {
	Available bool   `json:"available"`
	Connected bool   `json:"connected"`
	Folder    string `json:"folder"`
	Message   string `json:"message"`
}
type DriveJob struct {
	InstanceID    string `json:"instance_id"`
	Archive       string `json:"archive"`
	State         string `json:"state"`
	UploadedBytes uint64 `json:"uploaded_bytes"`
	TotalBytes    uint64 `json:"total_bytes"`
	Error         string `json:"error"`
	UpdatedAt     string `json:"updated_at"`
}
type DriveJobs struct {
	Jobs []DriveJob `json:"jobs"`
}
type DriveUploadRequest struct {
	InstanceID string `json:"instance_id"`
	Archive    string `json:"archive"`
}
type DriveCreateRequest struct {
	InstanceID string `json:"instance_id"`
	World      string `json:"world"`
}
type DriveDisconnectRequest struct {
	Confirm bool `json:"confirm"`
}

var DriveArchive = regexp.MustCompile(`^[a-f0-9]{32}\.tar\.zst$`)

func (v DriveJob) validate() error {
	if _, e := time.Parse(time.RFC3339Nano, v.UpdatedAt); e != nil || !utc.MatchString(v.UpdatedAt) {
		return errors.New("invalid Drive timestamp")
	}

	if !InstanceID.MatchString(v.InstanceID) || !DriveArchive.MatchString(v.Archive) || v.TotalBytes == 0 || v.TotalBytes > 17<<30 || v.UploadedBytes > v.TotalBytes || (v.State == "uploaded" && v.UploadedBytes != v.TotalBytes) {
		return errors.New("invalid drive job")
	}
	switch v.State {
	case "queued", "uploading", "uploaded", "failed", "interrupted":
		return nil
	}
	return errors.New("invalid drive state")
}
