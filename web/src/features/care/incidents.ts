import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { Incident } from './care'

export const INCIDENTS_KEY = ['incidents'] as const // every list of repairs starts with this

const list = (branchId: number) => api<Incident[]>('GET', `/incidents?branchId=${branchId}`)

// One request per branch: every room's section and the edit panel share it.
export const useIncidents = (branchId: number) =>
  useQuery({ queryKey: [...INCIDENTS_KEY, 'branch', branchId], queryFn: () => list(branchId) })

// The record as it is now: a write sends every field, so an old copy would undo what another device changed.
export async function freshIncident({ id, branchId }: Incident) {
  const found = (await list(branchId)).find((i) => i.id === id)
  if (!found) throw new Error('Không tìm thấy sự cố này.')
  return found
}
