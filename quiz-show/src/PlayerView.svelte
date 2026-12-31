<script lang="ts">
  import Leaderboard from './Leaderboard.svelte'
  import type { Connection } from './connection.svelte.ts'

  let { live, name }: { live: Connection; name: string } = $props()
  let game = $derived(live.state!)

  let picks = $state<number[]>([])
  let shown = 0

  // Restores a sent answer, or clears the selection for a new question
  $effect(() => {
    if (game.mine) picks = game.mine.picks
    else if (game.index !== shown || game.phase === 'lobby') picks = []
    shown = game.index
  })

  function toggle(i: number) {
    if (game.question?.poll) picks = [i]
    else picks = picks.includes(i) ? picks.filter((p) => p !== i) : [...picks, i]
  }
</script>

<p>Playing as {name}</p>
<p>Players: {game.players}. Answered: {game.answered}.</p>

{#if game.phase === 'ended'}
  <h1>Quiz finished</h1>
  {#if game.leaderboard}<Leaderboard entries={game.leaderboard} />{/if}
{:else if !game.question}
  <h1>Waiting for the host</h1>
{:else}
  <p>Question {game.index + 1} of {game.total}</p>
  <h1>{game.question.text}</h1>
  {#if game.phase === 'question'}<p>{live.secondsLeft} seconds left</p>{/if}
  {#if game.phase === 'locked'}<p>Answers are locked</p>{/if}

  {#each game.question.options as option, i}
    <button
      class="option"
      class:picked={picks.includes(i)}
      class:correct={game.correct?.includes(i)}
      disabled={game.phase !== 'question' || !!game.mine}
      onclick={() => toggle(i)}
    >
      {option}
      {#if game.counts}({game.counts[i]} picked){/if}
      {#if game.correct?.includes(i)}✓{/if}
    </button>
  {/each}

  {#if game.mine}
    <p>{game.question.poll ? 'Vote sent' : `Answer locked in at ${game.mine.ms} ms`}</p>
  {:else if game.phase === 'question'}
    <button onclick={() => live.send({ type: 'answer', picks: $state.snapshot(picks) })} disabled={!picks.length}>
      {game.question.poll ? 'Vote' : 'Submit'}
    </button>
  {/if}
{/if}