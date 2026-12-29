<script lang="ts">
  import QuizList from './QuizList.svelte'
  import type { ClientMessage, GameState } from '../shared/types'

  let email = $state(sessionStorage.getItem('email') ?? '')
  let joined = $state(false)
  let online = $state(false)
  let notice = $state('')
  let game = $state<GameState | null>(null)
  let picks = $state<number[]>([])
  let secondsLeft = $state(0)

  let socket: WebSocket
  let endsAt = 0
  let shown = 0

  function connect() {
    joined = true
    notice = ''
    sessionStorage.setItem('email', email)
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
    socket = new WebSocket(`${protocol}://${location.host}/api/ws?email=${encodeURIComponent(email)}`)
    socket.onopen = () => (online = true)
    socket.onmessage = (event) => {
      game = JSON.parse(event.data) as GameState
      endsAt = performance.now() + game.remainingMs
      secondsLeft = Math.ceil(game.remainingMs / 1000)
      if (game.mine) picks = game.mine.picks
      else if (game.index !== shown || game.phase === 'lobby') picks = []
      shown = game.index
    }
    socket.onclose = (event) => {
      online = false
      if (event.code === 4000) notice = 'This account was opened in another tab.'
      else setTimeout(connect, 1000)
    }
  }

  const send = (msg: ClientMessage) => socket.send(JSON.stringify(msg))

  function toggle(i: number) {
    if (game?.question?.poll) picks = [i]
    else picks = picks.includes(i) ? picks.filter((p) => p !== i) : [...picks, i]
  }

  setInterval(() => {
    secondsLeft = Math.max(0, Math.ceil((endsAt - performance.now()) / 1000))
  }, 200)
</script>

<main>
  {#if !joined}
    <h1>Test login</h1>
    <input type="email" placeholder="player1@test.com" bind:value={email} />
    <button onclick={connect} disabled={!email.includes('@')}>Join</button>
  {:else if notice}
    <p>{notice}</p>
  {:else if !game || (!online && game.role !== 'host')}
    <p>Connecting… If this stays, check .dev.vars and restart the server.</p>
  {:else}
    <p>{game.role === 'host' ? 'Showrunner' : 'Player'}: {email}</p>
    <p>Players: {game.players}. Answered: {game.answered}.</p>

    {#if game.role === 'host'}
      <div class="controls">
        <button onclick={() => send({ type: 'host', action: 'start' })} disabled={game.phase !== 'lobby' || !game.total}>Start</button>
        <button onclick={() => send({ type: 'host', action: 'lock' })} disabled={game.phase !== 'question'}>Lock</button>
        <button onclick={() => send({ type: 'host', action: 'reveal' })} disabled={game.phase !== 'locked'}>Reveal</button>
        <button onclick={() => send({ type: 'host', action: 'next' })} disabled={game.phase !== 'reveal'}>
          {game.index + 1 < game.total ? 'Next question' : 'Finish'}
        </button>
        <button onclick={() => send({ type: 'host', action: 'reset' })}>Reset</button>
      </div>
      <p>Loaded quiz: {game.quizTitle ?? 'none'}</p>
      {#if game.phase === 'lobby'}
        <QuizList {email} load={(quizId) => send({ type: 'load', quizId })} />
      {/if}
    {/if}

    {#if game.phase === 'ended'}
      <h1>Quiz finished</h1>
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
          disabled={game.role === 'host' || game.phase !== 'question' || !!game.mine}
          onclick={() => toggle(i)}
        >
          {option}
          {#if game.counts}({game.counts[i]} picked){/if}
          {#if game.correct?.includes(i)}✓{/if}
        </button>
      {/each}

      {#if game.role === 'player'}
        {#if game.mine}
          <p>{game.question.poll ? 'Vote sent' : `Answer locked in at ${game.mine.ms} ms`}</p>
        {:else if game.phase === 'question'}
          <button onclick={() => send({ type: 'answer', picks: $state.snapshot(picks) })} disabled={!picks.length}>{game.question.poll ? 'Vote' : 'Submit'}</button>
        {/if}
      {/if}
    {/if}
  {/if}
</main>