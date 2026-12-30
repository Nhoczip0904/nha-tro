import { Search } from 'lucide-react'
import { floorName, matchesNumber, matchesSearch } from '@/lib/calc'
import { selectClass } from '@/components/forms'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { FilterChips } from '@/components/ui/tabs'
import type { RoomRow } from './types'

export type Status = 'all' | 'rented' | 'vacant' | 'off'
export interface RoomFilter {
  q: string
  status: Status
  floor: number | null // null = every floor
}
export const NO_FILTER: RoomFilter = { q: '', status: 'all', floor: null }
export const isFiltering = (f: RoomFilter) => f.q.trim() !== '' || f.status !== 'all' || f.floor !== null

const statusOf = (r: RoomRow): Exclude<Status, 'all'> => (!r.isActive ? 'off' : r.tenants.length ? 'rented' : 'vacant')

// Name, tenant names and phones only: never the ID card number.
export function filterRooms(rooms: RoomRow[], f: RoomFilter) {
  const q = f.q.trim()
  return rooms.filter(
    (r) =>
      (f.status === 'all' || statusOf(r) === f.status) &&
      (f.floor === null || r.floor === f.floor) &&
      (!q ||
        matchesSearch(q, r.name, ...r.tenants.flatMap((p) => [p.name, p.phone ?? ''])) ||
        matchesNumber(q, ...r.tenants.map((p) => p.phone)))
  )
}

export function RoomFilterBar({
  rooms,
  value,
  onChange
}: {
  rooms: RoomRow[]
  value: RoomFilter
  onChange: (f: RoomFilter) => void
}) {
  const count = (s: Status) => (s === 'all' ? rooms.length : rooms.filter((r) => statusOf(r) === s).length)
  const chips = (
    [
      ['all', 'Tất cả'],
      ['rented', 'Đang thuê'],
      ['vacant', 'Trống'],
      ['off', 'Ngừng cho thuê']
    ] as const
  ).filter(([s]) => s !== 'off' || count('off') > 0)
  const floors = [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b)
  return (
    <div className='grid gap-3'>
      <div className='flex flex-wrap items-center gap-3'>
        <div className='relative min-w-0 flex-1 basis-64'>
          <Search
            className='pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground'
            aria-hidden='true'
          />
          <Input
            type='search'
            className='pl-9'
            aria-label='Tìm phòng'
            placeholder='Tìm số phòng, tên hoặc SĐT người thuê'
            autoComplete='off'
            value={value.q}
            onChange={(e) => onChange({ ...value, q: e.target.value })}
          />
        </div>
        <select
          aria-label='Tầng'
          className={cn(selectClass, 'sm:w-44')}
          value={value.floor ?? ''}
          onChange={(e) => onChange({ ...value, floor: e.target.value === '' ? null : Number(e.target.value) })}
        >
          <option value=''>Tất cả tầng</option>
          {floors.map((n) => (
            <option key={n} value={n}>
              {floorName(n)}
            </option>
          ))}
        </select>
      </div>
      <FilterChips
        label='Trạng thái phòng'
        items={chips.map(([s, label]) => [s, label, count(s)])}
        value={value.status}
        onChange={(status) => onChange({ ...value, status })}
      />
    </div>
  )
}
