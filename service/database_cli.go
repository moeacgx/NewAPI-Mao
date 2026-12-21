package service

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/model"
)

// 灾备命令只依赖环境变量和 R2，在网站初始化、迁移及后台任务启动之前分流。
func RunDatabaseBackupCLI(ctx context.Context, args []string, output io.Writer) error {
	if len(args) == 0 || (args[0] != "list" && args[0] != "verify" && args[0] != "restore") {
		return errors.New("用法：new-api backup list 或 new-api backup verify|restore --version <恢复点>")
	}
	flags := flag.NewFlagSet("backup", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	version := flags.String("version", "", "恢复点编号")
	if flags.Parse(args[1:]) != nil || flags.NArg() != 0 || (args[0] == "list") != (*version == "") {
		return errors.New("list 直接列出版本，verify 和 restore 需要 --version <恢复点>")
	}
	config := model.DatabaseManagement{Endpoint: strings.TrimRight(strings.TrimSpace(os.Getenv("BACKUP_R2_ENDPOINT")), "/"), Bucket: strings.TrimSpace(os.Getenv("BACKUP_R2_BUCKET")), Prefix: os.Getenv("BACKUP_R2_PREFIX")}
	store, err := openBackupStore(config)
	if err != nil {
		return err
	}
	defer store.close()
	catalog, err := store.catalog(ctx, "")
	if err != nil {
		return err
	}
	if len(catalog.Points) == 0 {
		return errors.New("指定 R2 位置没有可用的恢复点")
	}
	for _, point := range catalog.versions() {
		if *version != "" && point.Version != *version {
			continue
		}
		fmt.Fprintf(output, "%s  账务 %s  日志 %s  用量 %s  日常 %s  记录 %d\n", point.Version, backupTimestamp(point.CreatedAt), backupTimestamp(point.LogAt), backupTimestamp(point.UsageAt), backupTimestamp(point.DailyAt), point.Rows)
	}
	if args[0] == "list" {
		return nil
	}
	var restoreDir string
	if args[0] == "restore" {
		if strings.TrimSpace(os.Getenv("SQL_DSN")) == "" && strings.TrimSpace(os.Getenv("SQLITE_PATH")) == "" {
			return errors.New("请显式配置恢复目标 SQL_DSN 或 SQLITE_PATH")
		}
		restoreDir, err = os.MkdirTemp("", "newapi-restore-*")
		if err != nil {
			return errors.New("无法创建恢复暂存目录")
		}
		defer func() {
			if os.RemoveAll(restoreDir) != nil {
				fmt.Fprintln(output, "恢复暂存目录清理失败，请手动清理", restoreDir)
			}
		}()
	}
	info, err := catalog.verifyVersion(ctx, store, *version, restoreDir)
	if err != nil {
		return fmt.Errorf("校验失败：%w", err)
	}
	fmt.Fprintln(output, "恢复点校验通过")
	if len(info.MissingChannelIDs) > 0 {
		fmt.Fprintln(output, "以下渠道在备份时已删除，请核对关联令牌和任务", info.MissingChannelIDs)
	}
	if restoreDir == "" {
		return nil
	}
	// 进入建表及写入阶段后，读取同一批已校验的本地文件，逐块复查原始摘要。
	loadLocal := func(hash string) ([]byte, error) {
		data, err := os.ReadFile(filepath.Join(restoreDir, hash))
		if err != nil {
			return nil, errors.New("无法读取已校验的恢复数据块")
		}
		return store.decodeBlock(hash, data)
	}
	if err = model.ReadDatabaseSnapshot(ctx, info, loadLocal, true); err != nil {
		return fmt.Errorf("恢复失败：%w", err)
	}
	fmt.Fprintln(output, "还原完成。启用前核对站点密钥、支付差额与未结账务，使用独立空缓存启动。再次启用备份时请使用新的 R2 前缀。")
	return nil
}

func backupTimestamp(ts int64) string {
	if ts <= 0 {
		return "—"
	}
	return time.Unix(ts, 0).Format(time.RFC3339)
}
