import { createFileRoute } from '@tanstack/react-router'
import { InvoicesPage } from '@/features/invoices/InvoicesPage'

export const Route = createFileRoute('/hoa-don')({ component: InvoicesPage })
