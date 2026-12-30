import { toPos, type Pos } from './map-lock'

// OpenStreetMap's free address search (Nominatim). One request per owner action, never per keystroke (its usage policy).
const URL_BASE = 'https://nominatim.openstreetmap.org/search'

// The address's place in Việt Nam, rounded to 6 decimals; null when nothing is found inside the mainland box.
// Throws when the service cannot be reached, or does not answer in 8 s.
export async function findAddress(address: string): Promise<Pos | null> {
  const q = new URLSearchParams({
    q: address,
    format: 'jsonv2',
    countrycodes: 'vn',
    limit: '1',
    'accept-language': 'vi'
  })
  const res = await fetch(`${URL_BASE}?${q}`, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const hit = ((await res.json()) as { lat: string; lon: string }[])[0]
  if (!hit) return null
  return toPos(Number(hit.lat), Number(hit.lon))
}
