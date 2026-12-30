// Set the theme before the first paint (no light flash in dark mode). Same rule as app/theme.ts.
var t
try {
  t = localStorage.getItem('theme')
} catch (e) {}
var dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
if (dark) document.documentElement.classList.add('dark')
// Fetch the background now, not when the page that draws it has rendered. Only this theme's file.
var scene = document.createElement('link')
scene.rel = 'preload'
scene.as = 'image'
scene.fetchPriority = 'high'
scene.href = document.querySelector('link[data-scene=' + (dark ? 'night' : 'day') + ']').href
document.head.appendChild(scene)
