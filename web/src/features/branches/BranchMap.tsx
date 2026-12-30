import { useEffect, useMemo, useRef, useState } from 'react'
import type { LatLngTuple, Map as LeafletMap, Marker } from 'leaflet'
import type { Branch } from '@/lib/branch-store'
import { toneClass, type BranchColor } from './colors'
import { createLockedMap, reducedMotion, toPos, type Pos } from './map-lock'

type Leaflet = typeof import('leaflet')
const OVERLAY =
  'pointer-events-none absolute inset-0 z-[500] grid place-items-center p-6 text-center text-sm font-medium'

// The pin of the branch being added or edited (`id` = the branch whose own pin it stands in for).
export type Draft = {
  id: number | null
  name: string
  color: BranchColor
  pos: Pos | null
  focus: number // bumped after an address search: the map zooms to `pos`
  onPick: (p: Pos) => void
}

// The picker map: a pin with a name chip per branch that has a position. Leaflet loads only when this mounts.
export function BranchMap({
  branches,
  hotId,
  follow,
  onHover,
  onPick,
  draft = null
}: {
  branches: Branch[]
  hotId: number | null
  follow: boolean // true: the highlight comes from the list, so the map moves to the pin (a pin hover only highlights)
  onHover: (id: number | null) => void
  onPick: (id: number) => void
  draft?: Draft | null // set = placing mode: a click or a drag sets the position, the other pins are only scenery
}) {
  const box = useRef<HTMLDivElement>(null)
  const pins = useRef(new Map<number, Marker>())
  const cb = useRef({ onHover, onPick, draft })
  cb.current = { onHover, onPick, draft }
  const mine = useRef<{ pin: Marker; el: HTMLElement; chip: HTMLElement } | null>(null)
  const placing = draft != null
  const [lib, setLib] = useState<{ L: Leaflet; map: LeafletMap } | null>(null)
  const [failed, setFailed] = useState(false)
  const loaded = useRef(false)
  const placed = useMemo(() => branches.filter((b) => b.latitude != null && b.longitude != null), [branches])
  // Pins are rebuilt only when a pin itself changes, not on every new array.
  const sig = placed.map((b) => [b.id, b.name, b.color, b.latitude, b.longitude].join('|')).join(';')

  useEffect(() => {
    let dispose = () => {}
    let map: LeafletMap | undefined
    let dead = false
    void Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')])
      .then(([mod]) => {
        if (dead || !box.current) return
        const L = (mod.default ?? mod) as Leaflet
        const made = createLockedMap(L, box.current, {
          onTileError: () => {
            if (!loaded.current) setFailed(true)
          },
          onTileLoad: () => {
            loaded.current = true
            setFailed(false)
          }
        })
        map = made.map
        dispose = made.dispose
        map.on('click', (e) => {
          const at = toPos(e.latlng.lat, e.latlng.lng)
          if (at) cb.current.draft?.onPick(at)
        })
        setLib({ L, map })
      })
      .catch(() => setFailed(true))
    const all = pins.current
    return () => {
      dead = true
      dispose()
      map?.remove()
      all.clear()
      mine.current = null
      setLib(null)
    }
  }, [])

  useEffect(() => {
    if (!lib) return
    const { L, map } = lib
    const group = L.layerGroup().addTo(map)
    pins.current.clear()
    placed.forEach((b, i) => {
      const pin = document.createElement('div')
      pin.className = `pin ${toneClass(b.color)}`
      pin.style.setProperty('--i', String(i))
      const chip = document.createElement('span')
      chip.className = 'pin-chip'
      chip.textContent = b.name
      const dot = document.createElement('span')
      dot.className = 'pin-dot'
      pin.append(chip, dot)
      const m = L.marker([b.latitude!, b.longitude!], {
        icon: L.divIcon({ html: pin, className: 'pin-icon', iconSize: [0, 0] }),
        title: b.name,
        alt: b.name,
        keyboard: false // the list is the keyboard path: one tab stop per branch
      })
      m.on('click', () => cb.current.onPick(b.id))
      m.on('mouseover', () => cb.current.onHover(b.id))
      m.on('mouseout', () => cb.current.onHover(null))
      m.addTo(group)
      pins.current.set(b.id, m)
    })
    return () => {
      group.remove()
      pins.current.clear()
    }
    // placed only changes with sig
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lib, sig])

  // Show every pin: at first, when the list changes, and when the form closes. Never while the form is open.
  useEffect(() => {
    if (!lib || placing || !placed.length) return
    lib.map.fitBounds(lib.L.latLngBounds(placed.map((b) => [b.latitude!, b.longitude!])), {
      paddingTopLeft: [150, 60], // zoom buttons (56px) + half of the widest name chip (90px)
      paddingBottomRight: [60, 60],
      maxZoom: 15,
      animate: !reducedMotion()
    })
    // placed only changes with sig
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lib, sig, placing])

  useEffect(() => {
    if (!lib) return
    pins.current.forEach((m, id) => {
      const el = m.getElement()
      if (el) {
        el.querySelector('.pin')?.classList.toggle('hot', id === hotId)
        // Without leaflet-interactive the pin has no pointer events: a click on it lands on the map.
        el.classList.toggle('leaflet-interactive', !placing)
        el.classList.toggle('opacity-45', placing)
        el.style.display = id === draft?.id ? 'none' : ''
      }
      m.setZIndexOffset(id === hotId ? 1000 : 0)
    })
    const at = follow && hotId != null ? pins.current.get(hotId)?.getLatLng() : undefined
    // setView (not flyTo): it stays inside maxBounds / minZoom all the way.
    if (at) lib.map.setView(at, Math.max(lib.map.getZoom(), 13), { animate: !reducedMotion() })
  }, [lib, sig, hotId, follow, placing, draft?.id])

  useEffect(() => {
    if (!lib) return
    const { L, map } = lib
    const pos = cb.current.draft?.pos
    if (!pos) {
      mine.current?.pin.remove()
      mine.current = null
      return
    }
    const at: LatLngTuple = [pos.latitude, pos.longitude]
    if (!mine.current) {
      const el = document.createElement('div')
      const chip = document.createElement('span')
      chip.className = 'pin-chip'
      const dot = document.createElement('span')
      dot.className = 'pin-dot'
      el.append(chip, dot)
      const pin = L.marker(at, {
        icon: L.divIcon({ html: el, className: 'pin-icon', iconSize: [0, 0] }),
        draggable: true,
        keyboard: false, // the address search is the keyboard way to place it
        zIndexOffset: 2000
      }).addTo(map)
      pin.on('dragend', () => {
        const { lat, lng } = pin.getLatLng()
        const to = toPos(lat, lng)
        const was = cb.current.draft?.pos
        if (to) cb.current.draft?.onPick(to)
        else if (was) pin.setLatLng([was.latitude, was.longitude])
      })
      mine.current = { pin, el, chip }
      // An edited branch may be off screen (the map followed the list elsewhere).
      if (!map.getBounds().contains(at)) map.setView(at, map.getZoom(), { animate: !reducedMotion() })
    } else mine.current.pin.setLatLng(at)
    // Looks like the hot pin, so it stands out from the faded ones.
    mine.current.el.className = `pin hot ${toneClass(cb.current.draft!.color)}`
    mine.current.chip.textContent = cb.current.draft!.name.trim() || 'Chi nhánh mới'
  }, [lib, draft?.pos, draft?.name, draft?.color, placing])

  useEffect(() => {
    const pos = cb.current.draft?.pos
    if (lib && draft?.focus && pos) {
      lib.map.setView([pos.latitude, pos.longitude], 17, { animate: !reducedMotion() })
    }
  }, [lib, draft?.focus])

  return (
    <div className='relative isolate size-full overflow-hidden rounded-[18px] border bg-muted'>
      <div ref={box} className='size-full' />
      {failed ? (
        <div className={`${OVERLAY} bg-background/70`}>Không tải được bản đồ</div>
      ) : (
        !placed.length &&
        !placing && (
          <div className={`${OVERLAY} bg-background/60`}>
            Chưa đặt vị trí chi nhánh nào. Thêm hoặc sửa chi nhánh để đặt.
          </div>
        )
      )}
      {draft && (
        // Right of the zoom buttons; clicks pass through to the map.
        <div className='pointer-events-none absolute left-16 right-2 top-2 z-[600] flex justify-center'>
          <p className='rounded-full border bg-card px-3 py-1.5 text-center text-xs font-medium shadow-md'>
            {draft.pos ? 'Bấm chỗ khác hoặc kéo ghim để đổi' : 'Bấm lên bản đồ để đặt vị trí'}
          </p>
        </div>
      )}
    </div>
  )
}
