import type { ClientMessage, GameState, HostAction, ServerMessage } from '../shared/types'

export type Rehearsal = { quizId: string; run: string }

// The live connection to the game room. It holds data only, no layout.
export function createConnection(email: string, rehearsal?: Rehearsal) {
  let state = $state<GameState | null>(null)
  let online = $state(false)
  let notice = $state('')
  let secondsLeft = $state(0)

  let socket: WebSocket
  let retry: number
  let closed = false
  let endsAt = 0

  function connect() {
    const query = new URLSearchParams({ email, ...(rehearsal && { rehearse: rehearsal.quizId, run: rehearsal.run }) })
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
    socket = new WebSocket(`${protocol}://${location.host}/api/ws?${query}`)
    socket.onopen = () => (online = true)
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data) as ServerMessage
      if (message.type === 'count') {
        if (state) {
          state.players = message.players
          if (state.index === message.index && state.phase === message.phase) {
            if (message.answered !== undefined) state.answered = message.answered
            if (message.counts !== undefined) state.counts = message.counts
          }
        }
        return
      }
      state = message
      endsAt = performance.now() + message.remainingMs
      secondsLeft = Math.ceil(message.remainingMs / 1000)
    }
    socket.onclose = (event) => {
      online = false
      if (closed) return
      if (event.code === 4000) notice = 'This account was opened in another tab.'
      else retry = setTimeout(connect, 1000)
    }
  }

  const timer = setInterval(() => (secondsLeft = Math.max(0, Math.ceil((endsAt - performance.now()) / 1000))), 200)
  const send = (message: ClientMessage) => socket.send(JSON.stringify(message))
  connect()

  return {
    get state() { return state },
    get online() { return online },
    get notice() { return notice },
    get secondsLeft() { return secondsLeft },
    send,
    host: (action: HostAction) => send({ type: 'host', action }),
    close() {
      closed = true
      clearInterval(timer)
      clearTimeout(retry)
      socket.close()
    },
  }
}

export type Connection = ReturnType<typeof createConnection>