/// <reference path="../worker-configuration.d.ts" />
import { DurableObject } from 'cloudflare:workers'
import { parseQuiz, type Quiz } from '../shared/quiz'
import type { ClientMessage, GameState, LeaderboardEntry, Phase, Role } from '../shared/types'

// rehearsal is set only for the showrunner's private practice room
type User = { email: string; role: Role; rehearsal?: { quizId: string; run: string } }
type Answer = { picks: number[]; ms: number }
type Game = { phase: Phase; index: number; startedAt: number }

export class GameRoom extends DurableObject<Env> {
  async fetch(request: Request) {
    const user: User = JSON.parse(request.headers.get('x-user')!)

    // A new rehearsal starts clean. Reconnecting to the same one keeps its progress.
    const rehearsal = user.rehearsal
    if (rehearsal && (await this.ctx.storage.get('run')) !== rehearsal.run) {
      await this.ctx.storage.deleteAlarm()
      await this.ctx.storage.deleteAll()
      await this.loadQuiz(rehearsal.quizId)
      await this.ctx.storage.put('run', rehearsal.run)
    }

    // One active connection per account
    for (const old of this.ctx.getWebSockets(user.email)) old.close(4000, 'Opened elsewhere')

    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server, [user.email])
    server.serializeAttachment(user)
    await this.broadcast()
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, raw: string) {
    const user = ws.deserializeAttachment() as User
    let msg: ClientMessage
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    const game = await this.game()
    const quiz = await this.ctx.storage.get<Quiz>('quiz')
    const question = quiz?.questions[game.index]

    // Loading copies the quiz, so later edits can't change a running show
    if (msg.type === 'load' && user.role === 'host' && game.phase === 'lobby') {
      await this.loadQuiz(String(msg.quizId))
      await this.broadcast()
    }

    if (msg.type === 'host' && user.role === 'host') {
      if (msg.action === 'start' && game.phase === 'lobby' && quiz) {
        await this.ask(quiz, 0)
      } else if (msg.action === 'next' && game.phase === 'reveal' && quiz) {
        if (game.index + 1 < quiz.questions.length) await this.ask(quiz, game.index + 1)
        else await this.ctx.storage.put('game', { ...game, phase: 'ended' })
      } else if (msg.action === 'lock' && game.phase === 'question') {
        await this.lock()
      } else if (msg.action === 'reveal' && game.phase === 'locked') {
        await this.ctx.storage.put('game', { ...game, phase: 'reveal' })
      } else if (msg.action === 'reset') {
        const run = await this.ctx.storage.get('run')
        await this.ctx.storage.deleteAlarm()
        await this.ctx.storage.deleteAll()
        if (run) await this.ctx.storage.put('run', run)
        if (quiz) await this.ctx.storage.put('quiz', quiz)
      }
      await this.broadcast()
    }

    if (msg.type === 'answer' && (user.role === 'player' || user.rehearsal)) {
      const ms = Date.now() - game.startedAt
      if (game.phase !== 'question' || !question || ms > question.durationSeconds * 1000) return
      if (!Array.isArray(msg.picks)) return
      const picks = [...new Set(msg.picks)].filter(
        (i) => Number.isInteger(i) && i >= 0 && i < question.options.length,
      )
      const key = `answer:${game.index}:${user.email}`
      if (!picks.length || (question.poll && picks.length !== 1) || (await this.ctx.storage.get(key))) return
      await this.ctx.storage.put(key, { picks, ms })
      await this.broadcast()
    }
  }

  async webSocketClose(ws: WebSocket) {
    await this.broadcast(ws)
  }

  // Runs when the question timer ends
  async alarm() {
    if ((await this.game()).phase !== 'question') return
    await this.lock()
    await this.broadcast()
  }

  // Most correct answers first, then lowest total time on those answers
  private async leaderboard(quiz: Quiz): Promise<LeaderboardEntry[]> {
    const answers = await this.ctx.storage.list<Answer>({ prefix: 'answer:' })
    const scores = new Map<string, { correct: number; ms: number }>()

    for (const [key, answer] of answers) {
      const [, index, ...rest] = key.split(':')
      const question = quiz.questions[Number(index)]
      const right =
        !!question &&
        !question.poll &&
        answer.picks.length === question.correct.length &&
        answer.picks.every((i) => question.correct.includes(i))
      if (!right) continue
      const email = rest.join(':')
      const score = scores.get(email) ?? { correct: 0, ms: 0 }
      scores.set(email, { correct: score.correct + 1, ms: score.ms + answer.ms })
    }

    // Placeholder username. Replace with the one from the account panel.
    return [...scores]
      .map(([email, score]) => ({ username: email.split('@')[0], ...score }))
      .sort((a, b) => b.correct - a.correct || a.ms - b.ms)
      .slice(0, 10)
  }

  private async loadQuiz(id: string) {
    const row = await this.env.DB.prepare('SELECT data FROM quizzes WHERE id = ?')
      .bind(id)
      .first<{ data: string }>()
    if (row) await this.ctx.storage.put('quiz', JSON.parse(row.data))
  }

  private async ask(quiz: Quiz, index: number) {
    const startedAt = Date.now()
    await this.ctx.storage.put('game', { phase: 'question', index, startedAt })
    await this.ctx.storage.setAlarm(startedAt + quiz.questions[index].durationSeconds * 1000)
  }

  private async game(): Promise<Game> {
    return (await this.ctx.storage.get<Game>('game')) ?? { phase: 'lobby', index: 0, startedAt: 0 }
  }

  private async lock() {
    await this.ctx.storage.put('game', { ...(await this.game()), phase: 'locked' })
    await this.ctx.storage.deleteAlarm()
  }

  private async broadcast(leaving?: WebSocket) {
    const game = await this.game()
    const answers = await this.ctx.storage.list<Answer>({ prefix: `answer:${game.index}:` })
    const quiz = await this.ctx.storage.get<Quiz>('quiz')
    const question = quiz?.questions[game.index]
    const sockets = this.ctx
      .getWebSockets()
      .filter((s) => s !== leaving && s.readyState === WebSocket.OPEN)
    const users = sockets.map((s) => s.deserializeAttachment() as User)
    const players = new Set(users.filter((u) => u.role === 'player' || u.rehearsal).map((u) => u.email)).size
    const reveal = game.phase === 'reveal'
    const counts = question?.options.map(
      (_, i) => [...answers.values()].filter((a) => a.picks.includes(i)).length,
    )

    const leaderboard =
      game.phase === 'ended' && quiz ? await this.leaderboard(quiz) : undefined

    sockets.forEach((socket, n) => {
      const state: GameState = {
        type: 'state',
        role: users[n].role,
        phase: game.phase,
        players,
        answered: answers.size,
        quizTitle: quiz?.title,
        index: game.index,
        total: quiz?.questions.length ?? 0,
        question:
          game.phase === 'lobby' || game.phase === 'ended' || !question
            ? undefined
            : { text: question.text, options: question.options, poll: question.poll },
        remainingMs:
          game.phase === 'question' && question
            ? Math.max(0, game.startedAt + question.durationSeconds * 1000 - Date.now())
            : 0,
        mine: answers.get(`answer:${game.index}:${users[n].email}`),
        correct: reveal ? question?.correct : undefined,
        counts: reveal ? counts : undefined,
        leaderboard: users[n].role === 'host' ? leaderboard : undefined,
      }
      socket.send(JSON.stringify(state))
    })
  }
}

// DEVELOPMENT LOGIN: trusts the typed email. Google sign-in replaces this.
function getUser(url: URL, env: Env): User | null {
  const email = url.searchParams.get('email')?.trim().toLowerCase()
  if (String(env.DEV_LOGIN) !== 'true' || !email) return null
  const admins = String(env.ADMIN_EMAILS).toLowerCase().split(',').map((s) => s.trim())
  return { email, role: admins.includes(email) ? 'host' : 'player' }
}

async function quizApi(request: Request, env: Env, id?: string) {
  if (request.method === 'GET' && !id) {
    const { results } = await env.DB.prepare(
      `SELECT id, title, json_extract(data, '$.lastEdited') AS lastEdited, created_at AS createdAt
       FROM quizzes ORDER BY created_at DESC`,
    ).all()
    return Response.json(results)
  }
  if ((request.method === 'POST' && !id) || (request.method === 'PUT' && id)) {
    const text = await request.text()
    if (text.length > 200_000) return new Response('File is too large', { status: 413 })
    let quiz: Quiz
    try {
      quiz = parseQuiz(JSON.parse(text))
    } catch (error) {
      return new Response((error as Error).message, { status: 400 })
    }
    // Edits get a new date. Imports keep the date in the file.
    if (id || !quiz.lastEdited) quiz.lastEdited = new Date().toISOString()
    if (id) {
      const { meta } = await env.DB.prepare('UPDATE quizzes SET title = ?, data = ? WHERE id = ?')
        .bind(quiz.title, JSON.stringify(quiz), id)
        .run()
      return new Response(null, { status: meta.changes ? 204 : 404 })
    }
    await env.DB.prepare('INSERT INTO quizzes (id, title, data, created_at) VALUES (?, ?, ?, ?)')
      .bind(crypto.randomUUID(), quiz.title, JSON.stringify(quiz), Date.now())
      .run()
    return new Response(null, { status: 201 })
  }
  if (request.method === 'GET') {
    const row = await env.DB.prepare('SELECT data FROM quizzes WHERE id = ?')
      .bind(id)
      .first<{ data: string }>()
    return row ? new Response(row.data) : new Response('Not found', { status: 404 })
  }
  if (request.method === 'DELETE' && id) {
    await env.DB.prepare('DELETE FROM quizzes WHERE id = ?').bind(id).run()
    return new Response(null, { status: 204 })
  }
  return new Response('Not allowed', { status: 405 })
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url)
    if (url.pathname === '/api/health') return Response.json({ ok: true })

    const user = getUser(url, env)
    if (!user) return new Response('Unauthorized', { status: 401 })

    if (url.pathname === '/api/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 })
      }
      const headers = new Headers(request.headers)
      let room = 'main'
      const quizId = url.searchParams.get('rehearse')
      if (quizId) {
        if (user.role !== 'host') return new Response('Forbidden', { status: 403 })
        user.rehearsal = { quizId, run: url.searchParams.get('run') ?? '' }
        room = `rehearsal:${user.email}`
      }
      headers.set('x-user', JSON.stringify(user))
      return env.GAME_ROOM.getByName(room).fetch(new Request(request, { headers }))
    }

    const match = url.pathname.match(/^\/api\/quizzes(?:\/([\w-]+))?$/)
    if (match && user.role === 'host') return quizApi(request, env, match[1])

    return new Response('Not found', { status: 404 })
  },
}