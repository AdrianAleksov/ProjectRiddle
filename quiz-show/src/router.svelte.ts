export const route = $state({ path: location.pathname })

export function go(path: string, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](null, '', path)
  route.path = location.pathname
}

window.addEventListener('popstate', () => (route.path = location.pathname))

// Makes normal <a href="/..."> links switch pages without reloading
window.addEventListener('click', (event) => {
  const link = (event.target as Element).closest('a')
  if (!link || link.target || event.button || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (link.origin !== location.origin) return
  event.preventDefault()
  go(link.pathname)
})