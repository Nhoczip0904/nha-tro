import { useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Building2, Layers, Plus, Search } from 'lucide-react'
import { Page } from '@/app/Page'
import { ErrorBox } from '@/components/forms'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useBranch, useBranches } from '@/lib/branch-store'
import { BranchMenu, useBranchAdmin } from './BranchAdmin'
import { BranchMap } from './BranchMap'
import { toneClass } from './colors'

// The buttons inside a row; the row itself draws the border and hover.
const ROW_BUTTON =
  'flex min-w-0 flex-1 items-center gap-3 rounded-xl px-4 py-4 text-left xl:gap-4 xl:py-5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
// Slide in one after another; off under reduced motion.
const SLIDE =
  'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-6 motion-safe:fill-mode-backwards'

// The first page: choose a branch (or all of them) before reaching Tổng quan, Hóa đơn, Phòng, Người thuê, Cài đặt.
export function PickBranch() {
  const data = useBranches().data
  const branches = useMemo(() => [...(data ?? [])].sort((a, b) => a.position - b.position), [data])
  const enter = useBranch((s) => s.enter)
  const navigate = useNavigate()
  // fromList: only a hover or focus on a card moves the map; a pin hover just highlights it.
  const [hot, setHot] = useState<{ id: number; fromList: boolean } | null>(null)
  const [q, setQ] = useState('')
  const admin = useBranchAdmin(branches, () => setQ(''))
  const go = (id: number | null) => {
    enter(id)
    void navigate({ to: '/tong-quan' })
  }
  const needle = q.trim().toLowerCase()
  const shown = branches.filter((b) => !needle || `${b.name} ${b.address ?? ''}`.toLowerCase().includes(needle))
  const slide = (i: number) => ({ animationDelay: `${i * 60}ms` })
  return (
    <Page title='Chọn chi nhánh'>
      <p className='hint text-sm text-foreground/80'>
        {admin.form ? 'Đặt tên và vị trí rồi lưu chi nhánh.' : 'Bấm vào một chi nhánh để mở.'}
      </p>
      <div className='picker-card grid gap-4 rounded-[20px] border bg-card p-3 shadow-xl min-[980px]:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_440px]'>
        <section
          aria-label='Danh mục chi nhánh'
          // On a phone the map moves above the form.
          className={`flex min-w-0 flex-col gap-3 overflow-x-clip p-1 min-[980px]:order-2 ${admin.form ? 'order-last' : ''}`}
        >
          {admin.form}
          {/* Hidden, not removed: the search text stays and focus can return to the button that opened the form. */}
          <div className='contents' hidden={!!admin.form}>
            <div className='flex items-center justify-between gap-2'>
              <h2 className='text-lg font-semibold xl:text-xl'>
                {data ? `${branches.length} chi nhánh` : 'Chi nhánh'}
              </h2>
              <Button
                variant='outline'
                type='button'
                className='h-11'
                aria-label='Thêm chi nhánh'
                onClick={(e) => {
                  setHot(null)
                  admin.edit(null, e.currentTarget)
                }}
              >
                <Plus />
                Thêm
              </Button>
            </div>
            <div className='relative'>
              <Search
                className='pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground'
                aria-hidden='true'
              />
              <Input
                type='search'
                aria-label='Tìm chi nhánh'
                placeholder='Tên hoặc địa chỉ'
                className='h-11 pl-9'
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <ul className='m-0 grid list-none gap-3 p-0'>
              {shown.map((b, i) => (
                <li
                  key={b.id}
                  className={`${SLIDE} flex items-center rounded-xl border pr-1 transition-colors hover:border-brand-500 hover:bg-accent`}
                  style={slide(i)}
                >
                  <button
                    type='button'
                    className={ROW_BUTTON}
                    onClick={() => go(b.id)}
                    // Not mouseenter: that also fires when a closing menu or form uncovers the row under a still pointer.
                    onMouseMove={() => setHot({ id: b.id, fromList: true })}
                    onMouseLeave={() => setHot(null)}
                    onFocus={() => setHot({ id: b.id, fromList: true })}
                    onBlur={() => setHot(null)}
                  >
                    <span
                      className={`${toneClass(b.color)} grid size-10 shrink-0 place-items-center rounded-lg bg-(--tone) text-(--tone-ink)`}
                    >
                      <Building2 aria-hidden='true' />
                    </span>
                    <span className='grid min-w-0'>
                      <span className='truncate text-lg font-semibold xl:text-xl'>{b.name}</span>
                      <span className='truncate text-sm text-muted-foreground xl:text-base'>
                        {b.address || 'Chưa có địa chỉ'}
                      </span>
                      <span className='text-sm text-muted-foreground xl:text-base'>
                        {`${b.rooms} phòng`}
                        {(b.latitude == null || b.longitude == null) && ' · Chưa đặt vị trí'}
                      </span>
                    </span>
                  </button>
                  <BranchMenu branch={b} index={branches.indexOf(b)} count={branches.length} admin={admin} />
                </li>
              ))}
              {!shown.length && <li className='text-sm text-muted-foreground'>Không có chi nhánh nào khớp.</li>}
            </ul>
            {branches.length > 1 && (
              <div className={`${SLIDE} mt-auto flex rounded-xl bg-accent text-primary`} style={slide(shown.length)}>
                <button type='button' className={`${ROW_BUTTON} min-h-13 hover:underline`} onClick={() => go(null)}>
                  <Layers className='shrink-0' aria-hidden='true' />
                  <span className='font-semibold xl:text-lg'>Tổng hợp tất cả chi nhánh</span>
                </button>
              </div>
            )}
            <ErrorBox message={admin.error} />
          </div>
        </section>
        <div className='h-60 min-w-0 min-[980px]:order-1 min-[980px]:h-[clamp(440px,68dvh,820px)]'>
          <BranchMap
            branches={branches}
            hotId={hot?.id ?? null}
            follow={hot?.fromList ?? false}
            onHover={(id) => setHot(id == null ? null : { id, fromList: false })}
            onPick={go}
            draft={admin.draft}
          />
        </div>
      </div>
    </Page>
  )
}
