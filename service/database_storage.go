package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/klauspost/compress/zstd"
)

const (
	backupMaxRaw     = 128 << 20
	backupMaxObject  = 132 << 20
	backupCatalogKey = "catalog.zst"
)

var backupHTTPClient = newStorageHTTPClient(false, backupMaxObject+1)

type backupStore struct {
	client      *s3.Client
	bucket      string
	prefix      string
	blockPrefix string
	encoder     *zstd.Encoder
	decoder     *zstd.Decoder
}

func openBackupStore(c model.DatabaseManagement) (*backupStore, error) {
	target, err := databaseTarget(c)
	if err != nil {
		return nil, err
	}
	access, secret, err := databaseCredentials(c)
	if err != nil {
		return nil, err
	}
	encoder, err := zstd.NewWriter(nil, zstd.WithEncoderConcurrency(1), zstd.WithEncoderLevel(zstd.SpeedFastest))
	if err != nil {
		return nil, err
	}
	decoder, err := zstd.NewReader(nil, zstd.WithDecoderConcurrency(1), zstd.WithDecoderMaxMemory(backupMaxRaw))
	if err != nil {
		encoder.Close()
		return nil, err
	}
	return &backupStore{
		client: newStorageClient(target, access, secret, backupHTTPClient), bucket: target.Bucket,
		prefix: target.Prefix + "/newapi-v1/", encoder: encoder, decoder: decoder,
	}, nil
}

func (s *backupStore) close() {
	s.encoder.Close()
	s.decoder.Close()
}

func storageError(ctx context.Context, action string, err error) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	var status interface{ HTTPStatusCode() int }
	if errors.As(err, &status) {
		return fmt.Errorf("R2 %s失败（HTTP %d）", action, status.HTTPStatusCode())
	}
	return fmt.Errorf("R2 %s失败，请检查连接和桶权限", action)
}

func (s *backupStore) read(ctx context.Context, key string) ([]byte, string, error) {
	out, err := s.client.GetObject(ctx, &s3.GetObjectInput{Bucket: &s.bucket, Key: aws.String(s.prefix + key)})
	if err != nil {
		if key == backupCatalogKey && requestArchiveObjectNotFound(err) {
			return nil, "", nil
		}
		return nil, "", storageError(ctx, "读取对象", err)
	}
	defer out.Body.Close()
	body, err := io.ReadAll(io.LimitReader(out.Body, backupMaxObject+1))
	if err != nil || len(body) > backupMaxObject || len(body) == 0 || aws.ToString(out.ETag) == "" {
		return nil, "", errors.New("R2 对象读取不完整或超过大小限制")
	}
	return body, *out.ETag, nil
}

// 清单用条件写发布，过期的任务不能覆盖新版本。数据块以内容摘要命名。
func (s *backupStore) write(ctx context.Context, key string, body []byte, etag string) error {
	input := &s3.PutObjectInput{Bucket: &s.bucket, Key: aws.String(s.prefix + key), Body: bytes.NewReader(body), ContentType: aws.String("application/octet-stream")}
	if key == backupCatalogKey {
		if etag == "" {
			input.IfNoneMatch = aws.String("*")
		} else {
			input.IfMatch = &etag
		}
	}
	_, err := s.client.PutObject(ctx, input, func(options *s3.Options) {
		// 避免 SDK 默认附加部分 R2 端点不支持的 CRC32 分块尾部校验。
		options.RequestChecksumCalculation = aws.RequestChecksumCalculationWhenRequired
	})
	if err != nil {
		return storageError(ctx, "写入对象", err)
	}
	check, _, err := s.read(ctx, key)
	if err != nil {
		return err
	}
	if !bytes.Equal(check, body) {
		return errors.New("R2 上传回读校验失败")
	}
	return nil
}

func (s *backupStore) remove(ctx context.Context, key string) error {
	_, err := s.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &s.bucket, Key: aws.String(s.prefix + key)})
	if err != nil {
		return storageError(ctx, "回收对象", err)
	}
	return nil
}

func validBackupHash(hash string) bool {
	return len(hash) == 64 && strings.Trim(hash, "0123456789abcdef") == ""
}

func (s *backupStore) blockName(hash string) string { return s.blockPrefix + hash + ".zst" }

func (s *backupStore) inventory(ctx context.Context) (map[string]bool, error) {
	prefix := s.prefix + s.blockPrefix
	pages := s3.NewListObjectsV2Paginator(s.client, &s3.ListObjectsV2Input{Bucket: &s.bucket, Prefix: &prefix})
	found := make(map[string]bool)
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return nil, storageError(ctx, "列举对象", err)
		}
		for _, obj := range page.Contents {
			key := aws.ToString(obj.Key)
			hash := strings.TrimSuffix(strings.TrimPrefix(key, prefix), ".zst")
			size := aws.ToInt64(obj.Size)
			if validBackupHash(hash) && key == s.prefix+s.blockName(hash) && size > 0 && size <= backupMaxObject {
				found[hash] = true
			}
		}
	}
	return found, nil
}

func (s *backupStore) loadBlock(ctx context.Context, hash, restoreDir string) ([]byte, error) {
	if !validBackupHash(hash) {
		return nil, errors.New("数据块标识无效")
	}
	compressed, _, err := s.read(ctx, s.blockName(hash))
	if err != nil {
		return nil, err
	}
	if restoreDir != "" {
		if err := os.WriteFile(filepath.Join(restoreDir, hash), compressed, 0600); err != nil {
			return nil, errors.New("无法暂存恢复数据，请检查临时目录空间和权限")
		}
	}
	return s.decodeBlock(hash, compressed)
}

func (s *backupStore) decodeBlock(hash string, compressed []byte) ([]byte, error) {
	raw, err := s.decoder.DecodeAll(compressed, nil)
	if err != nil || requestArchiveBytesDigest(raw) != hash {
		return nil, errors.New("备份数据块 SHA-256 校验失败")
	}
	return raw, nil
}

func ProbeDatabaseStorage(ctx context.Context, input DatabaseConfigInput) error {
	current, err := model.LoadDatabaseManagement(ctx)
	if err != nil {
		return err
	}
	c, err := input.resolve(current)
	if err != nil {
		return err
	}
	store, err := openBackupStore(c)
	if err != nil {
		return err
	}
	defer store.close()
	key := "probe/" + common.GetUUID()
	err = store.write(ctx, key, []byte("newapi-r2-probe"), "")
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
	defer cancel()
	if deleteErr := store.remove(cleanup, key); err == nil {
		err = deleteErr
	}
	if err != nil {
		return err
	}
	_, err = store.client.ListObjectsV2(ctx, &s3.ListObjectsV2Input{Bucket: &store.bucket, Prefix: &store.prefix, MaxKeys: aws.Int32(1)})
	if err != nil {
		return storageError(ctx, "列举对象", err)
	}
	return nil
}
