// The same rules as the server (TenantsEndpoints.TryPhone).
export const PHONE_ERROR = 'Số điện thoại không đúng. Ví dụ: 0912345678.'

const clean = (s: string) => s.replace(/[\s.-]/g, '').replace(/^\+84/, '0')

/** Ten-digit mobile or eleven-digit fixed line; null for anything else. */
export function normalPhone(s: string | null | undefined) {
  const n = clean(s ?? '')
  return /^(0[35789]\d{8}|02\d{9})$/.test(n) ? n : null
}

/** What to send for a typed phone: '' when blank, undefined when wrong. A stored value left unchanged passes as it is. */
export function toPhone(typed: string, stored: string | null) {
  if (!clean(typed)) return ''
  return normalPhone(typed) ?? (typed.trim() === stored?.trim() ? typed.trim() : undefined)
}
