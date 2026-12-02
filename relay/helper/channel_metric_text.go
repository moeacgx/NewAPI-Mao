package helper

import (
	"strings"
	"time"

	"github.com/tidwall/gjson"
)

type channelMetricTextObservation struct {
	firstText, completedAt          time.Time
	seen, finished                  uint64
	failed, media, unknown, limited bool
}

func (observation *channelMetricTextObservation) observe(data string) {
	if len(data) > 64*1024 {
		observation.unknown = true
		return
	}
	frame := gjson.Parse(data)
	frameType := frame.Get("type").Str
	if strings.HasPrefix(frameType, "response.image_generation_call.") || frame.Get("item.type").Str == "image_generation_call" {
		observation.media = true
	}
	text := false
	switch frameType {
	case "response.output_text.delta":
		text = frame.Get("delta").Str != ""
	case "response.completed", "message_stop":
		observation.completedAt = time.Now()
	case "response.done":
		status := frame.Get("response.status").Str
		if status == "completed" {
			observation.completedAt = time.Now()
		} else if status == "failed" || status == "cancelled" || status == "canceled" {
			observation.failed = true
		} else if status == "incomplete" {
			observation.limited = frame.Get("response.incomplete_details.reason").Str == "max_output_tokens"
			observation.failed = observation.failed || !observation.limited
		}
	case "response.incomplete":
		observation.limited = frame.Get("response.incomplete_details.reason").Str == "max_output_tokens"
		observation.failed = observation.failed || !observation.limited
	case "response.failed", "response.cancelled", "response.canceled", "error":
		observation.failed = true
	case "content_block_delta":
		text = frame.Get("delta.type").Str == "text_delta" && frame.Get("delta.text").Str != ""
	case "content_block_start":
		text = frame.Get("content_block.type").Str == "text" && frame.Get("content_block.text").Str != ""
	default:
		observation.failed = observation.failed || frame.Get("error").IsObject()
		frame.Get("choices").ForEach(func(_, choice gjson.Result) bool {
			text = text || choice.Get("delta.content").Str != "" || choice.Get("text").Str != ""
			observation.media = observation.media || choice.Get("delta.audio").Exists() || choice.Get("delta.images.0").Exists()
			observation.observeCandidate(choice.Get("index").Int(), choice.Get("finish_reason").Str != "")
			return true
		})
		frame.Get("candidates").ForEach(func(_, candidate gjson.Result) bool {
			candidate.Get("content.parts").ForEach(func(_, part gjson.Result) bool {
				text = text || (!part.Get("thought").Bool() && part.Get("text").Str != "")
				observation.media = observation.media || part.Get("inlineData").Exists() || part.Get("fileData").Exists()
				return true
			})
			reason := candidate.Get("finishReason").Str
			observation.observeCandidate(candidate.Get("index").Int(), reason != "" && reason != "FINISH_REASON_UNSPECIFIED")
			return true
		})
	}
	if text && observation.firstText.IsZero() {
		observation.firstText = time.Now()
	}
}

func (observation *channelMetricTextObservation) observeCandidate(index int64, finished bool) {
	if index < 0 || index >= 64 {
		observation.unknown = true
		return
	}
	bit := uint64(1) << index
	observation.seen |= bit
	if finished {
		observation.finished |= bit
	}
}
