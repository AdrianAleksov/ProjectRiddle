<script lang="ts">
  import HostControls from './HostControls.svelte'
  import QuizList from './QuizList.svelte'
  import Leaderboard from './Leaderboard.svelte'
  import type { Connection } from './connection.svelte.ts'

  let { live, email, rehearse }: { live: Connection; email: string; rehearse: (quizId: string) => void } = $props()
  let game = $derived(live.state!)
  let cleanFeed = $state(false)
  let scheduleInput = $state('')
  let scheduleError = $state('')
  let scheduleNow = $state(Date.now())

  const scheduleCountdown = $derived.by(() => {
    if (game.scheduledAt === null) return null
    const remaining = Math.ceil(Math.max(0, game.scheduledAt - scheduleNow) / 1000)
    const days = Math.floor(remaining / 86_400)
    const hours = Math.floor((remaining % 86_400) / 3600)
    const minutes = Math.floor((remaining % 3600) / 60)
    const seconds = remaining % 60
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${pad(days)}d ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
  })

  const toLocalInput = (timestamp: number) => {
    const date = new Date(timestamp)
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
    return date.toISOString().slice(0, 16)
  }

  $effect(() => {
    scheduleInput = game.scheduledAt === null ? '' : toLocalInput(game.scheduledAt)
  })

  $effect(() => {
    if (game.scheduledAt === null) return
    const interval = window.setInterval(() => (scheduleNow = Date.now()), 1000)
    return () => window.clearInterval(interval)
  })

  function setSchedule(event: SubmitEvent) {
    event.preventDefault()
    const scheduledAt = new Date(scheduleInput).getTime()
    if (!Number.isSafeInteger(scheduledAt) || scheduledAt % 60_000 !== 0) {
      scheduleError = 'Choose a valid date and time.'
      return
    }
    live.send({ type: 'schedule', scheduledAt })
    scheduleError = ''
  }

  function clearSchedule() {
    live.send({ type: 'schedule', scheduledAt: null })
    scheduleError = ''
  }

  const formatSchedule = (timestamp: number) =>
    new Date(timestamp).toLocaleString(undefined, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    })
</script>

<section class="admin-page">
<h1>Showrunner panel</h1>

<section class="status">
  <div><strong>{game.players}</strong> players</div>
  {#if game.phase === 'question' || game.phase === 'locked' || game.phase === 'reveal'}
    <div><strong>{game.answered ?? 0}</strong> answered</div>
  {/if}
  <div><strong>{game.phase}</strong> {game.phase === 'question' ? `${live.secondsLeft} s` : ''}</div>
</section>

<p>Loaded quiz: {game.quizTitle ?? 'none'}</p>
<section class="show-schedule-admin">
  <h2>Show schedule</h2>
  <form onsubmit={setSchedule}>
    <label>
      Date and time <span>(your local time, minute precision)</span>
      <input type="datetime-local" step="60" required bind:value={scheduleInput} />
    </label>
    <div class="schedule-actions">
      <button type="submit">Set show time</button>
      <button type="button" class="secondary" onclick={clearSchedule} disabled={game.scheduledAt === null}>
        Clear schedule
      </button>
    </div>
  </form>
  {#if game.scheduledAt !== null}
    <p>Currently scheduled for {formatSchedule(game.scheduledAt)}</p>
    <p class="admin-countdown" role="timer" aria-live="off">
      <span>Time remaining</span>
      <strong>{scheduleCountdown}</strong>
    </p>
  {:else}
    <p>No show time is set.</p>
  {/if}
  {#if scheduleError}<p role="alert">{scheduleError}</p>{/if}
</section>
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
</section>