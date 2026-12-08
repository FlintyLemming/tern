package rclone

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"tern/internal/engine/faketool"
	"tern/internal/model"
	"tern/internal/redact"
)

func TestListDirs(t *testing.T) {
	fake := faketool.New(t, "rclone",
		faketool.Step{Stdout: `[{"Name":"a","IsDir":true},{"Name":"f.txt","IsDir":false},{"Name":"","IsDir":true},{"Name":"b","IsDir":true}]`},
		faketool.Step{Exit: exitDirNotFound, Stderr: "ERROR : directory not found\n"},
	)

	names, found, err := ListDirs(context.Background(), fake.Bin, "/run/rclone.conf", "/srv/data", nil)
	if err != nil || !found {
		t.Fatalf("ListDirs = %v, %v, %v", names, found, err)
	}
	if want := []string{"a", "b"}; !reflect.DeepEqual(names, want) {
		t.Errorf("names = %v, want %v", names, want)
	}
	calls := fake.Calls()
	wantArgs := []string{"lsjson", "remote:/srv/data", "--config", "/run/rclone.conf",
		"--dirs-only", "--no-modtime", "--no-mimetype",
		"--timeout", "30s", "--contimeout", "15s", "--low-level-retries", "1"}
	if len(calls) != 1 || !reflect.DeepEqual(calls[0].Args, wantArgs) {
		t.Errorf("args = %q, want %q", calls[0].Args, wantArgs)
	}

	names, found, err = ListDirs(context.Background(), fake.Bin, "/run/rclone.conf", "/srv/missing", nil)
	if err != nil || found || len(names) != 0 {
		t.Errorf("missing dir = %v, %v, %v; want nil, false, nil", names, found, err)
	}
}

func TestMkdir(t *testing.T) {
	fake := faketool.New(t, "rclone", faketool.Step{}, faketool.Step{})

	if err := Mkdir(context.Background(), fake.Bin, "/run/rclone.conf", "/srv/photos/2026", nil); err != nil {
		t.Fatalf("Mkdir absolute: %v", err)
	}
	if err := Mkdir(context.Background(), fake.Bin, "/run/rclone.conf", "backups", nil); err != nil {
		t.Fatalf("Mkdir relative: %v", err)
	}

	calls := fake.Calls()
	if len(calls) != 2 {
		t.Fatalf("%d calls, want 2", len(calls))
	}
	wantAbs := []string{"mkdir", "remote:/srv/photos/2026", "--config", "/run/rclone.conf",
		"--timeout", "30s", "--contimeout", "15s", "--low-level-retries", "1"}
	if !reflect.DeepEqual(calls[0].Args, wantAbs) {
		t.Errorf("abs args = %q, want %q", calls[0].Args, wantAbs)
	}
	wantRel := []string{"mkdir", "remote:backups", "--config", "/run/rclone.conf",
		"--timeout", "30s", "--contimeout", "15s", "--low-level-retries", "1"}
	if !reflect.DeepEqual(calls[1].Args, wantRel) {
		t.Errorf("rel args = %q, want %q", calls[1].Args, wantRel)
	}
}

func TestMkdirFailureAndRedaction(t *testing.T) {
	const secret = "hunter2-dav-pass"
	red := redact.New()
	red.Add([]byte(secret))

	fake := faketool.New(t, "rclone",
		faketool.Step{Exit: 1, Stderr: `{"level":"error","msg":"permission denied for ` + secret + `"}` + "\n"},
		faketool.Step{Exit: 5, Stderr: "ERROR : connection refused\n"},
	)

	err := Mkdir(context.Background(), fake.Bin, "/run/rclone.conf", "/srv/ro/new", red)
	var ke *model.KindError
	if !errors.As(err, &ke) {
		t.Fatalf("err = %T (%v), want *model.KindError", err, err)
	}
	if !strings.Contains(ke.Error(), "rclone mkdir failed (exit 1)") || !strings.Contains(ke.Error(), "permission denied") {
		t.Errorf("error = %q, want exit 1 and reason", ke.Error())
	}
	if strings.Contains(ke.Error(), secret) {
		t.Errorf("error leaked secret: %q", ke.Error())
	}

	err = Mkdir(context.Background(), fake.Bin, "/run/rclone.conf", "/srv/ro/new", red)
	if model.KindOf(err) != model.KindNetwork || !strings.Contains(err.Error(), "connection refused") {
		t.Errorf("exit 5 err = %v (kind %q)", err, model.KindOf(err))
	}
}

func TestMkdirCannotStart(t *testing.T) {
	err := Mkdir(context.Background(), filepath.Join(t.TempDir(), "no-such-rclone"), "/run/rclone.conf", "/srv/new", nil)
	var ke *model.KindError
	if !errors.As(err, &ke) || ke.Kind != model.KindConfig {
		t.Fatalf("err = %T (%v), want *model.KindError(config)", err, err)
	}
}

func TestMkdirTimeout(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "slow-rclone")
	if err := os.WriteFile(bin, []byte("#!/bin/sh\nsleep 10\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	err := Mkdir(ctx, bin, "/run/rclone.conf", "/srv/new", nil)
	var ke *model.KindError
	if !errors.As(err, &ke) || ke.Kind != model.KindNetwork || !strings.Contains(ke.Msg, "took too long") {
		t.Fatalf("err = %v, want *model.KindError(network, took too long)", err)
	}
}
