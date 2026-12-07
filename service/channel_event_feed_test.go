package service

import (
	"errors"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/model"
	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestChannelEventWriterRetainsFailedBatchAndPublishesScopedLoss(t *testing.T) {
	db := setupChannelAnalyticsTestDB(t)
	require.NoError(t, model.MigrateChannelEventFeed(db))
	writer := newChannelEventWriter("site-a", db)
	writer.events = make(chan model.ChannelAttemptEvent, 1)
	writer.gaps = make(chan model.ChannelAttemptEvent, 1)
	now := time.Now()
	sample := channelmetrics.NewLiveSample(channelmetrics.ScopeChannelAttempt, channelmetrics.OutcomeHTTPError)
	sample.OccurredAt = now
	sample.ChannelID = 7
	sample.UpstreamStarted = true
	sample.TrafficSource = channelmetrics.TrafficSourceRelay
	request := newChannelMetricTestContext(t, "合成请求")
	writer.record(request, sample, newChannelEventID(), channelMetricFailureDraft{}, &channelMetricAttemptState{}, false)
	writer.record(request, sample, newChannelEventID(), channelMetricFailureDraft{}, &channelMetricAttemptState{}, false)

	blocked := true
	writeFailure := errors.New("合成写入故障")
	require.NoError(t, db.Callback().Create().Before("gorm:create").Register("test:channel_feed_write_failure",
		func(tx *gorm.DB) {
			if blocked && tx.Statement.Table == "channel_attempt_events" {
				tx.AddError(writeFailure)
			}
		}))
	batch := make([]model.ChannelAttemptEvent, 0, 128)
	require.ErrorIs(t, writer.flush(t.Context(), &batch), writeFailure)
	require.Len(t, batch, 2)
	scope := model.ChannelEventFilter{
		Instances: []string{"site-a"}, Sources: []string{"relay"}, Results: []string{"failure"}, IncludeUnknown: true,
	}
	cutoff := now.Add(-model.ChannelEventRetention).UnixMilli()
	blockedPage, err := model.ReadChannelAttemptEvents(t.Context(), db, scope, 0, 10, cutoff, true)
	require.NoError(t, err)
	assert.Empty(t, blockedPage.Events)
	assert.Zero(t, blockedPage.Committed)

	blocked = false
	require.NoError(t, writer.flush(t.Context(), &batch))
	retried, err := model.ReadChannelAttemptEvents(t.Context(), db, scope, 0, 10, cutoff, true)
	require.NoError(t, err)
	require.Len(t, retried.Events, 2)
	loss, attempt := retried.Events[0], retried.Events[1]
	assert.Equal(t, "queue_full", loss.GapReason)
	assert.Empty(t, loss.TraceID)
	assert.Equal(t, 7, loss.ChannelID)
	assert.NotEmpty(t, attempt.TraceID)
	assert.Empty(t, attempt.GapReason)
	assert.NotEqual(t, loss.EventID, attempt.EventID)
	assert.Equal(t, attempt.PositionID, retried.Committed)
}

func TestChannelEventOldCursorRequiresExplicitRecovery(t *testing.T) {
	db := setupChannelAnalyticsTestDB(t)
	require.NoError(t, model.MigrateChannelEventFeed(db))
	require.NoError(t, db.AutoMigrate(&model.ChannelEventGrant{}))
	grant, token, err := CreateChannelEventGrant(t.Context(), ChannelEventGrantInput{
		Name: "reader", ChannelEventFilter: model.ChannelEventFilter{Instances: []string{"site-a"}},
	})
	require.NoError(t, err)
	codec, err := newChannelEventCursorCodec(grant.ChannelEventGrant, grant.ChannelEventFilter)
	require.NoError(t, err)
	store, err := model.ReadChannelAttemptEvents(t.Context(), db, grant.ChannelEventFilter, 0, 1, 0, true)
	require.NoError(t, err)
	cursor := codec.encode(0, time.Now().Add(-model.ChannelEventRetention-time.Minute).UnixMilli(), uuid.MustParse(store.StreamID), "")
	expired, err := GetChannelEventFeed(t.Context(), token, cursor, model.ChannelEventFilter{}, 1)
	require.NoError(t, err)
	assert.Equal(t, "expired", expired.Coverage.State)
	assert.Empty(t, expired.NextCursor)
	require.NotEmpty(t, expired.RecoveryCursor)
	recovered, err := GetChannelEventFeed(t.Context(), token, expired.RecoveryCursor, model.ChannelEventFilter{}, 1)
	require.NoError(t, err)
	assert.Equal(t, "unsealed", recovered.Coverage.State)
	assert.True(t, recovered.Coverage.CaptureUnverified)
}
