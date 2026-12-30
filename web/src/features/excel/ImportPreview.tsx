import { useRef, useState } from 'react'
import { api } from '@/lib/api'
import {
  byMeter,
  formatInt,
  formatMoney,
  formatMonth,
  importBody,
  splitPreview,
  usageWarning,
  waterWords,
  type PreviewRow,
  type Usage
} from '@/lib/calc'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Block, Line } from '@/components/Bill'
import { ErrorBox, useAction } from '@/components/forms'
import { Fold } from '@/components/Fold'
import { useChooser } from './chooser'
import { readFile, type Picked } from './ExcelTools'
import type { HeldRepair, Repair } from '@/features/invoices/types'

export interface ImportRow extends PreviewRow {
  roomName: string
  tenantName: string | null
  note: string | null
  error: string | null
  rent: number
  monthlyFees: number
  incidents?: Repair[] // repairs the server adds by itself; already inside total
  heldIncidents?: HeldRepair[] // repairs it leaves out; shown as information
  days: number
  previous?: Usage | null
  rounding?: number | null // already inside total
}
export interface Done {
  count: number
  total: number
}

const used = (from: number, to: number) => formatInt(to - from)
const Reading = ({ label, unit, from, to }: { label: string; unit: string; from: number; to: number }) => (
  <div className='flex flex-wrap items-baseline justify-between gap-2 px-4 py-1.5 text-sm'>
    <dt>{label}</dt>
    <dd className='flex gap-3 tabular-nums'>
      <span>{`${formatInt(from)} → ${formatInt(to)}`}</span>
      <span className='text-muted-foreground'>{`${used(from, to)} ${unit}`}</span>
    </dd>
  </div>
)

function OkRow({ r, opened }: { r: ImportRow; opened: Set<string | number> }) {
  const extras = [...r.fees, ...(r.incidents ?? []).map((x) => ({ name: `Sửa chữa: ${x.title}`, amount: x.cost }))]
  const feeSum = extras.reduce((a, f) => a + f.amount, 0)
  const water = byMeter(r.waterMode) && r.newWater != null ? r.newWater - r.oldWater : null
  const words = water == null ? waterWords(r.waterMode, r.waterPeople) : `${formatInt(water)} m³`
  const warning = usageWarning(r.previous, r.newElectric - r.oldElectric, water, r.days)
  return (
    <li>
      <Fold
        id={r.roomId}
        opened={opened}
        head={
          <>
            <h3 className='w-16 shrink-0 font-semibold'>{r.roomName}</h3>
            <span className='min-w-0 flex-1'>
              <span className='block [overflow-wrap:anywhere]'>
                {r.tenantName}
                {r.note && ` · ${r.note}`}
              </span>
              <span className='block text-xs text-muted-foreground'>
                {`${used(r.oldElectric, r.newElectric)} kWh · ${words} · `}
                {extras.length
                  ? extras.map((f) => `${f.name} ${formatMoney(f.amount)}`).join(', ')
                  : 'Không có khoản phát sinh'}
              </span>
            </span>
            <strong className='shrink-0 tabular-nums'>{formatMoney(r.total ?? 0)}</strong>
          </>
        }
      >
        <div className='grid gap-3'>
          <Block title='Số điện, nước'>
            <dl>
              <Reading label='Điện' unit='kWh' from={r.oldElectric} to={r.newElectric} />
              {water == null ? (
                <div className='flex flex-wrap items-baseline justify-between gap-2 px-4 py-1.5 text-sm'>
                  <dt>Nước</dt>
                  <dd>{words}</dd>
                </div>
              ) : (
                <Reading label='Nước' unit='m³' from={r.oldWater} to={r.newWater!} />
              )}
            </dl>
          </Block>
          <Block title='Tiền phòng và phí hằng tháng' sum={r.rent + r.monthlyFees}>
            <dl>
              <Line label='Tiền phòng' amount={r.rent} />
              <Line label='Phí hằng tháng' amount={r.monthlyFees} />
            </dl>
          </Block>
          <Block title='Khoản phát sinh' sum={feeSum}>
            {extras.length ? (
              <dl>
                {extras.map((f, i) => (
                  <Line key={i} label={f.name} amount={f.amount} />
                ))}
              </dl>
            ) : (
              <p className='px-4 py-2 text-sm text-muted-foreground'>Không có.</p>
            )}
          </Block>
          {!!r.rounding && (
            <dl className='rounded-xl border bg-card text-sm'>
              <Line label='Làm tròn' amount={r.rounding} />
            </dl>
          )}
        </div>
      </Fold>
      {warning && <p className='px-3 pb-1 text-xs text-amber-800 dark:text-amber-300'>{warning.line}</p>}
      {r.heldIncidents?.map((x) => (
        <p key={x.id} className='px-3 pb-1 text-xs text-muted-foreground'>
          {`Chưa tính: ${x.title} ${formatMoney(x.cost)}. ${x.reason}`}
        </p>
      ))}
    </li>
  )
}

// The previewed file's rows. onDone runs after a save; it says whether this screen is still the one on show.
export function ImportPreview({
  file,
  rows,
  month,
  branchId,
  onCancel,
  onDone,
  onReplace
}: {
  file: Picked
  rows: ImportRow[]
  month: string
  branchId: number // the branch the file was read for: the import goes to the same one
  onCancel: () => void
  onDone: (res: Done, ok: ImportRow[], errors: ImportRow[]) => Promise<void>
  onReplace: (file: Picked, data: { rows: ImportRow[] }) => void
}) {
  const { errors, ok, skipped, total } = splitPreview(rows)
  const opened = useRef(new Set<string | number>()).current
  const [failed, setFailed] = useState(false) // a refused save: offer to read the file again
  const saving = useAction()
  const again = useAction()
  const another = useAction()
  const error = saving.error || again.error || another.error
  const reloading = again.busy || another.busy
  const [chooseError, setChooseError] = useState('')
  // Nothing may be saved while another preview is on its way; only the button pressed stays out of use with it.
  const reload = async (f: Picked) =>
    onReplace(
      f,
      await api<{ rows: ImportRow[] }>('POST', `/invoices/import/preview?month=${month}&branchId=${branchId}`, f.blob)
    )
  const other = useChooser(setChooseError, (f) => {
    void another.run(async () => reload(await readFile(f)))
  })

  const submit = () => {
    void saving.run(async () => {
      try {
        await onDone(
          await api<Done>('POST', `/invoices/import?branchId=${branchId}`, importBody(month, ok)),
          ok,
          errors
        )
      } catch (e) {
        setFailed(true)
        throw e
      }
    })
  }

  return (
    <section className='xl grid gap-4'>
      <div>
        <h2
          tabIndex={-1}
          className='text-xl font-semibold outline-none'
        >{`Nhập hóa đơn tháng ${formatMonth(month)}`}</h2>
        <p className='text-sm text-muted-foreground [overflow-wrap:anywhere]'>{file.name}</p>
      </div>
      {errors.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className='text-base text-destructive'>{`Có lỗi (${errors.length})`}</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Phòng</TableHead>
                  <TableHead>Lỗi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {errors.map((r) => (
                  <TableRow key={r.roomId}>
                    <TableCell className='align-top'>
                      <strong>{r.roomName || 'Hàng không rõ phòng'}</strong>
                      {r.tenantName && ` · ${r.tenantName}`}
                    </TableCell>
                    <TableCell className='whitespace-normal'>
                      <p className='text-destructive'>{r.error}</p>
                      <p className='text-xs text-muted-foreground'>Phòng này sẽ không được lập.</p>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {ok.length > 0 && (
        <div className='grid gap-2'>
          <h3 className='text-base font-semibold'>{`Sẽ lập (${ok.length})`}</h3>
          <ul className='grid gap-2'>
            {ok.map((r) => (
              <OkRow key={r.roomId} r={r} opened={opened} />
            ))}
          </ul>
        </div>
      )}
      {skipped.length > 0 && (
        <p className='text-sm text-muted-foreground'>{`Để trống, bỏ qua: ${skipped.map((r) => (r as ImportRow).roomName).join(', ')}`}</p>
      )}
      <Card className='sticky bottom-2 gap-3 p-4'>
        {ok.length ? (
          <>
            <p className='font-semibold'>{`${ok.length} hóa đơn, tổng ${formatMoney(total)}`}</p>
            {errors.length > 0 && (
              <p className='text-sm text-muted-foreground'>{`${errors.length} phòng có lỗi sẽ bị bỏ qua.`}</p>
            )}
          </>
        ) : (
          <>
            <p className='font-semibold'>Không có hóa đơn nào để lập.</p>
            <p className='text-sm text-muted-foreground'>
              {errors.length
                ? 'Mọi hàng đã điền đều có lỗi. Sửa file rồi chọn lại.'
                : skipped.length
                  ? 'Mọi phòng trong file đều để trống.'
                  : 'File không có hàng nào.'}
            </p>
          </>
        )}
        <ErrorBox message={error || chooseError} />
        <div className='flex flex-wrap gap-2'>
          {ok.length > 0 && (
            <Button type='button' disabled={saving.busy || reloading} onClick={submit}>
              {`Lập ${ok.length} hóa đơn`}
            </Button>
          )}
          <Button
            type='button'
            variant='outline'
            hidden={!failed}
            className={failed ? undefined : 'hidden'}
            disabled={again.busy || saving.busy}
            onClick={() => {
              void again.run(() => reload(file))
            }}
          >
            Xem trước lại
          </Button>
          <Button type='button' variant='outline' disabled={another.busy || saving.busy} onClick={() => other.open()}>
            Chọn file khác
          </Button>
          {other.input}
          <Button type='button' variant='ghost' disabled={saving.busy} onClick={onCancel}>
            Hủy
          </Button>
        </div>
      </Card>
    </section>
  )
}
