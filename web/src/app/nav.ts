import type { IconName } from '@/lib/icons'

// The pages, in menu order: the top bar, the bottom bar and the Ctrl K palette all read this.
export const NAV: {
  to: '/tong-quan' | '/hoa-don' | '/thu-chi' | '/phong' | '/nguoi-thue' | '/cai-dat'
  label: string
  icon: IconName
  all?: true // also makes sense for "Tất cả chi nhánh"
}[] = [
  { to: '/tong-quan', label: 'Tổng quan', icon: 'home', all: true },
  { to: '/hoa-don', label: 'Hóa đơn', icon: 'bill' },
  { to: '/thu-chi', label: 'Thu chi', icon: 'wallet', all: true },
  { to: '/phong', label: 'Phòng', icon: 'door' },
  { to: '/nguoi-thue', label: 'Người thuê', icon: 'people' },
  { to: '/cai-dat', label: 'Cài đặt', icon: 'gear' }
]
