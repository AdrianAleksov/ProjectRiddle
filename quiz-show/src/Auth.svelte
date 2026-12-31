<script lang="ts">
  let { turnstileKey, reload }: { turnstileKey: string; reload: () => Promise<void> } = $props()

  type Mode = 'login' | 'signup' | 'forgot' | 'confirm' | 'reset'

  // Emailed links look like /#confirm=... or /#reset=...
  const link = location.hash.match(/^#(confirm|reset)=([a-f0-9]+)/)
  const token = link?.[2] ?? ''
  let mode = $state<Mode>((link?.[1] as Mode) ?? 'login')
  let username = $state('')
  let email = $state('')
  let password = $state('')
  let message = $state('')
  let busy = $state(false)
  let turnstile = ''
  let widget: string | undefined

  const titles = {
    login: ['Log in', 'Log in'],
    signup: ['Create account', 'Create account'],
    forgot: ['Forgot password', 'Email me a link'],
    confirm: ['Confirm your account', 'Confirm'],
    reset: ['Set a new password', 'Save password'],
  }

  function show(next: Mode) {
    mode = next
    message = password = ''
    widget = undefined
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    const path = mode === 'reset' ? '/api/password' : `/api/${mode}`
    busy = true
    const res = await fetch(path, {
      method: 'POST',
      body: JSON.stringify({ username, email, password, token, turnstile }),
    })
    busy = false
    if (widget) (window as any).turnstile.reset(widget) // each check works once
    if (!res.ok) message = await res.text()
    else if (mode === 'signup' || mode === 'forgot') message = 'Check your email for the link.'
    else {
      history.replaceState(null, '', '/')
      await reload()
    }
  }

  function botCheck(node: HTMLElement) {
    const render = () =>
      (widget = (window as any).turnstile.render(node, {
        sitekey: turnstileKey,
        callback: (value: string) => (turnstile = value),
      }))
    if ((window as any).turnstile) return void render()
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.onload = render
    document.head.append(script)
  }
</script>

<h2>{titles[mode][0]}</h2>

<!-- The browser blocks submitting while a required field is empty or invalid -->
<form onsubmit={submit}>
  {#if mode === 'signup'}
    <input placeholder="Username" autocomplete="username" required minlength="3" maxlength="20" bind:value={username} />
  {/if}
  {#if mode === 'login' || mode === 'signup' || mode === 'forgot'}
    <input type="email" placeholder="Email" autocomplete="email" required maxlength="254" bind:value={email} />
  {/if}
  {#if mode !== 'forgot'}
    <input
      type="password"
      placeholder={mode === 'signup' || mode === 'reset' ? 'Password (12 characters or more)' : 'Password'}
      autocomplete={mode === 'signup' || mode === 'reset' ? 'new-password' : 'current-password'}
      required
      minlength={mode === 'signup' || mode === 'reset' ? 12 : undefined}
      maxlength="128"
      bind:value={password}
    />
  {/if}
  {#if (mode === 'signup' || mode === 'forgot') && turnstileKey}
    <div {@attach botCheck}></div>
  {/if}
  <button disabled={busy}>{titles[mode][1]}</button>
</form>

{#if message}<p role="status">{message}</p>{/if}

<p>
  {#if mode === 'login'}
    <button onclick={() => show('signup')}>Create account</button>
    <button onclick={() => show('forgot')}>Forgot password</button>
  {:else}
    <button onclick={() => show('login')}>Back to log in</button>
  {/if}
</p>