package model

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestChannelEventFeedCommitOrderAndScopedRetention(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "events.db")), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.Exec("PRAGMA journal_mode = WAL").Error)
	require.NoError(t, MigrateChannelEventFeed(db))
	ctx := t.Context()
	scope := ChannelEventScope{InstanceID: "site-a", ChannelID: 1, GroupID: 10, Source: "relay", Result: "failure"}
	view := ChannelEventFilter{Instances: []string{"site-a"}, Channels: []int{1}, Groups: []int{10},
		Sources: []string{"relay"}, Results: []string{"failure"}}
	now := time.Now()
	cutoff := now.Add(-ChannelEventRetention).UnixMilli()
	first := ChannelAttemptEvent{EventID: "first", ChannelEventScope: scope, OccurredAtMS: now.UnixMilli()}
	second := ChannelAttemptEvent{EventID: "second", ChannelEventScope: scope, OccurredAtMS: first.OccurredAtMS}
	late := ChannelAttemptEvent{EventID: "late", ChannelEventScope: scope, OccurredAtMS: now.Add(-time.Minute).UnixMilli()}
	outside := ChannelAttemptEvent{EventID: "outside", ChannelEventScope: scope, OccurredAtMS: first.OccurredAtMS}
	outside.GroupID++
	require.NoError(t, AppendChannelAttemptEvents(ctx, db, []ChannelAttemptEvent{outside, first}))
	initial, err := ReadChannelAttemptEvents(ctx, db, view, 0, 1, cutoff, true)
	require.NoError(t, err)
	require.Len(t, initial.Events, 1)
	assert.Equal(t, "first", initial.Events[0].EventID)
	assert.Equal(t, initial.Events[0].PositionID, initial.Committed)
	assert.False(t, initial.HasMore)

	uncommitted := db.Begin()
	require.NoError(t, uncommitted.Error)
	t.Cleanup(func() { uncommitted.Rollback() })
	require.NoError(t, AppendChannelAttemptEvents(ctx, uncommitted, []ChannelAttemptEvent{second, late, first}))
	beforeCommit, err := ReadChannelAttemptEvents(ctx, db, view, initial.Committed, 1, cutoff, false)
	require.NoError(t, err)
	assert.Empty(t, beforeCommit.Events)
	assert.Equal(t, initial.Committed, beforeCommit.Committed)
	require.NoError(t, uncommitted.Commit().Error)

	page, err := ReadChannelAttemptEvents(ctx, db, view, initial.Committed, 1, cutoff, false)
	require.NoError(t, err)
	require.Len(t, page.Events, 1)
	assert.Equal(t, "second", page.Events[0].EventID)
	assert.Equal(t, first.OccurredAtMS, page.Events[0].OccurredAtMS)
	assert.True(t, page.HasMore)
	resumed, err := ReadChannelAttemptEvents(ctx, db.Session(&gorm.Session{NewDB: true}), view, page.Events[0].PositionID, 1, cutoff, false)
	require.NoError(t, err)
	require.Len(t, resumed.Events, 1)
	assert.Equal(t, "late", resumed.Events[0].EventID)
	assert.Less(t, resumed.Events[0].OccurredAtMS, first.OccurredAtMS)
	assert.False(t, resumed.HasMore)

	require.NoError(t, db.Model(&ChannelAttemptEvent{}).Where("event_id = ?", "outside").
		Update("available_at_ms", cutoff).Error)
	removed, err := TrimChannelAttemptEvents(ctx, db, cutoff)
	require.NoError(t, err)
	require.Equal(t, 1, removed)
	unaffected, err := ReadChannelAttemptEvents(ctx, db, view, 0, 1, cutoff, false)
	require.NoError(t, err)
	require.Len(t, unaffected.Events, 1)
	assert.Zero(t, unaffected.Trimmed)

	require.NoError(t, db.Model(&ChannelAttemptEvent{}).Where("event_id = ?", "first").
		Update("available_at_ms", cutoff).Error)
	removed, err = TrimChannelAttemptEvents(ctx, db, cutoff)
	require.NoError(t, err)
	require.Equal(t, 1, removed)
	gapped, err := ReadChannelAttemptEvents(ctx, db, view, 0, 1, cutoff, false)
	require.NoError(t, err)
	assert.Equal(t, initial.Committed, gapped.Trimmed)
	assert.Empty(t, gapped.Events)
	recovered, err := ReadChannelAttemptEvents(ctx, db, view, gapped.Trimmed, 1, cutoff, false)
	require.NoError(t, err)
	require.Len(t, recovered.Events, 1)
	assert.Equal(t, "second", recovered.Events[0].EventID)
}

func TestChannelEventFeedMigrationSeparatesUnversionedHistory(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, MigrateChannelEventFeed(db))
	scope := ChannelEventScope{InstanceID: "site-a", ChannelID: 1, GroupID: 10, Source: "probe", Result: "failure"}
	require.NoError(t, AppendChannelAttemptEvents(t.Context(), db, []ChannelAttemptEvent{{EventID: "legacy", ChannelEventScope: scope}}))
	require.NoError(t, db.Model(&channelEventFeedHead{}).Where("id = ?", 1).Update("stream_id", nil).Error)
	require.NoError(t, MigrateChannelEventFeed(db))
	require.NoError(t, AppendChannelAttemptEvents(t.Context(), db, []ChannelAttemptEvent{{EventID: "current", ChannelEventScope: scope}}))
	filter := ChannelEventFilter{Instances: []string{"site-a"}, Sources: []string{"probe"}, Results: []string{"failure"}}
	cutoff := time.Now().Add(-ChannelEventRetention).UnixMilli()
	page, err := ReadChannelAttemptEvents(t.Context(), db, filter, 0, 10, cutoff, true)
	require.NoError(t, err)
	require.Len(t, page.Events, 1)
	assert.Equal(t, "current", page.Events[0].EventID)
	assert.NotEmpty(t, page.StreamID)
	require.NoError(t, MigrateChannelEventFeed(db))
	reopened, err := ReadChannelAttemptEvents(t.Context(), db, filter, 0, 10, cutoff, true)
	require.NoError(t, err)
	require.Len(t, reopened.Events, 1)
	assert.Equal(t, "current", reopened.Events[0].EventID)
	assert.Equal(t, page.StreamID, reopened.StreamID)
}
