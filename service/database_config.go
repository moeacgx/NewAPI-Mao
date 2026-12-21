package service

import (
	"context"
	"errors"
	"os"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/model"
)

type DatabaseConfigInput struct {
	model.DatabaseManagement
	AccessKey          string `json:"access_key"`
	SecretKey          string `json:"secret_key"`
	ConfirmedPreviewAt int64  `json:"preview_at"`
}

type DatabaseConfigView struct {
	model.DatabaseManagement
	HasCredentials bool `json:"has_credentials"`
	Verified       bool `json:"verified"`
}

func databasePolicy(c model.DatabaseManagement) DatabasePolicy {
	return DatabasePolicy{LogDays: c.LogDays, TaskDays: c.TaskDays, SummaryDays: c.SummaryDays, IPDays: c.IPDays}
}

func DatabaseConfig(ctx context.Context) (DatabaseConfigView, error) {
	c, err := model.LoadDatabaseManagement(ctx)
	return DatabaseConfigView{DatabaseManagement: c, HasCredentials: c.AccessCipher != "" || (os.Getenv("BACKUP_R2_ACCESS_KEY") != "" && os.Getenv("BACKUP_R2_SECRET_KEY") != ""), Verified: c.VerifiedVersion != ""}, err
}

func databaseTarget(c model.DatabaseManagement) (model.RequestArchiveTarget, error) {
	target := model.RequestArchiveTarget{Type: model.RequestArchiveTargetS3, Region: "auto", PathStyle: true, Endpoint: c.Endpoint, Bucket: c.Bucket, Prefix: c.Prefix}
	if err := NormalizeRequestArchiveTarget(&target); err != nil {
		return target, err
	}
	if !strings.HasPrefix(target.Endpoint, "https://") || !isRequestArchiveR2Endpoint(target.Endpoint) || len(target.Endpoint) > 255 || len(target.Bucket) > 63 || strings.Contains(target.Endpoint[8:], "/") {
		return target, errors.New("请填写 Cloudflare R2 的 HTTPS S3 端点和有效的桶名")
	}
	if target.Prefix == "" {
		target.Prefix = "newapi"
	}
	return target, nil
}

func databaseCredentialID(c model.DatabaseManagement) string {
	return "database-backup:" + requestArchiveStringDigest(c.Endpoint+"/"+c.Bucket)
}

func databaseCredentials(c model.DatabaseManagement) (string, string, error) {
	if c.AccessCipher == "" {
		access, secret := os.Getenv("BACKUP_R2_ACCESS_KEY"), os.Getenv("BACKUP_R2_SECRET_KEY")
		if access == "" || secret == "" {
			return "", "", errors.New("请配置 R2 访问凭据")
		}
		endpoint := strings.TrimRight(strings.TrimSpace(os.Getenv("BACKUP_R2_ENDPOINT")), "/")
		bucket := strings.TrimSpace(os.Getenv("BACKUP_R2_BUCKET"))
		if (endpoint != "" && c.Endpoint != endpoint) || (bucket != "" && c.Bucket != bucket) {
			return "", "", errors.New("存储目标与环境变量中的 R2 配置不一致")
		}
		return access, secret, nil
	}
	keyID := databaseCredentialID(c)
	access, err := DecryptRequestArchiveSecret(c.AccessCipher, keyID, requestArchiveAccessKeyPurpose)
	if err != nil {
		return "", "", errors.New("R2 访问凭据解密失败，请核对站点密钥")
	}
	secret, err := DecryptRequestArchiveSecret(c.SecretCipher, keyID, requestArchiveSecretKeyPurpose)
	if err != nil || access == "" || secret == "" {
		return "", "", errors.New("R2 访问凭据无效，请重新保存")
	}
	return access, secret, nil
}

func (input DatabaseConfigInput) resolve(current model.DatabaseManagement) (model.DatabaseManagement, error) {
	c := input.DatabaseManagement
	if c.Revision != current.Revision {
		return c, errors.New("设置已被修改，请刷新重试")
	}
	if c.IntervalMinutes < 1 || c.IntervalMinutes > 60 || c.UsageHours < 1 || c.UsageHours > 24 || c.DailyHour < 0 || c.DailyHour > 23 || c.RetentionDays < 1 || c.RetentionDays > 90 {
		return c, errors.New("备份间隔、每日时间或版本保留天数无效")
	}
	if _, err := databasePolicy(c).cleanupItems(time.Now().Unix()); err != nil {
		return c, err
	}
	c.AccessCipher, c.SecretCipher = current.AccessCipher, current.SecretCipher
	access, secret := strings.TrimSpace(input.AccessKey), strings.TrimSpace(input.SecretKey)
	if c.Endpoint == "" && c.Bucket == "" && access == "" && secret == "" && !c.Enabled && current.Endpoint == "" && len(c.Prefix) <= 512 {
		return c, nil
	}
	target, err := databaseTarget(c)
	if err != nil {
		return c, err
	}
	c.Endpoint, c.Bucket, c.Prefix = target.Endpoint, target.Bucket, target.Prefix
	if access == "" && secret == "" {
		if current.AccessCipher != "" && (current.Endpoint != c.Endpoint || current.Bucket != c.Bucket) {
			return c, errors.New("更改端点或桶时必须重新输入 R2 凭据")
		}
		return c, nil
	}
	if access == "" || secret == "" || len(access) > 512 || len(secret) > 1024 {
		return c, errors.New("请同时填写有效的 R2 访问密钥和密钥 ID")
	}
	if !RequestArchiveCryptoReady() {
		return c, errors.New("保存 R2 访问凭据需要稳定的 CRYPTO_SECRET，也可通过环境变量提供访问凭据")
	}
	keyID := databaseCredentialID(c)
	c.AccessCipher, err = EncryptRequestArchiveSecret(access, keyID, requestArchiveAccessKeyPurpose)
	if err != nil {
		return c, err
	}
	c.SecretCipher, err = EncryptRequestArchiveSecret(secret, keyID, requestArchiveSecretKeyPurpose)
	return c, err
}

func SaveDatabaseConfig(ctx context.Context, input DatabaseConfigInput) (DatabaseConfigView, error) {
	var empty DatabaseConfigView
	old, err := model.EnsureDatabaseManagement(ctx)
	if err != nil {
		return empty, err
	}
	c, err := input.resolve(old)
	if err != nil {
		return empty, err
	}
	changed := c.Endpoint != old.Endpoint || c.Bucket != old.Bucket || c.Prefix != old.Prefix || c.AccessCipher != old.AccessCipher
	if changed && (c.Enabled || old.Enabled) {
		return empty, errors.New("请先关闭自动备份，再修改 R2 目标或凭据")
	}
	if c.Enabled && !old.Enabled {
		if old.VerifiedVersion == "" {
			return empty, errors.New("请先手动备份并校验成功")
		}
		// 重新启用时，原先校验过的版本可能已被淘汰或被新的手动备份替代。
		store, err := openBackupStore(old)
		if err != nil {
			return empty, err
		}
		defer store.close()
		catalog, err := store.catalog(ctx, old.SiteID)
		if err != nil {
			return empty, err
		}
		if len(catalog.Points) == 0 || catalog.Points[0].Version != old.VerifiedVersion {
			return empty, errors.New("请先校验备份历史中的最新版本")
		}
	}
	if changed {
		if _, _, err = databaseCredentials(c); err != nil {
			return empty, err
		}
	}
	if databasePolicy(c) != databasePolicy(old) && (c.CleanupEnabled || old.CleanupEnabled) {
		return empty, errors.New("修改保留期限前请先关闭自动清理")
	}
	if c.CleanupEnabled && !old.CleanupEnabled {
		if err = checkDatabasePreview(old, input.ConfirmedPreviewAt); err != nil {
			return empty, err
		}
	}
	values := map[string]any{
		"revision": old.Revision + 1, "enabled": c.Enabled, "endpoint": c.Endpoint, "bucket": c.Bucket, "prefix": c.Prefix,
		"access_cipher": c.AccessCipher, "secret_cipher": c.SecretCipher, "interval_minutes": c.IntervalMinutes,
		"usage_hours": c.UsageHours, "daily_hour": c.DailyHour, "retention_days": c.RetentionDays,
		"cleanup_enabled": c.CleanupEnabled, "log_days": c.LogDays, "task_days": c.TaskDays, "summary_days": c.SummaryDays, "ip_days": c.IPDays,
		"preview_at": 0,
	}
	if changed {
		values["verified_version"], values["last_success"], values["last_attempt"] = "", 0, 0
		values["backup_error"], values["failures"], values["incident_id"], values["alert_sent"] = "", 0, "", false
	}
	if err = model.UpdateDatabaseManagement(ctx, old.Revision, values); err != nil {
		return empty, err
	}
	return DatabaseConfig(ctx)
}

func checkDatabasePreview(c model.DatabaseManagement, confirmedAt int64) error {
	age := time.Now().Unix() - c.PreviewAt
	if c.PreviewRevision != c.Revision || confirmedAt != c.PreviewAt || age < 0 || age > 1800 {
		return errors.New("请重新预览已保存的清理规则")
	}
	return model.CheckDatabaseRetentionTTL()
}

func DatabaseCleanupPreview(ctx context.Context) (any, error) {
	c, err := model.EnsureDatabaseManagement(ctx)
	if err != nil {
		return nil, err
	}
	if err = model.CheckDatabaseRetentionTTL(); err != nil {
		return nil, err
	}
	asOf := time.Now().Unix()
	result, err := previewDatabaseCleanup(ctx, databasePolicy(c), asOf, c.Revision)
	if err != nil {
		return nil, errors.New("无法预览清理范围，请检查数据库连接和表结构")
	}
	err = model.UpdateDatabaseManagement(ctx, c.Revision, map[string]any{"preview_revision": c.Revision, "preview_at": asOf})
	return result, err
}
