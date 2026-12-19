// Native WebSocket client with automatic reconnection (exponential backoff + jitter) and heartbeat.
// The server sends a full snapshot on every (re)connect, so data is always re-synced after an outage.
export function createHospitalSocket({ onStatus, onSnapshot, onUpdate, onError }) {
  const url =
    import.meta.env.VITE_WS_URL ||
    `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws/hospitals`
  let ws = null
  let closed = false
  let attempt = 0
  let retryTimer = null
  let pingTimer = null
  let pongTimer = null

  const stopHeartbeat = () => {
    clearInterval(pingTimer)
    clearTimeout(pongTimer)
  }

  function startHeartbeat() {
    stopHeartbeat()
    pingTimer = setInterval(() => {
      if (ws?.readyState !== WebSocket.OPEN) return
      ws.send('ping')
      clearTimeout(pongTimer)
      pongTimer = setTimeout(() => ws?.close(), 8000) // no pong: treat connection as dead
    }, 20000)
  }

  function schedule() {
    if (closed) return
    onStatus(navigator.onLine ? 'reconnecting' : 'offline')
    const delay = Math.min(15000, 1000 * 2 ** attempt) + Math.random() * 500
    attempt += 1
    clearTimeout(retryTimer)
    retryTimer = setTimeout(connect, delay)
  }

  function connect() {
    if (closed) return
    onStatus(attempt === 0 ? 'connecting' : 'reconnecting')
    try {
      ws = new WebSocket(url)
    } catch {
      schedule()
      return
    }
    ws.onopen = () => {
      attempt = 0
      onStatus('live')
      startHeartbeat()
    }
    ws.onmessage = (ev) => {
      let msg
      try {
        msg = JSON.parse(ev.data)
      } catch {
        return
      }
      if (msg.type === 'snapshot') onSnapshot(msg.hospitals)
      else if (msg.type === 'hospital_update') onUpdate(msg.hospital)
      else if (msg.type === 'error') onError?.(msg.message)
      else if (msg.type === 'pong') clearTimeout(pongTimer)
    }
    ws.onclose = () => {
      stopHeartbeat()
      if (!closed) schedule()
    }
    ws.onerror = () => ws?.close()
  }

  const goOnline = () => {
    if (ws?.readyState !== WebSocket.OPEN) {
      attempt = 0
      clearTimeout(retryTimer)
      connect()
    }
  }
  const goOffline = () => onStatus('offline')
  window.addEventListener('online', goOnline)
  window.addEventListener('offline', goOffline)
  connect()

  return {
    close() {
      closed = true
      clearTimeout(retryTimer)
      stopHeartbeat()
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
      ws?.close()
    },
  }
}
