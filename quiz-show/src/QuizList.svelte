<script lang="ts">
  import QuizEditor from './QuizEditor.svelte'
  import type { Quiz } from '../shared/quiz'
  let {
    email,
    load,
    rehearse,
  }: { email: string; load: (id: string) => void; rehearse: (id: string) => void } = $props()

  let quizzes = $state<{ id: string; title: string; lastEdited: string | null; createdAt: number; completedAt: number | null }[]>([])
  let error = $state('')
  let importInput = $state<HTMLInputElement | null>(null)
  let pendingDelete = $state<{ id: string; title: string } | null>(null)
  let deleteDialog = $state<HTMLDialogElement | null>(null)
  let deleting = $state(false)
  let deleteError = $state('')
  type HistoryRow = {
    showId: string
    completedAt: number
    place: number | null
    username: string
    email: string
    correct: number
    ms: number
  }
  let history = $state<{ id: string; rows: HistoryRow[] } | null>(null)

  async function showHistory(id: string) {
    if (history?.id === id) return void (history = null)
    const res = await api(`/${id}/history`)
    if (res.ok) history = { id, rows: await res.json() }
    else error = 'Could not load the history.'
  }

  let editing = $state<{ id?: string; quiz: Quiz } | null>(null)

  $effect(() => {
    if (pendingDelete && deleteDialog && !deleteDialog.open) deleteDialog.showModal()
    else if (!pendingDelete && deleteDialog?.open) deleteDialog.close()
  })

  function create() {
    editing = {
      quiz: {
        version: 1,
        title: '',
        questions: [{ text: '', options: ['', '', '', ''], correct: [], durationSeconds: 20 }],
      },
    }
  }

  async function edit(id: string) {
    const res = await api(`/${id}`)
    if (res.ok) editing = { id, quiz: await res.json() }
    else error = 'Could not open that quiz.'
  }

  async function save(quiz: Quiz) {
    const id = editing?.id
    const res = await api(id ? `/${id}` : '', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(quiz),
    })
    if (!res.ok) return `Save failed: ${await res.text()}`
    editing = null
    await refresh()
    return ''
  }

  // DD/MM/YY
  const formatDate = (value: string | number) =>
    new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' })

  const api = (path = '', init?: RequestInit) =>
    fetch(`/api/quizzes${path}?email=${encodeURIComponent(email)}`, init)

  async function refresh() {
    const res = await api()
    if (res.ok) quizzes = await res.json()
    else error = 'Could not load quizzes. Check the database setup.'
  }

  async function importFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    const res = await api('', { method: 'POST', body: await file.text() })
    error = res.ok ? '' : `Import failed: ${await res.text()}`
    input.value = ''
    await refresh()
  }

  async function download(id: string, title: string) {
    const res = await api(`/${id}`)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(await res.blob())
    link.download = `${title}.json`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  function remove(id: string, title: string) {
    pendingDelete = { id, title }
    deleteError = ''
  }

  function cancelRemove(event?: Event) {
    if (deleting) {
      event?.preventDefault()
      return
    }
    pendingDelete = null
    deleteError = ''
  }

  async function confirmRemove() {
    if (!pendingDelete || deleting) return
    deleting = true
    deleteError = ''
    try {
      const res = await api(`/${pendingDelete.id}`, { method: 'DELETE' })
      if (!res.ok) {
        deleteError = `Could not delete the quiz: ${await res.text()}`
        return
      }
      pendingDelete = null
      await refresh()
    } catch (e) {
      deleteError = `Could not delete the quiz: ${e instanceof Error ? e.message : String(e)}`
    } finally {
      deleting = false
    }
  }

  refresh()
</script>

{#if editing}
  <QuizEditor initial={editing.quiz} {save} cancel={() => (editing = null)} />
{:else}
<section class="quiz-library">
  <h2>Saved quizzes</h2>
  <div class="library-actions">
    <button onclick={create}>New Quiz</button>
    <button type="button" class="secondary" onclick={() => importInput?.click()}>Load Quiz</button>
    <input bind:this={importInput} type="file" accept=".json" hidden onchange={importFile} />
  </div>
  {#if error}<p role="alert">{error}</p>{/if}

  {#each quizzes as quiz (quiz.id)}
    <details>
      <summary>
        {quiz.title}
        <small>Last edited {formatDate(quiz.lastEdited ?? quiz.createdAt)}{#if quiz.completedAt} · Played {formatDate(quiz.completedAt)}{/if}</small>
      </summary>
      <button onclick={() => load(quiz.id)}>Load</button>
      <button onclick={() => edit(quiz.id)}>Edit</button>
      <button onclick={() => rehearse(quiz.id)}>Rehearse</button>
      <button onclick={() => download(quiz.id, quiz.title)}>Download</button>
      <button onclick={() => remove(quiz.id, quiz.title)}>Delete</button>
      {#if quiz.completedAt}<button onclick={() => showHistory(quiz.id)}>History</button>{/if}
      {#if history?.id === quiz.id}
        <div class="quiz-history">
          {#each history.rows as row, i}
            {#if row.showId !== history.rows[i - 1]?.showId}
              <h3>Show on {formatDate(row.completedAt)}</h3>
            {/if}
            {#if row.place}
              <p>{row.place}. {row.username} ({row.email}): {row.correct} correct, {(row.ms / 1000).toFixed(3)} s</p>
            {:else}
              <p>No winners</p>
            {/if}
          {/each}
        </div>
      {/if}
    </details>
  {:else}
    <p>No quizzes yet. Create or import one.</p>
  {/each}
</section>
{/if}

<dialog
  bind:this={deleteDialog}
  class="delete-dialog"
  aria-labelledby="delete-quiz-title"
  aria-describedby="delete-quiz-description"
  oncancel={cancelRemove}
>
  {#if pendingDelete}
    <h2 id="delete-quiz-title">Confirm quiz deletion</h2>
    <p id="delete-quiz-description">
      Are you sure you want to delete the <strong>{pendingDelete.title}</strong> quiz? This action cannot be undone!
    </p>
    {#if deleteError}<p class="delete-error" role="alert">{deleteError}</p>{/if}
    <div class="delete-actions">
      <button class="secondary" onclick={cancelRemove} disabled={deleting}>On second thought</button>
      <button class="danger" onclick={confirmRemove} disabled={deleting}>
        {deleting ? 'Deleting…' : 'Yes, annihilate it'}
      </button>
    </div>
  {/if}
</dialog>