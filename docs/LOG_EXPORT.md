# Log Export Feature

## Overview

The log export feature allows users to download their usage logs as CSV files, with admin users able to export all logs.

## Implementation

### Backend (Go)

**File**: `controller/log.go`

- `logFilterFromQuery()`: Parses query parameters including `skill`, `user_id` (admin only), `username`, `channel`
- `limitLogTimeRange()`: Enforces maximum log range based on server configuration
- `ExportAllLogs()`: Admin endpoint, exports all logs matching filters
- `ExportUserLogs()`: User endpoint, exports only own logs
- `exportLogs()`: Core implementation using NDJSON streaming

**API Endpoints**:

- `GET /api/log/export` - Admin export (all logs)
- `GET /api/log/self/export` - User export (own logs only)

**Query Parameters**:

- `start_timestamp`: Unix timestamp (required)
- `end_timestamp`: Unix timestamp (required)
- `type`: Log type filter
- `model_name`: Model filter
- `token_name`: Token filter
- `group`: Group filter
- `skill`: Skill filter (available to all users, value must be empty or "used")
- `user_id`: User ID filter (admin only)
- `username`: Username filter (admin only)
- `channel`: Channel ID filter (admin only)

导出与日志列表共用历史 Skill 元数据判定（`other` 中的模板或生成记录），不要求新增数据库列。

### Frontend (TypeScript/React)

**Default Template** (`web/src/features/usage-logs/`):

- `components/dialogs/export-logs-dialog.tsx`: Export UI component
- `lib/export.ts`: CSV utilities
- `api.ts`: Streaming API client

**Classic Template** (`web/classic/src/`):

- `components/table/usage-logs/modals/ExportLogsModal.jsx`: Export UI
- `helpers/export.js`: CSV utilities
- `hooks/usage-logs/useUsageLogsData.jsx`: State management

## Testing

### Unit Tests

**Default**: `web/src/features/usage-logs/lib/__tests__/export.test.ts` (13 tests)

- CSV header generation (admin/user views)
- Single row formatting
- Complete CSV generation
- Formula injection protection (=, +, -, @)
- Negative number handling
- Double quote escaping
- CRLF line endings

Run with:

```bash
cd web && bun run test src/features/usage-logs/lib/__tests__/export.test.ts
```

**Classic**: `web/classic/src/helpers/__tests__/export.test.mjs` (13 tests, same as Default)

- Note: Classic project does not have a `test` script in package.json

### 定向回归验证

- 两套模板均挂载真实导出组件。挂载后再返回关闭普通用户导出的状态，验证导出按钮不可用；管理员仍可导出。
- 用 7 天配置验证实际选择 8 天时拒绝且不发请求，修正到合法范围后验证导出的端点、时间戳与当前筛选。
- 用 SQLite、真实鉴权和导出处理验证非法 `skill` 不产生日志行，普通用户只能导出本人记录，管理员可组合用户、Skill 和分组筛选。

```bash
go test ./controller -run '^TestLogExportHTTP$' -count=1 -timeout=60s -v
(cd web && node node_modules/vitest/vitest.mjs run src/features/usage-logs/components/dialogs/__tests__/export-logs-dialog.test.tsx)
(cd web/classic && node scripts/run-compat-tests.mjs src/components/table/usage-logs/modals/__tests__/ExportLogsModal.compat.test.jsx)
```

使用 Node.js 26 时，对前端测试进程设置 `NODE_OPTIONS=--no-experimental-webstorage`，让 Vitest 使用测试环境提供的存储。

Both templates support manual testing:

1. Click "Export" button in usage logs page
2. Select date range (max configurable via `/api/status`)
3. Click "Export" to download CSV
4. Verify CSV content matches page filters

## Configuration

**Max Range Days**:

- Default: 365 days
- 两套模板从 `/api/status` 成功响应的 `data.log_max_range_days` 和 `data.user_log_export_enabled` 读取限制和权限。
- Server enforces this via `limitLogTimeRange()` for security

**User Export Enabled**:

- Controlled by server setting
- Admins can always export
- Regular users can only export if enabled

## CSV Format

**Admin View**:

```
Time,Type,User,Token,Group,Model,Channel,Usage,Prompt Tokens,Completion Tokens,Cache Tokens,Cache Write,Amount,Duration
```

**User View**:

```
Time,Type,Token,Group,Model,Usage,Prompt Tokens,Completion Tokens,Cache Tokens,Cache Write,Amount,Duration
```

## Security

- **Formula Injection**: Cell values starting with =, +, -, @ are prefixed with '
- **UTF-8 BOM**: Added for proper Excel handling
- **Quote Escaping**: Double quotes are doubled per CSV spec
- **Permission Checks**: Backend validates admin/user role
- **Concurrent Lock**: Single export per user at a time
