package service

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

var (
	ErrChannelEventUnauthorized  = errors.New("invalid_feed_credential")
	ErrChannelEventFilter        = errors.New("invalid_feed_filter")
	ErrChannelEventCursor        = errors.New("invalid_feed_cursor")
	ErrChannelEventGrantChanged  = errors.New("feed_grant_changed")
	ErrChannelEventGrantNotFound = errors.New("feed_grant_not_found")
)

const ChannelEventCredentialPrefix = "cef."

type ChannelEventGrantInput struct {
	Name string `json:"name"`
	model.ChannelEventFilter
}

type ChannelEventGrantView struct {
	model.ChannelEventGrant
	model.ChannelEventFilter
}

type ChannelEventRecord struct {
	model.ChannelAttemptEvent
	GroupName   string `json:"group_name,omitempty"`
	Attribution string `json:"attribution,omitempty"`
}

type ChannelEventCoverage struct {
	State             string  `json:"state"`
	CaptureUnverified bool    `json:"capture_unverified"`
	HistoryTruncated  bool    `json:"history_truncated"`
	CommittedThrough  *string `json:"committed_through"`
}

type ChannelEventFeedPage struct {
	Version        int                  `json:"version"`
	Events         []ChannelEventRecord `json:"events"`
	HasMore        bool                 `json:"has_more"`
	NextCursor     string               `json:"next_cursor,omitempty"`
	RecoveryCursor string               `json:"recovery_cursor,omitempty"`
	Coverage       ChannelEventCoverage `json:"coverage"`
}

func canonicalChannelEventValues[Value ~int | ~string](items []Value) []Value {
	if len(items) == 0 {
		return nil
	}
	values := slices.Clone(items)
	slices.Sort(values)
	return slices.Compact(values)
}

func normalizeChannelEventFilter(filter model.ChannelEventFilter) (model.ChannelEventFilter, error) {
	if len(filter.Instances) > 32 || len(filter.Channels) > 100 || len(filter.Groups) > 100 ||
		len(filter.Sources) > 5 || len(filter.Results) > 4 {
		return model.ChannelEventFilter{}, ErrChannelEventFilter
	}
	for _, instance := range filter.Instances {
		if !channelEventInstancePattern.MatchString(instance) {
			return model.ChannelEventFilter{}, ErrChannelEventFilter
		}
	}
	for _, id := range append(slices.Clone(filter.Channels), filter.Groups...) {
		if id <= 0 {
			return model.ChannelEventFilter{}, ErrChannelEventFilter
		}
	}
	for _, source := range filter.Sources {
		if !channelmetrics.TrafficSource(source).Valid() {
			return model.ChannelEventFilter{}, ErrChannelEventFilter
		}
	}
	for _, result := range filter.Results {
		switch result {
		case "failure", "success", "not_sent", "cancelled":
		default:
			return model.ChannelEventFilter{}, ErrChannelEventFilter
		}
	}
	filter.Instances = canonicalChannelEventValues(filter.Instances)
	filter.Channels = canonicalChannelEventValues(filter.Channels)
	filter.Groups = canonicalChannelEventValues(filter.Groups)
	filter.Sources = canonicalChannelEventValues(filter.Sources)
	filter.Results = canonicalChannelEventValues(filter.Results)
	return filter, nil
}

func scopedChannelEventValues[Value comparable](allowed, requested []Value) ([]Value, bool) {
	if len(requested) == 0 {
		return allowed, true
	}
	if len(allowed) == 0 {
		return requested, true
	}
	for _, value := range requested {
		if !slices.Contains(allowed, value) {
			return nil, false
		}
	}
	return requested, true
}

func effectiveChannelEventFilter(allowed model.ChannelEventFilter, requested model.ChannelEventFilter) (model.ChannelEventFilter, error) {
	requested, err := normalizeChannelEventFilter(requested)
	if err != nil {
		return model.ChannelEventFilter{}, err
	}
	instances, instancesAllowed := scopedChannelEventValues(allowed.Instances, requested.Instances)
	channels, channelsAllowed := scopedChannelEventValues(allowed.Channels, requested.Channels)
	groups, groupsAllowed := scopedChannelEventValues(allowed.Groups, requested.Groups)
	sources, sourcesAllowed := scopedChannelEventValues(allowed.Sources, requested.Sources)
	results, resultsAllowed := scopedChannelEventValues(allowed.Results, requested.Results)
	if !instancesAllowed || !channelsAllowed || !groupsAllowed || !sourcesAllowed || !resultsAllowed {
		return model.ChannelEventFilter{}, ErrChannelEventFilter
	}
	return model.ChannelEventFilter{
		Instances: instances, Channels: channels, Groups: groups, Sources: sources, Results: results,
		IncludeUnknown: allowed.IncludeUnknown && len(channels) == 0 && len(groups) == 0,
	}, nil
}

func channelEventGrantFields(input ChannelEventGrantInput) (string, string, error) {
	name := strings.TrimSpace(input.Name)
	filter, err := normalizeChannelEventFilter(input.ChannelEventFilter)
	if err != nil || name == "" || utf8.RuneCountInString(name) > 100 || len(filter.Instances) == 0 ||
		(filter.IncludeUnknown && (len(filter.Channels) != 0 || len(filter.Groups) != 0)) {
		return "", "", ErrChannelEventFilter
	}
	if len(filter.Sources) == 0 {
		filter.Sources = []string{"relay"}
	}
	if len(filter.Results) == 0 {
		filter.Results = []string{"failure"}
	}
	encoded, err := common.Marshal(filter)
	return name, string(encoded), err
}

func channelEventGrantView(grant model.ChannelEventGrant) (ChannelEventGrantView, error) {
	view := ChannelEventGrantView{ChannelEventGrant: grant}
	err := common.UnmarshalJsonStr(grant.ScopeJSON, &view.ChannelEventFilter)
	return view, err
}

func validChannelEventHex(value string, size int) bool {
	if len(value) != 2*size || value != strings.ToLower(value) {
		return false
	}
	_, err := hex.DecodeString(value)
	return err == nil
}

func newChannelEventCredential(grantID string) (string, string) {
	var secret [32]byte
	rand.Read(secret[:])
	encoded := hex.EncodeToString(secret[:])
	hash := sha256.Sum256([]byte(encoded))
	return ChannelEventCredentialPrefix + grantID + "." + encoded, hex.EncodeToString(hash[:])
}

func CreateChannelEventGrant(ctx context.Context, input ChannelEventGrantInput) (ChannelEventGrantView, string, error) {
	name, scope, err := channelEventGrantFields(input)
	if err != nil {
		return ChannelEventGrantView{}, "", err
	}
	grantID := newChannelEventID()
	token, hash := newChannelEventCredential(grantID)
	var key [32]byte
	rand.Read(key[:])
	grant := model.ChannelEventGrant{
		ID: grantID, Name: name, ScopeJSON: scope, SecretHash: hash, CursorKey: hex.EncodeToString(key[:]), Generation: 1,
	}
	if err := model.DB.WithContext(ctx).Create(&grant).Error; err != nil {
		return ChannelEventGrantView{}, "", err
	}
	view, err := channelEventGrantView(grant)
	return view, token, err
}

func ListChannelEventGrants(ctx context.Context, after string) ([]ChannelEventGrantView, error) {
	if after != "" && !validChannelEventHex(after, 16) {
		return nil, ErrChannelEventFilter
	}
	var grants []model.ChannelEventGrant
	if err := model.DB.WithContext(ctx).Where("id > ?", after).Order("id ASC").Limit(100).Find(&grants).Error; err != nil {
		return nil, err
	}
	views := make([]ChannelEventGrantView, 0, len(grants))
	for _, grant := range grants {
		view, err := channelEventGrantView(grant)
		if err != nil {
			return nil, err
		}
		views = append(views, view)
	}
	return views, nil
}

func MutateChannelEventGrant(ctx context.Context, grantID string, input *ChannelEventGrantInput, action string) (ChannelEventGrantView, string, error) {
	if !validChannelEventHex(grantID, 16) {
		return ChannelEventGrantView{}, "", ErrChannelEventGrantNotFound
	}
	fields := map[string]any{"generation": gorm.Expr("generation + 1")}
	token := ""
	switch action {
	case "update":
		name, scope, err := channelEventGrantFields(*input)
		if err != nil {
			return ChannelEventGrantView{}, "", err
		}
		fields["name"], fields["scope_json"] = name, scope
	case "rotate":
		var hash string
		token, hash = newChannelEventCredential(grantID)
		fields["secret_hash"] = hash
	case "revoke":
		fields["revoked"] = true
	default:
		return ChannelEventGrantView{}, "", ErrChannelEventFilter
	}
	var grant model.ChannelEventGrant
	err := model.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		update := tx.Model(&grant).Where("id = ? AND revoked = ?", grantID, false).Updates(fields)
		if update.Error != nil {
			return update.Error
		}
		if update.RowsAffected == 0 {
			return ErrChannelEventGrantNotFound
		}
		return tx.Take(&grant, "id = ?", grantID).Error
	})
	if err != nil {
		return ChannelEventGrantView{}, "", err
	}
	view, err := channelEventGrantView(grant)
	return view, token, err
}

func authenticateChannelEventFeed(ctx context.Context, token string) (model.ChannelEventGrant, error) {
	var grant model.ChannelEventGrant
	if len(token) != 101 || !strings.HasPrefix(token, ChannelEventCredentialPrefix) || token[36] != '.' ||
		!validChannelEventHex(token[4:36], 16) || !validChannelEventHex(token[37:], 32) {
		return grant, ErrChannelEventUnauthorized
	}
	err := model.DB.WithContext(ctx).Take(&grant, "id = ?", token[4:36]).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return grant, ErrChannelEventUnauthorized
	}
	if err != nil {
		return grant, err
	}
	hash := sha256.Sum256([]byte(token[37:]))
	if grant.Revoked || subtle.ConstantTimeCompare([]byte(grant.SecretHash), []byte(hex.EncodeToString(hash[:]))) != 1 {
		return grant, ErrChannelEventUnauthorized
	}
	return grant, nil
}

type channelEventCursorCodec struct {
	aead cipher.AEAD
	aad  []byte
}

func newChannelEventCursorCodec(grant model.ChannelEventGrant, filter model.ChannelEventFilter) (channelEventCursorCodec, error) {
	key, err := hex.DecodeString(grant.CursorKey)
	if err != nil {
		return channelEventCursorCodec{}, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return channelEventCursorCodec{}, err
	}
	aead, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return channelEventCursorCodec{}, err
	}
	aad, err := common.Marshal(struct {
		Version    int
		GrantID    string
		Generation int64
		Filter     model.ChannelEventFilter
	}{2, grant.ID, grant.Generation, filter})
	return channelEventCursorCodec{aead: aead, aad: aad}, err
}

func (codec channelEventCursorCodec) encode(position, issuedAt int64, stream uuid.UUID, anchorID string) string {
	var payload [48]byte
	binary.BigEndian.PutUint64(payload[:8], uint64(position))
	binary.BigEndian.PutUint64(payload[8:16], uint64(issuedAt))
	copy(payload[16:32], stream[:])
	anchor := sha256.Sum256([]byte(anchorID))
	copy(payload[32:], anchor[:16])
	return "v2." + base64.RawURLEncoding.EncodeToString(codec.aead.Seal(nil, nil, payload[:], codec.aad))
}

func (codec channelEventCursorCodec) watermark(position, issuedAt int64, stream uuid.UUID) string {
	codec.aad = append(slices.Clone(codec.aad), 1)
	return "w2." + codec.encode(position, issuedAt, stream, "")[3:]
}

type channelEventCursor struct {
	position int64
	issuedAt int64
	stream   uuid.UUID
	anchor   [16]byte
}

func (codec channelEventCursorCodec) decode(cursor string) (channelEventCursor, error) {
	if len(cursor) != 3+base64.RawURLEncoding.EncodedLen(48+codec.aead.Overhead()) || !strings.HasPrefix(cursor, "v2.") {
		return channelEventCursor{}, ErrChannelEventCursor
	}
	payload, err := base64.RawURLEncoding.Strict().DecodeString(cursor[3:])
	if err != nil {
		return channelEventCursor{}, ErrChannelEventCursor
	}
	data, err := codec.aead.Open(nil, nil, payload, codec.aad)
	if err != nil {
		return channelEventCursor{}, ErrChannelEventCursor
	}
	return channelEventCursor{
		position: int64(binary.BigEndian.Uint64(data[:8])),
		issuedAt: int64(binary.BigEndian.Uint64(data[8:16])),
		stream:   uuid.UUID(data[16:32]),
		anchor:   [16]byte(data[32:48]),
	}, nil
}

func GetChannelEventFeed(ctx context.Context, token, cursor string, requested model.ChannelEventFilter, limit int) (ChannelEventFeedPage, error) {
	grant, err := authenticateChannelEventFeed(ctx, token)
	if err != nil {
		return ChannelEventFeedPage{}, err
	}
	view, err := channelEventGrantView(grant)
	if err != nil {
		return ChannelEventFeedPage{}, err
	}
	filter, err := effectiveChannelEventFilter(view.ChannelEventFilter, requested)
	if err != nil || limit < 1 || limit > 200 {
		return ChannelEventFeedPage{}, ErrChannelEventFilter
	}
	codec, err := newChannelEventCursorCodec(grant, filter)
	if err != nil {
		return ChannelEventFeedPage{}, err
	}
	var checkpoint channelEventCursor
	if cursor != "" {
		checkpoint, err = codec.decode(cursor)
		if err != nil {
			return ChannelEventFeedPage{}, err
		}
	}
	now := time.Now()
	if model.LOG_DB == nil || !model.ChannelAnalyticsLogDBSupported(model.LOG_DB) {
		return ChannelEventFeedPage{}, errors.New("channel event log database unavailable")
	}
	cutoff := now.Add(-model.ChannelEventRetention).UnixMilli()
	expired := cursor != "" && checkpoint.issuedAt <= cutoff
	after := checkpoint.position
	storePage, err := model.ReadChannelAttemptEvents(ctx, model.LOG_DB, filter, after, limit, cutoff, cursor == "" || expired)
	if err != nil {
		return ChannelEventFeedPage{}, err
	}
	stream, err := uuid.Parse(storePage.StreamID)
	if err != nil || stream == uuid.Nil {
		return ChannelEventFeedPage{}, errors.New("channel event log identity unavailable")
	}
	anchor := sha256.Sum256([]byte(storePage.AnchorID))
	verifyAnchor := after > 0 && after >= storePage.Trimmed
	page := ChannelEventFeedPage{
		Version: 2, Events: make([]ChannelEventRecord, 0, len(storePage.Events)),
		Coverage: ChannelEventCoverage{State: "unsealed", CaptureUnverified: true, HistoryTruncated: storePage.Trimmed > 0},
	}
	switch {
	case cursor != "" && (checkpoint.stream != stream || after > storePage.Head ||
		(verifyAnchor && checkpoint.anchor != [16]byte(anchor[:16]))):
		page.Coverage.State = "stream_changed"
		page.RecoveryCursor = codec.encode(storePage.Trimmed, now.UnixMilli(), stream, storePage.TrimAnchorID)
	case expired || (cursor != "" && after < storePage.Trimmed):
		page.Coverage.State = "expired"
		page.RecoveryCursor = codec.encode(storePage.Trimmed, now.UnixMilli(), stream, storePage.TrimAnchorID)
	default:
		page.HasMore = storePage.HasMore
		if page.HasMore {
			page.Coverage.State = "behind"
		}
		if storePage.Committed > 0 {
			watermark := codec.watermark(storePage.Committed, now.UnixMilli(), stream)
			page.Coverage.CommittedThrough = &watermark
		}
		groupIDs := make([]int, 0, len(storePage.Events))
		for _, event := range storePage.Events {
			if event.GroupID > 0 && event.GapReason == "" {
				groupIDs = append(groupIDs, event.GroupID)
			}
		}
		groups, err := model.GetGroupsByIDsWithContext(ctx, canonicalChannelEventValues(groupIDs))
		if err != nil {
			return ChannelEventFeedPage{}, err
		}
		anchorID := storePage.AnchorID
		if after < storePage.Trimmed {
			anchorID = storePage.TrimAnchorID
		}
		for _, event := range storePage.Events {
			record := ChannelEventRecord{ChannelAttemptEvent: event}
			switch {
			case event.GapReason != "":
				page.Coverage.State = "gap"
			case !event.UpstreamStarted:
				record.Attribution = "not_sent"
			case event.ChannelID == 0 || event.GroupID == 0:
				record.Attribution = "unknown"
			default:
				record.Attribution = "channel"
			}
			if group := groups[event.GroupID]; group != nil && event.GapReason == "" {
				record.GroupName = group.Name
			}
			page.Events = append(page.Events, record)
			after = event.PositionID
			anchorID = event.EventID
		}
		page.NextCursor = codec.encode(max(after, storePage.Trimmed), now.UnixMilli(), stream, anchorID)
	}
	// 跨日志库查询期间可能发生撤权或缩权，在交付前重新核验同一代授权。
	current, err := authenticateChannelEventFeed(ctx, token)
	if err != nil {
		return ChannelEventFeedPage{}, err
	}
	if current.Generation != grant.Generation {
		return ChannelEventFeedPage{}, ErrChannelEventGrantChanged
	}
	return page, nil
}
