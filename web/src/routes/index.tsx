import { createFileRoute } from '@tanstack/react-router'
import { PickBranch } from '@/features/branches/PickBranch'

export const Route = createFileRoute('/')({ component: PickBranch })
