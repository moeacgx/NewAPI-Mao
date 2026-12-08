package service

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/http"
	"regexp"
	"strings"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	channelmetrics "github.com/QuantumNous/new-api/pkg/channel_metrics"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

var (
	channelEventInstancePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,62}$`)
	channelEventModelPattern    = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9.:_/@-]{0,189}$`)
	channelEventThinkingModel   = regexp.MustCompile(`^gemini-2\.5-(flash|flash-lite|pro)-thinking-(0|-1|[1-9][0-9]{0,5})$`)
)

type channelEventWriter struct {
	instance        string
	db              *gorm.DB
	events          chan model.ChannelAttemptEvent
	gaps            chan model.ChannelAttemptEvent
	done            chan struct{}
	reportlessDrops atomic.Uint64
}

func newChannelEventWriter(instance string, db *gorm.DB) *channelEventWriter {
	return &channelEventWriter{
		instance: instance, db: db.Session(&gorm.Session{Logger: logger.Default.LogMode(logger.Silent)}),
		events: make(chan model.ChannelAttemptEvent, 2048),
		gaps:   make(chan model.ChannelAttemptEvent, 256), done: make(chan struct{}),
	}
}

func currentChannelEventWriter() *channelEventWriter {
	channelMetricsRuntimeMu.RLock()
	defer channelMetricsRuntimeMu.RUnlock()
	if channelMetricsCurrent == nil {
		return nil
	}
	return channelMetricsCurrent.eventWriter
}

func newChannelEventID() string {
	value := uuid.New()
	return hex.EncodeToString(value[:])
}

func (writer *channelEventWriter) record(c *gin.Context, sample channelmetrics.Sample,
	traceID string, failure channelMetricFailureDraft, attempt *channelMetricAttemptState, localTaskFailure bool,
) {
	calls, streamErr := attempt.calls, attempt.upstreamStreamErr
	businessFailed := sample.UpstreamStarted && attempt.taskBusinessFailed
	result := "failure"
	switch {
	case !sample.UpstreamStarted:
		result = "not_sent"
	case businessFailed:
	case sample.Outcome == channelmetrics.OutcomeClientCancelled || errors.Is(streamErr, context.Canceled):
		result = "cancelled"
	case sample.Outcome == channelmetrics.OutcomeSuccess && streamErr == nil && !localTaskFailure:
		result = "success"
	}
	event := model.ChannelAttemptEvent{
		EventID: newChannelEventID(), TraceID: traceID, OccurredAtMS: sample.OccurredAt.UnixMilli(),
		ChannelEventScope: model.ChannelEventScope{
			InstanceID: writer.instance, ChannelID: max(0, sample.ChannelID),
			Source: string(sample.TrafficSource), Result: result,
		},
		Outcome: string(sample.Outcome), FailureOwner: string(sample.FailureOwner), ErrorStage: string(sample.ErrorStage),
		FailureType: failure.issueType, UpstreamStarted: sample.UpstreamStarted, RetryPlanned: sample.RetryPlanned,
	}
	if result == "cancelled" {
		event.Outcome, event.FailureOwner, event.FailureType = string(channelmetrics.OutcomeClientCancelled), string(channelmetrics.FailureOwnerClient), "client_cancelled"
		if errors.Is(streamErr, context.Canceled) {
			event.ErrorStage = string(channelmetrics.ErrorStageStream)
		}
	}
	selected, ok := common.GetContextKeyType[*model.Channel](c, constant.ContextKeySelectedChannel)
	if ok && selected != nil && selected.Id == event.ChannelID {
		if sample.TrafficSource != channelmetrics.TrafficSourceProbe &&
			common.GetContextKeyString(c, constant.ContextKeySelectedChannelGroup) == sample.Group {
			event.GroupID = common.GetContextKeyInt(c, constant.ContextKeySelectedChannelGroupID)
		}
		if channelEventModelPattern.MatchString(sample.RequestedModel) {
			normalized := sample.RequestedModel
			if channelEventThinkingModel.MatchString(normalized) {
				normalized = ratio_setting.FormatMatchingModelName(normalized)
			}
			for configured := range strings.SplitSeq(selected.Models, ",") {
				configured = strings.TrimSpace(configured)
				if configured == sample.RequestedModel || configured == normalized {
					event.RequestedModel = sample.RequestedModel
					break
				}
			}
		}
	}
	if len(calls) != 0 {
		call := calls[len(calls)-1]
		if failure.causalCall != nil {
			call = *failure.causalCall
		}
		routedModel := call.routedModel
		if routedModel == "" && failure.causalCall == nil {
			for index := len(calls) - 2; index >= 0; index-- {
				if calls[index].routedModel != "" {
					routedModel = calls[index].routedModel
					break
				}
			}
		}
		if event.RequestedModel != "" && channelEventModelPattern.MatchString(routedModel) {
			event.UpstreamModel = routedModel
		}
		if call.status.Present && call.status.Code >= 100 && call.status.Code < 600 {
			event.UpstreamStatus = call.status.Code
		}
		if result == "failure" {
			switch {
			case businessFailed:
				event.Outcome, event.FailureOwner = "task_failure", string(channelmetrics.FailureOwnerChannel)
				event.FailureType, event.ErrorStage = "task_failed", string(channelmetrics.ErrorStageUpstream)
			case localTaskFailure:
				event.Outcome, event.FailureOwner = string(channelmetrics.OutcomeLocalError), string(channelmetrics.FailureOwnerGateway)
				event.FailureType, event.ErrorStage = "gateway_error", string(channelmetrics.ErrorStageSettlement)
			case event.UpstreamStatus == http.StatusTooManyRequests:
				event.Outcome, event.FailureOwner = string(channelmetrics.OutcomeHTTPError), string(channelmetrics.FailureOwnerChannel)
				event.FailureType, event.ErrorStage = "rate_limit", string(channelmetrics.ErrorStageUpstream)
			case event.UpstreamStatus >= http.StatusInternalServerError || event.UpstreamStatus == http.StatusRequestTimeout:
				event.Outcome, event.FailureOwner = string(channelmetrics.OutcomeHTTPError), string(channelmetrics.FailureOwnerChannel)
				event.FailureType, event.ErrorStage = "upstream_error", string(channelmetrics.ErrorStageUpstream)
				if event.UpstreamStatus == http.StatusGatewayTimeout || event.UpstreamStatus == http.StatusRequestTimeout {
					event.FailureType = "timeout"
				}
			case event.UpstreamStatus == 0 && call.transportFail:
				event.Outcome, event.FailureOwner = string(channelmetrics.OutcomeTransportError), string(channelmetrics.FailureOwnerChannel)
				event.FailureType, event.ErrorStage = "transport_error", string(channelmetrics.ErrorStageConnect)
				var timeout net.Error
				if errors.Is(call.transportErr, context.DeadlineExceeded) || errors.As(call.transportErr, &timeout) && timeout.Timeout() {
					event.FailureType = "timeout"
				}
			case streamErr != nil:
				event.Outcome, event.FailureOwner = string(channelmetrics.OutcomeStreamError), string(channelmetrics.FailureOwnerChannel)
				event.FailureType, event.ErrorStage = "stream_interrupted", string(channelmetrics.ErrorStageStream)
				var timeout net.Error
				if errors.Is(streamErr, context.DeadlineExceeded) || errors.As(streamErr, &timeout) && timeout.Timeout() {
					event.FailureType = "timeout"
				}
			}
		}
	}
	if sample.LatencyPresent {
		event.LatencyMS = &sample.LatencyMs
	}
	if sample.TTFTPresent {
		event.TTFTMS = &sample.TTFTMs
	}
	select {
	case writer.events <- event:
	default:
		select {
		case writer.gaps <- model.ChannelAttemptEvent{
			EventID: event.EventID, OccurredAtMS: event.OccurredAtMS,
			ChannelEventScope: event.ChannelEventScope, GapReason: "queue_full",
		}:
		default:
			writer.reportlessDrops.Add(1)
		}
	}
}

func (writer *channelEventWriter) run(ctx context.Context) {
	defer close(writer.done)
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	nextCleanup := time.Now().Add(time.Minute)
	nextDiagnostic := time.Now()
	failedWrites := 0
	batch := make([]model.ChannelAttemptEvent, 0, 128)
	for {
		select {
		case <-ctx.Done():
			finalCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			for writer.flush(finalCtx, &batch) == nil && (len(writer.events) != 0 || len(writer.gaps) != 0) {
			}
			cancel()
			if dropped := len(batch) + len(writer.events) + len(writer.gaps); dropped != 0 {
				common.SysError(fmt.Sprintf("channel event feed shutdown discarded %d records", dropped))
			}
			if dropped := writer.reportlessDrops.Swap(0); dropped != 0 {
				common.SysError(fmt.Sprintf("channel event feed queue overflow without gap record: %d attempts", dropped))
			}
			return
		case now := <-ticker.C:
			err := writer.flush(ctx, &batch)
			if err != nil {
				failedWrites++
			}
			if !now.Before(nextDiagnostic) {
				if failedWrites != 0 {
					common.SysError(fmt.Sprintf("channel event feed persistence failed %d times in interval", failedWrites))
					failedWrites = 0
				}
				if dropped := writer.reportlessDrops.Swap(0); dropped != 0 {
					common.SysError(fmt.Sprintf("channel event feed queue overflow without gap record: %d attempts", dropped))
				}
				nextDiagnostic = now.Add(time.Minute)
			}
			if err != nil {
				continue
			}
			if !now.Before(nextCleanup) {
				cleanupCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
				removed, err := model.TrimChannelAttemptEvents(cleanupCtx, writer.db, now.Add(-model.ChannelEventRetention).UnixMilli())
				cancel()
				nextCleanup = now.Add(time.Minute)
				if err == nil && removed == 500 {
					nextCleanup = now.Add(250 * time.Millisecond)
				}
			}
		}
	}
}

func (writer *channelEventWriter) flush(ctx context.Context, batch *[]model.ChannelAttemptEvent) error {
	if len(*batch) == 0 {
		// 保留独立配额，让已报告丢弃在持续高负载时也有机会刷入。
		for len(*batch) < 32 && len(writer.gaps) > 0 {
			*batch = append(*batch, <-writer.gaps)
		}
		for len(*batch) < cap(*batch) && len(writer.events) > 0 {
			*batch = append(*batch, <-writer.events)
		}
	}
	if len(*batch) == 0 {
		return nil
	}
	writeCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if err := model.AppendChannelAttemptEvents(writeCtx, writer.db, *batch); err != nil {
		return err
	}
	clear(*batch)
	*batch = (*batch)[:0]
	return nil
}
