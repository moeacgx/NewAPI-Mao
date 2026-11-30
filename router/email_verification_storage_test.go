package router

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func useUnavailableEmailVerificationRedis(t *testing.T) {
	t.Helper()
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	oldEnabled, oldClient, oldSecret := common.RedisEnabled, common.RDB, common.CryptoSecret
	common.RedisEnabled, common.RDB, common.CryptoSecret = true, client, "router-email-verification-test-secret"
	server.Close()
	t.Cleanup(func() {
		common.RedisEnabled, common.RDB, common.CryptoSecret = oldEnabled, oldClient, oldSecret
		require.NoError(t, client.Close())
	})
}

func TestEmailVerificationRedisWriteFailureStopsBeforeMail(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupFeatureRouterAuthTest(t)
	useUnavailableEmailVerificationRedis(t)
	oldTurnstile, oldGlobal, oldCritical := common.TurnstileCheckEnabled, common.GlobalApiRateLimitEnable, common.CriticalRateLimitEnable
	oldSMTPServer, oldSMTPAccount := common.SMTPServer, common.SMTPAccount
	common.TurnstileCheckEnabled, common.GlobalApiRateLimitEnable, common.CriticalRateLimitEnable = false, false, false
	common.SMTPServer, common.SMTPAccount = "", ""
	t.Cleanup(func() {
		common.TurnstileCheckEnabled, common.GlobalApiRateLimitEnable, common.CriticalRateLimitEnable = oldTurnstile, oldGlobal, oldCritical
		common.SMTPServer, common.SMTPAccount = oldSMTPServer, oldSMTPAccount
	})

	engine := gin.New()
	SetApiRouter(engine)
	request := httptest.NewRequest(http.MethodGet, "/api/verification?email=mail-failure@example.com", nil)
	response := httptest.NewRecorder()
	engine.ServeHTTP(response, request)

	assert.Equal(t, http.StatusOK, response.Code)
	assert.Contains(t, response.Body.String(), `"success":false`)
	assert.NotContains(t, response.Body.String(), "SMTP")
	assert.NotContains(t, response.Body.String(), "mail-failure@example.com")
	var userCount int64
	require.NoError(t, db.Model(&model.User{}).Count(&userCount).Error)
	assert.Zero(t, userCount)
}

func TestRegisterRejectsRedisReadFailureWithoutCreatingUser(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupFeatureRouterAuthTest(t)
	useUnavailableEmailVerificationRedis(t)
	oldRegister, oldPassword, oldEmail, oldTurnstile, oldGlobal, oldCritical := common.RegisterEnabled, common.PasswordRegisterEnabled, common.EmailVerificationEnabled, common.TurnstileCheckEnabled, common.GlobalApiRateLimitEnable, common.CriticalRateLimitEnable
	common.RegisterEnabled, common.PasswordRegisterEnabled, common.EmailVerificationEnabled = true, true, true
	common.TurnstileCheckEnabled, common.GlobalApiRateLimitEnable, common.CriticalRateLimitEnable = false, false, false
	t.Cleanup(func() {
		common.RegisterEnabled, common.PasswordRegisterEnabled, common.EmailVerificationEnabled = oldRegister, oldPassword, oldEmail
		common.TurnstileCheckEnabled, common.GlobalApiRateLimitEnable, common.CriticalRateLimitEnable = oldTurnstile, oldGlobal, oldCritical
	})

	engine := gin.New()
	SetApiRouter(engine)
	request := httptest.NewRequest(http.MethodPost, "/api/user/register", strings.NewReader(`{"username":"email-store-failure","password":"Password123","email":"register-failure@example.com","verification_code":"123456"}`))
	request.Header.Set("Content-Type", gin.MIMEJSON)
	response := httptest.NewRecorder()
	engine.ServeHTTP(response, request)

	assert.Contains(t, response.Body.String(), `"success":false`)
	assert.NotContains(t, response.Body.String(), "register-failure@example.com")
	var count int64
	require.NoError(t, db.Model(&model.User{}).Where("username = ?", "email-store-failure").Count(&count).Error)
	assert.Zero(t, count)
}

func TestEmailBindRejectsRedisReadFailureWithoutConsumingLocalCode(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupFeatureRouterAuthTest(t)
	require.NoError(t, db.AutoMigrate(&model.AffiliateRecord{}))
	user, token := issueFeatureRouterSession(t, common.RoleCommonUser, "email-bind-store-failure")
	useUnavailableEmailVerificationRedis(t)
	oldGlobal, oldCritical := common.GlobalApiRateLimitEnable, common.CriticalRateLimitEnable
	common.GlobalApiRateLimitEnable, common.CriticalRateLimitEnable = false, false
	t.Cleanup(func() { common.GlobalApiRateLimitEnable, common.CriticalRateLimitEnable = oldGlobal, oldCritical })
	const email, code = "bind-store-failure@example.com", "112233"
	common.RegisterVerificationCodeWithKey(email, code, common.EmailVerificationPurpose)
	t.Cleanup(func() { common.DeleteKey(email, common.EmailVerificationPurpose) })

	engine := gin.New()
	SetApiRouter(engine)
	response := requestEmailBinding(engine, token, `{"email":"bind-store-failure@example.com","code":"112233"}`)

	assert.Contains(t, response.Body.String(), `"success":false`)
	assert.NotContains(t, response.Body.String(), email)
	assert.True(t, common.VerifyCodeWithKey(email, code, common.EmailVerificationPurpose), "Redis failure must not fall back to the legacy local code")
	var stored model.User
	require.NoError(t, db.First(&stored, user.Id).Error)
	assert.Empty(t, stored.Email)
}
