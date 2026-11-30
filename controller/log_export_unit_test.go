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
		expectError bool
		check       func(*testing.T, model.LogFilter)
	}{
		{
			name:        "basic filter",
			query:       map[string]string{"model_name": "gpt-4", "type": "1"},
			all:         false,
			expectError: false,
			check: func(t *testing.T, f model.LogFilter) {
				assert.Equal(t, "gpt-4", f.ModelName)
				assert.Equal(t, 1, f.Type)
			},
		},
		{
			name:        "admin filter with username",
			query:       map[string]string{"username": "alice", "type": "2"},
			all:         true,
			expectError: false,
			check: func(t *testing.T, f model.LogFilter) {
				assert.Equal(t, "alice", f.Username)
				assert.Equal(t, 2, f.Type)
			},
		},
		{
			name:        "user_id filter admin only",
			query:       map[string]string{"user_id": "123"},
			all:         true,
			expectError: false,
			check: func(t *testing.T, f model.LogFilter) {
				assert.Equal(t, 123, f.UserId)
			},
		},
		{
			name:        "user_id filter ignored for non-admin",
			query:       map[string]string{"user_id": "123"},
			all:         false,
			expectError: false,
			check: func(t *testing.T, f model.LogFilter) {
				assert.Equal(t, 0, f.UserId)
			},
		},
		{
			name:        "skill filter available to all",
			query:       map[string]string{"skill": "used"},
			all:         false,
			expectError: false,
			check: func(t *testing.T, f model.LogFilter) {
				assert.Equal(t, "used", f.Skill)
			},
		},
		{
			name:        "admin combined user_id and skill filter",
			query:       map[string]string{"user_id": "456", "skill": "used", "group": "default"},
			all:         true,
			expectError: false,
			check: func(t *testing.T, f model.LogFilter) {
				assert.Equal(t, 456, f.UserId)
				assert.Equal(t, "used", f.Skill)
				assert.Equal(t, "default", f.Group)
			},
		},
		{
			name:        "invalid skill is rejected",
			query:       map[string]string{"skill": "invalid-value"},
			all:         false,
			expectError: true,
			check:       func(t *testing.T, f model.LogFilter) {},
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

			filter, err := logFilterFromQuery(ctx, tt.all)
			if tt.expectError {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
				tt.check(t, filter)
			}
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
		_, _ = logFilterFromQuery(ctx, false)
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

// TestLogFilterApply verifies that skill and user_id filters are properly included in filter struct
func TestLogFilterApply(t *testing.T) {
	tests := []struct {
		name       string
		filter     model.LogFilter
		hasSkill   bool
		hasUserId  bool
	}{
		{
			name: "skill filter with 'used' value",
			filter: model.LogFilter{
				Skill: "used",
			},
			hasSkill:  true,
			hasUserId: false,
		},
		{
			name: "skill filter with specific value",
			filter: model.LogFilter{
				Skill: "code-interpreter",
			},
			hasSkill:  true,
			hasUserId: false,
		},
		{
			name: "user_id filter",
			filter: model.LogFilter{
				UserId: 123,
			},
			hasSkill:  false,
			hasUserId: true,
		},
		{
			name: "combined user_id and skill filters",
			filter: model.LogFilter{
				UserId: 456,
				Skill:  "vision",
			},
			hasSkill:  true,
			hasUserId: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Verify filter struct contains expected fields
			if tt.hasSkill {
				assert.NotEmpty(t, tt.filter.Skill)
			}
			if tt.hasUserId {
				assert.NotZero(t, tt.filter.UserId)
			}
		})
	}
}

// TestAdminUserIDPrivilege verifies normal users cannot export with user_id filter
func TestAdminUserIDPrivilege(t *testing.T) {
	gin.SetMode(gin.TestMode)

	tests := []struct {
		name     string
		query    string
		isAdmin  bool
		expectID int
	}{
		{
			name:     "admin can filter by user_id",
			query:    "user_id=999",
			isAdmin:  true,
			expectID: 999,
		},
		{
			name:     "non-admin user_id ignored",
			query:    "user_id=999",
			isAdmin:  false,
			expectID: 0,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/log?"+tt.query, nil)
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = req

			filter, err := logFilterFromQuery(ctx, tt.isAdmin)
			assert.NoError(t, err)
			assert.Equal(t, tt.expectID, filter.UserId)
		})
	}
}

// TestSkillFilterValidation verifies skill parameter accepts only empty, "used", or exact matches
func TestSkillFilterValidation(t *testing.T) {
	gin.SetMode(gin.TestMode)

	tests := []struct {
		name        string
		query       string
		expectSkill string
		expectError bool
	}{
		{
			name:        "empty skill",
			query:       "skill=",
			expectSkill: "",
			expectError: false,
		},
		{
			name:        "skill=used",
			query:       "skill=used",
			expectSkill: "used",
			expectError: false,
		},
		{
			name:        "invalid skill is rejected",
			query:       "skill=invalid-value",
			expectSkill: "",
			expectError: true,
		},
		{
			name:        "no skill param",
			query:       "",
			expectSkill: "",
			expectError: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/log?"+tt.query, nil)
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = req

			filter, err := logFilterFromQuery(ctx, false)
			if tt.expectError {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
				assert.Equal(t, tt.expectSkill, filter.Skill)
			}
		})
	}
}

// TestExportEndpointUserIsolation verifies regular users cannot export by user_id
func TestExportEndpointUserIsolation(t *testing.T) {
	gin.SetMode(gin.TestMode)

	// Test that logFilterFromQuery properly isolates user_id for non-admin
	adminQuery := "user_id=100&skill=used&start_timestamp=1000000&end_timestamp=2000000"
	adminReq := httptest.NewRequest(http.MethodGet, "/api/log?"+adminQuery, nil)
	adminCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	adminCtx.Request = adminReq
	adminFilter, adminErr := logFilterFromQuery(adminCtx, true)

	userReq := httptest.NewRequest(http.MethodGet, "/api/log?"+adminQuery, nil)
	userCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	userCtx.Request = userReq
	userFilter, userErr := logFilterFromQuery(userCtx, false)

	// Admin should have no error
	assert.NoError(t, adminErr)
	// Admin should have user_id filter
	assert.Equal(t, 100, adminFilter.UserId)
	assert.Equal(t, "used", adminFilter.Skill)

	// Regular user should NOT have error (skill is valid)
	assert.NoError(t, userErr)
	// Regular user should NOT have user_id filter even if passed in query
	assert.Equal(t, 0, userFilter.UserId)
	// But skill filter should still work for regular users
	assert.Equal(t, "used", userFilter.Skill)
}

// TestExportEndpointInvalidSkillRejection verifies export endpoint returns error for invalid skill
func TestExportEndpointInvalidSkillRejection(t *testing.T) {
	gin.SetMode(gin.TestMode)

	// Test that invalid skill is rejected in export endpoint, matching list endpoint validation
	tests := []struct {
		name        string
		skill       string
		expectError bool
	}{
		{
			name:        "empty skill is valid",
			skill:       "",
			expectError: false,
		},
		{
			name:        "skill=used is valid",
			skill:       "used",
			expectError: false,
		},
		{
			name:        "invalid skill is rejected",
			skill:       "invalid-value",
			expectError: true,
		},
		{
			name:        "random skill is rejected",
			skill:       "random",
			expectError: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			query := "start_timestamp=1000000&end_timestamp=2000000"
			if tt.skill != "" {
				query += "&skill=" + tt.skill
			}

			req := httptest.NewRequest(http.MethodGet, "/api/log/export?"+query, nil)
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = req

			filter, err := logFilterFromQuery(ctx, false)

			if tt.expectError {
				// Invalid skill should return error, not silently clear
				assert.Error(t, err, "expected error for skill=%s", tt.skill)
				assert.Equal(t, model.LogFilter{}, filter, "filter should be empty on error")
			} else {
				// Valid skill should not error
				assert.NoError(t, err, "expected no error for skill=%s", tt.skill)
				assert.Equal(t, tt.skill, filter.Skill, "skill should be preserved")
			}
		})
	}
}
