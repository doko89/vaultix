package main

// Unit tests for the retention trigger wiring: enqueue-on-verified-success,
// the daily sweep, and enforcer rule resolution (explicit row wins, active
// version is the fallback, missing-everywhere skips without error).

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/require"

	agentshttp "github.com/vaultix/vaultix/internal/adapter/http/agents"
	"github.com/vaultix/vaultix/internal/adapter/repo"
	"github.com/vaultix/vaultix/internal/adapter/scheduler"
	"github.com/vaultix/vaultix/internal/domain"
	retentionuc "github.com/vaultix/vaultix/internal/usecase/retention"
)

type fakeRetentionEnqueuer struct {
	calls []scheduler.RetentionArgs
	err   error
}

func (f *fakeRetentionEnqueuer) EnqueueRetention(_ context.Context, args scheduler.RetentionArgs) error {
	f.calls = append(f.calls, args)
	return f.err
}

type memRetentionRules struct {
	rows     map[string]domain.RetentionRule
	recorded []string
	err      error
}

func (f *memRetentionRules) GetByPolicy(_ context.Context, policyID string) (repo.RetentionRecord, error) {
	if f.err != nil {
		return repo.RetentionRecord{}, f.err
	}
	rule, ok := f.rows[policyID]
	if !ok {
		return repo.RetentionRecord{}, domain.ErrNotFound
	}
	return repo.RetentionRecord{Rule: rule}, nil
}

func (f *memRetentionRules) RecordRun(_ context.Context, policyID string) error {
	f.recorded = append(f.recorded, policyID)
	return nil
}

type fakeRetentionObjects struct {
	deleted []string
	err     error
}

func (f *fakeRetentionObjects) Delete(_ context.Context, _ string, objectKey string) error {
	if f.err != nil {
		return f.err
	}
	f.deleted = append(f.deleted, objectKey)
	return nil
}

func TestCompleteWithManifest_EnqueuesRetentionOnSuccess(t *testing.T) {
	ctx := context.Background()
	r := newProtoRig(t)
	r.seedJob(t, "job-1", "ag-1", domain.JobAssigned)
	m := testManifest("job-1")
	r.storeManifest(t, m)
	enq := &fakeRetentionEnqueuer{}
	r.queue.retention = enq

	out, err := r.queue.CompleteWithManifest(ctx, "ag-1", agentshttp.JobReport{
		JobID: "job-1", State: domain.JobUploading, Manifest: m,
	})
	require.NoError(t, err)
	require.True(t, out.Verified)
	require.Len(t, enq.calls, 1)
	require.Equal(t, "p1", enq.calls[0].PolicyID)
	require.Equal(t, "job-complete", enq.calls[0].Trigger)
}

func TestCompleteWithManifest_SkipsRetentionOnFailure(t *testing.T) {
	ctx := context.Background()
	r := newProtoRig(t)
	r.seedJob(t, "job-1", "ag-1", domain.JobRunning)
	m := testManifest("job-1")
	r.storeManifest(t, m)
	delete(r.objects.meta, objMetaKey("dest-1", "vault/jobs/job-1/chunk-1"))
	enq := &fakeRetentionEnqueuer{}
	r.queue.retention = enq

	out, err := r.queue.CompleteWithManifest(ctx, "ag-1", agentshttp.JobReport{
		JobID: "job-1", Manifest: m,
	})
	require.NoError(t, err, "verification failure is an outcome, not a call error")
	require.False(t, out.Verified)
	require.Empty(t, enq.calls)
}

func TestCompleteWithManifest_EnqueueFailureDoesNotFailCompletion(t *testing.T) {
	ctx := context.Background()
	r := newProtoRig(t)
	r.seedJob(t, "job-1", "ag-1", domain.JobAssigned)
	m := testManifest("job-1")
	r.storeManifest(t, m)
	r.queue.retention = &fakeRetentionEnqueuer{err: errors.New("queue full")}

	out, err := r.queue.CompleteWithManifest(ctx, "ag-1", agentshttp.JobReport{
		JobID: "job-1", State: domain.JobUploading, Manifest: m,
	})
	require.NoError(t, err)
	require.True(t, out.Verified)
}

func TestSweepRetentionOnce_EnqueuesEnabledOnly(t *testing.T) {
	ctx := context.Background()
	policies := &memPolicies{
		policies: map[string]*domain.BackupPolicy{
			"p-on":  {ID: "p-on", Enabled: true},
			"p-off": {ID: "p-off", Enabled: false},
		},
	}
	enq := &fakeRetentionEnqueuer{}

	n, err := sweepRetentionOnce(ctx, policies, enq)
	require.NoError(t, err)
	require.Equal(t, 1, n)
	require.Len(t, enq.calls, 1)
	require.Equal(t, "p-on", enq.calls[0].PolicyID)
	require.Equal(t, "sweep", enq.calls[0].Trigger)
}

func TestSweepRetentionOnce_EnqueueFailureReported(t *testing.T) {
	ctx := context.Background()
	policies := &memPolicies{
		policies: map[string]*domain.BackupPolicy{
			"p-on": {ID: "p-on", Enabled: true},
		},
	}
	enq := &fakeRetentionEnqueuer{err: errors.New("boom")}

	n, err := sweepRetentionOnce(ctx, policies, enq)
	require.Error(t, err)
	require.Equal(t, 0, n)
}

func newTestEnforcer(snaps *memSnapshots, rules *memRetentionRules, policies *memPolicies) *retentionEnforcer {
	svc, err := retentionuc.New(retentionuc.Deps{
		Snapshots: snaps,
		Objects:   &fakeRetentionObjects{},
	})
	if err != nil {
		panic(err)
	}
	return &retentionEnforcer{retention: svc, rules: rules, policies: policies, log: testLogger()}
}

func TestRetentionEnforcer_FallsBackToVersionRule(t *testing.T) {
	ctx := context.Background()
	policies := &memPolicies{
		policies: map[string]*domain.BackupPolicy{"p1": {ID: "p1", Enabled: true, CurrentVersion: 3}},
		versions: map[string]*domain.BackupPolicyVersion{
			"p1@3": {Version: 3, PolicyID: "p1",
				Retention: domain.RetentionRule{KeepLastN: 7, KeepDays: 7, KeepMinimum: 1}},
		},
	}
	rules := &memRetentionRules{}
	e := newTestEnforcer(&memSnapshots{}, rules, policies)

	rule, hadRow, err := e.resolveRule(ctx, "p1")
	require.NoError(t, err)
	require.False(t, hadRow)
	require.NotNil(t, rule)
	require.Equal(t, 7, rule.KeepLastN)
	require.Equal(t, 7, rule.KeepDays)
	require.Equal(t, 1, rule.KeepMinimum)

	require.NoError(t, e.EnforceRetention(ctx, "p1"))
	require.Empty(t, rules.recorded, "version-sourced rule stamps no row")
}

func TestRetentionEnforcer_PrefersExplicitRow(t *testing.T) {
	ctx := context.Background()
	policies := &memPolicies{} // unreachable: the row wins first
	rules := &memRetentionRules{rows: map[string]domain.RetentionRule{
		"p1": {KeepLastN: 14, KeepDays: 14, KeepMinimum: 2},
	}}
	e := newTestEnforcer(&memSnapshots{}, rules, policies)

	rule, hadRow, err := e.resolveRule(ctx, "p1")
	require.NoError(t, err)
	require.True(t, hadRow)
	require.Equal(t, 14, rule.KeepLastN)

	require.NoError(t, e.EnforceRetention(ctx, "p1"))
	require.Equal(t, []string{"p1"}, rules.recorded)
}

func TestRetentionEnforcer_NoRuleAnywhereSkips(t *testing.T) {
	ctx := context.Background()
	e := newTestEnforcer(&memSnapshots{}, &memRetentionRules{}, &memPolicies{})

	rule, hadRow, err := e.resolveRule(ctx, "missing")
	require.NoError(t, err)
	require.False(t, hadRow)
	require.Nil(t, rule)
	require.NoError(t, e.EnforceRetention(ctx, "missing"))
}
