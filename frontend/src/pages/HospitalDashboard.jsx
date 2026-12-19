import { useEffect, useMemo, useState } from 'react'
import Logo from '../components/Logo.jsx'
import ConnectionBadge from '../components/ConnectionBadge.jsx'
import HospitalCard from '../components/HospitalCard.jsx'
import CrowdIndicator from '../components/CrowdIndicator.jsx'
import { useLiveHospitals, useNow } from '../hooks/useLiveHospitals.js'
import { login, patchStatus } from '../services/api.js'
import { LEVEL_META } from '../utils.js'

const FIELDS = [
  ['staffed_patient_capacity', 'Staffed patient capacity (emergency department)'],
  ['current_emergency_patients', 'Current emergency patients'],
  ['total_general_beds', 'Total general beds'],
  ['occupied_general_beds', 'Occupied general beds'],
  ['total_emergency_beds', 'Total emergency beds'],
  ['occupied_emergency_beds', 'Occupied emergency beds'],
]
const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm'
const SESSION_KEY = 'staff_session'

const loadSession = () => {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY)) || null
  } catch {
    return null
  }
}

function validate(f) {
  const errors = []
  const n = {}
  for (const [k, label] of FIELDS) {
    if (!/^\d{1,6}$/.test(String(f[k]).trim())) errors.push(`${label} must be a whole number of 0 or more.`)
    else n[k] = Number(f[k])
  }
  if (!errors.length) {
    if (n.occupied_general_beds > n.total_general_beds) errors.push('Occupied general beds cannot exceed total general beds.')
    if (n.occupied_emergency_beds > n.total_emergency_beds) errors.push('Occupied emergency beds cannot exceed total emergency beds.')
  }
  return { errors, n }
}

function Login({ onLogin }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      const r = await login(email, password)
      onLogin({ token: r.access_token, user: r.user })
    } catch (ex) {
      setErr(ex.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto mt-16 w-full max-w-sm space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <h1 className="text-base font-semibold">Staff sign in</h1>
      <label className="block text-sm">
        <span className="text-slate-600">Email</span>
        <input className={input} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      <label className="block text-sm">
        <span className="text-slate-600">Password</span>
        <input className={input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </label>
      {err && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{err}</p>}
      <button disabled={busy} className="w-full rounded-lg bg-medical py-2 text-sm font-medium text-white hover:bg-medical-dark disabled:opacity-60">
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
        Demo staff accounts: <code className="text-slate-700">staff.a@example.com</code> – <code className="text-slate-700">staff.e@example.com</code> (password <code className="text-slate-700">Demo@12345</code>)
      </p>
    </form>
  )
}

export default function HospitalDashboard() {
  const { hospitals, loaded, error, conn, applyHospital } = useLiveHospitals()
  const now = useNow()
  const [session, setSession] = useState(loadSession)
  const [notice, setNotice] = useState(null) // {type:'ok'|'err', text|list}
  const [selectedId, setSelectedId] = useState(null)
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)

  const myId = session?.user?.authorized_hospital_id
  const hospital = hospitals.find((h) => h.hospital_id === selectedId)

  function fillForm(h) {
    setForm({
      ...Object.fromEntries(FIELDS.map(([k]) => [k, String(h[k])])),
      emergency_available: !!h.emergency_available,
    })
  }

  // Default to the user's own hospital once data has loaded; reset the form when switching hospitals.
  useEffect(() => {
    if (!session || !hospitals.length) return
    if (!selectedId) setSelectedId(hospitals.some((h) => h.hospital_id === myId) ? myId : hospitals[0].hospital_id)
  }, [session, hospitals, selectedId, myId])

  useEffect(() => {
    const h = hospitals.find((x) => x.hospital_id === selectedId)
    if (h) {
      fillForm(h)
      setNotice(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, hospitals.length > 0])

  const { errors, n } = useMemo(() => (form ? validate(form) : { errors: [], n: {} }), [form])
  const preview = useMemo(() => {
    if (errors.length || !form) return null
    const idx = n.staffed_patient_capacity > 0 ? Math.round((n.current_emergency_patients / n.staffed_patient_capacity) * 1000) / 10 : null
    const level = idx == null ? 'unknown' : idx < 40 ? 'low' : idx <= 75 ? 'moderate' : 'high'
    return {
      idx, level,
      gen: n.total_general_beds - n.occupied_general_beds,
      er: n.total_emergency_beds - n.occupied_emergency_beds,
    }
  }, [errors, n, form])

  function signOut() {
    sessionStorage.removeItem(SESSION_KEY)
    setSession(null)
    setSelectedId(null)
    setForm(null)
  }

  async function publish(e) {
    e.preventDefault()
    if (errors.length) return setNotice({ type: 'err', list: errors })
    setBusy(true)
    setNotice(null)
    try {
      const r = await patchStatus(selectedId, { ...n, emergency_available: form.emergency_available }, session.token)
      applyHospital(r.hospital)
      fillForm(r.hospital)
      setNotice({ type: 'ok', text: `Published at ${new Date(r.hospital.last_updated).toLocaleTimeString()}. Patient dashboards are updated.` })
    } catch (ex) {
      if (ex.status === 401) {
        sessionStorage.removeItem(SESSION_KEY)
        setSession(null)
        return
      }
      setNotice({ type: 'err', list: [ex.message] })
    } finally {
      setBusy(false)
    }
  }

  const header = (
    <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 md:px-5">
      <Logo className="h-8 w-8 shrink-0" />
      {session?.user && (
        <span className="truncate text-xs text-slate-600">
          Signed in: <b className="text-slate-900">{session.user.name}</b> ({session.user.authorized_hospital_id})
        </span>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <ConnectionBadge status={conn} />
        <a href="/" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100">Patient view</a>
        {session && (
          <button onClick={signOut} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100">Sign out</button>
        )}
      </div>
    </header>
  )

  if (!session) {
    return (
      <div className="min-h-full bg-slate-50">
        {header}
        <Login onLogin={(s) => { sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)); setSession(s) }} />
      </div>
    )
  }

  return (
    <div className="min-h-full bg-slate-50">
      {header}
      <main className="mx-auto grid max-w-5xl gap-4 p-3 md:grid-cols-[1fr_380px] md:p-5">
        <form onSubmit={publish} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
          <div>
            <label className="text-sm text-slate-600" htmlFor="hosp">Hospital</label>
            <select id="hosp" className={input} value={selectedId || ''} onChange={(e) => setSelectedId(e.target.value)}>
              {hospitals.map((h) => (
                <option key={h.hospital_id} value={h.hospital_id}>
                  {h.hospital_name}{h.hospital_id === myId ? ' (your hospital)' : ' (not authorized)'}
                </option>
              ))}
            </select>
            {selectedId && selectedId !== myId && (
              <p className="mt-1 text-xs text-amber-800">Your account can only publish updates for your own hospital.</p>
            )}
          </div>

          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p>}
          {!loaded && <p className="text-sm text-slate-500">Loading…</p>}

          {form && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                {FIELDS.map(([k, label]) => (
                  <label key={k} className="block text-sm">
                    <span className="text-slate-600">{label}</span>
                    <input
                      className={input}
                      inputMode="numeric"
                      value={form[k]}
                      onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                    />
                  </label>
                ))}
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.emergency_available}
                  onChange={(e) => setForm({ ...form, emergency_available: e.target.checked })}
                />
                Emergency service available
              </label>

              <div className="rounded-lg bg-slate-50 p-3 text-sm">
                <p className="mb-1 text-xs text-slate-500">Calculated automatically</p>
                {preview ? (
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                    <span>General beds free: <b>{preview.gen}</b></span>
                    <span>Emergency beds free: <b>{preview.er}</b></span>
                    <span className="flex items-center gap-1.5">
                      Crowd: <CrowdIndicator level={preview.level} index={preview.idx} />
                    </span>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Fix the highlighted values to see the result.</p>
                )}
              </div>

              {errors.length > 0 && (
                <ul role="alert" className="list-disc space-y-0.5 rounded-lg border border-red-200 bg-red-50 py-2 pl-7 pr-3 text-xs text-red-800">
                  {errors.map((m) => <li key={m}>{m}</li>)}
                </ul>
              )}
              {notice?.type === 'err' && (
                <ul role="alert" className="list-disc space-y-0.5 rounded-lg border border-red-200 bg-red-50 py-2 pl-7 pr-3 text-xs text-red-800">
                  {notice.list.map((m) => <li key={m}>{m}</li>)}
                </ul>
              )}
              {notice?.type === 'ok' && (
                <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-800">{notice.text}</p>
              )}

              <button
                disabled={busy || errors.length > 0}
                className="rounded-lg bg-medical px-4 py-2 text-sm font-medium text-white hover:bg-medical-dark disabled:opacity-50"
              >
                {busy ? 'Publishing…' : 'Publish status'}
              </button>
            </>
          )}
        </form>

        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-700">Live view patients see</h2>
          {hospital ? (
            <HospitalCard hospital={hospital} now={now} />
          ) : (
            <p className="text-sm text-slate-500">Select a hospital.</p>
          )}
          <p className="text-xs text-slate-500">
            Crowd levels: {Object.entries(LEVEL_META).slice(0, 3).map(([, m]) => `${m.short} ${m.range}`).join(', ')}.
          </p>
        </section>
      </main>
    </div>
  )
}
