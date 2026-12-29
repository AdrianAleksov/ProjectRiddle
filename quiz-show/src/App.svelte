<script lang="ts">
  import Game from './Game.svelte'

  let email = $state(sessionStorage.getItem('email') ?? '')
  let joined = $state(false)
  let rehearsal = $state<{ quizId: string; run: string } | null>(null)

  function join() {
    sessionStorage.setItem('email', email)
    joined = true
  }

  function rehearse(quizId: string) {
    rehearsal = { quizId, run: `${Date.now()}-${Math.random()}` }
  }
</script>

<main>
  {#if !joined}
    <h1>Test login</h1>
    <input type="email" placeholder="player1@test.com" bind:value={email} />
    <button onclick={join} disabled={!email.includes('@')}>Join</button>
  {:else if rehearsal}
    <Game {email} {rehearsal} exit={() => (rehearsal = null)} />
  {:else}
    <Game {email} {rehearse} />
  {/if}
</main>