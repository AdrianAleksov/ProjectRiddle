/// <reference path="../worker-configuration.d.ts" />
import { DurableObject } from 'cloudflare:workers'
import { parseQuiz, type Quiz } from '../shared/quiz'
import { accountApi, getUser } from './auth'
export { PasswordHasher } from './hasher'
import type { ClientMessage, GameState, LeaderboardEntry, Phase, Role, ServerMessage } from '../shared/types'

// rehearsal is set only for the showrunner's private practice room
// rehearsal is set only for the showrunner's private practice room
type User = { id: string; role: Role; rehearsal?: { quizId: string; run: string } }
type Result = LeaderboardEntry & { account_id: string }
const KEEP_MS = 5 * 24 * 60 * 60 * 1000 // how long live answers are kept
const DAY_MS = 24 * 60 * 60 * 1000

type Game = {
  phase: Phase
  index: number
  startedAt: number
  counts?: number[] // computed once, at reveal
  results?: Result[] // top 10, computed once at Finish
  shown?: boolean // true once the showrunner starts the leaderboard
  leaderboardClosed?: boolean
}
type AnswerRow = { account_id: string; choice: number; ms: number }

// Picks are stored as bits, so [0, 2] is 0b101
const toMask = (picks: number[]) => picks.reduce((mask, i) => mask | (1 << i), 0)
const toPicks = (mask: number) => [0, 1, 2, 3].filter((i) => mask & (1 << i))

export class GameRoom extends DurableObject<Env> {
  private answered: number | null = null // kept in memory to avoid re-counting rows
  private optionCounts: number[] | null = null
  private countPending = false

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.createTables()
  }

  async fetch(request: Request) {
    const user: User = JSON.parse(request.headers.get('x-user')!)

    // A new rehearsal starts clean. Reconnecting to the same one keeps its progress.
    const rehearsal = user.rehearsal
    if (rehearsal && (await this.ctx.storage.get('run')) !== rehearsal.run) {
      await this.newRound()
      await this.loadQuiz(rehearsal.quizId)
      await this.ctx.storage.put('run', rehearsal.run)
    }

    // One active connection per account
    for (const old of this.ctx.getWebSockets(user.id)) old.close(4000, 'Opened elsewhere')

    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server, [user.id])
    server.serializeAttachment(user)
    await this.sendState([server]) // full state only to the newcomer
    this.scheduleCount()
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, raw: string) {
    const user = ws.deserializeAttachment() as User
    let msg: ClientMessage
    try {
      msg = JSON.parse(raw)
      if (!msg) return
    } catch {
      return
    }
    const game = await this.game()
    const quiz = await this.ctx.storage.get<Quiz>('quiz')
    const question = quiz?.questions[game.index]

    if (msg.type === 'answer' && (user.role === 'player' || user.rehearsal)) {
      const now = Date.now()
      // The server alone decides whether the question is still open
      if (game.phase !== 'question' || !question) return
      if (now > game.startedAt + question.durationSeconds * 1000) return
      if (!Array.isArray(msg.picks)) return
      const picks = [...new Set(msg.picks)].filter(
        (i) => Number.isInteger(i) && i >= 0 && i < question.options.length,
      )
      if (!picks.length || (question.poll && picks.length !== 1)) return

      // One statement. A second submit changes nothing and writes nothing.
      const inserted = this.ctx.storage.sql
        .exec(
          `INSERT INTO round_answers (run_id, question_id, account_id, choice, ms, submitted_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (run_id, question_id, account_id) DO NOTHING
           RETURNING choice`,
          await this.runId(), game.index, user.id, toMask(picks), now - game.startedAt, now,
        )
        .toArray()
      if (inserted.length && this.answered !== null) this.answered++
      if (inserted.length && this.optionCounts) {
        for (const pick of picks) this.optionCounts[pick]++
      }
      await this.sendState([ws])
      this.scheduleCount()
      return
    }

    if (user.role !== 'host') return

    if (msg.type === 'schedule' && !user.rehearsal) {
      if (msg.scheduledAt === null) {
        await this.ctx.storage.delete('scheduledAt')
      } else if (
        !Number.isSafeInteger(msg.scheduledAt) ||
        msg.scheduledAt % 60_000 !== 0
      ) {
        return
      } else {
        await this.ctx.storage.put('scheduledAt', msg.scheduledAt)
      }
    // Loading copies the quiz, so later edits can't change a running show
    } else if (msg.type === 'load' && game.phase === 'lobby') {
      await this.loadQuiz(String(msg.quizId))
    } else if (msg.type !== 'host') {
      return
    } else if (msg.action === 'start' && game.phase === 'lobby' && quiz) {
      if (!user.rehearsal) await this.ctx.storage.delete('scheduledAt')
      await this.ask(quiz, 0)
    } else if (msg.action === 'next' && game.phase === 'reveal' && quiz) {
      if (game.index + 1 < quiz.questions.length) await this.ask(quiz, game.index + 1)
      else {
        const results = await this.results(quiz)
        // Saved first: if this fails, the showrunner can press Finish again
        if (!user.rehearsal) await this.record(quiz, results)
        await this.save({ ...game, phase: 'ended', counts: undefined, results })
      }
    } else if (msg.action === 'lock' && game.phase === 'question') {
      await this.lock()
    } else if (msg.action === 'reveal' && game.phase === 'locked' && question) {
      await this.save({ ...game, phase: 'reveal', counts: await this.countPicks(game.index, question.options.length) })
    } else if (msg.action === 'showBoard' && game.phase === 'ended') {
      await this.save({ ...game, shown: true, leaderboardClosed: false })
    } else if (msg.action === 'hideBoard' && game.shown) {
      await this.save({ ...game, shown: false, leaderboardClosed: true })
    } else if (msg.action === 'reset') {
      if (!user.rehearsal) await this.ctx.storage.delete('scheduledAt')
      await this.newRound()
    }
    await this.sendState(this.ctx.getWebSockets())
  }

  async webSocketClose() {
    this.scheduleCount()
  }

  // Used for both the question timer and the delayed cleanup
  async alarm() {
    const { phase } = await this.game()
    if (phase === 'question') {
      await this.lock()
      await this.sendState(this.ctx.getWebSockets())
      return
    }
    if (phase === 'lobby' || phase === 'ended') this.deleteOldRounds()
    await this.scheduleCleanup()
  }

  private createTables() {
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS round_answers (
         run_id TEXT NOT NULL,
         question_id INTEGER NOT NULL,
         account_id TEXT NOT NULL,
         choice INTEGER NOT NULL,
         ms INTEGER NOT NULL,
         submitted_at INTEGER NOT NULL,
         PRIMARY KEY (run_id, question_id, account_id)
       ) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS rounds (run_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL) WITHOUT ROWID;`,
    )
  }

  // Starts over without deleting rows. Old answers are removed later.
  private async newRound() {
    await this.ctx.storage.delete(['game', 'runId'])
    this.answered = null
    this.optionCounts = null
    await this.scheduleCleanup()
  }

  private async runId() {
    return (await this.ctx.storage.get<string>('runId')) ?? ''
  }

  private async scheduleCleanup() {
    const { oldest } = this.ctx.storage.sql
      .exec<{ oldest: number | null }>('SELECT MIN(created_at) AS oldest FROM rounds')
      .one()
    if (oldest === null) await this.ctx.storage.deleteAlarm()
    else await this.ctx.storage.setAlarm(Math.max(oldest + KEEP_MS, Date.now() + DAY_MS))
  }

  private deleteOldRounds() {
    const sql = this.ctx.storage.sql
    const before = Date.now() - KEEP_MS
    sql.exec('DELETE FROM round_answers WHERE run_id IN (SELECT run_id FROM rounds WHERE created_at <= ?)', before)
    sql.exec('DELETE FROM rounds WHERE created_at <= ?', before)
  }

  private async game(): Promise<Game> {
    return (await this.ctx.storage.get<Game>('game')) ?? { phase: 'lobby', index: 0, startedAt: 0 }
  }

  private save(game: Game) {
    return this.ctx.storage.put('game', game)
  }

  private async ask(quiz: Quiz, index: number) {
    const startedAt = Date.now()
    this.answered = 0
    this.optionCounts = Array(quiz.questions[index].options.length).fill(0)
    if (index === 0) {
      const runId = crypto.randomUUID()
      await this.ctx.storage.put('runId', runId)
      this.ctx.storage.sql.exec('INSERT INTO rounds (run_id, created_at) VALUES (?, ?)', runId, startedAt)
    }
    await this.save({ phase: 'question', index, startedAt })
    await this.ctx.storage.setAlarm(startedAt + quiz.questions[index].durationSeconds * 1000)
  }

  private async lock() {
    await this.save({ ...(await this.game()), phase: 'locked' })
    await this.scheduleCleanup()
  }

  private async loadQuiz(id: string) {
    const row = await this.env.DB.prepare('SELECT data FROM quizzes WHERE id = ?')
      .bind(id)
      .first<{ data: string }>()
    if (row) await this.ctx.storage.put({ quiz: JSON.parse(row.data), quizId: id })
  }

  private async countPicks(index: number, options: number) {
    const counts: number[] = Array(options).fill(0)
    const rows = this.ctx.storage.sql.exec<{ choice: number; n: number }>(
      'SELECT choice, COUNT(*) AS n FROM round_answers WHERE run_id = ? AND question_id = ? GROUP BY choice',
      await this.runId(),
      index,
    )
    for (const { choice, n } of rows) for (const i of toPicks(choice)) counts[i] += n
    return counts
  }

  private async liveOptionCounts(index: number, options: number) {
    this.optionCounts ??= await this.countPicks(index, options)
    return this.optionCounts
  }

  // Most correct answers first, then lowest total time on those answers
  private async results(quiz: Quiz): Promise<Result[]> {
    // Only server-computed integers go into this list
    const key = quiz.questions
      .map((q, i) => (q.poll ? '' : `(${i}, ${toMask(q.correct)})`))
      .filter(Boolean)
      .join(', ')
    if (!key) return []

    const top = this.ctx.storage.sql
      .exec<{ account_id: string; correct: number; ms: number }>(
        `WITH answer_key(question_id, choice) AS (VALUES ${key})
         SELECT account_id, COUNT(*) AS correct, SUM(ms) AS ms
         FROM round_answers JOIN answer_key USING (question_id, choice)
         WHERE run_id = ?
         GROUP BY account_id ORDER BY correct DESC, ms LIMIT 10`,
        await this.runId(),
      )
      .toArray()
    if (!top.length) return []

    // Usernames come from the accounts. Deleted accounts drop out.
    const { results } = await this.env.DB.prepare(
      `SELECT id, username FROM accounts WHERE id IN (${top.map(() => '?').join(', ')})`,
    )
      .bind(...top.map((r) => r.account_id))
      .all<{ id: string; username: string }>()
    const names = new Map(results.map((a) => [a.id, a.username]))
    return top.flatMap((r) => {
      const username = names.get(r.account_id)
      return username ? [{ ...r, username }] : []
    })
  }

  // Permanent history. Only live shows reach this.
  private async record(quiz: Quiz, results: Result[]) {
    const showId = await this.runId()
    const quizId = (await this.ctx.storage.get<string>('quizId')) ?? ''
    const winner = this.env.DB.prepare(
      `INSERT OR IGNORE INTO winners (show_id, account_id, username, place, correct, ms)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    await this.env.DB.batch([
      this.env.DB.prepare(
        'INSERT OR IGNORE INTO shows (id, quiz_id, quiz_title, completed_at) VALUES (?, ?, ?, ?)',
      ).bind(showId, quizId, quiz.title, Date.now()),
      ...results.map((r, i) => winner.bind(showId, r.account_id, r.username, i + 1, r.correct, r.ms)),
    ])
  }

  private openSockets() {
    return this.ctx.getWebSockets().filter((s) => s.readyState === WebSocket.OPEN)
  }

  private counts() {
    const users = this.openSockets().map((s) => s.deserializeAttachment() as User)
    return new Set(users.filter((u) => u.role === 'player' || u.rehearsal).map((u) => u.id)).size
  }

  private async answeredCount() {
    this.answered ??= this.ctx.storage.sql
      .exec<{ n: number }>(
        'SELECT COUNT(*) AS n FROM round_answers WHERE run_id = ? AND question_id = ?',
        await this.runId(),
        (await this.game()).index,
      )
      .one().n
    return this.answered
  }

  // Groups many joins and answers into one small update every half second
  private scheduleCount() {
    if (this.countPending) return
    this.countPending = true
    setTimeout(async () => {
      this.countPending = false
      const game = await this.game()
      const quiz = await this.ctx.storage.get<Quiz>('quiz')
      const question = quiz?.questions[game.index]
      const active = game.phase === 'question' || game.phase === 'locked'
      const revealed = game.phase === 'reveal'
      const sockets = this.openSockets()
      const hasHost = sockets.some((socket) => (socket.deserializeAttachment() as User).role === 'host')
      const liveCountsNeeded = active && hasHost
      const counts =
        revealed
          ? game.counts
          : liveCountsNeeded && question
            ? await this.liveOptionCounts(game.index, question.options.length)
            : undefined
      const answered = liveCountsNeeded || revealed ? await this.answeredCount() : undefined
      const players = this.counts()
      for (const socket of sockets) {
        const user = socket.deserializeAttachment() as User
        const canSeeAnswerCounts = revealed || (active && user.role === 'host')
        const update: ServerMessage = {
          type: 'count',
          players,
          index: game.index,
          phase: game.phase,
          ...(canSeeAnswerCounts && answered !== undefined ? { answered } : {}),
          ...(canSeeAnswerCounts && counts ? { counts } : {}),
        }
        socket.send(JSON.stringify(update))
      }
    }, 500)
  }

  private async sendState(targets: WebSocket[]) {
    const game = await this.game()
    const quiz = await this.ctx.storage.get<Quiz>('quiz')
    const question = quiz?.questions[game.index]
    const sockets = targets.filter((s) => s.readyState === WebSocket.OPEN)
    const players = this.counts()
    const active = game.phase === 'question' || game.phase === 'locked'
    const revealed = game.phase === 'reveal'
    const hostTargeted = active && sockets.some((socket) => (socket.deserializeAttachment() as User).role === 'host')
    const answerCountsVisible = revealed || hostTargeted
    const counts =
      active && hostTargeted && question
        ? await this.liveOptionCounts(game.index, question.options.length)
        : revealed
          ? game.counts
          : undefined
    const answered =
      answerCountsVisible ? await this.answeredCount() : undefined

    // One socket needs one row. A phase change reads the question's rows once.
    const sql = 'SELECT account_id, choice, ms FROM round_answers WHERE run_id = ? AND question_id = ?'
    const runId = await this.runId()
    const rows =
      sockets.length === 1
        ? this.ctx.storage.sql.exec<AnswerRow>(
            `${sql} AND account_id = ?`,
            runId,
            game.index,
            (sockets[0].deserializeAttachment() as User).id,
          )
        : this.ctx.storage.sql.exec<AnswerRow>(sql, runId, game.index)
    const mine = new Map(
      rows.toArray().map((r) => [r.account_id, { picks: toPicks(r.choice), ms: r.ms }]),
    )

    for (const socket of sockets) {
      const user = socket.deserializeAttachment() as User
      const state: GameState = {
        type: 'state',
        role: user.role,
        phase: game.phase,
        players,
        answered: revealed || (active && user.role === 'host') ? answered : undefined,
        quizTitle: quiz?.title,
        index: game.index,
        total: quiz?.questions.length ?? 0,
        scheduledAt: (await this.ctx.storage.get<number>('scheduledAt')) ?? null,
        leaderboardClosed: game.leaderboardClosed ?? false,
        question:
          game.phase === 'lobby' || game.phase === 'ended' || !question
            ? undefined
            : {
                text: question.text,
                options: question.options,
                poll: question.poll,
                correctCount: question.poll ? 0 : question.correct.length,
              },
        remainingMs:
          game.phase === 'question' && question
            ? Math.max(0, game.startedAt + question.durationSeconds * 1000 - Date.now())
            : 0,
        mine: mine.get(user.id),
        correct: game.phase === 'reveal' ? question?.correct : undefined,
        counts: revealed || (active && user.role === 'host') ? counts : undefined,
        // Emails stay on the server
        leaderboard: game.shown
          ? game.results?.map(({ username, correct, ms }) => ({ username, correct, ms }))
          : undefined,
      }
      socket.send(JSON.stringify(state))
    }
  }
}

async function quizApi(request: Request, env: Env, id?: string, history?: boolean) {
  if (history) {
    if (request.method !== 'GET') return new Response('Not allowed', { status: 405 })
    const { results } = await env.DB.prepare(
      `SELECT shows.id AS showId, quiz_title AS title, completed_at AS completedAt,
              place, COALESCE(accounts.username, winners.username) AS username,
              accounts.email AS email, correct, ms
       FROM shows LEFT JOIN winners ON winners.show_id = shows.id
       LEFT JOIN accounts ON accounts.id = winners.account_id
       WHERE quiz_id = ? ORDER BY completed_at DESC, place`,
    )
      .bind(id)
      .all()
    return Response.json(results)
  }
  if (request.method === 'GET' && !id) {
    const { results } = await env.DB.prepare(
      `SELECT id, title, json_extract(data, '$.lastEdited') AS lastEdited, created_at AS createdAt,
         (SELECT MAX(completed_at) FROM shows WHERE quiz_id = quizzes.id) AS completedAt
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
    // completedAt is added from the show history, so it can't be edited or faked
    const row = await env.DB.prepare(
      `SELECT data, (SELECT MAX(completed_at) FROM shows WHERE quiz_id = quizzes.id) AS completedAt
       FROM quizzes WHERE id = ?`,
    )
      .bind(id)
      .first<{ data: string; completedAt: number | null }>()
    if (!row) return new Response('Not found', { status: 404 })
    const quiz = JSON.parse(row.data)
    if (row.completedAt) quiz.completedAt = new Date(row.completedAt).toISOString()
    return Response.json(quiz)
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

    // Block requests sent by other websites using a signed-in visitor's cookie
    const origin = request.headers.get('Origin')
    if (origin && origin !== url.origin) return new Response('Forbidden', { status: 403 })

    const account = await accountApi(request, env)
    if (account) return account

    const user = await getUser(request, env)
    if (!user) return new Response('Unauthorized', { status: 401 })

    if (url.pathname === '/api/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 })
      }
      const headers = new Headers(request.headers)
      if (!user.username) return new Response('Choose a username first', { status: 403 })
      const player: User = { id: user.id, role: user.role }
      let room = 'main'
      const quizId = url.searchParams.get('rehearse')
      if (quizId) {
        if (user.role !== 'host') return new Response('Forbidden', { status: 403 })
        player.rehearsal = { quizId, run: url.searchParams.get('run') ?? '' }
        room = `rehearsal:${user.id}`
      }
      headers.set('x-user', JSON.stringify(player))
      return env.GAME_ROOM.getByName(room).fetch(new Request(request, { headers }))
    }

    const match = url.pathname.match(/^\/api\/quizzes(?:\/([\w-]+)(\/history)?)?$/)
    if (match && user.role === 'host') return quizApi(request, env, match[1], !!match[2])

    return new Response('Not found', { status: 404 })
  },
}