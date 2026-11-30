package controller

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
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
		name        string
		start       int64
		end         int64
		expectError bool
		expectStart int64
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

func TestLogExportHTTP(t *testing.T) {
	oldLogDBType := common.LogDatabaseType()
	t.Cleanup(func() {
		common.SetLogDatabaseType(oldLogDBType)
		model.InitDBColumns()
	})
	db := setupAuthCompatibilityDB(t)
	common.SetLogDatabaseType(common.DatabaseTypeSQLite)
	model.InitDBColumns()
	logSetting := operation_setting.GetLogSetting()
	originalSetting := *logSetting
	logSetting.UserExportEnabled = true
	logSetting.MaxRangeDays = 7
	t.Cleanup(func() { *logSetting = originalSetting })

	member := model.User{Username: "export-member", AffCode: "exm1", Status: common.UserStatusEnabled, Role: common.RoleCommonUser, AuthVersion: 1}
	admin := model.User{Username: "export-admin", AffCode: "exa1", Status: common.UserStatusEnabled, Role: common.RoleAdminUser, AuthVersion: 1}
	require.NoError(t, db.Create(&member).Error)
	require.NoError(t, db.Create(&admin).Error)
	memberSession, err := service.CreateLoginSession(member.Id, "password", "127.0.0.1", "test")
	require.NoError(t, err)
	adminSession, err := service.CreateLoginSession(admin.Id, "password", "127.0.0.1", "test")
	require.NoError(t, err)

	createdAt := common.GetTimestamp() - 60
	const legacySkill = `{"prompt_templates":[{"id":8}]}`
	const generatedSkill = `{"gateway_skills":{"stage":"generation","files":[{"template_id":9,"skill_id":"demo"}]}}`
	const discoveryOnly = `{"gateway_skills":{"stage":"discovery"},"prompt_templates":[{"id":8}]}`
	logs := []model.Log{
		{UserId: member.Id, Group: "target", Other: legacySkill, RequestId: "member-template"},
		{UserId: member.Id, Group: "target", Other: generatedSkill, RequestId: "member-generation"},
		{UserId: member.Id, Group: "target", Other: discoveryOnly, RequestId: "member-discovery"},
		{UserId: member.Id, Group: "target", Other: `{}`, RequestId: "member-no-skill"},
		{UserId: member.Id, Group: "other", Other: legacySkill, RequestId: "member-other-group"},
		{UserId: admin.Id, Group: "target", Other: legacySkill, RequestId: "admin-template"},
	}
	for index := range logs {
		logs[index].Type = model.LogTypeConsume
		logs[index].CreatedAt = createdAt + int64(index)
	}
	require.NoError(t, db.Create(&logs).Error)

	router := gin.New()
	router.GET("/api/log/export", middleware.AdminAuth(), ExportAllLogs)
	router.GET("/api/log/self/export", middleware.UserAuth(), ExportUserLogs)

	for _, test := range []struct {
		name      string
		path      string
		token     string
		wantUser  int
		wantIDs   []string
		wantError string
	}{
		{
			name: "reject-invalid-skill-self", path: "/api/log/self/export?skill=invalid",
			token: memberSession.AccessToken, wantError: "invalid skill filter",
		},
		{
			name: "reject-invalid-skill-admin", path: "/api/log/export?skill=invalid",
			token: adminSession.AccessToken, wantError: "invalid skill filter",
		},
		{
			name: "self-ignores-foreign-user-id", path: fmt.Sprintf("/api/log/self/export?user_id=%d", admin.Id),
			token: memberSession.AccessToken, wantUser: member.Id,
			wantIDs: []string{"member-other-group", "member-no-skill", "member-discovery", "member-generation", "member-template"},
		},
		{
			name: "self-can-filter-skill", path: fmt.Sprintf("/api/log/self/export?user_id=%d&skill=used", admin.Id),
			token: memberSession.AccessToken, wantUser: member.Id,
			wantIDs: []string{"member-other-group", "member-generation", "member-template"},
		},
		{
			name: "admin-intersects-user-skill-group", path: fmt.Sprintf("/api/log/export?user_id=%d&skill=used&group=target", member.Id),
			token: adminSession.AccessToken, wantUser: member.Id,
			wantIDs: []string{"member-generation", "member-template"},
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, test.path, nil)
			request.Header.Set("Authorization", "Bearer "+test.token)
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			require.Equal(t, http.StatusOK, response.Code, response.Body.String())

			lines := bytes.Split(bytes.TrimSpace(response.Body.Bytes()), []byte("\n"))
			var result struct {
				Success *bool  `json:"success"`
				Message string `json:"message"`
				Data    struct {
					Count *int `json:"count"`
				} `json:"data"`
			}
			require.NoError(t, common.Unmarshal(lines[len(lines)-1], &result))
			require.NotNil(t, result.Success, response.Body.String())
			if test.wantError != "" {
				assert.False(t, *result.Success)
				assert.Equal(t, test.wantError, result.Message)
				assert.Len(t, lines, 1, "非法条件不应输出任何日志行")
				assert.Contains(t, response.Header().Get("Content-Type"), "application/json")
				return
			}

			require.True(t, *result.Success, result.Message)
			require.NotNil(t, result.Data.Count)
			assert.Equal(t, len(test.wantIDs), *result.Data.Count)
			assert.Contains(t, response.Header().Get("Content-Type"), "application/x-ndjson")
			requestIDs := make([]string, 0, len(lines)-1)
			for _, line := range lines[:len(lines)-1] {
				var log model.Log
				require.NoError(t, common.Unmarshal(line, &log))
				assert.Equal(t, test.wantUser, log.UserId)
				requestIDs = append(requestIDs, log.RequestId)
			}
			assert.Equal(t, test.wantIDs, requestIDs)
		})
	}
}
