<script lang="ts">
  import HostControls from './HostControls.svelte'
  import QuizList from './QuizList.svelte'
  import Leaderboard from './Leaderboard.svelte'
  import type { Connection } from './connection.svelte.ts'

  let { live, email, rehearse }: { live: Connection; email: string; rehearse: (quizId: string) => void } = $props()
  let game = $derived(live.state!)
  let cleanFeed = $state(false)
</script>

<h1>Showrunner panel</h1>

<section class="status">
  <div><strong>{game.players}</strong> players</div>
  <div><strong>{game.answered}</strong> answered</div>
  <div><strong>{game.phase}</strong> {game.phase === 'question' ? `${live.secondsLeft} s` : ''}</div>
</section>

<p>Loaded quiz: {game.quizTitle ?? 'none'}</p>
<HostControls {live} />

{#if game.question}
  <section>
    <h2>Question {game.index + 1} of {game.total}: {game.question.text}</h2>
    <ul>
      {#each game.question.options as option, i}
        <li>
          {option}
          {#if game.counts}({game.counts[i]} picked){/if}
          {#if game.correct?.includes(i)}✓{/if}
        </li>
      {/each}
    </ul>
  </section>
{:else if game.phase === 'ended'}
  <p>Quiz finished.</p>
  <button onclick={() => (cleanFeed = true)}>Open clean feed</button>
  <p>Click once to start the leaderboard, twice quickly to end it.</p>
{:else}
  <p>{game.total ? 'Ready. Press Start when the host is ready.' : 'Load a quiz from the list below.'}</p>
  <QuizList {email} {rehearse} load={(quizId) => live.send({ type: 'load', quizId })} />
{/if}

{#if cleanFeed && game.phase === 'ended'}
  <Leaderboard
    entries={game.leaderboard}
    start={() => live.host('showBoard')}
    close={() => {
      live.host('hideBoard')
      cleanFeed = false
    }}
  />
{/if}

<style>
  .status { display: flex; gap: 0.5rem; }
  .status div { flex: 1; padding: 0.5rem; border: 1px solid gray; border-radius: 0.5rem; text-align: center; }
  .status strong { display: block; font-size: 1.5rem; }
</style>