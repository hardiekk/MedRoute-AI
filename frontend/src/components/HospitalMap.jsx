import { useEffect, useRef } from 'react'
import L from 'leaflet'
import { LEVEL_META, displayLevel, haversineKm, popupHtml } from '../utils.js'

const PUNE = [18.5204, 73.8567]

const pinIcon = (color, highlighted) =>
  L.divIcon({
    className: 'hosp-pin',
    iconSize: [36, 36],
    iconAnchor: [18, 34],
    popupAnchor: [0, -30],
    html: `<svg width="36" height="36" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" fill="${color}" stroke="${highlighted ? '#0f172a' : '#fff'}" stroke-width="${highlighted ? 2 : 1.5}"/>
      <path d="M12 6.5v7M8.5 10h7" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>`,
  })

const userIcon = (demo) =>
  L.divIcon({
    className: '',
    iconSize: [20, 20],
    iconAnchor: [10, 10],
    html: `<div class="user-dot" style="width:20px;height:20px;background:${demo ? '#f59e0b' : '#0369a1'};${demo ? 'border-style:dashed;border-color:#78350f;' : ''}"></div>`,
  })

export default function HospitalMap({ hospitals, location, selected, activeHospitalId, recommendedId, now, showCircles, onMarkerClick }) {
  const elRef = useRef(null)
  const mapRef = useRef(null)
  const markers = useRef(new Map())
  const circles = useRef(new Map())
  const userMarker = useRef(null)
  const routeLine = useRef(null)
  const fitted = useRef(false)
  const clickRef = useRef(onMarkerClick)
  clickRef.current = onMarkerClick

  // Create the map once.
  useEffect(() => {
    const map = L.map(elRef.current).setView(PUNE, 12)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map)
    mapRef.current = map
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(elRef.current)
    return () => {
      ro.disconnect()
      map.remove()
      mapRef.current = null
      markers.current.clear()
      circles.current.clear()
      userMarker.current = null
      routeLine.current = null
    }
  }, [])

  // Sync hospital markers + circles whenever data, time (freshness) or highlighting changes.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const seen = new Set()
    hospitals.forEach((h) => {
      seen.add(h.hospital_id)
      const color = LEVEL_META[displayLevel(h, now)].color
      const ll = [h.lat, h.lng]
      const dist = location ? haversineKm(location.lat, location.lng, h.lat, h.lng) : null
      const html = popupHtml(h, dist, location, now)
      const icon = pinIcon(color, h.hospital_id === recommendedId)
      let mk = markers.current.get(h.hospital_id)
      if (mk) {
        mk.setLatLng(ll).setIcon(icon)
        mk.getPopup().setContent(html)
      } else {
        mk = L.marker(ll, { icon, title: h.hospital_name }).addTo(map).bindPopup(html, { maxWidth: 300 })
        mk.on('click', () => clickRef.current?.(h.hospital_id))
        markers.current.set(h.hospital_id, mk)
      }
      let c = circles.current.get(h.hospital_id)
      if (showCircles) {
        const style = { radius: 700, color, fillColor: color, fillOpacity: 0.16, weight: 1, interactive: false }
        if (c) c.setLatLng(ll).setStyle(style)
        else {
          c = L.circle(ll, style).addTo(map)
          circles.current.set(h.hospital_id, c)
        }
      } else if (c) {
        c.remove()
        circles.current.delete(h.hospital_id)
      }
    })
    for (const [id, mk] of markers.current) {
      if (!seen.has(id)) {
        mk.remove()
        markers.current.delete(id)
        circles.current.get(id)?.remove()
        circles.current.delete(id)
      }
    }
    if (!fitted.current && hospitals.length && !location) {
      map.fitBounds(L.latLngBounds(hospitals.map((h) => [h.lat, h.lng])), { padding: [50, 50], maxZoom: 14 })
      fitted.current = true
    }
  }, [hospitals, now, location, recommendedId, showCircles])

  // User location marker (real GPS vs demo are visually different).
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    userMarker.current?.remove()
    userMarker.current = null
    if (!location) return
    const demo = location.source === 'demo'
    userMarker.current = L.marker([location.lat, location.lng], { icon: userIcon(demo), zIndexOffset: 1000 })
      .addTo(map)
      .bindTooltip(demo ? 'Demo location (not your real position)' : 'Your GPS location')
    const pts = [[location.lat, location.lng], ...hospitals.map((h) => [h.lat, h.lng])]
    map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 14 })
    fitted.current = true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location])

  // Dashed route preview line from user location to active/recommended hospital.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    routeLine.current?.remove()
    routeLine.current = null
    const targetId = activeHospitalId || recommendedId
    const target = targetId && hospitals.find((h) => h.hospital_id === targetId)
    if (!location || !target) return
    routeLine.current = L.polyline(
      [[location.lat, location.lng], [target.lat, target.lng]],
      { color: '#0369a1', weight: 3, opacity: 0.75, dashArray: '6 8' },
    ).addTo(map)
  }, [location, hospitals, activeHospitalId, recommendedId])

  // Card click / marker focus.
  useEffect(() => {
    const map = mapRef.current
    const mk = selected && markers.current.get(selected.id)
    if (map && mk) {
      map.setView(mk.getLatLng(), Math.max(map.getZoom(), 13))
      mk.openPopup()
    }
  }, [selected])

  return <div ref={elRef} className="absolute inset-0" />
}
