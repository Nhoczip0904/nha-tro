// The API stores the key; globals.css turns `tone-<key>` into the two colour variables.
export const BRANCH_COLORS = [
  { key: 'cyan', label: 'Xanh cyan' },
  { key: 'mint', label: 'Xanh bạc hà' },
  { key: 'sky', label: 'Xanh trời' },
  { key: 'lavender', label: 'Tím nhạt' },
  { key: 'pink', label: 'Hồng nhạt' },
  { key: 'sand', label: 'Vàng cát' },
  { key: 'gray', label: 'Xám nhạt' }
] as const

export type BranchColor = (typeof BRANCH_COLORS)[number]['key']

export const toneClass = (color: BranchColor) => `tone-${color}`

// What a new branch starts with: the colour the fewest branches use, ties to the earlier in the list.
export function leastUsed(used: BranchColor[]): BranchColor {
  const count = (key: BranchColor) => used.filter((c) => c === key).length
  return BRANCH_COLORS.reduce<BranchColor>((best, { key }) => (count(key) < count(best) ? key : best), 'cyan')
}
