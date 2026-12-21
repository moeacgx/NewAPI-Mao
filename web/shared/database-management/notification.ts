/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useTranslation } from 'react-i18next'

type Variable = { description: string; example: string }

// 备份事件的 reason、create_time 与渠道和发票含义不同，示例对齐通知预览接口。
export function useBackupVariables(event: string): Record<string, Variable> {
  const { t } = useTranslation()
  const recovered = event === 'database_backup_recovered'
  if (!recovered && event !== 'database_backup_failed') return {}
  return {
    last_success: {
      description: t('Last backup success (Unix seconds)'),
      example: recovered ? '1797793680' : '1797793200',
    },
    last_success_time: {
      description: t('Last successful backup'),
      example: recovered ? '2026-12-21 03:08:00 +08:00' : '2026-12-21 03:00:00 +08:00',
    },
    failures: {
      description: t('Consecutive failures'),
      example: recovered ? '0' : '3',
    },
    reason: {
      description: t('Backup failure reason'),
      example: recovered ? '—' : t('R2 upload timed out'),
    },
    create_time: {
      description: t('Notification time (Unix seconds)'),
      example: recovered ? '1797793680' : '1797793560',
    },
  }
}
