import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useBranches, useConcreteBranch } from '@/lib/branch-store'
import { bankKey, type BankAccount, type BankStatus } from './qr'

// The bank account of the branch on screen. `branches` (for the branch name on a slip) only with several.
export function useBanks() {
  const branchId = useConcreteBranch()
  const branches = useBranches().data ?? []
  const q = useQuery({
    queryKey: bankKey(branchId),
    queryFn: () => api<BankAccount>('GET', `/settings/bank?branchId=${branchId}`),
    enabled: branchId > 0, // never ask for branch 0 while the list is still loading
    refetchOnWindowFocus: true // fresh each visit (gcTime 0); print waits for it, a failure is shown and prints without QR
  })
  const bankStatus: BankStatus = q.data ? 'success' : q.isError ? 'error' : 'pending'
  return { bank: q.data, bankStatus, branches: branches.length > 1 ? branches : undefined }
}
