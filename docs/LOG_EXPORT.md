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
cd web && npm test -- features/usage-logs/lib/__tests__/export.test.ts --run
```

**Classic**: `web/classic/src/helpers/__tests__/export.test.mjs` (13 tests, same as Default)
- Note: Classic project does not have a `test` script in package.json

### Component Testing

Both templates support manual testing:
1. Click "Export" button in usage logs page
2. Select date range (max configurable via `/api/status`)
3. Click "Export" to download CSV
4. Verify CSV content matches page filters

## Configuration

**Max Range Days**:
- Default: 365 days
- Configured via `/api/status` response: `log_max_range_days`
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
