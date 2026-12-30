import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, setUnauthorizedHandler } from './api'

const reply = (status: number, body?: BodyInit | null, type = 'application/json') =>
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(body ?? null, { status, headers: { 'Content-Type': type } }))
  )

afterEach(() => {
  vi.unstubAllGlobals()
  setUnauthorizedHandler(() => {})
})

describe('api', () => {
  it('401 on a normal call runs the handler and throws the expired-session message', async () => {
    const handler = vi.fn()
    setUnauthorizedHandler(handler)
    reply(401, '{}')
    await expect(api('GET', '/rooms')).rejects.toThrow('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.')
    expect(handler).toHaveBeenCalledOnce()
  })

  it('401 on an anonymous call does not run the handler and shows the server error', async () => {
    const handler = vi.fn()
    setUnauthorizedHandler(handler)
    reply(401, JSON.stringify({ error: 'Sai tên đăng nhập hoặc mật khẩu.' }))
    await expect(api('POST', '/auth/login', {}, { anonymous: true })).rejects.toThrow(
      'Sai tên đăng nhập hoặc mật khẩu.'
    )
    expect(handler).not.toHaveBeenCalled()
  })

  it('a rejected fetch throws the network message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(api('GET', '/rooms')).rejects.toThrow('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.')
  })

  it('204 returns null', async () => {
    reply(204)
    expect(await api('DELETE', '/rooms/1')).toBeNull()
  })

  it('an error body gives its message and the status; no body gives the generic one', async () => {
    reply(409, JSON.stringify({ error: 'Phòng đã có người.' }))
    await expect(api('POST', '/rooms', {})).rejects.toMatchObject({ message: 'Phòng đã có người.', status: 409 })
    reply(500, 'oops', 'text/plain')
    await expect(api('GET', '/rooms')).rejects.toThrow('Có lỗi xảy ra (mã 500).')
  })

  it('an error body that names a room carries its id', async () => {
    reply(409, JSON.stringify({ error: 'Phòng vừa đổi.', roomId: 7 }))
    await expect(api('POST', '/invoices/import', {})).rejects.toMatchObject({ roomId: 7 })
  })

  it('a refusal that asks for meter readings carries the rooms', async () => {
    const needStart = [{ roomId: 4, roomName: 'P101' }]
    reply(409, JSON.stringify({ error: 'Nhập số đang có trên đồng hồ nước.', needStart }))
    await expect(api('PUT', '/settings?branchId=1', {})).rejects.toMatchObject({ status: 409, needStart })
  })

  it('raw returns a Blob; JSON body is sent with credentials', async () => {
    reply(200, 'xlsx-bytes', 'application/octet-stream')
    expect(await api('GET', '/export', undefined, { raw: true })).toBeInstanceOf(Blob)
    reply(200, '{"a":1}')
    expect(await api('POST', '/x', { b: 2 })).toEqual({ a: 1 })
    const [url, init] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe('/api/x')
    expect(init).toMatchObject({
      method: 'POST',
      body: '{"b":2}',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }
    })
  })
})
