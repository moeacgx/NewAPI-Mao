package common

import (
	"bufio"
	"context"
	"io"
	"net"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	miniredisserver "github.com/alicebob/miniredis/v2/server"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupEmailVerificationRedisTest(t *testing.T) (*miniredis.Miniredis, *redis.Client) {
	t.Helper()
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	previousEnabled, previousClient, previousSecret := RedisEnabled, RDB, CryptoSecret
	RedisEnabled, RDB, CryptoSecret = true, client, "email-verification-test-secret"
	t.Cleanup(func() {
		RedisEnabled, RDB, CryptoSecret = previousEnabled, previousClient, previousSecret
	})
	t.Cleanup(func() { require.NoError(t, client.Close()) })
	return server, client
}

type emailVerificationDropConsumeReplyConn struct {
	net.Conn
	reader  *bufio.Reader
	dropped *atomic.Bool
}

func (conn *emailVerificationDropConsumeReplyConn) Read(buffer []byte) (int, error) {
	if !conn.dropped.Load() {
		const successReply = ":1\r\n"
		reply, err := conn.reader.Peek(len(successReply))
		if err == nil && string(reply) == successReply && conn.dropped.CompareAndSwap(false, true) {
			_ = conn.Close()
			return 0, io.EOF
		}
	}
	return conn.reader.Read(buffer)
}

func TestConsumeEmailVerificationCodeRedisLostReplyIsStorageFailure(t *testing.T) {
	for _, test := range []struct {
		name         string
		scriptCached bool
	}{
		{name: "cached_script", scriptCached: true},
		{name: "first_use"},
	} {
		t.Run(test.name, func(t *testing.T) {
			server, client := setupEmailVerificationRedisTest(t)
			const email, code = "lost-reply@example.com", "987654"
			require.NoError(t, RegisterEmailVerificationCode(email, code))
			if test.scriptCached {
				require.NoError(t, consumeEmailVerificationCodeScript.Load(context.Background(), client).Err())
			}
			var evalShaCalls, evalCalls atomic.Int32
			server.Server().SetPreHook(func(_ *miniredisserver.Peer, command string, _ ...string) bool {
				switch command {
				case "EVALSHA":
					evalShaCalls.Add(1)
				case "EVAL":
					evalCalls.Add(1)
				}
				return false
			})
			var dropped atomic.Bool
			dialer := net.Dialer{}
			faultClient := redis.NewClient(&redis.Options{
				Addr: server.Addr(),
				Dialer: func(ctx context.Context, network, address string) (net.Conn, error) {
					conn, err := dialer.DialContext(ctx, network, address)
					if err != nil {
						return nil, err
					}
					return &emailVerificationDropConsumeReplyConn{Conn: conn, reader: bufio.NewReader(conn), dropped: &dropped}, nil
				},
			})
			RDB = faultClient
			t.Cleanup(func() { require.NoError(t, faultClient.Close()) })
			require.Positive(t, faultClient.Options().MaxRetries)

			consumed, err := ConsumeEmailVerificationCode(email, code)
			assert.True(t, dropped.Load())
			assert.False(t, consumed)
			assert.ErrorIs(t, err, ErrEmailVerificationStoreUnavailable)
			assert.EqualValues(t, 1, evalShaCalls.Load())
			if test.scriptCached {
				assert.Zero(t, evalCalls.Load())
			} else {
				assert.EqualValues(t, 1, evalCalls.Load())
			}
			assert.Equal(t, client.Options().MaxRetries, faultClient.Options().MaxRetries)
			valid, err := VerifyEmailVerificationCode(email, code)
			require.NoError(t, err)
			assert.False(t, valid)
		})
	}
}

func TestConsumeEmailVerificationCodeRedisFirstUse(t *testing.T) {
	_, client := setupEmailVerificationRedisTest(t)
	ctx := context.Background()
	const email, code = "first-use@example.com", "112233"
	require.NoError(t, RegisterEmailVerificationCode(email, code))
	loaded, err := consumeEmailVerificationCodeScript.Exists(ctx, client).Result()
	require.NoError(t, err)
	require.Equal(t, []bool{false}, loaded)
	consumed, err := ConsumeEmailVerificationCode(email, code)
	require.NoError(t, err)
	assert.True(t, consumed)
	consumed, err = ConsumeEmailVerificationCode(email, code)
	require.NoError(t, err)
	assert.False(t, consumed)
}

func TestEmailVerificationRedisIsSharedAcrossInstancesAndExpiresWithoutRenewal(t *testing.T) {
	server, _ := setupEmailVerificationRedisTest(t)
	clientB := redis.NewClient(&redis.Options{Addr: server.Addr()})
	t.Cleanup(func() { require.NoError(t, clientB.Close()) })
	const email, code = "  User+Alias@Example.COM ", "123456"
	require.NoError(t, RegisterEmailVerificationCode(email, code))
	keys := server.Keys()
	require.Len(t, keys, 1)
	assert.NotContains(t, keys[0], "user+alias@example.com")
	storedValue, err := server.Get(keys[0])
	require.NoError(t, err)
	assert.NotContains(t, storedValue, code)

	RDB = clientB
	valid, err := VerifyEmailVerificationCode("user+alias@example.com", code)
	require.NoError(t, err)
	assert.True(t, valid)
	valid, err = VerifyEmailVerificationCode("USER+ALIAS@example.com", code)
	require.NoError(t, err)
	assert.True(t, valid)
	valid, err = VerifyEmailVerificationCode("user+alias@example.com", "123457")
	require.NoError(t, err)
	assert.False(t, valid)

	server.FastForward(3 * time.Minute)
	assert.Equal(t, 7*time.Minute, server.TTL(keys[0]))
	valid, err = VerifyEmailVerificationCode("user+alias@example.com", code)
	require.NoError(t, err)
	assert.True(t, valid)
	assert.Equal(t, 7*time.Minute, server.TTL(keys[0]))

	CryptoSecret = "another-site-secret"
	valid, err = VerifyEmailVerificationCode("user+alias@example.com", code)
	require.NoError(t, err)
	assert.False(t, valid)
	CryptoSecret = "email-verification-test-secret"

	server.FastForward(7 * time.Minute)
	valid, err = VerifyEmailVerificationCode("user+alias@example.com", code)
	require.NoError(t, err)
	assert.False(t, valid)
}

func TestEmailVerificationRedisResendReplacesCodeAndWrongCodeDoesNotConsume(t *testing.T) {
	server, _ := setupEmailVerificationRedisTest(t)
	const email = "resend@example.com"
	require.NoError(t, RegisterEmailVerificationCode(email, "111111"))
	server.FastForward(4 * time.Minute)
	require.NoError(t, RegisterEmailVerificationCode(email, "222222"))
	keys := server.Keys()
	require.Len(t, keys, 1)
	assert.Equal(t, 10*time.Minute, server.TTL(keys[0]))

	valid, err := VerifyEmailVerificationCode(email, "111111")
	require.NoError(t, err)
	assert.False(t, valid)
	consumed, err := ConsumeEmailVerificationCode(email, "111111")
	require.NoError(t, err)
	assert.False(t, consumed)
	valid, err = VerifyEmailVerificationCode(email, "222222")
	require.NoError(t, err)
	assert.True(t, valid)
}

func TestConsumeEmailVerificationCodeAllowsOnlyOneConcurrentInstance(t *testing.T) {
	server, clientA := setupEmailVerificationRedisTest(t)
	clientB := redis.NewClient(&redis.Options{Addr: server.Addr()})
	t.Cleanup(func() { require.NoError(t, clientB.Close()) })
	const email, code = "consume@example.com", "987654"
	require.NoError(t, RegisterEmailVerificationCode(email, code))
	wrongCodeConsumed, err := ConsumeEmailVerificationCode(email, "000000")
	require.NoError(t, err)
	assert.False(t, wrongCodeConsumed)

	const workers = 16
	var wait sync.WaitGroup
	results := make(chan bool, workers)
	errorsFound := make(chan error, workers)
	for index := 0; index < workers; index++ {
		wait.Add(1)
		go func(client *redis.Client) {
			defer wait.Done()
			consumed, consumeErr := consumeEmailVerificationCodeFromRedis(client, email, code)
			if consumeErr != nil {
				errorsFound <- consumeErr
				return
			}
			results <- consumed
		}([]*redis.Client{clientA, clientB}[index%2])
	}
	wait.Wait()
	close(results)
	close(errorsFound)
	for consumeErr := range errorsFound {
		require.NoError(t, consumeErr)
	}
	successes := 0
	for consumed := range results {
		if consumed {
			successes++
		}
	}
	assert.Equal(t, 1, successes)
}

func TestEmailVerificationRedisFailureDoesNotFallBackToMemory(t *testing.T) {
	server, client := setupEmailVerificationRedisTest(t)
	const email, code = "fallback@example.com", "444444"
	RegisterVerificationCodeWithKey(email, code, EmailVerificationPurpose)
	t.Cleanup(func() { DeleteKey(email, EmailVerificationPurpose) })
	server.Close()

	valid, err := VerifyEmailVerificationCode(email, code)
	assert.ErrorIs(t, err, ErrEmailVerificationStoreUnavailable)
	assert.False(t, valid)
	consumed, err := ConsumeEmailVerificationCode(email, code)
	assert.ErrorIs(t, err, ErrEmailVerificationStoreUnavailable)
	assert.False(t, consumed)
	assert.ErrorIs(t, RegisterEmailVerificationCode("new@example.com", "555555"), ErrEmailVerificationStoreUnavailable)
	assert.True(t, VerifyCodeWithKey(email, code, EmailVerificationPurpose))

	verificationMutex.Lock()
	_, addedToMemory := verificationMap[EmailVerificationPurpose+"new@example.com"]
	verificationMutex.Unlock()
	assert.False(t, addedToMemory)
	assert.NotNil(t, client)
}

func TestEmailVerificationUsesMemoryOnlyWhenRedisIsDisabled(t *testing.T) {
	previousEnabled, previousClient := RedisEnabled, RDB
	RedisEnabled, RDB = false, nil
	t.Cleanup(func() { RedisEnabled, RDB = previousEnabled, previousClient })
	const email, code = "single-node@example.com", "333333"
	t.Cleanup(func() { DeleteKey(email, EmailVerificationPurpose) })
	require.NoError(t, RegisterEmailVerificationCode(" SINGLE-NODE@Example.com ", code))

	valid, err := VerifyEmailVerificationCode(email, code)
	require.NoError(t, err)
	assert.True(t, valid)
	consumed, err := ConsumeEmailVerificationCode(email, "wrong")
	require.NoError(t, err)
	assert.False(t, consumed)
	consumed, err = ConsumeEmailVerificationCode(email, code)
	require.NoError(t, err)
	assert.True(t, consumed)
}

func TestEmailVerificationStorageErrorsAreSafeToReport(t *testing.T) {
	server, client := setupEmailVerificationRedisTest(t)
	server.Close()
	err := RegisterEmailVerificationCode("private@example.com", "secret-code")
	require.ErrorIs(t, err, ErrEmailVerificationStoreUnavailable)
	assert.NotContains(t, strings.ToLower(err.Error()), "private@example.com")
	assert.NotContains(t, err.Error(), "secret-code")
	assert.NotContains(t, err.Error(), client.Options().Addr)
}
