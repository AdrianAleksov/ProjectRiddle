<script lang="ts">
  import { untrack } from 'svelte'
  import type { Me } from '../shared/types'

  let {
    me,
    api,
    reload,
    signOut,
    back,
  }: {
    me: Me
    api: (path: string, init?: RequestInit) => Promise<Response>
    reload: () => Promise<void>
    signOut: () => void
    back: () => void
  } = $props()

  let username = $state(untrack(() => me.username ?? ''))
  let message = $state('')
  let open = $state('')
  let current = $state('')
  let next = $state('')
  let repeat = $state('')
  let passwordMessage = $state('')

  async function changePassword() {
    if (next !== repeat) return void (passwordMessage = "The new passwords don't match")
    const res = await api('/api/me/password', { method: 'POST', body: JSON.stringify({ current, next }) })
    passwordMessage = res.ok ? 'Password changed' : await res.text()
    if (res.ok) current = next = repeat = ''
  }

  async function save() {
    const res = await api('/api/me', { method: 'PUT', body: JSON.stringify({ username }) })
    message = res.ok ? 'Saved' : await res.text()
    if (res.ok) await reload()
  }

  async function remove() {
    if (!confirm('Delete your account and medals? This cannot be undone.')) return
    const res = await api('/api/me', { method: 'DELETE' })
    if (res.ok) signOut()
    else message = 'Could not delete the account'
  }

  const describe = (m: Me['medals'][number]) =>
    `Place ${m.place} in ${m.title}, ${new Date(m.date).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' })}`
</script>

<section class="account-page">
<h1>{me.username ? 'My account' : 'Choose a username'}</h1>
<p>{me.email}</p>
<label>Username (shown on the leaderboard) <input bind:value={username} maxlength="20" /></label>
<button onclick={save}>Save</button>
{#if message}<p role="status">{message}</p>{/if}

{#if me.username}
  <h2>Medals</h2>
  {#each me.medals as medal (medal.showId)}
    <!-- Hover on a computer, tap on a phone -->
    <button title={describe(medal)} aria-label={describe(medal)} onclick={() => (open = describe(medal))}>
      {['🥇', '🥈', '🥉'][medal.place - 1] ?? '🏅'}
    </button>
  {:else}
    <p>No medals yet</p>
  {/each}
  {#if open}<p>{open}</p>{/if}

  <h2>Change password</h2>
  <input type="password" placeholder="Current password" autocomplete="current-password" maxlength="128" bind:value={current} />
  <input type="password" placeholder="New password (12 or more)" autocomplete="new-password" maxlength="128" bind:value={next} />
  <input type="password" placeholder="Repeat new password" autocomplete="new-password" maxlength="128" bind:value={repeat} />
  <button onclick={changePassword} disabled={!current || next.length < 12 || !repeat}>Change password</button>
  {#if passwordMessage}<p role="status">{passwordMessage}</p>{/if}

  <p><button onclick={back}>Back to the game</button></p>
{/if}

<p><button onclick={signOut}>Sign out</button> <button onclick={remove}>Delete account</button></p>
<p><a href="/privacy" target="_blank">Privacy policy</a></p>
</section>