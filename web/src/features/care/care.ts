// Pure helpers and shapes of the repairs and contract screens. Dates are calendar dates as yyyy-MM-dd; the
// arithmetic goes through Date.UTC only, so no time zone can move them by a day.
import { formatDate, shortDate } from '@/lib/calc'

export interface Incident {
  id: number
  roomId: number
  roomName: string
  branchId: number
  title: string
  reportedOn: string
  fixedOn: string | null
  cost: number
  chargeTenant: boolean
  invoiceId: number | null
  invoiceMonth: string | null // yyyy-MM
}

const parts = (iso: string) => iso.split('-').map(Number) as [number, number, number]
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const utc = (date: string) => {
  const [y, m, d] = parts(date)
  return Date.UTC(y, m - 1, d)
}
export const addDays = (date: string, days: number) => iso(utc(date) + days * 86_400_000)
// A month end stays inside its month: 31/08 + 6 months is 28/02, not 03/03.
export function addMonths(date: string, months: number) {
  const [y, m, d] = parts(date)
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return iso(Date.UTC(y, m - 1 + months, Math.min(d, last)))
}

export const REMIND_DAYS = 30
// What Tổng quan says about a contract end, or null while it is still far off.
const daysTo = (to: string, today: string) => Math.round((utc(to) - utc(today)) / 86_400_000)
export function contractNotice(to: string, today: string) {
  const days = daysTo(to, today)
  if (days > REMIND_DAYS) return null
  if (days < 0) return `Hợp đồng hết hạn ${-days} ngày trước`
  return days === 0 ? 'Hợp đồng hết hạn hôm nay' : `Hợp đồng còn ${days} ngày, hết ${formatDate(to)}`
}

// The same end date on the room itself, where it always says something.
export function contractLeft(to: string, today: string) {
  const days = daysTo(to, today)
  if (days < 0) return `Hết hạn ${-days} ngày trước.`
  if (days === 0) return 'Hết hạn hôm nay.'
  return `Còn ${days} ngày.${days > REMIND_DAYS ? ` Tổng quan nhắc trước ${REMIND_DAYS} ngày.` : ''}`
}

export function repairText(
  i: Pick<Incident, 'reportedOn' | 'fixedOn' | 'invoiceMonth' | 'chargeTenant'>,
  today: string
) {
  const year = today.slice(0, 4)
  const day = (d: string) => (d.startsWith(year) ? shortDate(d) : formatDate(d))
  const text = i.fixedOn ? `Đã sửa ${day(i.fixedOn)}` : `Báo ${day(i.reportedOn)}, chưa sửa`
  const who = i.chargeTenant ? 'khách trả' : 'chủ trả'
  if (!i.invoiceMonth) return `${text}, ${who}`
  const [y, m] = i.invoiceMonth.split('-')
  return `${text}, đã vào hóa đơn tháng ${Number(m)}${y === year ? '' : `/${y}`}, ${who}`
}
