// VietQR (Napas, EMVCo merchant-presented) transfer payload built here, no outside service.
// Format checked against the published samples in the test file.

export function crc16(s: string): string {
  let crc = 0xffff // CRC-16/CCITT-FALSE
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, '0')}${value}`

export function vietqrPayload({
  bin,
  account,
  amount,
  note
}: {
  bin: string
  account: string
  amount: number
  note: string
}): string {
  if (!/^\d{6}$/.test(bin)) throw new Error('BIN phải có 6 chữ số')
  if (!/^\d{6,19}$/.test(account)) throw new Error('Số tài khoản phải có 6–19 chữ số')
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Số tiền phải là số nguyên dương')
  if (!/^[A-Za-z0-9 ]{1,25}$/.test(note)) {
    throw new Error('Nội dung chỉ gồm chữ không dấu, số, khoảng trắng (tối đa 25)')
  }
  const body =
    tlv('00', '01') +
    tlv('01', '12') +
    tlv('38', tlv('00', 'A000000727') + tlv('01', tlv('00', bin) + tlv('01', account)) + tlv('02', 'QRIBFTTA')) +
    tlv('53', '704') +
    tlv('54', String(amount)) +
    tlv('58', 'VN') +
    tlv('62', tlv('08', note)) +
    '6304'
  return body + crc16(body)
}

const MAX_NOTE = 25

// "P<room> T<MM> <YYYY>" (+ " TP" for a closing invoice): plain A-Z/0-9/space, <= 25 chars; a long room name is cut, the date stays.
// A room already named "P304" is not prefixed again.
export function transferNote(roomName: string, month: string, closing: boolean): string {
  const [year, mm] = month.split('-')
  const tail = ` T${mm} ${year}${closing ? ' TP' : ''}`
  const room = roomName
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const head = /^P\d/.test(room) ? room : `P${room}`
  return head.slice(0, MAX_NOTE - tail.length).trimEnd() + tail
}
