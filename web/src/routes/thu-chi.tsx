import { createFileRoute } from '@tanstack/react-router'
import { Cashflow } from '@/features/cashflow/Cashflow'

export const Route = createFileRoute('/thu-chi')({ component: Cashflow })
