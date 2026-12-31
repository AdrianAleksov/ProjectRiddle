<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import AdminView from './AdminView.svelte'
  import PlayerView from './PlayerView.svelte'
  import HostControls from './HostControls.svelte'
  import { createConnection, type Rehearsal } from './connection.svelte.js'

  //No idea why VSC is being evil here, but I can't say the file is a .ts rather than .js

  let {
    email,
    name,
    rehearsal,
    rehearse = () => {},
    exit,
  }: {
    email: string
    name: string
    rehearsal?: Rehearsal
    rehearse?: (quizId: string) => void
    exit?: () => void
  } = $props()

  const live = untrack(() => createConnection(email, rehearsal))
  onDestroy(live.close)
</script>

{#if live.notice}
  <p>{live.notice}</p>
{:else if !live.state || (!live.online && live.state.role !== 'host')}
  <p>Connecting…</p>
{:else if rehearsal}
  <HostControls {live} {exit} />
  <PlayerView {live} {name} />
{:else if live.state.role === 'host'}
  <AdminView {live} {email} {rehearse} />
{:else}
  <PlayerView {live} {name} />
{/if}