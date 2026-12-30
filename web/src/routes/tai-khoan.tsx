import { createFileRoute } from '@tanstack/react-router'
import { AccountPage } from '@/features/settings/AccountPage'

export const Route = createFileRoute('/tai-khoan')({ component: AccountPage })
