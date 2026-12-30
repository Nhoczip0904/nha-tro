// Thin fetch wrapper. A 401 anywhere except the sign-in/setup forms goes back to sign-in.
let onUnauthorized: () => void = () => {}
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn
}

export interface NeedStart {
  roomId: number
  roomName: string
}

export class ApiError extends Error {
  status: number
  roomId?: number // the room a refused batch is about
  code?: string // why it was refused: 'stale' (changed since the form was opened), 'pending' or 'locked' at sign-in
  needStart?: NeedStart[] // rooms a refused price save wants a water meter reading for
  constructor(message: string, status: number, roomId?: number, code?: string, needStart?: NeedStart[]) {
    super(message)
    this.status = status
    this.roomId = roomId
    this.code = code
    this.needStart = needStart
  }
}

interface Options {
  anonymous?: boolean
  raw?: boolean
}

// body: JSON-able, or a Blob sent as it is (its type is the content type). raw: return the response as a Blob.
export async function api<T = unknown>(
  method: string,
  path: string,
  body?: unknown,
  { anonymous = false, raw = false }: Options = {}
): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': body instanceof Blob ? body.type : 'application/json' },
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
      credentials: 'same-origin'
    })
  } catch {
    throw new Error('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.')
  }
  if (res.status === 401 && !anonymous) {
    onUnauthorized()
    throw new Error('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.')
  }
  if (res.status === 204) return null as T
  if (raw && res.ok) return (await res.blob()) as T
  let data: { error?: string; roomId?: number; code?: string; needStart?: NeedStart[] } | null = null
  try {
    data = await res.json()
  } catch {
    /* empty or non-JSON body */
  }
  if (!res.ok) {
    const message = data?.error || `Có lỗi xảy ra (mã ${res.status}).`
    throw new ApiError(message, res.status, data?.roomId ?? undefined, data?.code, data?.needStart)
  }
  return data as T
}
