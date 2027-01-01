<script lang="ts">
  import { fade } from 'svelte/transition'
  import Leaderboard from './Leaderboard.svelte'
  import type { Connection } from './connection.svelte.ts'

  let { live }: { live: Connection } = $props()
  let game = $derived(live.state!)

  let picks = $state<number[]>([])
  let now = $state(Date.now())
  let shown = 0
  const dayMs = 24 * 60 * 60 * 1000
  const segmentsByDigit = [
    ['a', 'b', 'c', 'd', 'e', 'f'],
    ['b', 'c'],
    ['a', 'b', 'd', 'e', 'g'],
    ['a', 'b', 'c', 'd', 'g'],
    ['b', 'c', 'f', 'g'],
    ['a', 'c', 'd', 'f', 'g'],
    ['a', 'c', 'd', 'e', 'f', 'g'],
    ['a', 'b', 'c'],
    ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
    ['a', 'b', 'c', 'd', 'f', 'g'],
  ]
  const segments = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  const countdown = $derived.by(() => {
    const remaining = Math.max(0, (game.scheduledAt ?? now) - now)
    const remainingSeconds = Math.ceil(remaining / 1000)
    const days = Math.floor(remainingSeconds / 86_400)
    const hours = Math.floor((remainingSeconds % 86_400) / 3600)
    const minutes = Math.floor((remainingSeconds % 3600) / 60)
    const seconds = remainingSeconds % 60
    return [
      { label: 'Days', value: String(days).padStart(2, '0') },
      { label: 'Hours', value: String(hours).padStart(2, '0') },
      { label: 'Minutes', value: String(minutes).padStart(2, '0') },
      { label: 'Seconds', value: String(seconds).padStart(2, '0') },
    ]
  })
  const scheduledLocal = $derived(
    game.scheduledAt === null
      ? ''
      : new Date(game.scheduledAt).toLocaleString(undefined, {
          weekday: 'long',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          timeZoneName: 'short',
        }),
  )

  $effect(() => {
    if (game.scheduledAt === null) return
    const interval = window.setInterval(() => (now = Date.now()), 1000)
    return () => window.clearInterval(interval)
  })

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

  const isCorrect = (i: number) => !!game.correct?.includes(i)
  const isWrong = (i: number) =>
    game.phase === 'reveal' && !game.question?.poll && !!game.mine?.picks.includes(i) && !isCorrect(i)
  const screenKey = $derived.by(() => {
    if (game.phase === 'ended') {
      if (game.leaderboardClosed) return 'show-over'
      return game.leaderboard ? 'leaderboard' : 'awaiting-leaderboard'
    }
    if (!game.question) return game.scheduledAt === null ? 'no-show' : 'scheduled'
    return `question-${game.index}`
  })
</script>

<section class="player-shell">
  <div class="player-screen-stage">
    {#key screenKey}
      <div class="player-screen" transition:fade={{ duration: 420 }}>
        {#if game.phase === 'ended'}
          {#if game.leaderboardClosed}
            <div class="show-over">
              <h1>Show is over. Thanks for playing!</h1>
            </div>
          {:else}
            <div class="awaiting-board">
              <h1>Awaiting leaderboard</h1>
              {#if game.leaderboard}<Leaderboard entries={game.leaderboard} />{/if}
            </div>
          {/if}
        {:else if !game.question}
          {#if game.scheduledAt !== null}
            <section class="show-countdown">
              <p class="countdown-title">The show starts in</p>
              <div
                class="countdown-display"
                role="timer"
                aria-live="off"
                aria-label={`Time until show: ${countdown.map((unit) => `${unit.value} ${unit.label.toLowerCase()}`).join(', ')}`}
              >
                {#each countdown as unit, i}
                  <div class="countdown-unit">
                    <div class="countdown-digits" aria-hidden="true">
                      {#each unit.value.split('') as digit}
                        <span class="countdown-digit">
                          {#each segments as segment}
                            <i class={`segment segment-${segment}${segmentsByDigit[Number(digit)].includes(segment) ? ' lit' : ''}`}></i>
                          {/each}
                        </span>
                      {/each}
                    </div>
                    <span class="countdown-label">{unit.label}</span>
                  </div>
                  {#if i < countdown.length - 1}<span class="countdown-colon" aria-hidden="true">:</span>{/if}
                {/each}
              </div>
              <p class="scheduled-local">
                Scheduled for <time datetime={new Date(game.scheduledAt).toISOString()}>{scheduledLocal}</time> (your local time)
              </p>
              <p class="scheduled-player-count">{game.players} players in the game</p>
            </section>
          {:else}
            <div class="no-show">
              <h1>No show scheduled for now. Have this picture of a puppy instead</h1>
              <img src="/puppy.jpg" alt="A sleeping puppy curled up on a blanket" />
            </div>
          {/if}
        {:else}
          <div class="question-panel">
            <p class="player-question-count">Question {game.index + 1} of {game.total}</p>
            {#if game.phase === 'reveal'}
              <p class="reveal-count">{game.players} players · {game.answered ?? 0} answered</p>
            {:else}
              <p class="reveal-count">{game.players} players</p>
            {/if}
            <p class="answer-instruction">
              {game.question.poll
                ? 'Pick one option'
                : `Pick ${game.question.correctCount} correct answer${game.question.correctCount === 1 ? '' : 's'}`}
            </p>
            <h1>{game.question.text}</h1>
            <p class="question-status">
              {#if game.phase === 'question'}{live.secondsLeft} seconds left{:else if game.phase === 'locked'}Answers are locked{/if}
            </p>

            <div class="option-list">
              {#each Array.from({ length: 4 }) as _, i}
                <div class="option-slot">
                  {#if game.question.options[i] !== undefined}
                    <button
                      class={{ option: true, picked: picks.includes(i), correct: isCorrect(i), wrong: isWrong(i) }}
                      disabled={game.phase !== 'question' || !!game.mine}
                      onclick={() => toggle(i)}
                    >
                      <span>{game.question.options[i]}</span>
                      <span class="option-right">
                        {#if game.phase === 'reveal'}
                          <span class="option-count">{game.counts?.[i] ?? 0} picked</span>
                        {/if}
                        <span class="answer-feedback">{#if isCorrect(i)}✓{:else if isWrong(i)}✕{/if}</span>
                      </span>
                    </button>
                  {:else}
                    <div class="option-placeholder" aria-hidden="true"></div>
                  {/if}
                </div>
              {/each}
            </div>

            <div class="answer-action">
              {#if game.mine}
                <p>{game.question.poll ? 'Vote sent' : `Answer locked in at ${game.mine.ms} ms`}</p>
              {:else if game.phase === 'question'}
                <button onclick={() => live.send({ type: 'answer', picks: $state.snapshot(picks) })} disabled={!picks.length}>
                  {game.question.poll ? 'Vote' : 'Submit'}
                </button>
              {/if}
            </div>
          </div>
        {/if}
      </div>
    {/key}
  </div>
</section>