import { Children, type ReactNode } from 'react'
import { byMeter, daysText, formatInt, formatMoney, waterHow, type Fee, type WaterMode } from '@/lib/calc'

// One line of a bill, for a <dl className="text-sm">. how: short texts shown under each other beside the label.
export const Line = ({ label, amount, how = [] }: { label: string; amount: number; how?: string[] }) => (
  <div className='flex items-baseline gap-3 border-t px-4 py-2 first:border-t-0'>
    <dt className='min-w-0 flex-1 [overflow-wrap:anywhere]'>{label}</dt>
    {how.length > 0 && (
      <dd className='how grid text-right text-xs text-muted-foreground tabular-nums'>
        {how.map((t) => (
          <span key={t}>{t}</span>
        ))}
      </dd>
    )}
    <dd className='money font-medium tabular-nums'>{formatMoney(amount)}</dd>
  </div>
)

// A titled box of such lines, with their sum in the title bar.
export const Block = ({ title, sum, children }: { title: string; sum?: number; children?: ReactNode }) => (
  <div className='block overflow-hidden rounded-xl border bg-card'>
    <div className='block-head flex items-center justify-between gap-3 bg-brand-50 px-4 py-2 dark:bg-muted'>
      <h4 className='text-sm font-semibold'>{title}</h4>
      {sum != null && <span className='money font-semibold tabular-nums'>{formatMoney(sum)}</span>}
    </div>
    {children}
  </div>
)

export interface BillInvoice {
  rent: number
  oldElectric: number
  newElectric: number
  electricPrice: number
  oldWater: number
  newWater: number
  waterPrice: number
  waterMode?: WaterMode // left out: by the meter
  waterPeople?: number | null
  waterFixed?: number // the water line when no meter counts it
  fees: Fee[]
  total: number
  rounding?: number | null // total minus the lines; null on invoices from before the total was rounded
  days: number
  monthDays: number
}

const Used = ({
  label,
  unit,
  from,
  to,
  price
}: {
  label: string
  unit: string
  from: number
  to: number
  price: number
}) => (
  <Line
    label={label}
    amount={(to - from) * price}
    how={[`${formatInt(from)} - ${formatInt(to)}`, `${formatInt(to - from)} ${unit}`]}
  />
)

const Charges = ({ inv }: { inv: BillInvoice }) => (
  <>
    <Line
      label={inv.days < inv.monthDays ? `Tiền phòng (${daysText(inv.days, inv.monthDays)})` : 'Tiền phòng'}
      amount={inv.rent}
    />
    <Used label='Điện' unit='kWh' from={inv.oldElectric} to={inv.newElectric} price={inv.electricPrice} />
    {byMeter(inv.waterMode) ? (
      <Used label='Nước' unit='m³' from={inv.oldWater} to={inv.newWater} price={inv.waterPrice} />
    ) : (
      inv.waterMode !== 'none' && <Line label='Nước' amount={inv.waterFixed ?? 0} how={waterHow(inv)} />
    )}
  </>
)

const Rounding = ({ inv }: { inv: BillInvoice }) =>
  inv.rounding ? <Line label='Làm tròn' amount={inv.rounding} /> : null

// The whole bill as one plain list with its total, for the narrow panel. children: extra nodes before the total.
export const BillList = ({ inv, children }: { inv: BillInvoice; children?: ReactNode }) => (
  <>
    <h3 className='text-base font-bold'>Chi tiết hóa đơn</h3>
    <dl className='text-sm *:border-t-0 *:px-0 *:py-1.5'>
      <Charges inv={inv} />
      {inv.fees.map((f, i) => (
        <Line key={i} label={f.name} amount={f.amount} />
      ))}
      <Rounding inv={inv} />
    </dl>
    {children}
    <p className='flex justify-between gap-3 border-t pt-2 font-bold'>
      Tổng
      <span className='money tabular-nums'>{formatMoney(inv.total)}</span>
    </p>
  </>
)

// The two boxes of an invoice's details (rent, electric, water; fees). children: extra nodes at the end of the fees box.
export function BillBlocks({ inv, children }: { inv: BillInvoice; children?: ReactNode }) {
  const feeSum = inv.fees.reduce((a, f) => a + f.amount, 0)
  return (
    <>
      <Block title='Tiền phòng, điện, nước' sum={inv.total - feeSum - (inv.rounding ?? 0)}>
        <dl className='text-sm'>
          <Charges inv={inv} />
        </dl>
      </Block>
      <Block title='Các khoản phí thêm' sum={feeSum}>
        {inv.fees.length > 0 && (
          <dl className='text-sm'>
            {inv.fees.map((f, i) => (
              <Line key={i} label={f.name} amount={f.amount} />
            ))}
          </dl>
        )}
        {!inv.fees.length && Children.toArray(children).length === 0 && (
          <p className='hint px-4 py-2 text-sm text-muted-foreground'>Không có.</p>
        )}
        {children}
      </Block>
      {!!inv.rounding && (
        <dl className='overflow-hidden rounded-xl border bg-card text-sm'>
          <Rounding inv={inv} />
        </dl>
      )}
    </>
  )
}
