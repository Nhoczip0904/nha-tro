import { createFileRoute, redirect } from '@tanstack/react-router'
import { HistoryPage } from '@/features/history/HistoryPage'

// A room's history; the menu keeps Phòng lit. Anything but 1-9 digits goes to the default page.
export const Route = createFileRoute('/phong/$roomId')({
  beforeLoad: ({ params }) => {
    if (!/^\d{1,9}$/.test(params.roomId)) throw redirect({ to: '/hoa-don', replace: true })
  },
  component: History
})

function History() {
  const { roomId } = Route.useParams()
  return <HistoryPage key={roomId} roomId={Number(roomId)} />
}
