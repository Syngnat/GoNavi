package app

import (
	"context"
	"testing"
	"time"

	"GoNavi-Wails/internal/syncjob"
)

func TestDataSyncJobsStaySuspendedUntilRootMigrationFinishes(t *testing.T) {
	for _, active := range []bool{false, true} {
		name := "idle"
		if active {
			name = "active"
		}
		t.Run(name, func(t *testing.T) {
			application := &App{configDir: t.TempDir()}
			defer application.shutdownDataSyncJobs()
			if active {
				if _, err := application.ensureDataSyncJobManager(); err != nil {
					t.Fatal(err)
				}
			}
			resume, err := application.suspendDataSyncJobs()
			if err != nil {
				t.Fatal(err)
			}
			if _, err := application.ensureDataSyncJobManager(); err == nil {
				t.Fatal("UI polling must not reopen the task store during migration")
			}
			application.configDir = t.TempDir()
			resume()
			if restored := application.dataSyncJobManager != nil; restored != active {
				t.Fatalf("restored manager = %v, want %v", restored, active)
			}
			if _, err := application.ensureDataSyncJobManager(); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestDataSyncJobsSuspensionWaitsForWorkerStartup(t *testing.T) {
	application := &App{configDir: t.TempDir()}
	defer application.shutdownDataSyncJobs()
	if err := application.beginDataSyncJobsOperation(); err != nil {
		t.Fatal(err)
	}
	// Simulate a worker startup already outside the mutex performing process IO.
	result := make(chan error, 1) // Allow cleanup to finish even if an assertion fails.
	go func() { _, err := application.suspendDataSyncJobs(); result <- err }()
	deadline := time.NewTimer(time.Second)
	defer deadline.Stop()
	ticker := time.NewTicker(time.Millisecond)
	defer ticker.Stop()
	for {
		application.dataSyncJobsMu.Lock()
		suspended := application.dataSyncJobsSuspended
		application.dataSyncJobsMu.Unlock()
		if suspended {
			break
		}
		select {
		case <-deadline.C:
			application.dataSyncJobsOperations.Done()
			t.Fatal("maintenance did not close the operation gate")
		case <-ticker.C:
		}
	}
	if err := application.beginDataSyncJobsOperation(); err == nil {
		application.dataSyncJobsOperations.Done()
		application.dataSyncJobsOperations.Done()
		t.Fatal("new worker startup was accepted during maintenance")
	}
	select {
	case err := <-result:
		application.dataSyncJobsOperations.Done()
		t.Fatalf("maintenance returned before worker startup completed: %v", err)
	default:
	}
	application.dataSyncJobsOperations.Done()
	select {
	case err := <-result:
		if err != nil {
			t.Fatal(err)
		}
	case <-deadline.C:
		t.Fatal("maintenance did not finish after worker startup completed")
	}
	application.resumeDataSyncJobs(false, false)
}

func TestDataSyncJobsRejectedMaintenanceCannotResumeAnotherSuspension(t *testing.T) {
	application := &App{configDir: t.TempDir()}
	defer application.shutdownDataSyncJobs()
	resume, err := application.suspendDataSyncJobs()
	if err != nil {
		t.Fatal(err)
	}
	rejectedResume, err := application.suspendDataSyncJobs()
	if err == nil {
		t.Fatal("concurrent maintenance was accepted")
	}
	rejectedResume()
	if _, err := application.ensureDataSyncJobManager(); err == nil {
		t.Fatal("rejected maintenance reopened the active suspension")
	}
	resume()
	nextResume, err := application.suspendDataSyncJobs()
	if err != nil {
		t.Fatal(err)
	}
	resume()
	if _, err := application.ensureDataSyncJobManager(); err == nil {
		t.Fatal("repeated rollback reopened a later suspension")
	}
	nextResume()
}

func TestInitializeDataSyncJobsSkipsIdleColdStartWithoutScheduledJobs(t *testing.T) {
	t.Run("missing database skips manager", func(t *testing.T) {
		application := &App{configDir: t.TempDir()}
		defer application.shutdownDataSyncJobs()
		application.initializeDataSyncJobs(context.Background())
		if application.dataSyncJobManager != nil || application.dataSyncJobStore != nil {
			t.Fatal("missing sync_jobs.db must not open manager on cold start")
		}
	})

	t.Run("manual or disabled jobs skip manager", func(t *testing.T) {
		dir := t.TempDir()
		application := &App{configDir: dir}
		defer application.shutdownDataSyncJobs()
		store, err := syncjob.Open(application.dataSyncJobDatabasePath())
		if err != nil {
			t.Fatal(err)
		}
		manualJob := approvalTestDefinition()
		manualJob.ID = "job-manual"
		manualJob.Name = "Manual Job"
		manualJob.Lifecycle = syncjob.JobLifecycleEnabled
		manualJob.Enabled = true
		manualJob.Schedule = syncjob.ScheduleSpec{Kind: syncjob.ScheduleManual}

		disabledCronJob := approvalTestDefinition()
		disabledCronJob.ID = "job-disabled-cron"
		disabledCronJob.Name = "Disabled Cron"
		disabledCronJob.Lifecycle = syncjob.JobLifecyclePaused
		disabledCronJob.Enabled = false
		disabledCronJob.Schedule = syncjob.ScheduleSpec{Kind: syncjob.ScheduleInterval, IntervalSeconds: 900}

		if _, err := store.PutJob(context.Background(), manualJob); err != nil {
			_ = store.Close()
			t.Fatal(err)
		}
		if _, err := store.PutJob(context.Background(), disabledCronJob); err != nil {
			_ = store.Close()
			t.Fatal(err)
		}
		if err := store.Close(); err != nil {
			t.Fatal(err)
		}

		application.initializeDataSyncJobs(context.Background())
		if application.dataSyncJobManager != nil || application.dataSyncJobStore != nil {
			t.Fatal("only manual/disabled jobs must not open manager on cold start")
		}
	})

	t.Run("enabled scheduled job opens manager", func(t *testing.T) {
		dir := t.TempDir()
		application := &App{configDir: dir}
		defer application.shutdownDataSyncJobs()
		store, err := syncjob.Open(application.dataSyncJobDatabasePath())
		if err != nil {
			t.Fatal(err)
		}
		scheduledJob := approvalTestDefinition()
		scheduledJob.ID = "job-scheduled"
		scheduledJob.Name = "Scheduled Job"
		scheduledJob.Lifecycle = syncjob.JobLifecycleEnabled
		scheduledJob.Enabled = true
		scheduledJob.Schedule = syncjob.ScheduleSpec{Kind: syncjob.ScheduleInterval, IntervalSeconds: 900}
		if _, err := store.PutJob(context.Background(), scheduledJob); err != nil {
			_ = store.Close()
			t.Fatal(err)
		}
		if err := store.Close(); err != nil {
			t.Fatal(err)
		}

		application.initializeDataSyncJobs(context.Background())
		if application.dataSyncJobManager == nil {
			t.Fatal("enabled scheduled job must initialize manager on startup")
		}
	})
}
