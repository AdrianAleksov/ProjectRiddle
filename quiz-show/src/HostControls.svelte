<script lang="ts">
  import type { Connection } from './connection.svelte.ts'

  // exit is only given during a rehearsal
  let { live, exit }: { live: Connection; exit?: () => void } = $props()
  let game = $derived(live.state!)
</script>

<div class="controls">
  {#if exit}<strong>Rehearsal: {game.quizTitle}</strong>{/if}
  <button onclick={() => live.host('start')} disabled={game.phase !== 'lobby' || !game.total}>Start</button>
  <button onclick={() => live.host('lock')} disabled={game.phase !== 'question'}>Lock</button>
  <button onclick={() => live.host('reveal')} disabled={game.phase !== 'locked'}>Reveal</button>
  <button onclick={() => live.host('next')} disabled={game.phase !== 'reveal'}>
    {game.index + 1 < game.total ? 'Next question' : 'Finish'}
  </button>
  <button onclick={() => live.host('reset')}>{exit ? 'Restart' : 'Reset'}</button>
  {#if exit}<button onclick={exit}>Exit</button>{/if}
</div>

<style>
  .controls { position: sticky; top: 0; padding: 0.5rem 0; background: Canvas; }
  strong { width: 100%; }
</style>