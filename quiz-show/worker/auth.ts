/// <reference path="../worker-configuration.d.ts" />
import { usernameProblem } from './username'
import type { Role } from '../shared/types'

export type Account = { id: string; email: string; username: string | null; role: Role }
type Row = Omit<Account, 'role'>

const SESSION_SECONDS = 30 * 24 * 60 * 60
const withRole = (row: Row, env: Env): Account => {
  const admins = String(env.ADMIN_EMAILS).toLowerCase().split(',').map((s) => s.trim())
  return { ...row, role: admins.includes(row.email) ? 'host' : 'player' }
}

// The test login must never work on a public address, even if DEV_LOGIN is set by mistake
const isDev = (url: URL, env: Env) =>
  String(env.DEV_LOGIN) === 'true' &&
  /^(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(url.hostname)

// For random session and email tokens. Passwords use PasswordHasher.
async function hash(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const sessionToken = (request: Request) =>
  request.headers.get('Cookie')?.match(/(?:^|; )session=([a-f0-9]+)/)?.[1]

const cookie = (url: URL, value: string, maxAge: number) =>
  `session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}` +
  (url.protocol === 'https:' ? '; Secure' : '')

export async function getUser(request: Request, env: Env): Promise<Account | null> {
  const url = new URL(request.url)
  const devEmail = url.searchParams.get('email')?.trim().toLowerCase()
  const find = 'SELECT id, email, username FROM accounts'

  if (devEmail && isDev(url, env)) {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO accounts (id, email, username, username_key, created_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(crypto.randomUUID(), devEmail, devEmail.split('@')[0], devEmail, Date.now())
      .run()
    const row = await env.DB.prepare(`${find} WHERE email = ?`).bind(devEmail).first<Row>()
    return row && withRole(row, env)
  }

  const token = sessionToken(request)
  if (!token) return null
  const row = await env.DB.prepare(
    `${find} WHERE id = (SELECT account_id FROM sessions WHERE token_hash = ? AND expires_at > ?)`,
  )
    .bind(await hash(token), Date.now())
    .first<Row>()
  return row && withRole(row, env)
}

const randomToken = () =>
  [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')

const hasher = (env: Env) => env.HASHER.getByName(`hasher-${Math.floor(Math.random() * 8)}`)

const fail = (message: string, status = 400) => new Response(message, { status })

async function startSession(url: URL, env: Env, accountId: string) {
  const token = randomToken()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE account_id = ? AND expires_at <= ?').bind(accountId, Date.now()),
    env.DB.prepare('INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)')
      .bind(await hash(token), accountId, Date.now() + SESSION_SECONDS * 1000),
  ])
  return new Response(null, { status: 204, headers: { 'Set-Cookie': cookie(url, token, SESSION_SECONDS) } })
}

async function isHuman(env: Env, response: string, ip: string) {
  if (!env.TURNSTILE_SECRET) return true // not configured
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response, remoteip: ip }),
  })
  return (await res.json<{ success: boolean }>()).success
}

const cleanName = (value: unknown) => String(value ?? '').normalize('NFKC').trim()

const done = () => new Response(null, { status: 204 })

async function sendEmail(url: URL, env: Env, to: string, subject: string, text: string) {
  if (!env.RESEND_API_KEY) {
    if (!isDev(url, env)) return fail('Email is not set up', 503)
    console.log(`\nEmail to ${to}: ${subject}\n${text}\n`)
    return done()
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text }),
  })
  return res.ok ? done() : fail("The email couldn't be sent. Try again later.", 503)
}

const nameTaken = (env: Env, key: string, email: string) =>
  env.DB.prepare(
    `SELECT 1 FROM accounts WHERE username_key = ?1
     UNION SELECT 1 FROM pending_signups WHERE username_key = ?1 AND email != ?2 AND expires_at > ?3`,
  )
    .bind(key, email, Date.now())
    .first()

// /api/signup, /api/confirm, /api/login, /api/forgot and /api/password
async function authApi(request: Request, env: Env) {
  const url = new URL(request.url)
  const body = await request.json<Record<string, unknown>>().catch(() => null)
  if (!body) return fail('Bad request')
  const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : '')
  const email = text('email').trim().toLowerCase()
  const password = text('password')
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local'
  const path = url.pathname

  for (const key of [`${path}:${ip}`, `${path}:${email || ip}`]) {
    if (!(await env.AUTH_LIMIT.limit({ key })).success) return fail('Too many attempts. Wait a minute.', 429)
  }
  if (password.length > 128) return fail('Password is too long')

  const needsEmail = path === '/api/signup' || path === '/api/forgot'
  if (needsEmail) {
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || email.length > 254) return fail('Enter a valid email')
    if (!(await isHuman(env, text('turnstile'), ip))) return fail('Bot check failed')
  }
  const account = () => env.DB.prepare('SELECT id, password_hash FROM accounts WHERE email = ?')
    .bind(email)
    .first<{ id: string; password_hash: string | null }>()

  if (path === '/api/signup') {
    const username = cleanName(body.username)
    const problem = usernameProblem(username)
    if (problem) return fail(problem)
    if (password.length < 12) return fail('Use a password of at least 12 characters')
    if (await nameTaken(env, username.toLowerCase(), email)) return fail('That username is taken', 409)

    const passwordHash = await hasher(env).hash(password)
    // Same answer for a registered email, so nobody can check who has an account
    if (await account()) {
      return sendEmail(url, env, email, 'You already have an account',
        `Someone tried to sign up with this email. Log in at ${url.origin}, or use "Forgot password".`)
    }
    const token = randomToken()
    await env.DB.batch([
      env.DB.prepare('DELETE FROM pending_signups WHERE email = ? OR expires_at <= ?').bind(email, Date.now()),
      env.DB.prepare(
        `INSERT INTO pending_signups (token_hash, email, username, username_key, password_hash, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(await hash(token), email, username, username.toLowerCase(), passwordHash, Date.now() + 24 * 60 * 60 * 1000),
    ])
    return sendEmail(url, env, email, 'Confirm your account',
      `Open this link within 24 hours to confirm your account:\n${url.origin}/confirm#confirm=${token}\n\nIf you didn't sign up, ignore this email.`)
  }

  if (path === '/api/confirm') {
    const tokenHash = await hash(text('token'))
    const pending = await env.DB.prepare('SELECT * FROM pending_signups WHERE token_hash = ? AND expires_at > ?')
      .bind(tokenHash, Date.now())
      .first<{ email: string; username: string; username_key: string; password_hash: string }>()
    if (!pending) return fail('This link has expired. Sign up again.')
    // Stops someone who signed up with your email from getting an account when you click
    if (!(await hasher(env).verify(password, pending.password_hash))) return fail('Wrong password', 401)
    const id = crypto.randomUUID()
    try {
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO accounts (id, email, username, username_key, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).bind(id, pending.email, pending.username, pending.username_key, pending.password_hash, Date.now()),
        env.DB.prepare('DELETE FROM pending_signups WHERE token_hash = ?').bind(tokenHash),
      ])
    } catch {
      return fail('That username or email is already in use. Sign up again.', 409)
    }
    return startSession(url, env, id)
  }

  if (path === '/api/forgot') {
    if (!(await account())) return done()
    const token = randomToken()
    await env.DB.batch([
      env.DB.prepare('DELETE FROM email_tokens WHERE email = ?').bind(email),
      env.DB.prepare('INSERT INTO email_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)')
        .bind(await hash(token), email, Date.now() + 60 * 60 * 1000),
    ])
    return sendEmail(url, env, email, 'Reset your password',
      `Open this link within 1 hour to set a new password:\n${url.origin}/reset#reset=${token}`)
  }

  if (path === '/api/password') {
    if (password.length < 12) return fail('Use a password of at least 12 characters')
    // Deleting while reading makes each link work only once
    const row = await env.DB.prepare('DELETE FROM email_tokens WHERE token_hash = ? AND expires_at > ? RETURNING email')
      .bind(await hash(text('token')), Date.now())
      .first<{ email: string }>()
    const updated = row && (await env.DB.prepare('UPDATE accounts SET password_hash = ? WHERE email = ? RETURNING id')
      .bind(await hasher(env).hash(password), row.email)
      .first<{ id: string }>())
    if (!updated) return fail('This link has expired. Ask for a new one.')
    await env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(updated.id).run()
    return startSession(url, env, updated.id)
  }

  const found = await account()
  const ok = await hasher(env).verify(password, found?.password_hash ?? null)
  return ok && found ? startSession(url, env, found.id) : fail('Wrong email or password', 401)
}

// Signed-in password change
async function changePassword(request: Request, env: Env, user: Account) {
  if (!(await env.AUTH_LIMIT.limit({ key: `change:${user.id}` })).success) {
    return fail('Too many attempts. Wait a minute.', 429)
  }
  const body = await request.json<{ current?: unknown; next?: unknown }>().catch(() => null)
  const current = String(body?.current ?? '')
  const next = String(body?.next ?? '')
  if (next.length < 12 || next.length > 128 || current.length > 128) return fail('Use 12 to 128 characters')
  const row = await env.DB.prepare('SELECT password_hash FROM accounts WHERE id = ?')
    .bind(user.id)
    .first<{ password_hash: string | null }>()
  if (!(await hasher(env).verify(current, row?.password_hash ?? null))) return fail('Current password is wrong', 401)
  await env.DB.batch([
    env.DB.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').bind(await hasher(env).hash(next), user.id),
    env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(user.id),
  ])
  return startSession(new URL(request.url), env, user.id) // this device stays signed in
}

// Returns null when the path isn't an account route
export async function accountApi(request: Request, env: Env) {
  const url = new URL(request.url)
  const path = url.pathname

  if (path === '/api/config') {
    return Response.json({ turnstileKey: env.TURNSTILE_SITE_KEY ?? '', devLogin: isDev(url, env) })
  }
  if (['/api/signup', '/api/confirm', '/api/login', '/api/forgot', '/api/password'].includes(path) && request.method === 'POST') {
    return authApi(request, env)
  }
  if (path === '/api/logout' && request.method === 'POST') {
    const token = sessionToken(request)
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hash(token)).run()
    return new Response(null, { status: 204, headers: { 'Set-Cookie': cookie(url, '', 0) } })
  }
  if (path !== '/api/me' && path !== '/api/me/password') return null

  const user = await getUser(request, env)
  if (!user) return new Response('Unauthorized', { status: 401 })

  if (path === '/api/me/password') {
    return request.method === 'POST' ? changePassword(request, env, user) : fail('Not allowed', 405)
  }

  if (request.method === 'PUT') {
    const body = await request.json<{ username?: unknown }>()
    const name = cleanName(body.username)
    const problem = usernameProblem(name)
    if (problem) return new Response(problem, { status: 400 })
    try {
      await env.DB.prepare('UPDATE accounts SET username = ?, username_key = ? WHERE id = ?')
        .bind(name, name.toLowerCase(), user.id)
        .run()
    } catch {
      return new Response('That username is taken', { status: 409 })
    }
    return new Response(null, { status: 204 })
  }

  if (request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM email_tokens WHERE email = ?').bind(user.email).run()
    await env.DB.prepare('DELETE FROM pending_signups WHERE email = ?').bind(user.email).run()
    await env.DB.batch(
      ['DELETE FROM winners WHERE account_id = ?', 'DELETE FROM sessions WHERE account_id = ?', 'DELETE FROM accounts WHERE id = ?']
        .map((sql) => env.DB.prepare(sql).bind(user.id)),
    )
    return new Response(null, { status: 204, headers: { 'Set-Cookie': cookie(url, '', 0) } })
  }

  const { results: medals } = await env.DB.prepare(
    `SELECT shows.id AS showId, quiz_title AS title, completed_at AS date, place
     FROM winners JOIN shows ON shows.id = winners.show_id
     WHERE account_id = ? ORDER BY completed_at DESC`,
  )
    .bind(user.id)
    .all()
  return Response.json({ username: user.username, email: user.email, role: user.role, medals })
}