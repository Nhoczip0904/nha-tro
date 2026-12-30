// Line icons on a 24 grid, decoration only: the text beside them (or .sr text) names the action.
const ICONS = {
  home: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6',
  bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  door: 'M6 21V3h12v18M3 21h18M14.5 12v.5',
  people: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 11a3 3 0 1 0-1-6M18 15c2.5.5 4 2.5 4 6',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3M12 19v3M4.9 4.9L7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1',
  bolt: 'M13 2L5 14h6l-1 8 8-12h-6z',
  drop: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
  print: 'M7 9V3h10v6M7 17H4V9h16v8h-3M7 14h10v7H7z',
  check: 'M4 12.5L9.500 18 20 6.5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2',
  sheet: 'M4 4h16v16H4zM4 10h16M4 15h16M10 4v16',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  out: 'M10 4H4v16h6M15 8l4 4-4 4M19 12H9',
  plus: 'M12 5v14M5 12h14',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  history: 'M4 5v5h5M4.500 10a8 8 0 1 1-.5 4M12 8v4l3 2',
  wallet: 'M3 7h16v13H3zM3 7l12-4v4M15 13.5h4',
  building: 'M4 21V4h11v17M15 9h5v12M8 8h3M8 12h3M8 16h3M4 21h16',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l5 5'
}

export type IconName = keyof typeof ICONS

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg className='icon' width={size} height={size} viewBox='0 0 24 24' aria-hidden='true'>
      <path d={ICONS[name]} />
    </svg>
  )
}
