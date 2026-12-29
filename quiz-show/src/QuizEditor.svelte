<script lang="ts">
  import { untrack } from 'svelte'
  import { parseQuiz, type Quiz } from '../shared/quiz'

  let {
    initial,
    save,
    cancel,
  }: { initial: Quiz; save: (quiz: Quiz) => Promise<string>; cancel: () => void } = $props()

  // Work on a copy so Cancel discards the changes
  const original = untrack(() => JSON.stringify(initial))
  let quiz = $state<Quiz>(JSON.parse(original))
  let error = $state('')
  let saving = $state(false)

  function addQuestion() {
    quiz.questions.push({ text: '', options: ['', '', '', ''], correct: [], durationSeconds: 20 })
  }

  function toggle(n: number, i: number) {
    const q = quiz.questions[n]
    q.correct = q.correct.includes(i) ? q.correct.filter((c) => c !== i) : [...q.correct, i]
  }

  function moveUp(n: number) {
    const list = quiz.questions
    ;[list[n - 1], list[n]] = [list[n], list[n - 1]]
  }

  async function submit() {
    let checked: Quiz
    try {
      checked = parseQuiz($state.snapshot(quiz))
    } catch (e) {
      error = (e as Error).message
      return
    }
    saving = true
    error = await save(checked)
    saving = false
  }

  function close() {
    if (JSON.stringify(quiz) === original || confirm('Discard your changes?')) cancel()
  }
</script>

<h2>Quiz builder</h2>
<label>Quiz name <input bind:value={quiz.title} maxlength="300" /></label>

{#each quiz.questions as q, n}
  <fieldset>
    <legend>Question {n + 1}</legend>
    <input bind:value={q.text} maxlength="300" placeholder="Question" aria-label="Question" />

    <p>Tick every correct answer.</p>
    {#each q.options as _, i}
      <div class="answer">
        <input
          type="checkbox"
          checked={q.correct.includes(i)}
          onchange={() => toggle(n, i)}
          aria-label="Answer {i + 1} is correct"
        />
        <input bind:value={q.options[i]} maxlength="300" placeholder="Answer {i + 1}" aria-label="Answer {i + 1}" />
      </div>
    {/each}

    <label>Seconds (5 to 120) <input type="number" min="5" max="120" bind:value={q.durationSeconds} /></label>
    <button onclick={() => moveUp(n)} disabled={n === 0}>Move up</button>
    <button onclick={() => quiz.questions.splice(n, 1)} disabled={quiz.questions.length === 1}>Remove</button>
  </fieldset>
{/each}

<button onclick={addQuestion} disabled={quiz.questions.length >= 100}>Add question</button>
{#if error}<p role="alert">{error}</p>{/if}
<button onclick={submit} disabled={saving}>Save quiz</button>
<button onclick={close}>Cancel</button>

<style>
  fieldset { margin: 1rem 0; }
  .answer { display: flex; align-items: center; gap: 0.5rem; }
  .answer input[type='checkbox'] { width: 1.5rem; height: 1.5rem; flex: none; margin: 0; }
</style>