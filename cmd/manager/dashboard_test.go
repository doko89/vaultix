package main

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/vaultix/vaultix/internal/domain"
)

type stubJobRepo struct {
	jobs []domain.BackupJob
}

func (s *stubJobRepo) CreateJob(_ context.Context, j *domain.BackupJob) error {
	s.jobs = append(s.jobs, *j)
	return nil
}

func (s *stubJobRepo) GetJob(_ context.Context, id string) (*domain.BackupJob, error) {
	for i := range s.jobs {
		if s.jobs[i].ID == id {
			return &s.jobs[i], nil
		}
	}
	return nil, domain.ErrNotFound
}

func (s *stubJobRepo) UpdateJob(_ context.Context, j *domain.BackupJob) error {
	for i := range s.jobs {
		if s.jobs[i].ID == j.ID {
			s.jobs[i] = *j
			return nil
		}
	}
	return domain.ErrNotFound
}

func (s *stubJobRepo) ListJobs(_ context.Context, opts domain.ListOptions, _ domain.JobFilter) (domain.ListResult[domain.BackupJob], error) {
	start := min(opts.Offset, len(s.jobs))
	end := min(start+opts.Limit, len(s.jobs))
	return domain.ListResult[domain.BackupJob]{Items: s.jobs[start:end], Total: len(s.jobs)}, nil
}

func (s *stubJobRepo) ClaimNextJob(_ context.Context, _ string) (*domain.BackupJob, error) {
	return nil, domain.ErrNotFound
}

type stubClock struct{ now time.Time }

func (c stubClock) Now() time.Time { return c.now }

func TestDashboardJobsByStatusIsWindowed(t *testing.T) {
	now := time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)
	at := func(d time.Duration) time.Time { return now.Add(-d) }
	fin := func(d time.Duration) *time.Time { tm := at(d); return &tm }

	jobs := []domain.BackupJob{
		{ID: "recent-failed", State: domain.JobFailed, CreatedAt: at(24 * time.Hour), FinishedAt: fin(23 * time.Hour)},
		{ID: "stale-failed", State: domain.JobFailed, CreatedAt: at(30 * 24 * time.Hour), FinishedAt: fin(30 * 24 * time.Hour)},
		{ID: "cutoff-failed", State: domain.JobFailed, CreatedAt: at(7 * 24 * time.Hour), FinishedAt: fin(7 * 24 * time.Hour)},
		{ID: "recent-ok", State: domain.JobSucceeded, CreatedAt: at(2 * 24 * time.Hour), FinishedAt: fin(2 * 24 * time.Hour)},
		{ID: "stale-ok", State: domain.JobSucceeded, CreatedAt: at(365 * 24 * time.Hour), FinishedAt: fin(365 * 24 * time.Hour)},
		{ID: "recent-running", State: domain.JobRunning, CreatedAt: at(time.Hour)},
		{ID: "stale-running", State: domain.JobRunning, CreatedAt: at(30 * 24 * time.Hour)},
		// Slow job: started before the window, failed inside it.
		{ID: "slow-failed", State: domain.JobFailed, CreatedAt: at(30 * 24 * time.Hour), FinishedAt: fin(24 * time.Hour)},
	}
	d := &dashboardSource{jobs: &stubJobRepo{jobs: jobs}, clock: stubClock{now: now}}

	got, err := d.JobsByStatus(context.Background(), 7)
	require.NoError(t, err)
	assert.Equal(t, map[domain.JobState]int64{
		domain.JobFailed:   3, // recent + cutoff-boundary + slow (completion governs)
		domain.JobSucceeded: 1,
		domain.JobRunning:   1, // recent only; stale running falls out
	}, got)
}

func TestDashboardJobsByStatusDayBounds(t *testing.T) {
	now := time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)
	mk := func(age time.Duration) domain.BackupJob {
		return domain.BackupJob{ID: age.String(), State: domain.JobFailed, CreatedAt: now.Add(-age), FinishedAt: &[]time.Time{now.Add(-age)}[0]}
	}
	d := &dashboardSource{
		jobs:  &stubJobRepo{jobs: []domain.BackupJob{mk(24 * time.Hour), mk(30 * 24 * time.Hour), mk(100 * 24 * time.Hour)}},
		clock: stubClock{now: now},
	}

	// days <= 0 selects the 7-day default.
	got, err := d.JobsByStatus(context.Background(), 0)
	require.NoError(t, err)
	assert.Equal(t, int64(1), got[domain.JobFailed])

	// days above the 90-day cap clamp to 90.
	got, err = d.JobsByStatus(context.Background(), 500)
	require.NoError(t, err)
	assert.Equal(t, int64(2), got[domain.JobFailed])
}
