package model

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const ChannelEventRetention = 72 * time.Hour
const channelEventCaptureRevision = 2

var (
	errChannelEventCaptureRevision = errors.New("channel event feed capture revision unavailable")
	errChannelEventMissingHead     = errors.New("channel event feed missing log stream head with event history")
)

type ChannelEventScope struct {
	InstanceID string `gorm:"size:63;not null;index:idx_attempt_feed_scope,priority:1" json:"instance_id"`
	ChannelID  int    `gorm:"not null;index:idx_attempt_feed_scope,priority:2" json:"channel_id"`
	GroupID    int    `gorm:"not null;index:idx_attempt_feed_scope,priority:3" json:"group_id"`
	Source     string `gorm:"size:16;not null;index:idx_attempt_feed_scope,priority:4" json:"traffic_source"`
	Result     string `gorm:"size:16;not null;index:idx_attempt_feed_scope,priority:5" json:"result"`
}

type ChannelAttemptEvent struct {
	PositionID int64  `gorm:"primaryKey;autoIncrement:false;index:idx_attempt_feed_scope,priority:6" json:"-"`
	EventID    string `gorm:"size:32;uniqueIndex;not null" json:"event_id"`
	ChannelEventScope
	AvailableAtMS   int64  `gorm:"not null;index" json:"available_at_ms"`
	OccurredAtMS    int64  `gorm:"not null" json:"occurred_at_ms"`
	GapReason       string `gorm:"size:24" json:"gap_reason,omitempty"`
	TraceID         string `gorm:"size:32" json:"trace_id,omitempty"`
	RequestedModel  string `gorm:"size:190" json:"requested_model,omitempty"`
	UpstreamModel   string `gorm:"size:190" json:"upstream_model,omitempty"`
	Outcome         string `gorm:"size:24" json:"outcome,omitempty"`
	FailureOwner    string `gorm:"size:16" json:"failure_owner,omitempty"`
	ErrorStage      string `gorm:"size:24" json:"error_stage,omitempty"`
	FailureType     string `gorm:"size:24" json:"failure_type,omitempty"`
	UpstreamStatus  int    `json:"upstream_status,omitempty"`
	LatencyMS       *int64 `json:"latency_ms,omitempty"`
	TTFTMS          *int64 `json:"ttft_ms,omitempty"`
	UpstreamStarted bool   `json:"upstream_started"`
	RetryPlanned    bool   `json:"retry_planned"`
}

type channelEventFeedHead struct {
	ID              int    `gorm:"primaryKey;autoIncrement:false"`
	StreamID        string `gorm:"size:36"`
	CaptureRevision int
	InitialPosition int64
	LastPosition    int64 `gorm:"not null"`
	LastReadTimeMS  int64 `gorm:"not null"`
}

type channelEventFeedTrim struct {
	InstanceID string `gorm:"size:63;primaryKey"`
	ChannelID  int    `gorm:"primaryKey;autoIncrement:false"`
	GroupID    int    `gorm:"primaryKey;autoIncrement:false"`
	Source     string `gorm:"size:16;primaryKey"`
	Result     string `gorm:"size:16;primaryKey"`
	PositionID int64  `gorm:"not null"`
	EventID    string `gorm:"size:32"`
}

type ChannelEventGrant struct {
	ID         string    `gorm:"size:32;primaryKey" json:"id"`
	Name       string    `gorm:"size:100;not null" json:"name"`
	ScopeJSON  string    `gorm:"type:text;not null" json:"-"`
	SecretHash string    `gorm:"size:64;not null" json:"-"`
	CursorKey  string    `gorm:"size:64;not null" json:"-"`
	Generation int64     `gorm:"not null" json:"generation"`
	Revoked    bool      `gorm:"not null" json:"revoked"`
	CreatedAt  time.Time `json:"created_at"`
}

type ChannelEventFilter struct {
	Instances      []string `json:"instance_ids"`
	Channels       []int    `json:"channel_ids"`
	Groups         []int    `json:"group_ids"`
	Sources        []string `json:"traffic_sources"`
	Results        []string `json:"results"`
	IncludeUnknown bool     `json:"include_unknown"`
}

func (filter ChannelEventFilter) match(db *gorm.DB) *gorm.DB {
	db = db.Where("instance_id IN ? AND source IN ? AND result IN ?", filter.Instances, filter.Sources, filter.Results)
	if len(filter.Channels) != 0 {
		db = db.Where("channel_id IN ?", filter.Channels)
	}
	if len(filter.Groups) != 0 {
		db = db.Where("group_id IN ?", filter.Groups)
	}
	if !filter.IncludeUnknown || len(filter.Channels) != 0 || len(filter.Groups) != 0 {
		db = db.Where("channel_id > 0 AND group_id > 0")
	}
	return db
}

func MigrateChannelEventFeed(db *gorm.DB) error {
	if err := db.AutoMigrate(&ChannelAttemptEvent{}, &channelEventFeedHead{}, &channelEventFeedTrim{}); err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		streamID := uuid.NewString()
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&channelEventFeedHead{
			ID: 1, StreamID: streamID, CaptureRevision: channelEventCaptureRevision,
		}).Error; err != nil {
			return err
		}
		var head channelEventFeedHead
		if err := tx.Select("stream_id").First(&head, 1).Error; err != nil {
			return err
		}
		if head.StreamID == streamID {
			// 新流头在提交前不可见，发现历史记录时回滚创建。
			for _, history := range []any{&ChannelAttemptEvent{}, &channelEventFeedTrim{}} {
				var positions []int64
				if err := tx.Model(history).Limit(1).Pluck("position_id", &positions).Error; err != nil {
					return err
				}
				if len(positions) != 0 {
					return errChannelEventMissingHead
				}
			}
			return nil
		}
		return tx.Model(&channelEventFeedHead{}).
			Where("id = ? AND (stream_id IS NULL OR stream_id = '' OR capture_revision IS NULL OR capture_revision < ?)", 1, channelEventCaptureRevision).
			UpdateColumns(map[string]any{
				"stream_id": streamID, "initial_position": gorm.Expr("last_position"), "capture_revision": channelEventCaptureRevision,
			}).Error
	})
}

func AppendChannelAttemptEvents(ctx context.Context, db *gorm.DB, events []ChannelAttemptEvent) error {
	if len(events) == 0 {
		return nil
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// 先取得写锁再分配序号，提交较晚的事务无法占到较早的位置。
		reservation := tx.Model(&channelEventFeedHead{}).Where("id = ?", 1).
			UpdateColumn("last_position", gorm.Expr("last_position + ?", len(events)))
		if reservation.Error != nil {
			return reservation.Error
		}
		if reservation.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		var head channelEventFeedHead
		if err := tx.First(&head, 1).Error; err != nil {
			return err
		}
		if head.StreamID == "" || head.CaptureRevision != channelEventCaptureRevision {
			return errChannelEventCaptureRevision
		}
		availableAt := max(time.Now().UnixMilli(), head.LastReadTimeMS)
		first := head.LastPosition - int64(len(events)) + 1
		for index := range events {
			events[index].PositionID = first + int64(index)
			events[index].AvailableAtMS = availableAt
		}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(events, 32).Error; err != nil {
			return err
		}
		return tx.Model(&head).UpdateColumn("last_read_time_ms", availableAt).Error
	})
}

type ChannelEventPage struct {
	Events       []ChannelAttemptEvent
	StreamID     string
	Head         int64
	AnchorID     string
	TrimAnchorID string
	Trimmed      int64
	Committed    int64
	HasMore      bool
}

func ReadChannelAttemptEvents(ctx context.Context, db *gorm.DB, filter ChannelEventFilter, after int64,
	limit int, cutoff int64, first bool,
) (ChannelEventPage, error) {
	page := ChannelEventPage{}
	options := &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true}
	if db.Dialector.Name() == "sqlite" {
		options = nil
	}
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var head channelEventFeedHead
		if err := tx.First(&head, 1).Error; err != nil {
			return err
		}
		if head.StreamID == "" || head.CaptureRevision != channelEventCaptureRevision {
			return errChannelEventCaptureRevision
		}
		page.StreamID, page.Head = head.StreamID, head.LastPosition
		if err := filter.match(tx.Model(&channelEventFeedTrim{})).Where("position_id > ?", head.InitialPosition).
			Select("COALESCE(MAX(position_id), 0)").Scan(&page.Trimmed).Error; err != nil {
			return err
		}
		var pendingTrim int64
		if err := filter.match(tx.Model(&ChannelAttemptEvent{})).Where("available_at_ms <= ? AND position_id > ?", cutoff, head.InitialPosition).
			Select("COALESCE(MAX(position_id), 0)").Scan(&pendingTrim).Error; err != nil {
			return err
		}
		page.Trimmed = max(page.Trimmed, pendingTrim)
		if page.Trimmed > 0 {
			trimSource := tx.Model(&channelEventFeedTrim{})
			if page.Trimmed == pendingTrim {
				trimSource = tx.Model(&ChannelAttemptEvent{})
			}
			if err := filter.match(trimSource).Where("position_id = ?", page.Trimmed).Select("event_id").
				Scan(&page.TrimAnchorID).Error; err != nil {
				return err
			}
		}
		if !first && after < page.Trimmed {
			return nil
		}
		if after == page.Trimmed {
			page.AnchorID = page.TrimAnchorID
		}
		visible := filter.match(tx.Model(&ChannelAttemptEvent{})).Where("available_at_ms > ? AND position_id > ?", cutoff, head.InitialPosition)
		if after > page.Trimmed && after <= page.Head {
			if err := visible.Session(&gorm.Session{}).Where("position_id = ?", after).Select("event_id").
				Scan(&page.AnchorID).Error; err != nil {
				return err
			}
		}
		if err := visible.Session(&gorm.Session{}).Select("COALESCE(MAX(position_id), 0)").Scan(&page.Committed).Error; err != nil {
			return err
		}
		if err := visible.Where("position_id > ?", max(after, page.Trimmed)).
			Order("position_id ASC").Limit(limit + 1).Find(&page.Events).Error; err != nil {
			return err
		}
		page.HasMore = len(page.Events) > limit
		if page.HasMore {
			page.Events = page.Events[:limit]
		}
		return nil
	}, options)
	return page, err
}

func TrimChannelAttemptEvents(ctx context.Context, db *gorm.DB, cutoff int64) (int, error) {
	const batchSize = 500
	removed := 0
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&channelEventFeedHead{}).Where("id = ?", 1).
			UpdateColumn("last_position", gorm.Expr("last_position")).Error; err != nil {
			return err
		}
		var head channelEventFeedHead
		if err := tx.Select("stream_id", "capture_revision").First(&head, 1).Error; err != nil {
			return err
		}
		if head.StreamID == "" || head.CaptureRevision != channelEventCaptureRevision {
			return errChannelEventCaptureRevision
		}
		var events []ChannelAttemptEvent
		if err := tx.Select("position_id", "event_id", "instance_id", "channel_id", "group_id", "source", "result").
			Where("available_at_ms <= ?", cutoff).Order("position_id ASC").Limit(batchSize).Find(&events).Error; err != nil {
			return err
		}
		if len(events) == 0 {
			return nil
		}
		trims := make(map[ChannelEventScope]channelEventFeedTrim)
		positions := make([]int64, 0, len(events))
		for _, event := range events {
			trims[event.ChannelEventScope] = channelEventFeedTrim{
				InstanceID: event.InstanceID, ChannelID: event.ChannelID, GroupID: event.GroupID,
				Source: event.Source, Result: event.Result, PositionID: event.PositionID, EventID: event.EventID,
			}
			positions = append(positions, event.PositionID)
		}
		rows := make([]channelEventFeedTrim, 0, len(trims))
		for _, trim := range trims {
			rows = append(rows, trim)
		}
		if err := tx.Clauses(clause.OnConflict{DoUpdates: clause.AssignmentColumns([]string{"position_id", "event_id"})}).
			CreateInBatches(rows, 100).Error; err != nil {
			return err
		}
		removed = len(positions)
		return tx.Delete(&ChannelAttemptEvent{}, positions).Error
	})
	return removed, err
}
