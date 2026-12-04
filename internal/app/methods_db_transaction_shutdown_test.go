package app

import (
	"context"
	"sync"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
	"GoNavi-Wails/internal/secretstore"
)

type shutdownBlockingCloseDB struct {
	fakeBatchWriteDB
	mu     sync.Mutex
	closed bool
}

func (d *shutdownBlockingCloseDB) Close() error {
	d.mu.Lock()
	d.closed = true
	d.mu.Unlock()
	return nil
}

func (d *shutdownBlockingCloseDB) isClosed() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.closed
}

func withShortShutdownManagedTransactionTimeout(t *testing.T, timeout time.Duration) {
	t.Helper()
	original := shutdownManagedTransactionTimeout
	shutdownManagedTransactionTimeout = timeout
	t.Cleanup(func() {
		shutdownManagedTransactionTimeout = original
	})
}

func TestWaitForManagedTransactionFinishesWithTimeout(t *testing.T) {
	t.Run("empty tracker returns true immediately", func(t *testing.T) {
		if !waitForManagedTransactionFinishesWithTimeout(50 * time.Millisecond) {
			t.Fatal("expected empty tracker to complete immediately")
		}
	})

	t.Run("finishes before timeout returns true", func(t *testing.T) {
		_, finish := registerManagedTransactionFinish()
		go func() {
			time.Sleep(25 * time.Millisecond)
			finish()
		}()
		if !waitForManagedTransactionFinishesWithTimeout(500 * time.Millisecond) {
			t.Fatal("expected wait to succeed before deadline")
		}
	})

	t.Run("stuck finalizer returns false on timeout", func(t *testing.T) {
		_, finish := registerManagedTransactionFinish()
		var once sync.Once
		release := func() { once.Do(finish) }
		t.Cleanup(release)

		start := time.Now()
		if waitForManagedTransactionFinishesWithTimeout(60 * time.Millisecond) {
			t.Fatal("expected wait to time out while finalizer is still pending")
		}
		if elapsed := time.Since(start); elapsed < 40*time.Millisecond {
			t.Fatalf("wait returned too early: %s", elapsed)
		}
		release()
		if !waitForManagedTransactionFinishesWithTimeout(time.Second) {
			t.Fatal("expected tracker to drain after releasing finalizer")
		}
	})

	t.Run("multiple pending finalizers share one timeout budget", func(t *testing.T) {
		_, finish1 := registerManagedTransactionFinish()
		_, finish2 := registerManagedTransactionFinish()
		var once sync.Once
		release := func() {
			once.Do(func() {
				finish1()
				finish2()
			})
		}
		t.Cleanup(release)

		start := time.Now()
		if waitForManagedTransactionFinishesWithTimeout(80 * time.Millisecond) {
			t.Fatal("expected shared-budget wait to time out")
		}
		if elapsed := time.Since(start); elapsed > 500*time.Millisecond {
			t.Fatalf("wait exceeded shared timeout budget: %s", elapsed)
		}
		release()
		if !waitForManagedTransactionFinishesWithTimeout(time.Second) {
			t.Fatal("expected tracker to drain after releasing both finalizers")
		}
	})

	t.Run("non-positive timeout returns false immediately when pending and never hangs", func(t *testing.T) {
		_, finish := registerManagedTransactionFinish()
		var once sync.Once
		release := func() { once.Do(finish) }
		t.Cleanup(release)

		for _, timeout := range []time.Duration{0, -50 * time.Millisecond} {
			done := make(chan bool, 1)
			go func(d time.Duration) {
				done <- waitForManagedTransactionFinishesWithTimeout(d)
			}(timeout)

			select {
			case drained := <-done:
				if drained {
					t.Fatalf("timeout=%s returned true while finalizer was still pending", timeout)
				}
			case <-time.After(500 * time.Millisecond):
				release()
				<-done
				t.Fatalf("waitForManagedTransactionFinishesWithTimeout(%s) hung instead of returning immediately", timeout)
			}
		}

		release()
		if !waitForManagedTransactionFinishesWithTimeout(0) {
			t.Fatal("expected zero timeout with empty tracker to return true")
		}
	})
}

func TestAppShutdownDoesNotHangWhenManagedTransactionFinalizerIsStuck(t *testing.T) {
	withShortShutdownManagedTransactionTimeout(t, 80*time.Millisecond)

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	cachedDB := &shutdownBlockingCloseDB{}
	app.dbCache["cached-key"] = cachedDatabase{
		inst:   cachedDB,
		config: connection.ConnectionConfig{Type: "mysql"},
	}

	_, finish := registerManagedTransactionFinish()
	var releaseOnce sync.Once
	release := func() {
		releaseOnce.Do(finish)
	}
	t.Cleanup(release)

	shutdownDone := make(chan struct{})
	go func() {
		app.Shutdown()
		close(shutdownDone)
	}()

	select {
	case <-shutdownDone:
	case <-time.After(time.Second):
		release()
		<-shutdownDone
		t.Fatal("App.Shutdown hung while a managed transaction finalizer was still pending")
	}

	if cachedDB.isClosed() {
		t.Fatal("App.Shutdown closed shared database resources while a managed transaction finalizer was still active")
	}
}

func TestAppShutdownDoesNotHangWhenPendingTransactionRollbackBlocks(t *testing.T) {
	withShortShutdownManagedTransactionTimeout(t, 80*time.Millisecond)

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	cachedDB := &shutdownBlockingCloseDB{}
	app.dbCache["cached-key"] = cachedDatabase{
		inst:   cachedDB,
		config: connection.ConnectionConfig{Type: "mysql"},
	}
	finisher := &blockingRollbackFinisher{
		fakeManagedTransactionFinisher: &fakeManagedTransactionFinisher{},
		started:                        make(chan struct{}),
		release:                        make(chan struct{}),
	}
	var releaseOnce sync.Once
	release := func() {
		releaseOnce.Do(func() { close(finisher.release) })
	}
	t.Cleanup(func() {
		release()
		waitForManagedTransactionFinishesWithTimeout(2 * time.Second)
	})
	app.sqlTransactions["tx-stuck-rollback"] = &managedSQLTransaction{
		id:         "tx-stuck-rollback",
		execer:     finisher,
		transactor: finisher,
		config:     connection.ConnectionConfig{Type: "mysql"},
		dbType:     "mysql",
	}

	shutdownDone := make(chan struct{})
	go func() {
		app.Shutdown()
		close(shutdownDone)
	}()

	select {
	case <-finisher.started:
	case <-time.After(time.Second):
		release()
		<-shutdownDone
		t.Fatal("pending transaction rollback did not start")
	}

	select {
	case <-shutdownDone:
	case <-time.After(time.Second):
		release()
		<-shutdownDone
		t.Fatal("App.Shutdown hung while a pending transaction rollback was blocked")
	}

	if cachedDB.isClosed() {
		t.Fatal("App.Shutdown closed shared database resources while a pending transaction rollback was still running")
	}
}

func TestAppShutdownDoesNotHangWhenInFlightTransactionStatementHoldsLock(t *testing.T) {
	withShortShutdownManagedTransactionTimeout(t, 80*time.Millisecond)

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	finisher := &fakeManagedTransactionFinisher{}
	tx := &managedSQLTransaction{
		id:         "tx-held-lock",
		execer:     finisher,
		transactor: finisher,
		config:     connection.ConnectionConfig{Type: "mysql"},
		dbType:     "mysql",
	}
	tx.mu.Lock()
	var unlockOnce sync.Once
	unlock := func() {
		unlockOnce.Do(tx.mu.Unlock)
	}
	t.Cleanup(func() {
		unlock()
		waitForManagedTransactionFinishesWithTimeout(2 * time.Second)
	})
	app.sqlTransactions[tx.id] = tx

	shutdownDone := make(chan struct{})
	go func() {
		app.Shutdown()
		close(shutdownDone)
	}()

	select {
	case <-shutdownDone:
	case <-time.After(time.Second):
		unlock()
		<-shutdownDone
		t.Fatal("App.Shutdown hung while a managed transaction mutex was held by a stuck statement")
	}
}

func TestAppShutdownClosesSharedResourcesWhenTransactionDrainsBeforeTimeout(t *testing.T) {
	withShortShutdownManagedTransactionTimeout(t, time.Second)

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	cachedDB := &shutdownBlockingCloseDB{}
	app.dbCache["cached-key"] = cachedDatabase{
		inst:   cachedDB,
		config: connection.ConnectionConfig{Type: "mysql"},
	}
	finisher := &fakeManagedTransactionFinisher{}
	app.sqlTransactions["tx-normal-rollback"] = &managedSQLTransaction{
		id:         "tx-normal-rollback",
		execer:     finisher,
		transactor: finisher,
		config:     connection.ConnectionConfig{Type: "mysql"},
		dbType:     "mysql",
	}

	_, finish := registerManagedTransactionFinish()
	go func() {
		time.Sleep(25 * time.Millisecond)
		finish()
	}()

	app.Shutdown()

	if finisher.rollbackCalls != 1 || finisher.closeCalls != 1 {
		t.Fatalf("pending transaction was not rolled back and closed cleanly: rollbackCalls=%d closeCalls=%d", finisher.rollbackCalls, finisher.closeCalls)
	}
	if !cachedDB.isClosed() {
		t.Fatal("expected App.Shutdown to close cached database after managed transactions drained within timeout")
	}
}

func TestAppShutdownRollsBackHealthyPendingTransactionEvenWhenStuckFinalizerExists(t *testing.T) {
	withShortShutdownManagedTransactionTimeout(t, 120*time.Millisecond)

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	cachedDB := &shutdownBlockingCloseDB{}
	app.dbCache["cached-key"] = cachedDatabase{
		inst:   cachedDB,
		config: connection.ConnectionConfig{Type: "mysql"},
	}

	healthy := &fakeManagedTransactionFinisher{}
	app.sqlTransactions["tx-healthy"] = &managedSQLTransaction{
		id:         "tx-healthy",
		execer:     healthy,
		transactor: healthy,
		config:     connection.ConnectionConfig{Type: "mysql"},
		dbType:     "mysql",
	}

	_, stuckFinish := registerManagedTransactionFinish()
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(stuckFinish) }
	t.Cleanup(release)

	shutdownDone := make(chan struct{})
	go func() {
		app.Shutdown()
		close(shutdownDone)
	}()

	select {
	case <-shutdownDone:
	case <-time.After(2 * time.Second):
		release()
		<-shutdownDone
		t.Fatal("App.Shutdown hung while a managed transaction finalizer was stuck")
	}

	if healthy.rollbackCalls != 1 || healthy.closeCalls != 1 {
		t.Fatalf("healthy pending transaction was starved by stuck finalizer: rollbackCalls=%d closeCalls=%d", healthy.rollbackCalls, healthy.closeCalls)
	}
	if cachedDB.isClosed() {
		t.Fatal("App.Shutdown closed shared database resources while a managed transaction finalizer was still active")
	}
}

func TestAppShutdownRollsBackHealthyPendingTransactionInParallelWithStuckPendingTransaction(t *testing.T) {
	withShortShutdownManagedTransactionTimeout(t, 120*time.Millisecond)

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	releaseCh := make(chan struct{})
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releaseCh) }) }
	t.Cleanup(func() {
		release()
		waitForManagedTransactionFinishesWithTimeout(2 * time.Second)
	})

	healthy := &fakeManagedTransactionFinisher{}
	// Insert several stuck entries alongside one healthy entry so a sequential
	// map walk reliably encounters a stuck transaction first.
	for i := 0; i < 8; i++ {
		id := "tx-stuck-" + string(rune('a'+i))
		txStuck := &blockingRollbackFinisher{
			fakeManagedTransactionFinisher: &fakeManagedTransactionFinisher{},
			started:                        make(chan struct{}, 1),
			release:                        releaseCh,
		}
		app.sqlTransactions[id] = &managedSQLTransaction{
			id:         id,
			execer:     txStuck,
			transactor: txStuck,
			config:     connection.ConnectionConfig{Type: "mysql"},
			dbType:     "mysql",
		}
	}
	app.sqlTransactions["tx-healthy"] = &managedSQLTransaction{
		id:         "tx-healthy",
		execer:     healthy,
		transactor: healthy,
		config:     connection.ConnectionConfig{Type: "mysql"},
		dbType:     "mysql",
	}

	shutdownDone := make(chan struct{})
	go func() {
		app.Shutdown()
		close(shutdownDone)
	}()

	select {
	case <-shutdownDone:
	case <-time.After(2 * time.Second):
		release()
		<-shutdownDone
		t.Fatal("App.Shutdown hung while pending transactions were stuck")
	}

	if healthy.rollbackCalls != 1 || healthy.closeCalls != 1 {
		t.Fatalf("healthy pending transaction was starved by stuck sibling transaction: rollbackCalls=%d closeCalls=%d", healthy.rollbackCalls, healthy.closeCalls)
	}
}

func TestAppShutdownCancelsInFlightRunningQueryToUnblockTransactionRollback(t *testing.T) {
	withShortShutdownManagedTransactionTimeout(t, 500*time.Millisecond)

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	cachedDB := &shutdownBlockingCloseDB{}
	app.dbCache["cached-key"] = cachedDatabase{
		inst:   cachedDB,
		config: connection.ConnectionConfig{Type: "mysql"},
	}
	finisher := &fakeManagedTransactionFinisher{}
	tx := &managedSQLTransaction{
		id:         "tx-cancellable-query",
		execer:     finisher,
		transactor: finisher,
		config:     connection.ConnectionConfig{Type: "mysql"},
		dbType:     "mysql",
	}
	app.sqlTransactions[tx.id] = tx

	queryCtx, queryCancel := context.WithCancel(context.Background())
	t.Cleanup(queryCancel)
	cleanupQuery := app.registerRunningQuery("query-in-tx", queryCancel, true, "mysql")
	queryStarted := make(chan struct{})
	queryDone := make(chan struct{})
	go func() {
		defer close(queryDone)
		defer cleanupQuery()
		tx.mu.Lock()
		defer tx.mu.Unlock()
		close(queryStarted)
		<-queryCtx.Done()
	}()
	<-queryStarted

	shutdownDone := make(chan struct{})
	go func() {
		app.Shutdown()
		close(shutdownDone)
	}()

	select {
	case <-shutdownDone:
	case <-time.After(2 * time.Second):
		queryCancel()
		<-shutdownDone
		t.Fatal("App.Shutdown hung waiting for a cancellable query holding tx.mu")
	}
	select {
	case <-queryDone:
	case <-time.After(time.Second):
		queryCancel()
		<-queryDone
		t.Fatal("App.Shutdown did not cancel in-flight running query")
	}

	if finisher.rollbackCalls != 1 || finisher.closeCalls != 1 {
		t.Fatalf("expected cancelled query to unblock clean rollback: rollbackCalls=%d closeCalls=%d", finisher.rollbackCalls, finisher.closeCalls)
	}
	if !cachedDB.isClosed() {
		t.Fatal("expected App.Shutdown to close cached database after cancelling in-flight query and rolling back transaction")
	}
}

func TestAppShutdownProtectsSharedResourcesDuringConcurrentTransactionCommit(t *testing.T) {
	withShortShutdownManagedTransactionTimeout(t, 120*time.Millisecond)

	app := NewAppWithSecretStore(secretstore.NewUnavailableStore("test"))
	app.ctx = context.Background()
	cachedDB := &shutdownBlockingCloseDB{}
	app.dbCache["cached-key"] = cachedDatabase{
		inst:   cachedDB,
		config: connection.ConnectionConfig{Type: "mysql"},
	}
	commitStarted := make(chan struct{})
	commitRelease := make(chan struct{})
	finisher := &blockingCommitFinisher{
		fakeManagedTransactionFinisher: &fakeManagedTransactionFinisher{},
		started:                        commitStarted,
		release:                        commitRelease,
	}
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(commitRelease) }) }
	t.Cleanup(func() {
		release()
		waitForManagedTransactionFinishesWithTimeout(2 * time.Second)
	})
	app.sqlTransactions["tx-concurrent-commit"] = &managedSQLTransaction{
		id:         "tx-concurrent-commit",
		execer:     finisher,
		transactor: finisher,
		config:     connection.ConnectionConfig{Type: "mysql"},
		dbType:     "mysql",
	}

	commitDone := make(chan connection.QueryResult, 1)
	go func() {
		commitDone <- app.DBCommitTransaction("tx-concurrent-commit")
	}()
	select {
	case <-commitStarted:
	case <-time.After(time.Second):
		release()
		t.Fatal("concurrent DBCommitTransaction did not start")
	}

	shutdownDone := make(chan struct{})
	go func() {
		app.Shutdown()
		close(shutdownDone)
	}()

	select {
	case <-shutdownDone:
	case <-time.After(2 * time.Second):
		release()
		<-shutdownDone
		t.Fatal("App.Shutdown hung while concurrent DBCommitTransaction was blocked")
	}

	if cachedDB.isClosed() {
		t.Fatal("App.Shutdown closed shared database resources while concurrent DBCommitTransaction was still active")
	}

	release()
	select {
	case <-commitDone:
	case <-time.After(2 * time.Second):
		t.Fatal("concurrent DBCommitTransaction did not finish after release")
	}
}

type blockingCommitFinisher struct {
	*fakeManagedTransactionFinisher
	started chan struct{}
	release chan struct{}
}

func (f *blockingCommitFinisher) Commit() error {
	close(f.started)
	<-f.release
	return f.fakeManagedTransactionFinisher.Commit()
}

func TestRollbackPendingSQLTransactionsOnShutdownHandlesNilApp(t *testing.T) {
	var app *App
	if !app.rollbackPendingSQLTransactionsOnShutdown() {
		t.Fatal("expected nil app shutdown rollback to return true")
	}
}
