<script lang="ts">
  import type { Me } from '../shared/types'
  import Game from './Game.svelte'
  import Auth from './Auth.svelte'
  import Account from './Account.svelte'
  import Privacy from './Privacy.svelte'

  let devEmail = $state(sessionStorage.getItem('email') ?? '')
  let typed = $state('')
  let config = $state<{ turnstileKey: string; devLogin: boolean } | null>(null)
  let me = $state<Me | null>(null)
  let showAccount = $state(false)
  let rehearsal = $state<{ quizId: string; run: string } | null>(null)

  const api = (path: string, init?: RequestInit) =>
    fetch(`${path}?email=${encodeURIComponent(devEmail)}`, init)

  async function load() {
    config ??= await (await fetch('/api/config')).json()
    const res = await api('/api/me')
    me = res.ok ? await res.json() : null
  }

  function testLogin() {
    devEmail = typed
    sessionStorage.setItem('email', typed)
    load()
  }

  async function signOut() {
    await fetch('/api/logout', { method: 'POST' })
    sessionStorage.removeItem('email')
    location.reload()
  }

  const rehearse = (quizId: string) => (rehearsal = { quizId, run: `${Date.now()}-${Math.random()}` })

  if (location.pathname !== '/privacy') load()
</script>

<main>
  {#if location.pathname === '/privacy'}
    <Privacy />
  {:else if !config}
    <p>Loading…</p>
  {:else if !me || /^#(confirm|reset)=/.test(location.hash)}
    <h1>Sign in to play</h1>
    <Auth turnstileKey={config.turnstileKey} reload={load} />
    <p>By creating an account you agree to the <a href="/privacy" target="_blank">privacy policy</a>.</p>
    {#if config.devLogin}
      <h2>Test login</h2>
      <input type="email" placeholder="player1@test.com" bind:value={typed} />
      <button onclick={testLogin} disabled={!typed.includes('@')}>Join</button>
    {/if}
  {:else if !me.username || showAccount}
    <Account {me} {api} reload={load} {signOut} back={() => (showAccount = false)} />
  {:else if rehearsal}
    <Game email={devEmail} name={me.username} {rehearsal} exit={() => (rehearsal = null)} />
  {:else}
    <button onclick={async () => { await load(); showAccount = true }}>My account</button>
    <Game email={devEmail} name={me.username} {rehearse} />
  {/if}
</main>