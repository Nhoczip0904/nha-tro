import { useRef } from 'react'

const MAX_BYTES = 2 * 1024 * 1024 // same cap as the server

// A hidden file input and the function that opens it. The same file can be chosen again after a correction.
export function useChooser(setError: (msg: string) => void, onFile: (file: File) => void) {
  const ref = useRef<HTMLInputElement>(null)
  const input = (
    <input
      ref={ref}
      type='file'
      accept='.xlsx'
      hidden
      onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file) return
        setError('')
        if (file.size > MAX_BYTES) return setError(`File ${file.name} lớn hơn 2 MB nên không nhập được.`)
        onFile(file)
      }}
    />
  )
  return { input, open: () => ref.current?.click() }
}
