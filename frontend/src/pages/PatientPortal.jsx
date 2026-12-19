import { useEffect, useMemo, useState } from 'react'
import Logo from '../components/Logo.jsx'
import ConnectionBadge from '../components/ConnectionBadge.jsx'
import HospitalMap from '../components/HospitalMap.jsx'
import HospitalCard from '../components/HospitalCard.jsx'
import { Legend } from '../components/CrowdIndicator.jsx'
import { useLiveHospitals, useNow } from '../hooks/useLiveHospitals.js'
import { fetchRecommendations } from '../services/api.js'
import { DEMO_LOCATIONS, displayLevel, haversineKm, isOutdated } from '../utils.js'

const GEO_ERRORS = {
  1: 'Location permission was denied.',
  2: 'Your position is currently unavailable.',
  3: 'The location request timed out.',
}
const field = 'rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-800'

export default function PatientPortal() {
  const { hospitals, loaded, error, conn, recentUpdateId } = useLiveHospitals()
  const now = useNow()

  const [location, setLocation] = useState(null) // {lat,lng,source:'gps'|'demo',name?,accuracy?}
  const [geoError, setGeoError] = useState(null)
  const [geoBusy, setGeoBusy] = useState(false)
  const [need, setNeed] = useState('emergency')
  const [query, setQuery] = useState('')
  const [crowdFilter, setCrowdFilter] = useState('all')
  const [emergencyOnly, setEmergencyOnly] = useState(false)
  const [sort, setSort] = useState('recommended')
  const [circles, setCircles] = useState(true)
  const [highlightId, setHighlightId] = useState(null)
  const [focus, setFocus] = useState(null)
  const [recs, setRecs] = useState(null)
  const [recError, setRecError] = useState(null)

  function enableLocation() {
    if (!('geolocation' in navigator)) {
      setGeoError('This browser does not support location. Choose a demo location instead.')
      return
    }
    setGeoBusy(true)
    setGeoError(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude, source: 'gps', accuracy: pos.coords.accuracy })
        setGeoBusy(false)
      },
      (err) => {
        setGeoBusy(false)
        setGeoError(`${GEO_ERRORS[err.code] || 'Could not get your location.'} Choose a demo location instead.`)
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    )
  }

  function chooseDemo(e) {
    const d = DEMO_LOCATIONS[Number(e.target.value)]
    if (d) {
      setLocation({ lat: d.lat, lng: d.lng, source: 'demo', name: d.name })
      setGeoError(null)
    }
  }

  // Recommendations come from the backend; re-fetched on every live update or freshness change.
  const liveKey = hospitals.map((h) => `${h.hospital_id}${h.last_updated}${isOutdated(h, now) ? 'x' : ''}`).join('|')
  useEffect(() => {
    if (!location || !hospitals.length) {
      setRecs(null)
      return undefined
    }
    let cancelled = false
    const t = setTimeout(() => {
      fetchRecommendations({ lat: location.lat, lng: location.lng, need })
        .then((r) => !cancelled && (setRecs(r), setRecError(null)))
        .catch((e) => !cancelled && setRecError(e.message))
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location, need, liveKey])

  const rankById = useMemo(() => new Map((recs?.ranked || []).map((r) => [r.hospital_id, r])), [recs])
  const topId = recs?.ranked?.[0]?.hospital_id || null
  const netStats = useMemo(() => {
    const live = hospitals.filter((h) => !isOutdated(h, now))
    const freeGen = live.reduce((s, h) => s + (h.available_general_beds || 0), 0)
    const freeEr = live.reduce((s, h) => s + (h.available_emergency_beds || 0), 0)
    return { total: hospitals.length, live: live.length, freeGen, freeEr }
  }, [hospitals, now])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    let list = hospitals.map((h) => ({
      h,
      d: location ? haversineKm(location.lat, location.lng, h.lat, h.lng) : null,
      level: displayLevel(h, now),
    }))
    if (q) list = list.filter(({ h }) => `${h.hospital_name} ${h.address}`.toLowerCase().includes(q))
    if (crowdFilter !== 'all') list = list.filter((r) => r.level === crowdFilter)
    if (emergencyOnly) list = list.filter(({ h }) => h.emergency_available && !isOutdated(h, now))
    const byDist = (a, b) => (a.d ?? 0) - (b.d ?? 0) || a.h.hospital_name.localeCompare(b.h.hospital_name)
    if (sort === 'crowd') list.sort((a, b) => (a.h.crowd_index ?? 1e9) - (b.h.crowd_index ?? 1e9))
    else if (sort === 'distance' || !recs) list.sort(byDist)
    else
      list.sort((a, b) => {
        const ra = rankById.get(a.h.hospital_id)?.rank ?? 1e6
        const rb = rankById.get(b.h.hospital_id)?.rank ?? 1e6
        return ra - rb || byDist(a, b)
      })
    return list
  }, [hospitals, location, now, query, crowdFilter, emergencyOnly, sort, recs, rankById])

  const selectCard = (id) => {
    setHighlightId(id)
    setFocus({ id, n: Date.now() })
  }

  return (
    <div className="flex h-full flex-col bg-slate-50">
      <header className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 md:px-5">
        <Logo className="h-8 w-8 shrink-0" />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <ConnectionBadge status={conn} />
          <select aria-label="Demo location" className={field} value="" onChange={chooseDemo}>
            <option value="">Demo location</option>
            {DEMO_LOCATIONS.map((d, i) => (
              <option key={d.name} value={i}>{d.name}</option>
            ))}
          </select>
          <button
            onClick={enableLocation}
            disabled={geoBusy}
            className="rounded-lg bg-medical px-3.5 py-1.5 text-sm font-medium text-white hover:bg-medical-dark disabled:opacity-60"
          >
            {geoBusy ? 'Locating…' : 'Enable Location'}
          </button>
          <a href="tel:112" className="rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100">
            Emergency 112
          </a>
          <a href="/staff" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100">
            Staff
          </a>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <section className="relative h-[42vh] shrink-0 md:order-2 md:h-auto md:flex-1">
          <HospitalMap
            hospitals={hospitals}
            location={location}
            selected={focus}
            activeHospitalId={highlightId}
            recommendedId={topId}
            now={now}
            showCircles={circles}
            onMarkerClick={setHighlightId}
          />
          <div className="absolute bottom-3 left-3 z-[500]">
            <Legend />
          </div>
        </section>

        <aside className="min-h-0 flex-1 space-y-3 overflow-y-auto border-slate-200 bg-slate-50 p-3 md:order-1 md:w-[430px] md:flex-none md:border-r">
          {loaded && netStats.total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
              <span><b className="text-slate-900">{netStats.live}/{netStats.total}</b> hospitals live</span>
              <span><b className="text-slate-900">{netStats.freeGen}</b> general · <b className="text-slate-900">{netStats.freeEr}</b> ER beds free</span>
            </div>
          )}
          {location ? (
            location.source === 'gps' ? (
              <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
                <b>Real GPS location</b>
                {location.accuracy ? ` (accuracy about ${Math.round(location.accuracy)} m)` : ''}
              </p>
            ) : (
              <p className="rounded-lg border border-dashed border-amber-500 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <b>Demo location: {location.name}.</b> This is not your real position.
              </p>
            )
          ) : (
            <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
              Enable your location, or pick a demo location, to see distances and recommendations.
            </p>
          )}
          {geoError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{geoError}</p>}
          {conn !== 'live' && (
            <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Live connection {conn === 'offline' ? 'lost' : 'is not active'}. Figures below may be out of date until it reconnects.
            </p>
          )}
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p>}

          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Suggested hospital</h2>
              <div className="inline-flex overflow-hidden rounded-lg border border-slate-300 text-xs" role="group" aria-label="Looking for">
                {[['emergency', 'Emergency'], ['general', 'General bed']].map(([v, l]) => (
                  <button
                    key={v}
                    onClick={() => setNeed(v)}
                    aria-pressed={need === v}
                    className={`px-2.5 py-1.5 ${need === v ? 'bg-medical text-white' : 'bg-white text-slate-700 hover:bg-slate-100'}`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>
            {!location && <p className="mt-2 text-xs text-slate-500">Set a location to rank hospitals by distance, crowd, beds and data freshness.</p>}
            {recError && <p className="mt-2 text-xs text-red-700">{recError}</p>}
            {recs && recs.ranked.length > 0 && (
              <p className="mt-2 text-xs text-slate-700">
                <b>{recs.ranked[0].hospital_name}</b> ranks first. {recs.ranked[0].explanation}
              </p>
            )}
            {recs && recs.ranked.length === 0 && <p className="mt-2 text-xs text-slate-700">{recs.message}</p>}
            {recs && recs.excluded.length > 0 && (
              <details className="mt-2 text-xs text-slate-600">
                <summary className="cursor-pointer">{recs.excluded.length} not recommended</summary>
                <ul className="mt-1 space-y-0.5">
                  {recs.excluded.map((e) => (
                    <li key={e.hospital_id}><b>{e.hospital_name}:</b> {e.reason}</li>
                  ))}
                </ul>
              </details>
            )}
            <p className="mt-2 text-[11px] text-slate-400">
              Based on hospital-reported availability, not a medical recommendation. In an emergency call 112.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              className={`${field} col-span-2`}
              placeholder="Search hospital or area"
              aria-label="Search hospitals"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select className={field} aria-label="Crowd filter" value={crowdFilter} onChange={(e) => setCrowdFilter(e.target.value)}>
              <option value="all">All crowd levels</option>
              <option value="low">Low crowd</option>
              <option value="moderate">Moderate crowd</option>
              <option value="high">High crowd</option>
              <option value="unknown">Unavailable or outdated</option>
            </select>
            <select className={field} aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="recommended">Sort: best match</option>
              <option value="distance">Sort: nearest</option>
              <option value="crowd">Sort: lowest crowd</option>
            </select>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={emergencyOnly} onChange={(e) => setEmergencyOnly(e.target.checked)} />
              Emergency available only
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={circles} onChange={(e) => setCircles(e.target.checked)} />
              Crowd circles on map
            </label>
          </div>

          {!loaded && <p className="text-sm text-slate-500">Loading hospitals…</p>}
          {loaded && hospitals.length > 0 && rows.length === 0 && (
            <p className="rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-600">No hospitals match these filters.</p>
          )}
          <div className="space-y-2.5">
            {rows.map(({ h, d }) => (
              <HospitalCard
                key={h.hospital_id}
                hospital={h}
                now={now}
                distanceKm={d}
                rank={rankById.get(h.hospital_id)}
                selected={highlightId === h.hospital_id}
                justUpdated={recentUpdateId === h.hospital_id}
                onSelect={selectCard}
                origin={location}
              />
            ))}
          </div>
        </aside>
      </div>
    </div>
  )
}
