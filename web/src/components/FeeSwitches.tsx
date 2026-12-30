import { formatInt, MAX_MONEY } from '@/lib/calc'
import { Switch } from '@/components/ui/switch'
import { NumberInput } from './forms'

export interface FeeSwitchRow {
  name: string
  amount: number
  on: boolean
  text?: string // the amount as typed; undefined until the user edits it
}
// The amount as shown in the field.
export const feeText = (r: FeeSwitchRow) => r.text ?? formatInt(r.amount)

// Switch + amount per fee, controlled: onChange gets all rows with the current on / text.
export function FeeSwitches<T extends FeeSwitchRow>({
  rows,
  owner,
  onChange
}: {
  rows: T[]
  owner: string
  onChange: (rows: T[]) => void
}) {
  const edit = (i: number, patch: Partial<FeeSwitchRow>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return rows.map((r, i) => (
    <div className='fee-pick grid grid-cols-[minmax(0,1fr)_9.5rem] items-center gap-3 border-t py-2' key={r.name}>
      <label className='check flex min-h-10 items-center gap-2.5 text-sm font-medium'>
        <Switch checked={r.on} onCheckedChange={(on) => edit(i, { on })} />
        {r.name}
      </label>
      <NumberInput
        name='fee'
        value={feeText(r)}
        max={MAX_MONEY}
        disabled={!r.on}
        aria-label={`Mức phí ${r.name}, ${owner}`}
        data-k={`monthly-${owner}-${r.name}`}
        onChange={(text) => edit(i, { text })}
      />
    </div>
  ))
}
