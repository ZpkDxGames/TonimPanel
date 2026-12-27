package main

import (
	"context"
	"crypto/rand"
	"encoding/base32"
	"errors"
	"fmt"
	"golang.org/x/term"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"tonimpanel/daemon/internal/chat"
	"tonimpanel/daemon/internal/contracts"
	"tonimpanel/daemon/internal/instances"
	"tonimpanel/daemon/internal/panel"
	"tonimpanel/daemon/internal/pilot"
	"tonimpanel/daemon/internal/pluginadvisor"
	"tonimpanel/daemon/internal/storage"
	"tonimpanel/daemon/internal/telemetry"
	"tonimpanel/daemon/internal/webui"
)

func hidden(label string) ([]byte, error) {
	fmt.Fprint(os.Stderr, label)
	value, err := term.ReadPassword(int(os.Stdin.Fd()))
	fmt.Fprintln(os.Stderr)
	return value, err
}
func cookieSecure(value string, set bool) (bool, error) {
	if !set || value == "true" {
		return true, nil
	}
	if value == "false" {
		return false, nil
	}
	return false, errors.New("PANEL_COOKIE_SECURE must be true or false")
}
func run() error {
	serve := len(os.Args) == 2 && os.Args[1] == "serve"
	if !serve && (len(os.Args) != 3 || (os.Args[1] != "init-owner" && os.Args[1] != "init-adapter")) {
		return errors.New("usage: mcpanel serve | init-owner USERNAME | init-adapter ID")
	}
	dir := os.Getenv("PANEL_DATA_DIR")
	if dir == "" {
		dir = "/var/lib/mcpanel"
	}
	db, err := storage.Open(dir)
	if err != nil {
		return err
	}
	defer db.DB.Close()
	if !serve && os.Args[1] == "init-adapter" {
		return instances.Enroll(db.DB, dir, os.Args[2])
	}
	if serve {
		addr := os.Getenv("PANEL_LISTEN_ADDR")
		if addr == "" {
			addr = "127.0.0.1:8080"
		}
		host, _, err := net.SplitHostPort(addr)
		if err != nil || !net.ParseIP(host).IsLoopback() {
			return errors.New("loopback listener required")
		}
		secure, err := cookieSecure(os.LookupEnv("PANEL_COOKIE_SECURE"))
		if err != nil {
			return err
		}
		handler, err := panel.New(db, os.Getenv("PANEL_PUBLIC_ORIGIN"), os.Getenv("PANEL_LOCAL_DEVELOPMENT") == "true", secure, webui.Handler())
		if err != nil {
			return err
		}
		handler.PluginAdvisor = pluginadvisor.New(os.Getenv("PANEL_PLUGIN_ADVISOR_CONFIG"), os.Getenv("PANEL_INSTANCES_DIR"))
		handler.RecoveryManifest = os.Getenv("PANEL_RECOVERY_CATALOG")
		handler.ManagedInstanceRoot = os.Getenv("PANEL_INSTANCES_DIR")
		google := panel.GoogleConfig{
			ClientID:        os.Getenv("PANEL_GOOGLE_CLIENT_ID"),
			OwnerEmail:      os.Getenv("PANEL_GOOGLE_OWNER_EMAIL"),
			OwnerLoginEmail: os.Getenv("PANEL_OWNER_LOGIN_EMAIL"),
			OwnerSubject:    os.Getenv("PANEL_GOOGLE_OWNER_SUBJECT"),
		}
		var googleSecretErr error
		if google.ClientID != "" {
			google.ClientSecret, googleSecretErr = configuredGoogleSecret()
		}
		if googleSecretErr != nil {
			// A bad credential file must not block daemon startup or local login,
			// and must not silently fall back to another Google credential source.
			google.ClientID, google.OwnerSubject = "", ""
		}
		if err := handler.ConfigureGoogle(google); err != nil || googleSecretErr != nil {
			fmt.Fprintln(os.Stderr, "Google owner sign-in disabled; local sign-in remains available")
		}
		if root := os.Getenv("PANEL_INSTANCES_DIR"); root != "" {
			layout, err := instances.OpenLayout(root)
			if err != nil {
				return err
			}
			defer layout.Close()
			java := os.Getenv("PANEL_JAVA_PATH")
			bds, profileErr := instances.LoadBedrock(os.Getenv("PANEL_BEDROCK_DIR"), root, dir, os.Getenv("PANEL_BEDROCK_VERSION"), os.Getenv("PANEL_BEDROCK_SHA256"), os.Getenv("PANEL_BEDROCK_PORTS"), os.Getenv("PANEL_BEDROCK_BOX64"), os.Getenv("PANEL_BEDROCK_BOX64_SHA256"))
			if profileErr != nil {
				fmt.Fprintln(os.Stderr, "Bedrock profile invalid. Bedrock creation and launch disabled.")
			}
			manager, err := instances.New(db.DB, layout, instances.LocalProcessDriver{JavaPath: java, Bedrock: bds, BedrockRejected: profileErr != nil})
			if err != nil {
				return err
			}
			handler.Instances = manager
			handler.JavaPath = java
			handler.Console = manager
			defer func() {
				shutdown, cancel := context.WithTimeout(context.Background(), 45*time.Second)
				defer cancel()
				if err := manager.Shutdown(shutdown); err != nil {
					fmt.Fprintln(os.Stderr, "Instance shutdown deadline expired")
				}
			}()
			handler.Storage = instances.StartStorageSampler(manager)
			defer handler.Storage.Close()
			handler.CPUFootprint = instances.StartCPUFootprintSampler(manager)
			defer handler.CPUFootprint.Close()
		}
		if id, names := os.Getenv("PANEL_WHITELIST_INSTANCE_ID"), os.Getenv("PANEL_WHITELIST_PROTECTED_NAMES"); id != "" || names != "" {
			protected := strings.Split(names, ",")
			if handler.Instances != nil && contracts.ValidWhitelistConfig(id, protected) {
				handler.WhitelistInstanceID, handler.WhitelistProtectedNames = id, protected
			} else {
				fmt.Fprintln(os.Stderr, "Network whitelist integration disabled: invalid private configuration")
			}
		}
		if id, port, path := os.Getenv("PANEL_LUCKPERMS_INSTANCE_ID"), os.Getenv("PANEL_LUCKPERMS_PORT"), os.Getenv("PANEL_LUCKPERMS_SECRET_FILE"); id != "" || port != "" || path != "" {
			p, portErr := strconv.Atoi(port)
			secret, secretErr := protectedPlayerAccessSecret(path)
			if handler.Instances != nil && portErr == nil && secretErr == nil {
				bridge, bridgeErr := panel.NewLuckPermsBridge(id, p, secret)
				if bridgeErr == nil {
					handler.LuckPerms = bridge
				}
			}
			if handler.LuckPerms == nil {
				fmt.Fprintln(os.Stderr, "LuckPerms integration disabled: invalid private configuration")
			}
		}
		if os.Getenv("PANEL_GOOGLE_DRIVE_ENABLED") == "1" {
			key, e := configuredDriveKey()
			if e != nil || handler.ConfigureDrive(key) != nil {
				fmt.Fprintln(os.Stderr, "Google Drive backups disabled; local backups remain available.")
			} else {
				defer handler.CloseDrive()
			}
			clear(key)
		}
		if feed := os.Getenv("PANEL_BEDROCK_FEED"); feed != "" {
			var source pilot.Source
			if handler.Instances != nil {
				source = handler.Instances
			}
			reader, listener, feedErr := pilot.Configure(feed, source)
			if feedErr != nil {
				if strings.HasPrefix(feed, "publish:") {
					return errors.New("private pilot feed unavailable")
				}
				fmt.Fprintln(os.Stderr, "Bedrock status feed unavailable. Check the private service configuration.")
			} else if listener != nil {
				handler.PilotPublisher = true
				defer listener.Close()
			} else {
				handler.Pilot = reader
				handler.BedrockInspector = pilot.InspectorObserve(feed)
				if handler.BedrockInspector != nil && os.Getenv("PANEL_BEDROCK_ENABLE_LIST") == "1" {
					handler.EnableBedrockList()
				}
			}
		}
		if port := os.Getenv("PANEL_ADAPTER_PORT"); port != "" {
			if handler.Instances == nil {
				return errors.New("instances required for adapter")
			}
			bridge, e := handler.Instances.ListenAdapter(port)
			if e != nil {
				return e
			}
			defer bridge.Close()
		}
		if file, port := os.Getenv("PANEL_CHAT_CONFIG_FILE"), os.Getenv("PANEL_CHAT_PORT"); file != "" || port != "" {
			cfg, err := chat.LoadConfig(file)
			if err == nil {
				var gateway *chat.Service
				gateway, err = chat.New(cfg)
				if err == nil {
					var bridge *http.Server
					bridge, err = gateway.Listen(port)
					if err == nil {
						handler.Chat = gateway
						defer bridge.Close()
					}
				}
			}
			if err != nil {
				fmt.Fprintln(os.Stderr, "PlexonChats gateway unavailable; dashboard chat remains disabled")
			}
		}
		server := http.Server{Addr: addr, Handler: handler, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16384}
		// Bind before restoring instances, so an invalid/unavailable daemon
		// listener cannot trigger an automatic start.
		listener, err := net.Listen("tcp", addr)
		if err != nil {
			return err
		}
		defer listener.Close()
		svc := &telemetry.Service{DB: db.DB, Publish: handler.Hub.Publish}
		if handler.Instances != nil {
			svc.Instances = handler.Instances.Totals
		}
		if err := svc.Start(); err != nil {
			return err
		}
		handler.Telemetry = svc
		ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer cancel()
		handler.Tasks = telemetry.NewTaskSampler(taskOptions(handler))
		tasksDone := make(chan struct{})
		go func() { defer close(tasksDone); handler.Tasks.Run(ctx) }()
		defer func() { cancel(); <-tasksDone }()
		done := make(chan struct{})
		go func() { svc.Run(ctx); close(done) }()
		go func() { <-ctx.Done(); server.Close() }()
		if handler.Instances != nil {
			recovered := make(chan struct{})
			go func() { defer close(recovered); handler.Instances.RestoreJava(ctx) }()
			defer func() { cancel(); <-recovered }()
		}
		err = server.Serve(listener)
		cancel()
		<-done
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	}
	password, err := hidden("Password (12 or more characters): ")
	if err != nil {
		return err
	}
	defer clear(password)
	raw := make([]byte, 20)
	if _, err := rand.Read(raw); err != nil {
		return err
	}
	seed := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(raw)
	enrollment := filepath.Join(dir, "owner-enrollment")
	f, err := os.OpenFile(enrollment, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return errors.New("cannot create private enrollment file")
	}
	ok := false
	defer func() {
		if !ok {
			os.Remove(enrollment)
		}
	}()
	if _, err = f.WriteString(seed + "\n"); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if err = db.CreateOwner(os.Args[2], password, seed); err != nil {
		return err
	}
	ok = true
	fmt.Fprintln(os.Stderr, "Add the secret from owner-enrollment in the private data directory to your authenticator, then remove that file.")
	return nil
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
