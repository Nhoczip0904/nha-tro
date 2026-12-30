import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@/app/App'
import { sceneReady } from '@/app/scene'
import { initTheme } from '@/app/theme'

import '@/styles/fonts.css'
import '@/styles/globals.css'
import '@/styles/print.css'

const rootElement = document.getElementById('app')

initTheme()

if (!rootElement) throw new Error('Root element not found')

void sceneReady().then(() =>
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
)
