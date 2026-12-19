const BASE = import.meta.env.VITE_API_URL || ''

export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

function formatDetail(detail) {
  if (!detail) return ''
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail))
    return detail
      .map((d) => (typeof d === 'string' ? d : `${(d.loc || []).slice(1).join('.')}: ${d.msg}`))
      .join(' ')
  return ''
}

async function request(path, { method = 'GET', body, token } = {}) {
  let res
  try {
    res = await fetch(BASE + path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError('Cannot reach the server. Check your network connection.', 0)
  }
  let data = null
  try {
    data = await res.json()
  } catch {
    /* non-JSON response */
  }
  if (!res.ok) throw new ApiError(formatDetail(data?.detail) || `Request failed (${res.status}).`, res.status)
  return data
}

export const fetchHospitals = () => request('/api/hospitals')
export const fetchRecommendations = ({ lat, lng, need, radius_km = 25 }) =>
  request(`/api/recommendations?lat=${lat}&lng=${lng}&need=${need}&radius_km=${radius_km}`)
export const login = (email, password) => request('/api/auth/login', { method: 'POST', body: { email, password } })
export const patchStatus = (id, body, token) =>
  request(`/api/hospitals/${encodeURIComponent(id)}/status`, { method: 'PATCH', body, token })
