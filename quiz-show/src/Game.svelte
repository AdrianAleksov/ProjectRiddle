<script lang="ts">
  import { onDestroy } from 'svelte'
  import Leaderboard from './Leaderboard.svelte'
  import QuizList from './QuizList.svelte'
  import type { ClientMessage, GameState, HostAction, ServerMessage } from '../shared/types'

  let {
    email,
    name,
    rehearsal,
    rehearse = () => {},
    exit,
  }: {
    email: string // only set for the test login
    name: string
    rehearsal?: { quizId: string; run: string }
    rehearse?: (quizId: string) => void
    exit?: () => void
  } = $props()

  let online = $state(false)
  let notice = $state('')
  let game = $state<GameState | null>(null)
  let picks = $state<number[]>([])
  let secondsLeft = $state(0)
  let cleanFeed = $state(false)

  let socket: WebSocket
  let retry: number
  let closed = false
  let endsAt = 0
  let shown = 0

  function connect() {
    const query = new URLSearchParams({ email })
    if (rehearsal) {
      query.set('rehearse', rehearsal.quizId)
      query.set('run', rehearsal.run)
    }
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
    socket = new WebSocket(`${protocol}://${location.host}/api/ws?${query}`)
    socket.onopen = () => (online = true)
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data) as ServerMessage
      if (message.type === 'count') {
        if (game) Object.assign(game, { players: message.players, answered: message.answered })
        return
      }
      game = message
      endsAt = performance.now() + game.remainingMs
      secondsLeft = Math.ceil(game.remainingMs / 1000)
      if (game.mine) picks = game.mine.picks
      else if (game.index !== shown || game.phase === 'lobby') picks = []
      shown = game.index
    }
    socket.onclose = (event) => {
      online = false
      if (closed) return
      if (event.code === 4000) notice = 'This account was opened in another tab.'
      else retry = setTimeout(connect, 1000)
    }
  }

  const send = (msg: ClientMessage) => socket.send(JSON.stringify(msg))
  const host = (action: HostAction) => send({ type: 'host', action })

  function toggle(i: number) {
    if (game?.question?.poll) picks = [i]
    else picks = picks.includes(i) ? picks.filter((p) => p !== i) : [...picks, i]
  }

  const timer = setInterval(() => {
    secondsLeft = Math.max(0, Math.ceil((endsAt - performance.now()) / 1000))
  }, 200)

  // Leaving this screen must close its connection
  onDestroy(() => {
    closed = true
    clearInterval(timer)
    clearTimeout(retry)
    socket.close()
  })

  connect()
</script>

{#if notice}
  <p>{notice}</p>
{:else if !game || (!online && game.role !== 'host')}
  <p>Connecting…</p>
{:else}
  {@const isHost = game.role === 'host'}
  {@const canAnswer = !isHost || !!rehearsal}

  {#if isHost}
    <div class="controls" class:bar={rehearsal}>
      {#if rehearsal}<strong>Rehearsal: {game.quizTitle}</strong>{/if}
      <button onclick={() => host('start')} disabled={game.phase !== 'lobby' || !game.total}>Start</button>
      <button onclick={() => host('lock')} disabled={game.phase !== 'question'}>Lock</button>
      <button onclick={() => host('reveal')} disabled={game.phase !== 'locked'}>Reveal</button>
      <button onclick={() => host('next')} disabled={game.phase !== 'reveal'}>
        {game.index + 1 < game.total ? 'Next question' : 'Finish'}
      </button>
      <button onclick={() => host('reset')}>{rehearsal ? 'Restart' : 'Reset'}</button>
      {#if rehearsal}<button onclick={exit}>Exit</button>{/if}
    </div>
  {/if}

  {#if !rehearsal}<p>{isHost ? 'Showrunner' : 'Player'}: {name}</p>{/if}
  <p>Players: {game.players}. Answered: {game.answered}.</p>

  {#if isHost && !rehearsal}
    <p>Loaded quiz: {game.quizTitle ?? 'none'}</p>
    {#if game.phase === 'lobby'}
      <QuizList {email} {rehearse} load={(quizId) => send({ type: 'load', quizId })} />
    {/if}
  {/if}

  {#if game.phase === 'ended'}
    <h1>Quiz finished</h1>
    {#if isHost}
      <button onclick={() => (cleanFeed = true)}>Open clean feed</button>
      <p>Click once to start the leaderboard, twice quickly to end it.</p>
    {/if}
  {:else if !game.question}
    <h1>Waiting for the host</h1>
  {:else}
    <p>Question {game.index + 1} of {game.total}</p>
    <h1>{game.question.text}</h1>
    {#if game.phase === 'question'}<p>{secondsLeft} seconds left</p>{/if}
    {#if game.phase === 'locked'}<p>Answers are locked</p>{/if}

    {#each game.question.options as option, i}
      <button
        class="option"
        class:picked={picks.includes(i)}
        class:correct={game.correct?.includes(i)}
        disabled={!canAnswer || game.phase !== 'question' || !!game.mine}
        onclick={() => toggle(i)}
      >
        {option}
        {#if game.counts}({game.counts[i]} picked){/if}
        {#if game.correct?.includes(i)}✓{/if}
      </button>
    {/each}

    {#if canAnswer}
      {#if game.mine}
        <p>{game.question.poll ? 'Vote sent' : `Answer locked in at ${game.mine.ms} ms`}</p>
      {:else if game.phase === 'question'}
        <button onclick={() => send({ type: 'answer', picks: $state.snapshot(picks) })} disabled={!picks.length}>
          {game.question.poll ? 'Vote' : 'Submit'}
        </button>
      {/if}
    {/if}
  {/if}
{/if}

{#if game?.phase === 'ended'}
  {#if game.role !== 'host'}
    {#if game.leaderboard}<Leaderboard entries={game.leaderboard} />{/if}
  {:else if cleanFeed}
    <Leaderboard
      entries={game.leaderboard}
      start={() => host('showBoard')}
      close={() => {
        host('hideBoard')
        cleanFeed = false
      }}
    />
  {/if}
{/if}

<style>
  .bar { position: sticky; top: 0; padding: 0.5rem 0; background: Canvas; border-bottom: 1px solid gray; }
  .bar strong { width: 100%; }
</style>