/// <reference path="../worker-configuration.d.ts" />
import { DurableObject } from 'cloudflare:workers'
import type { ClientMessage, GameState, Phase, Role } from '../shared/types'

// Hardcoded for now. Later this comes from a saved quiz.
const QUESTION = {
  text: 'Which of these are planets?',
  options: ['Mars', 'The Moon', 'Venus', 'The Sun'],
  correct: [0, 2],
  durationMs: 20_000,
}

type User = { email: string; role: Role }
type Answer = { picks: number[]; ms: number }
type Game = { phase: Phase; startedAt: number }

export class GameRoom extends DurableObject<Env> {
  async fetch(request: Request) {
    const user: User = JSON.parse(request.headers.get('x-user')!)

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

    if (msg.type === 'host' && user.role === 'host') {
      if (msg.action === 'start' && game.phase === 'lobby') {
        const startedAt = Date.now()
        await this.ctx.storage.put('game', { phase: 'question', startedAt })
        await this.ctx.storage.setAlarm(startedAt + QUESTION.durationMs)
      } else if (msg.action === 'lock' && game.phase === 'question') {
        await this.lock()
      } else if (msg.action === 'reveal' && game.phase === 'locked') {
        await this.ctx.storage.put('game', { ...game, phase: 'reveal' })
      } else if (msg.action === 'reset') {
        await this.ctx.storage.deleteAlarm()
        await this.ctx.storage.deleteAll()
      }
      await this.broadcast()
    }

    if (msg.type === 'answer' && user.role === 'player') {
      const ms = Date.now() - game.startedAt
      if (game.phase !== 'question' || ms > QUESTION.durationMs) return
      if (!Array.isArray(msg.picks)) return
      const picks = [...new Set(msg.picks)].filter(
        (i) => Number.isInteger(i) && i >= 0 && i < QUESTION.options.length,
      )
      const key = `answer:${user.email}`
      if (!picks.length || (await this.ctx.storage.get(key))) return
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

  private async game(): Promise<Game> {
    return (await this.ctx.storage.get<Game>('game')) ?? { phase: 'lobby', startedAt: 0 }
  }

  private async lock() {
    await this.ctx.storage.put('game', { ...(await this.game()), phase: 'locked' })
    await this.ctx.storage.deleteAlarm()
  }

  private async broadcast(leaving?: WebSocket) {
    const game = await this.game()
    const answers = await this.ctx.storage.list<Answer>({ prefix: 'answer:' })
    const sockets = this.ctx
      .getWebSockets()
      .filter((s) => s !== leaving && s.readyState === WebSocket.OPEN)
    const users = sockets.map((s) => s.deserializeAttachment() as User)
    const players = new Set(users.filter((u) => u.role === 'player').map((u) => u.email)).size
    const reveal = game.phase === 'reveal'
    const counts = QUESTION.options.map(
      (_, i) => [...answers.values()].filter((a) => a.picks.includes(i)).length,
    )

    sockets.forEach((socket, n) => {
      const state: GameState = {
        type: 'state',
        role: users[n].role,
        phase: game.phase,
        players,
        answered: answers.size,
        question:
          game.phase === 'lobby' ? undefined : { text: QUESTION.text, options: QUESTION.options },
        remainingMs:
          game.phase === 'question'
            ? Math.max(0, game.startedAt + QUESTION.durationMs - Date.now())
            : 0,
        mine: answers.get(`answer:${users[n].email}`),
        correct: reveal ? QUESTION.correct : undefined,
        counts: reveal ? counts : undefined,
      }
      socket.send(JSON.stringify(state))
    })
  }
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url)
    if (url.pathname === '/api/health') return Response.json({ ok: true })

    if (url.pathname === '/api/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 })
      }
      // DEVELOPMENT LOGIN: trusts the typed email. Google sign-in replaces this.
      const email = url.searchParams.get('email')?.trim().toLowerCase()
      if (String(env.DEV_LOGIN) !== 'true' || !email) {
        return new Response('Unauthorized', { status: 401 })
      }
      const admins = String(env.ADMIN_EMAILS).toLowerCase().split(',').map((s) => s.trim())
      const user: User = { email, role: admins.includes(email) ? 'host' : 'player' }

      const headers = new Headers(request.headers)
      headers.set('x-user', JSON.stringify(user))
      return env.GAME_ROOM.getByName('main').fetch(new Request(request, { headers }))
    }

    return new Response('Not found', { status: 404 })
  },
}