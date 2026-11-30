package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

// TestLimitLogTimeRange verifies time range limiting logic
func TestLimitLogTimeRange(t *testing.T) {
	// Save and restore original setting
	original := operation_setting.GetLogSetting()
	defer func() {
		*operation_setting.GetLogSetting() = *original
	}()

	// Set test max range to 30 days
	operation_setting.GetLogSetting().MaxRangeDays = 30
	maxRange := int64(30 * 24 * 60 * 60)

	now := common.GetTimestamp()

	tests := []struct {
		name          string
		start         int64
		end           int64
		expectError   bool
		expectStart   int64
	}{
		{
			name:        "within range",
			start:       now - 10*24*60*60,
			end:         now,
			expectError: false,
			expectStart: now - 10*24*60*60,
		},
		{
			name:        "exceeds range",
			start:       now - 60*24*60*60,
			end:         now,
			expectError: true,
		},
		{
			name:        "no start defaults to max range",
			start:       0,
			end:         now,
			expectError: false,
			expectStart: now - maxRange,
		},
		{
			name:        "no end uses current time",
			start:       now - 10*24*60*60,
			end:         0,
			expectError: false,
			expectStart: now - 10*24*60*60,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			start, err := limitLogTimeRange(tt.start, tt.end)
			if tt.expectError {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
				// Allow some tolerance for timing
				assert.InDelta(t, tt.expectStart, start, 2.0)
			}
		})
	}
}

// TestLogFilterFromQuery verifies query parameter parsing
func TestLogFilterFromQuery(t *testing.T) {
	gin.SetMode(gin.TestMode)

	tests := []struct {
		name        string
		query       map[string]string
		all         bool
		check       func(*testing.T, model.LogFilter)
	}{
		{
			name:  "basic filter",
			query: map[string]string{"model_name": "gpt-4", "type": "1"},
			all:   false,
			check: func(t *testing.T, f model.LogFilter) {
				assert.Equal(t, "gpt-4", f.ModelName)
				assert.Equal(t, 1, f.Type)
			},
		},
		{
			name:  "admin filter with username",
			query: map[string]string{"username": "alice", "type": "2"},
			all:   true,
			check: func(t *testing.T, f model.LogFilter) {
				assert.Equal(t, "alice", f.Username)
				assert.Equal(t, 2, f.Type)
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Build query string
			queryStr := ""
			for k, v := range tt.query {
				if queryStr != "" {
					queryStr += "&"
				}
				queryStr += fmt.Sprintf("%s=%s", k, v)
			}

			req := httptest.NewRequest(http.MethodGet, "/api/log?"+queryStr, nil)
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = req

			filter := logFilterFromQuery(ctx, tt.all)
			tt.check(t, filter)
		})
	}
}

// TestValidateLogMaxRangeDays verifies the validation function
func TestValidateLogMaxRangeDays(t *testing.T) {
	tests := []struct {
		name        string
		value       string
		expectError bool
	}{
		{
			name:        "valid positive number",
			value:       "30",
			expectError: false,
		},
		{
			name:        "valid large number",
			value:       "365",
			expectError: false,
		},
		{
			name:        "invalid zero",
			value:       "0",
			expectError: true,
		},
		{
			name:        "invalid negative",
			value:       "-10",
			expectError: true,
		},
		{
			name:        "invalid non-number",
			value:       "abc",
			expectError: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := operation_setting.ValidateLogMaxRangeDays(tt.value)
			if tt.expectError {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
			}
		})
	}
}

// TestMaxRangeSeconds verifies the conversion function
func TestMaxRangeSeconds(t *testing.T) {
	setting := &operation_setting.LogSetting{MaxRangeDays: 30}
	expected := int64(30 * 24 * 60 * 60)
	assert.Equal(t, expected, setting.MaxRangeSeconds())

	// Test minimum of 1 day
	setting.MaxRangeDays = 0
	assert.Equal(t, int64(24*60*60), setting.MaxRangeSeconds())
}

// Benchmark log filter parsing
func BenchmarkLogFilterFromQuery(b *testing.B) {
	gin.SetMode(gin.TestMode)
	query := "model_name=gpt-4&type=1&start_timestamp=1000000&end_timestamp=2000000"
	req := httptest.NewRequest(http.MethodGet, "/api/log?"+query, nil)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = req

	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_ = logFilterFromQuery(ctx, false)
	}
}

// Benchmark time range validation
func BenchmarkLimitLogTimeRange(b *testing.B) {
	operation_setting.GetLogSetting().MaxRangeDays = 365
	now := common.GetTimestamp()
	start := now - 30*24*60*60
	end := now

	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		_, _ = limitLogTimeRange(start, end)
	}
}
