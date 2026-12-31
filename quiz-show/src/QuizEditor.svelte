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

  function resize(n: number, count: number) {
    const q = quiz.questions[n]
    q.options = Array.from({ length: count }, (_, i) => q.options[i] ?? '')
    q.correct = q.correct.filter((i) => i < count)
  }

  function setPoll(n: number, poll: boolean) {
    quiz.questions[n].poll = poll
    if (poll) quiz.questions[n].correct = []
  }

  function yesNo(n: number) {
    resize(n, 2)
    quiz.questions[n].options = ['Yes', 'No']
    quiz.questions[n].correct = []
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

<section class="quiz-editor">
<h2>Quiz builder</h2>
<label>Quiz name <input bind:value={quiz.title} maxlength="300" /></label>

{#each quiz.questions as q, n}
  <fieldset>
    <legend>Question {n + 1}</legend>
    <input bind:value={q.text} maxlength="300" placeholder="Question" aria-label="Question" />

    <label>
      Type
      <select value={q.poll ? 'poll' : 'scored'} onchange={(e) => setPoll(n, e.currentTarget.value === 'poll')}>
        <option value="scored">Scored question</option>
        <option value="poll">Audience vote</option>
      </select>
    </label>
    <label>
      Answers
      <select value={q.options.length} onchange={(e) => resize(n, Number(e.currentTarget.value))}>
        <option value={2}>2</option>
        <option value={3}>3</option>
        <option value={4}>4</option>
      </select>
    </label>
    <button onclick={() => yesNo(n)}>Use Yes / No</button>

    <p>{q.poll ? 'Players pick one. Nothing is scored.' : 'Tick every correct answer.'}</p>
    {#each q.options as _, i}
      <div class="answer">
        {#if !q.poll}
          <input
            type="checkbox"
            checked={q.correct.includes(i)}
            onchange={() => toggle(n, i)}
            aria-label="Answer {i + 1} is correct"
          />
        {/if}
        <input bind:value={q.options[i]} maxlength="300" placeholder="Answer {i + 1}" aria-label="Answer {i + 1}" />
      </div>
    {/each}

    <label>Seconds (5 to 120) <input type="number" min="5" max="120" bind:value={q.durationSeconds} /></label>
    <div class="question-actions">
      <button class="secondary" onclick={() => moveUp(n)} disabled={n === 0}>Move up</button>
      <button class="secondary" onclick={() => quiz.questions.splice(n, 1)} disabled={quiz.questions.length === 1}>Remove</button>
    </div>
  </fieldset>
{/each}

<div class="editor-actions">
<button class="secondary" onclick={addQuestion} disabled={quiz.questions.length >= 100}>Add question</button>
{#if error}<p role="alert">{error}</p>{/if}
<button onclick={submit} disabled={saving}>Save quiz</button>
<button class="secondary" onclick={close}>Cancel</button>
</div>
</section>

<style>
  fieldset { margin: 1rem 0; }
  .answer { display: flex; align-items: center; gap: 0.5rem; }
  .answer input[type='checkbox'] { width: 1.5rem; height: 1.5rem; flex: none; margin: 0; }
</style>