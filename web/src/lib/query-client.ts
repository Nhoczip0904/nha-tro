import { QueryClient } from '@tanstack/react-query'

// gcTime 0: a screen you leave is forgotten, so every visit reads fresh data. The old app built the next screen off-DOM;
// here "Đang tải…" shows briefly on each visit.
// Mounted queries keep their data, so setQueryData on an open screen still works.
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, gcTime: 0 } }
})
