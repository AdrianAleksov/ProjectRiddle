<script lang="ts">
  import { untrack } from 'svelte'
  import Auth from './Auth.svelte'
  import Account from './Account.svelte'
  import Privacy from './Privacy.svelte'
  import GameScreen from './GameScreen.svelte'
  import { route, go } from './router.svelte.js'
  //No idea why VSC is being evil here, but I can't say the file is a .ts rather than .js
  //Worst of all one works but the other doensn't???
  import type { Rehearsal } from './connection.svelte.ts'
  import type { Me } from '../shared/types'

  const AUTH_PAGES = ['/login', '/signup', '/forgot', '/confirm', '/reset']

  let devEmail = $state(sessionStorage.getItem('email') ?? '')
  let typed = $state('')
  let config = $state<{ turnstileKey: string; devLogin: boolean } | null>(null)
  let me = $state<Me | null>(null)
  let rehearsal = $state<Rehearsal | null>(null)

  const api = (path: string, init?: RequestInit) => fetch(`${path}?email=${encodeURIComponent(devEmail)}`, init)

  async function load() {
    config ??= await (await fetch('/api/config')).json()
    const res = await api('/api/me')
    me = res.ok ? await res.json() : null
  }

  // Sends people to the page that matches their sign-in state
  $effect(() => {
    if (!config || route.path === '/privacy') return
    const path = route.path
    const emailLink = path === '/confirm' || path === '/reset'
    if (!me) {
      if (!AUTH_PAGES.includes(path)) go('/login', true)
    } else if (!me.username) {
      if (path !== '/account') go('/account', true)
    } else if (!emailLink && path !== '/game' && path !== '/account') {
      go('/game', true)
    }
  })

  // Fetches new medals each time the account page opens
  $effect(() => {
    if (route.path === '/account') untrack(load)
  })

  function testLogin() {
    devEmail = typed
    sessionStorage.setItem('email', typed)
    load()
  }

  async function signOut() {
    await fetch('/api/logout', { method: 'POST' })
    sessionStorage.removeItem('email')
    location.href = '/login'
  }

  const rehearse = (quizId: string) => (rehearsal = { quizId, run: `${Date.now()}-${Math.random()}` })

  load()
</script>

<main>
  {#if route.path === '/privacy'}
    <Privacy />
  {:else if !config}
    <p>Loading…</p>
  {:else if AUTH_PAGES.includes(route.path)}
    {#key route.path}
      <Auth page={route.path.slice(1)} turnstileKey={config.turnstileKey} reload={load} />
    {/key}
    {#if route.path === '/login' && config.devLogin}
      <h2>Test login</h2>
      <input type="email" placeholder="player1@test.com" bind:value={typed} />
      <button onclick={testLogin} disabled={!typed.includes('@')}>Join</button>
    {/if}
    <p><a href="/privacy" target="_blank">Privacy policy</a></p>
  {:else if me}
    {#if me.username && !rehearsal}
      <nav><a href="/game">Game</a> · <a href="/account">My account</a></nav>
    {/if}
    {#if route.path === '/account' || !me.username}
      <Account {me} {api} reload={load} {signOut} back={() => go('/game')} />
    {:else if rehearsal}
      <GameScreen email={devEmail} name={me.username} {rehearsal} exit={() => (rehearsal = null)} />
    {:else}
      <GameScreen email={devEmail} name={me.username} {rehearse} />
    {/if}
  {/if}
</main>