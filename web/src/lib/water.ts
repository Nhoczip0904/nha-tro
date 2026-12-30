// The names of the ways water is billed, shared by the settings, the room form and the bills.
import type { WaterMode } from './calc'

export const WATER_MODES: { mode: WaterMode; name: string; how: string; priceLabel: string | null }[] = [
  { mode: 'meter', name: 'Theo đồng hồ', how: 'Số m³ dùng × giá', priceLabel: 'Giá nước (đ mỗi m³)' },
  {
    mode: 'person',
    name: 'Theo đầu người',
    how: 'Số người trong phòng × giá',
    priceLabel: 'Giá nước (đ mỗi người, mỗi tháng)'
  },
  {
    mode: 'room',
    name: 'Cố định mỗi phòng',
    how: 'Một số tiền như nhau mỗi tháng',
    priceLabel: 'Tiền nước mỗi tháng (đ)'
  },
  { mode: 'none', name: 'Không thu riêng', how: 'Đã gồm trong tiền phòng', priceLabel: null }
]
export const MAX_PEOPLE = 99 // same cap as the server
