package common

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/go-redis/redis/v8"
	"github.com/google/uuid"
)

type verificationValue struct {
	code string
	time time.Time
}

const (
	EmailVerificationPurpose   = "v"
	PasswordResetPurpose       = "r"
	emailVerificationKeyPrefix = "new-api:email-verification:v1:"
)

var ErrEmailVerificationStoreUnavailable = errors.New("email verification storage unavailable")

var consumeEmailVerificationCodeScript = redis.NewScript(`
local value = redis.call("GET", KEYS[1])
if value == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`)

var verificationMutex sync.Mutex
var verificationMap map[string]verificationValue
var verificationMapMaxSize = 10
var VerificationValidMinutes = 10

func GenerateVerificationCode(length int) string {
	code := uuid.New().String()
	code = strings.Replace(code, "-", "", -1)
	if length == 0 {
		return code
	}
	return code[:length]
}

func RegisterVerificationCodeWithKey(key string, code string, purpose string) {
	verificationMutex.Lock()
	defer verificationMutex.Unlock()
	verificationMap[purpose+key] = verificationValue{
		code: code,
		time: time.Now(),
	}
	if len(verificationMap) > verificationMapMaxSize {
		removeExpiredPairs()
	}
}

func VerifyCodeWithKey(key string, code string, purpose string) bool {
	verificationMutex.Lock()
	defer verificationMutex.Unlock()
	value, okay := verificationMap[purpose+key]
	now := time.Now()
	if !okay || int(now.Sub(value.time).Seconds()) >= VerificationValidMinutes*60 {
		return false
	}
	return code == value.code
}

func RegisterEmailVerificationCode(email string, code string) error {
	email = normalizeEmailVerificationAddress(email)
	if !RedisEnabled {
		RegisterVerificationCodeWithKey(email, code, EmailVerificationPurpose)
		return nil
	}
	if RDB == nil || CryptoSecret == "" {
		return ErrEmailVerificationStoreUnavailable
	}
	ttl := time.Duration(VerificationValidMinutes) * time.Minute
	if ttl <= 0 {
		return ErrEmailVerificationStoreUnavailable
	}
	key, value := emailVerificationRedisRecord(email, code)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := RDB.Set(ctx, key, value, ttl).Err(); err != nil {
		return ErrEmailVerificationStoreUnavailable
	}
	return nil
}

func VerifyEmailVerificationCode(email string, code string) (bool, error) {
	email = normalizeEmailVerificationAddress(email)
	if !RedisEnabled {
		return VerifyCodeWithKey(email, code, EmailVerificationPurpose), nil
	}
	if RDB == nil || CryptoSecret == "" {
		return false, ErrEmailVerificationStoreUnavailable
	}
	key, expected := emailVerificationRedisRecord(email, code)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	value, err := RDB.Get(ctx, key).Result()
	if errors.Is(err, redis.Nil) {
		return false, nil
	}
	if err != nil {
		return false, ErrEmailVerificationStoreUnavailable
	}
	return hmac.Equal([]byte(value), []byte(expected)), nil
}

func ConsumeEmailVerificationCode(email string, code string) (bool, error) {
	email = normalizeEmailVerificationAddress(email)
	if !RedisEnabled {
		return ConsumeVerificationCode(email, code, EmailVerificationPurpose), nil
	}
	return consumeEmailVerificationCodeFromRedis(RDB, email, code)
}

func consumeEmailVerificationCodeFromRedis(client *redis.Client, email string, code string) (bool, error) {
	if client == nil || CryptoSecret == "" {
		return false, ErrEmailVerificationStoreUnavailable
	}
	options := *client.Options()
	options.MaxRetries = -1
	options.PoolSize = 1
	options.MinIdleConns = 0
	options.IdleCheckFrequency = -1
	if options.ReadTimeout == 0 {
		options.ReadTimeout = -1
	}
	if options.WriteTimeout == 0 {
		options.WriteTimeout = -1
	}
	consumeClient := redis.NewClient(&options)
	defer consumeClient.Close()
	key, expected := emailVerificationRedisRecord(email, code)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	consumed, err := consumeEmailVerificationCodeScript.Run(ctx, consumeClient, []string{key}, expected).Int64()
	if err != nil {
		return false, ErrEmailVerificationStoreUnavailable
	}
	if consumed != 0 && consumed != 1 {
		return false, ErrEmailVerificationStoreUnavailable
	}
	return consumed == 1, nil
}

func normalizeEmailVerificationAddress(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func emailVerificationRedisRecord(email string, code string) (string, string) {
	keyMAC := hmac.New(sha256.New, []byte(CryptoSecret))
	_, _ = keyMAC.Write([]byte("email-verification-key:v1\x00" + email))
	valueMAC := hmac.New(sha256.New, []byte(CryptoSecret))
	_, _ = valueMAC.Write([]byte("email-verification-value:v1\x00" + email + "\x00" + code))
	key := emailVerificationKeyPrefix + hex.EncodeToString(keyMAC.Sum(nil))
	return key, hex.EncodeToString(valueMAC.Sum(nil))
}

// ConsumeVerificationCode 校验并原子消费验证码，防止绑定操作重复使用同一凭证。
func ConsumeVerificationCode(key string, code string, purpose string) bool {
	verificationMutex.Lock()
	defer verificationMutex.Unlock()
	value, okay := verificationMap[purpose+key]
	if !okay || time.Since(value.time) >= time.Duration(VerificationValidMinutes)*time.Minute || code != value.code {
		return false
	}
	delete(verificationMap, purpose+key)
	return true
}

func DeleteKey(key string, purpose string) {
	verificationMutex.Lock()
	defer verificationMutex.Unlock()
	delete(verificationMap, purpose+key)
}

// no lock inside, so the caller must lock the verificationMap before calling!
func removeExpiredPairs() {
	now := time.Now()
	for key := range verificationMap {
		if int(now.Sub(verificationMap[key].time).Seconds()) >= VerificationValidMinutes*60 {
			delete(verificationMap, key)
		}
	}
}

func init() {
	verificationMutex.Lock()
	defer verificationMutex.Unlock()
	verificationMap = make(map[string]verificationValue)
}
