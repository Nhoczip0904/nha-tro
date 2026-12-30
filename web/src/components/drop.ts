import { useState } from 'react'

// Button + panel props for a row that drops details down (the two can sit in different places).
// `opened` is kept by the page so a redraw keeps them open.
export function useDrop(id: string | number, opened: Set<string | number>) {
  const [open, setOpen] = useState(() => opened.has(id))
  return {
    button: {
      type: 'button' as const,
      'data-k': `row-${id}`,
      'aria-expanded': open,
      'aria-controls': `more-${id}`,
      onClick: () => {
        if (open) opened.delete(id)
        else opened.add(id)
        setOpen(!open)
      }
    },
    panel: { className: 'more-body', id: `more-${id}`, hidden: !open }
  }
}
