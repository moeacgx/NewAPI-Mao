import { createFileRoute } from '@tanstack/react-router'

import { SupplierApplications } from '@/features/supplier-applications'

export const Route = createFileRoute('/supplier-applications/')({
  component: SupplierApplications,
})
