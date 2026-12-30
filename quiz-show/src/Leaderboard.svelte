<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import type { LeaderboardEntry } from '../shared/types'

  // Players get no start or close: the showrunner controls their screen
  let {
    entries,
    start,
    close,
  }: { entries?: LeaderboardEntry[]; start?: () => void; close?: () => void } = $props()

  let lastClick = -Infinity

  function click() {
    if (!close) return
    const now = performance.now()
    if (now - lastClick < 600) return close() // two quick clicks end it
    lastClick = now
    if (!entries) start?.()
  }

  onMount(() => {
    // Hides the browser bars on the showrunner's screen, where supported
    if (close) document.documentElement.requestFullscreen?.().catch(() => {})
  })
  onDestroy(() => {
    if (close && document.fullscreenElement) document.exitFullscreen()
  })
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="feed" class:host={close} onclick={click}>
  <h1>Leaderboard</h1>
  {#if entries && !entries.length}
    <p>No correct answers</p>
  {/if}
  <ol>
    {#each entries ?? [] as entry, i}
      <!-- Last place appears first, the winner last -->
      <li class:podium={i < 3} style="animation-delay: {0.5 + ((entries?.length ?? 0) - 1 - i) * 0.9}s">
        <span>{i + 1}</span>
        <span class="name">{entry.username}</span>
        <span>{entry.correct} correct</span>
        <span>{(entry.ms / 1000).toFixed(3)} s</span>
      </li>
    {/each}
  </ol>
</div>

<style>
  .feed {
    position: fixed;
    inset: 0;
    z-index: 100;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: #171433;
    color: white;
    user-select: none;
    touch-action: manipulation;
    font-variant-numeric: tabular-nums;
  }
  .feed.host { cursor: none; }
  h1 { margin: 0 0 3vh; font-size: 6vmin; }
  ol { list-style: none; margin: 0; padding: 0; width: min(90vw, 140vh); }
  li {
    display: grid;
    grid-template-columns: 2em 1fr auto 6em;
    gap: 1em;
    align-items: center;
    height: 6.6vh;
    margin-bottom: 0.8vh;
    padding: 0 1em;
    border-radius: 0.8vh;
    background: #2b2659;
    font-size: max(14px, 2.8vmin);
    opacity: 0;
    animation: enter 0.6s ease-out forwards;
  }
  li.podium { background: #ffc83d; color: #171433; font-weight: 700; }
  .name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  li span:last-child { text-align: right; }
  @keyframes enter {
    from { opacity: 0; transform: translateX(-8vw); }
    to { opacity: 1; transform: none; }
  }
</style>