import type { Branch } from './branch-store'

// Items in the order of the branches, empty branches left out; what belongs to no listed branch comes last as `branch: null`.
export function groupByBranch<T extends { branchId?: number | null }>(items: T[], branches: Branch[]) {
  const groups = branches.map((branch) => ({
    branch: branch as Branch | null,
    items: items.filter((i) => i.branchId === branch.id)
  }))
  const known = new Set(branches.map((b) => b.id))
  groups.push({ branch: null, items: items.filter((i) => i.branchId == null || !known.has(i.branchId)) })
  return groups.filter((g) => g.items.length > 0)
}
