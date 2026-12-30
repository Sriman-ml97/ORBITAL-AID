import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Gauge,
  Globe2,
  History,
  LayoutDashboard,
  Orbit,
  RefreshCw,
  Satellite,
  Search,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Telescope,
  Terminal,
  Trash2,
  Upload,
  UserRound,
} from 'lucide-react'
import CesiumGlobe from './CesiumGlobe.jsx'
import ManeuverLab from './ManeuverLab.jsx'
import UniverseExplorer from './UniverseExplorer.jsx'
import './App.css'

const navGroups = [
  {
    label: 'OVERVIEW',
    items: [
      { name: 'Mission Control', icon: LayoutDashboard },
      { name: 'Universe Explorer', icon: Telescope },
      { name: 'Conjunctions', icon: Crosshair },
      { name: 'Alerts', icon: Bell },
    ],
  },
  {
    label: 'SURVEILLANCE',
    items: [
      { name: 'Satellites', icon: Satellite },
      { name: 'Debris', icon: Trash2 },
      { name: 'Fleet Registry', icon: Globe2 },
    ],
  },
  {
    label: 'ANALYSIS',
    items: [
      { name: 'Risk Analytics', icon: Gauge },
      { name: 'Simulation', icon: Orbit },
    ],
  },
  {
    label: 'OPERATIONS',
    items: [{ name: 'Maneuvers', icon: Activity }],
  },
  {
    label: 'SYSTEM',
    items: [
      { name: 'Settings', icon: Settings },
      { name: 'System Health', icon: ShieldAlert },
    ],
  },
]

function getRegime(altitudeKm) {
  if (altitudeKm < 2000) return 'LEO'
  if (altitudeKm < 35000) return 'MEO'
  return 'GEO/HEO'
}

function App() {
  const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8001').replace(/\/$/, '')
  const [activeNav, setActiveNav] = useState('Mission Control')
  const [time, setTime] = useState('')
  const [search, setSearch] = useState('')
  const [briefingOpen, setBriefingOpen] = useState(false)
  const [backendStatus, setBackendStatus] = useState('checking')
  const [alertOpen, setAlertOpen] = useState(true)
  const [streamExpanded, setStreamExpanded] = useState(false)

  const [tracks, setTracks] = useState([])
  const [tracksLoading, setTracksLoading] = useState(true)
  const [tracksError, setTracksError] = useState('')
  const [skippedTracks, setSkippedTracks] = useState(0)
  const [feedProvider, setFeedProvider] = useState('CelesTrak')
  const [updatedAt, setUpdatedAt] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [catalogSource, setCatalogSource] = useState('celestrak')
  const [typeFilter, setTypeFilter] = useState('all')
  const [focusNoradId, setFocusNoradId] = useState(null)

  const [uploadedCatalogCount, setUploadedCatalogCount] = useState(0)
  const [uploadLoading, setUploadLoading] = useState(false)
  const [uploadMessage, setUploadMessage] = useState('')
  const [uploadError, setUploadError] = useState('')

  const [conjunctionReport, setConjunctionReport] = useState(null)
  const [selectedConjunction, setSelectedConjunction] = useState(null)
  const [activeManeuver, setActiveManeuver] = useState(null)
  const [conjunctionLoading, setConjunctionLoading] = useState(false)
  const [conjunctionError, setConjunctionError] = useState('')
  const [thresholdKm, setThresholdKm] = useState(25)
  const [windowHours, setWindowHours] = useState(24)
  const [stepMinutes, setStepMinutes] = useState(10)

  const [historyEntries, setHistoryEntries] = useState([])
  const [historyLoading, setHistoryLoading] = useState(true)
  const [historyError, setHistoryError] = useState('')
  const [historyRevision, setHistoryRevision] = useState(0)

  useEffect(() => {
    const update = () => setTime(new Date().toLocaleTimeString('en-GB', { hour12: false }))
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const checkBackend = async () => {
      try {
        const response = await fetch(`${apiBaseUrl}/api/health`, { signal: controller.signal })
        const payload = await response.json()
        if (!response.ok || payload.status !== 'ok') {
          throw new Error(`Health check failed (${response.status})`)
        }
        setBackendStatus('online')
      } catch (error) {
        if (error.name !== 'AbortError') setBackendStatus('offline')
      }
    }
    checkBackend()
    return () => controller.abort()
  }, [apiBaseUrl, refreshKey])

  useEffect(() => {
    const controller = new AbortController()
    const loadTracks = async () => {
      setTracksLoading(true)
      setTracksError('')
      try {
        const response = await fetch(
          `${apiBaseUrl}/api/tracks?category=all&source=${catalogSource}&limit=320&trajectory_points=20`,
          { signal: controller.signal },
        )
        const payload = await response.json()
        if (!response.ok) {
          throw new Error(payload.detail || `Track request failed (${response.status})`)
        }
        setTracks(payload.tracks)
        setSkippedTracks(payload.skipped_count)
        setFeedProvider(payload.feed_provider || 'CelesTrak')
        setUpdatedAt(new Date())
      } catch (error) {
        if (error.name !== 'AbortError') {
          setTracks([])
          setUpdatedAt(null)
          setTracksError(
            error instanceof TypeError
              ? `Backend unavailable at ${apiBaseUrl}. Start FastAPI and retry.`
              : error.message || 'Unable to load live satellite and debris tracks.',
          )
        }
      } finally {
        if (!controller.signal.aborted) setTracksLoading(false)
      }
    }

    loadTracks()
    return () => controller.abort()
  }, [apiBaseUrl, catalogSource, refreshKey])

  useEffect(() => {
    const controller = new AbortController()
    const loadUploadedCatalogStatus = async () => {
      try {
        const response = await fetch(`${apiBaseUrl}/api/catalogs/uploaded`, { signal: controller.signal })
        const payload = await response.json()
        if (!response.ok) {
          throw new Error(payload.detail || `Catalog status failed (${response.status})`)
        }
        setUploadedCatalogCount(payload.count)
      } catch (error) {
        if (error.name !== 'AbortError') {
          setUploadError(
            error instanceof TypeError
              ? `Backend unavailable at ${apiBaseUrl}.`
              : error.message || 'Unable to check uploaded catalog.',
          )
        }
      }
    }
    loadUploadedCatalogStatus()
    return () => controller.abort()
  }, [apiBaseUrl])

  const loadConjunctionHistory = useCallback(async (signal) => {
    setHistoryLoading(true)
    setHistoryError('')
    try {
      const response = await fetch(`${apiBaseUrl}/api/history/conjunctions?limit=8`, { signal })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.detail || `History request failed (${response.status})`)
      }
      setHistoryEntries(payload.reports)
    } catch (error) {
      if (error.name !== 'AbortError') {
        setHistoryError(error.message || 'Unable to load analysis history.')
      }
    } finally {
      if (!signal.aborted) setHistoryLoading(false)
    }
  }, [apiBaseUrl])

  useEffect(() => {
    const controller = new AbortController()
    loadConjunctionHistory(controller.signal)
    return () => controller.abort()
  }, [loadConjunctionHistory, historyRevision])

  const runConjunctionScreening = async () => {
    if (
      !Number.isFinite(thresholdKm) || thresholdKm < 0.1
      || !Number.isFinite(windowHours) || windowHours < 1 || windowHours > 72
      || !Number.isFinite(stepMinutes) || stepMinutes < 5 || stepMinutes > 60
    ) {
      setConjunctionError('Use a threshold ≥ 0.1 km, a window from 1–72 hours, and a step from 5–60 minutes.')
      return
    }

    setConjunctionLoading(true)
    setConjunctionError('')
    setSelectedConjunction(null)
    try {
      const params = new URLSearchParams({
        source: catalogSource,
        category: 'all',
        threshold_km: String(thresholdKm),
        window_hours: String(windowHours),
        step_minutes: String(stepMinutes),
      })
      const response = await fetch(`${apiBaseUrl}/api/conjunctions?${params}`, { method: 'POST' })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.detail || `Conjunction screening failed (${response.status})`)
      }
      setConjunctionReport(payload)
      setHistoryRevision((revision) => revision + 1)
    } catch (error) {
      setConjunctionError(
        error instanceof TypeError
          ? `Backend unavailable at ${apiBaseUrl}. Start FastAPI and retry.`
          : error.message || 'Unable to run conjunction screening.',
      )
    } finally {
      setConjunctionLoading(false)
    }
  }

  const handleTleUpload = async (event) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setUploadError('')
    setUploadMessage('')
    if (file.size > 5 * 1024 * 1024) {
      setUploadError('TLE file must be 5 MB or smaller.')
      return
    }

    setUploadLoading(true)
    try {
      const response = await fetch(`${apiBaseUrl}/api/catalogs/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: await file.text(),
      })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.detail || `TLE import failed (${response.status})`)
      }
      setUploadedCatalogCount(payload.count)
      setCatalogSource('uploaded')
      setConjunctionReport(null)
      setSelectedConjunction(null)
      setRefreshKey((key) => key + 1)
      setUploadMessage(`${payload.count} TLE records imported from ${file.name}.`)
    } catch (error) {
      setUploadError(
        error instanceof TypeError
          ? `Backend unavailable at ${apiBaseUrl}. Start FastAPI and retry.`
          : error.message || 'Unable to import TLE file.',
      )
    } finally {
      setUploadLoading(false)
    }
  }

  const searchedTracks = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return tracks
    return tracks.filter((track) =>
      `${track.satellite.name} ${track.satellite.norad_id} ${track.satellite.object_type || 'satellite'}`
        .toLowerCase()
        .includes(query),
    )
  }, [tracks, search])

  const counts = useMemo(() => {
    let satellites = 0
    let stations = 0
    let debris = 0
    let leo = 0
    let meo = 0
    let geo = 0
    for (const track of tracks) {
      const t = track.satellite.object_type || 'satellite'
      if (t === 'station') stations += 1
      else if (t === 'debris') debris += 1
      else satellites += 1

      const regime = getRegime(track.position.altitude_km)
      if (regime === 'LEO') leo += 1
      else if (regime === 'MEO') meo += 1
      else geo += 1
    }
    return { total: tracks.length, satellites, stations, debris, leo, meo, geo }
  }, [tracks])

  const pathsCount = tracks.filter((track) => track.trajectory.length > 1).length
  const approachCount = conjunctionReport ? conjunctionReport.close_approaches.length : 0
  const criticalThreatCount = conjunctionReport
    ? conjunctionReport.close_approaches.filter((approach) => approach.severity === 'critical').length
    : 0

  const telemetryRows = [
    ...(tracksError
      ? [{ id: 'feed-error', time: updatedAt, tag: 'FEED', message: tracksError }]
      : []),
    ...(tracks.length > 0
      ? [{
        id: 'catalog-sync',
        time: updatedAt,
        tag: 'SYNC',
        message: `${counts.total} objects propagated via SGP4 (${counts.satellites} satellites, ${counts.debris} debris, ${counts.stations} stations) · ${feedProvider}`,
      }]
      : []),
    ...historyEntries.slice(0, 6).map((entry) => ({
      id: `analysis-${entry.id}`,
      time: new Date(entry.analyzed_at),
      tag: 'SCREEN',
      message: `${entry.report.screened_object_count} objects screened; ${entry.close_approach_count} close approaches at ${entry.threshold_km} km threshold.`,
    })),
  ]

  const locateOnGlobe = (noradId) => {
    setTypeFilter('all')
    setFocusNoradId(noradId)
    setActiveNav('Mission Control')
  }

  const renderObjectTable = (title, subtitle, objects, emptyLabel) => (
    <section className="panel catalog-page">
      <div className="panel-header">
        <div>
          <p>{subtitle}</p>
          <h2>{title} ({objects.length})</h2>
        </div>
        <div className="catalog-actions">
          <label className={`text-button import-tle-button ${uploadLoading ? 'disabled' : ''}`}>
            <Upload size={12} /> {uploadLoading ? 'IMPORTING…' : 'IMPORT TLE'}
            <input type="file" accept=".tle,.txt,.csv,text/plain,text/csv" onChange={handleTleUpload} disabled={uploadLoading} />
          </label>
          <button type="button" className="panel-btn" onClick={() => setRefreshKey((k) => k + 1)} disabled={tracksLoading}>
            <RefreshCw size={12} /> REFRESH
          </button>
        </div>
      </div>
      {uploadMessage && <p className="upload-message">{uploadMessage}</p>}
      {uploadError && <p className="upload-message error-message">{uploadError}</p>}
      <div className="catalog-table-wrap">
        {objects.length === 0 ? (
          <p className="empty-state">{tracksLoading ? 'Loading catalog…' : tracksError || emptyLabel}</p>
        ) : (
          <table className="catalog-table">
            <thead>
              <tr>
                <th>NORAD</th>
                <th>OBJECT NAME</th>
                <th>TYPE</th>
                <th>REGIME</th>
                <th>ALTITUDE</th>
                <th>VELOCITY</th>
                <th>POSITION (LAT / LON)</th>
                <th>ACTION</th>
              </tr>
            </thead>
            <tbody>
              {objects.slice(0, 120).map((track) => {
                const objType = track.satellite.object_type || 'satellite'
                return (
                  <tr key={track.satellite.norad_id}>
                    <td className="mono">#{track.satellite.norad_id}</td>
                    <td><strong>{track.satellite.name}</strong></td>
                    <td><span className={`type-badge ${objType}`}>{objType.toUpperCase()}</span></td>
                    <td className="mono">{getRegime(track.position.altitude_km)}</td>
                    <td className="mono">{track.position.altitude_km.toFixed(1)} km</td>
                    <td className="mono">{track.position.velocity_km_s.toFixed(2)} km/s</td>
                    <td className="mono">{track.position.latitude_deg.toFixed(2)}°, {track.position.longitude_deg.toFixed(2)}°</td>
                    <td>
                      <button type="button" className="table-action" onClick={() => locateOnGlobe(track.satellite.norad_id)}>
                        <Crosshair size={11} /> TRACK
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  )

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><Orbit size={22} /></div>
          <div>
            <strong>ORBITALAID</strong>
            <span>AEROSPACE C2</span>
          </div>
        </div>

        <nav>
          {navGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <p className="nav-label">{group.label}</p>
              {group.items.map(({ name, icon: Icon }) => (
                <button
                  key={name}
                  type="button"
                  className={activeNav === name ? 'nav-item active' : 'nav-item'}
                  onClick={() => setActiveNav(name)}
                >
                  <Icon size={15} />
                  <span>{name}</span>
                  {name === 'Debris' && counts.debris > 0 && <em>{counts.debris}</em>}
                  {name === 'Alerts' && approachCount > 0 && <em className="alert-pill">{approachCount}</em>}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button type="button" className="nav-item" onClick={() => setActiveNav('Settings')}>
            <Settings size={15} /><span>System Settings</span>
          </button>
          <div className="operator">
            <div className="avatar"><UserRound size={17} /></div>
            <div>
              <strong>Mission Analyst</strong>
              <span><i className={`system-dot ${backendStatus}`} /> SYSTEM {backendStatus.toUpperCase()}</span>
            </div>
            <ChevronDown size={14} />
          </div>
        </div>
      </aside>

      <main className={activeNav === 'Mission Control' || activeNav === 'Universe Explorer' ? 'main-mission' : ''}>
        <header className="topbar">
          <div className="topbar-status">
            <div className="status-line">
              <span className={conjunctionReport ? 'assessment-chip assessed' : 'assessment-chip'}>
                <i />
                {conjunctionReport
                  ? `${conjunctionReport.close_approaches.length} APPROACHES FLAGGED`
                  : 'DEFCON 5 // WATCHCON NOMINAL'}
              </span>
              <span className="status-divider">//</span>
              <span>ORBITAL SURVEILLANCE NET</span>
            </div>
            <div className="mission-clocks">
              {[
                { name: 'WDC', timeZone: 'America/New_York' },
                { name: 'BER', timeZone: 'Europe/Berlin' },
                { name: 'MOS', timeZone: 'Europe/Moscow' },
              ].map(({ name, timeZone }) => (
                <span key={name}>
                  <b>{name}:</b> {new Intl.DateTimeFormat('en-GB', {
                    timeZone,
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                    hour12: false,
                  }).format(new Date())}
                </span>
              ))}
              <span className="utc-clock"><b>UTC:</b> {time} Z</span>
            </div>
          </div>

          <div className="topbar-main">
            <div className="mission-title">
              <div className="mission-logo"><Orbit size={20} /></div>
              <div>
                <h1>{activeNav === 'Mission Control' ? 'MISSION CONTROL' : activeNav.toUpperCase()}</h1>
                <p>ORBITALAID // SSA-C2 · {feedProvider.toUpperCase()}</p>
              </div>
            </div>

            <label className="telemetry-search">
              <Search size={14} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="SEARCH SATELLITES, DEBRIS, NORAD ID..."
                aria-label="Search telemetry"
              />
            </label>

            <div className="top-actions">
              <button type="button" className="mission-briefing" onClick={() => setBriefingOpen(!briefingOpen)}>
                MISSION BRIEFING
              </button>
              <div className="tracking-status">
                <span>TRACKING</span>
                <strong className={tracks.length ? 'feed-live' : 'feed-idle'}>{tracks.length ? 'ACTV' : 'IDLE'}</strong>
              </div>
              <div className={`network-status ${backendStatus}`} title={`Backend ${backendStatus}`}>
                <i /> SYSTEM {backendStatus === 'online' ? 'NOMINAL' : backendStatus.toUpperCase()}
              </div>
              <button
                type="button"
                className="icon-button notification"
                aria-label="View active alerts"
                onClick={() => setAlertOpen(!alertOpen)}
              >
                <Bell size={16} />
              </button>
            </div>

            {briefingOpen && (
              <div className="briefing-popover" role="dialog" aria-label="Mission briefing">
                <strong>MISSION BRIEFING</strong>
                <p>
                  Orbital positions for satellites, stations, and space debris are propagated in real time from TLE elements using SGP4.
                </p>
                <p>
                  Conjunction and maneuver outputs are distance-based screening models, not operational collision probabilities.
                </p>
                <button type="button" onClick={() => setBriefingOpen(false)}>ACKNOWLEDGE</button>
              </div>
            )}
          </div>
        </header>

        <div className={activeNav === 'Mission Control' || activeNav === 'Universe Explorer' ? 'dashboard mission-dashboard' : 'dashboard'}>
          {activeNav !== 'Universe Explorer' && (
          <section className="metrics">
            <article className="metric-card">
              <div>
                <p>Tracked Targets</p>
                <strong>{tracksLoading ? '—' : counts.total.toLocaleString()}</strong>
                <span>{counts.satellites} SAT · {counts.stations} STN</span>
              </div>
              <Satellite className="metric-icon cyan" size={18} />
            </article>
            <article className="metric-card">
              <div>
                <p>Space Debris</p>
                <strong className="metric-debris">{tracksLoading ? '—' : counts.debris.toLocaleString()}</strong>
                <span>FRAGMENTS & R/B</span>
              </div>
              <Trash2 className="metric-icon red" size={18} />
            </article>
            <article className="metric-card">
              <div>
                <p>Active Vectors</p>
                <strong>{tracksLoading ? '—' : pathsCount.toLocaleString()}</strong>
                <span>SGP4 ORBITAL ARCS</span>
              </div>
              <Orbit className="metric-icon amber" size={18} />
            </article>
            <article className="metric-card">
              <div>
                <p>Critical Threats</p>
                <strong className="metric-critical">{conjunctionReport ? criticalThreatCount : '—'}</strong>
                <span>{conjunctionReport ? `${thresholdKm} KM GATE` : 'RUN SCREEN'}</span>
              </div>
              <ShieldAlert className="metric-icon red" size={18} />
            </article>
            <article className="metric-card">
              <div>
                <p>Active Alerts</p>
                <strong className="metric-alert">{conjunctionReport ? approachCount : '—'}</strong>
                <span>CLOSE APPROACHES</span>
              </div>
              <Bell className="metric-icon violet" size={18} />
            </article>
            <article className="metric-card system-core-card">
              <div>
                <p>System Core</p>
                <strong className={backendStatus === 'online' ? 'feed-live' : 'feed-idle'}>
                  {backendStatus === 'online' ? 'OPERATIONAL' : backendStatus.toUpperCase()}
                </strong>
                <span>{feedProvider}</span>
              </div>
              <Gauge className="metric-icon green" size={18} />
            </article>
          </section>
          )}

          {activeNav === 'Universe Explorer' && (
            <UniverseExplorer
              apiBaseUrl={apiBaseUrl}
              onReturnToMissionControl={() => setActiveNav('Mission Control')}
            />
          )}

          {activeNav === 'Mission Control' && (
            <section className="mission-stage">
              <div className="globe-backdrop">
                <CesiumGlobe
                  tracks={searchedTracks}
                  source={catalogSource}
                  feedProvider={feedProvider}
                  loading={tracksLoading}
                  error={tracksError}
                  updatedAt={updatedAt}
                  onRefresh={() => setRefreshKey((key) => key + 1)}
                  typeFilter={typeFilter}
                  onTypeFilterChange={setTypeFilter}
                  focusNoradId={focusNoradId}
                  selectedConjunction={selectedConjunction}
                  onClearConjunction={() => setSelectedConjunction(null)}
                  onSelectForManeuver={(noradId) => {
                    setFocusNoradId(noradId)
                    setActiveNav('Maneuvers')
                  }}
                  activeManeuver={activeManeuver}
                  onClearManeuver={() => setActiveManeuver(null)}
                />
              </div>

              <div className={`telemetry-hud ${streamExpanded ? 'expanded' : ''}`}>
                <button
                  type="button"
                  className="hud-header"
                  onClick={() => setStreamExpanded(!streamExpanded)}
                >
                  <span className="hud-title">
                    <Terminal size={13} />
                    <i className="pulse-dot" />
                    LIVE TELEMETRY STREAM
                  </span>
                  <span className="hud-meta">
                    [ {telemetryRows.length} EVENTS ]
                    {streamExpanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                  </span>
                </button>
                <div className="telemetry-list">
                  {telemetryRows.slice(0, streamExpanded ? 10 : 4).map((row) => (
                    <div className="telemetry-row" key={row.id}>
                      <time>{row.time ? new Date(row.time).toLocaleTimeString('en-GB', { hour12: false }) : '—'}</time>
                      <strong className={`telemetry-tag ${row.tag.toLowerCase()}`}>[{row.tag}]</strong>
                      <p>{row.message}</p>
                      {row.tag === 'SCREEN' && (
                        <button
                          type="button"
                          className="telemetry-open"
                          onClick={() => {
                            const entry = historyEntries.find((item) => `analysis-${item.id}` === row.id)
                            if (entry) setConjunctionReport(entry.report)
                          }}
                        >
                          OPEN
                        </button>
                      )}
                    </div>
                  ))}
                  {historyLoading && telemetryRows.length === 0 && <p className="empty-state">Loading telemetry stream…</p>}
                  {!historyLoading && historyError && <p className="empty-state">{historyError}</p>}
                </div>
              </div>

              <div className="radar-pill">
                <Orbit size={13} />
                <span>ORBITALAID SURVEILLANCE RADAR</span>
                <b>|</b>
                <span>SGP4 BATCH PROPAGATOR ACTIVE</span>
                <b>|</b>
                <span>DRAG TO ROTATE</span>
              </div>

              <aside className="hud-right-rail">
                <article className="panel hud-panel analysis-hud">
                  <div className="panel-header">
                    <div>
                      <p>TARGET ANALYSIS</p>
                      <h2>Live Intercept Vector</h2>
                    </div>
                    <button type="button" className="text-button full-grid" onClick={() => setActiveNav('Conjunctions')}>
                      FULL GRID <Crosshair size={12} />
                    </button>
                  </div>
                  {alertOpen && (
                    <div className="alert-list">
                      <div className="screen-controls">
                        <label>
                          THRESHOLD KM
                          <input type="number" min="0.1" step="0.1" value={thresholdKm} onChange={(event) => setThresholdKm(Number(event.target.value))} />
                        </label>
                        <label>
                          WINDOW H
                          <input type="number" min="1" max="72" step="1" value={windowHours} onChange={(event) => setWindowHours(Number(event.target.value))} />
                        </label>
                        <label>
                          STEP MIN
                          <select value={stepMinutes} onChange={(event) => setStepMinutes(Number(event.target.value))}>
                            <option value="5">5</option>
                            <option value="10">10</option>
                            <option value="15">15</option>
                            <option value="30">30</option>
                            <option value="60">60</option>
                          </select>
                        </label>
                        <button type="button" className="run-screen" onClick={runConjunctionScreening} disabled={conjunctionLoading}>
                          {conjunctionLoading ? 'SCREENING…' : 'RUN CONJUNCTION SCREEN'}
                        </button>
                      </div>
                      {conjunctionError && <p className="screen-message error-message">{conjunctionError}</p>}
                      {conjunctionLoading && <p className="screen-message">Propagating satellites & debris across window…</p>}
                      {conjunctionReport && (
                        <>
                          <div className="report-summary">
                            <strong>{conjunctionReport.close_approaches.length} APPROACHES</strong>
                            <span>
                              {conjunctionReport.screened_object_count} objects · {conjunctionReport.window_hours}h · {conjunctionReport.sampling_interval_minutes}m steps
                            </span>
                          </div>
                          {conjunctionReport.close_approaches.length > 0
                            ? conjunctionReport.close_approaches.slice(0, 6).map((approach) => {
                              const active = selectedConjunction?.satellite_a_id === approach.satellite_a_id
                                && selectedConjunction?.satellite_b_id === approach.satellite_b_id
                              return (
                                <button
                                  type="button"
                                  className={`risk-card ${approach.severity} ${active ? 'selected' : ''}`}
                                  key={`${approach.satellite_a_id}-${approach.satellite_b_id}`}
                                  onClick={() => setSelectedConjunction(active ? null : approach)}
                                >
                                  <div className="risk-head">
                                    <span><AlertTriangle size={12} /> {approach.severity.toUpperCase()}</span>
                                    <strong>{new Date(approach.timestamp).toLocaleTimeString('en-GB', { timeZone: 'UTC', hour12: false })} UTC</strong>
                                  </div>
                                  <h3>{approach.satellite_a_name} / {approach.satellite_b_name}</h3>
                                  <div className="risk-data">
                                    <div><span>Miss Distance</span><strong>{approach.minimum_separation_km.toFixed(3)} km</strong></div>
                                    <div><span>Vector</span><strong>{active ? 'LOCKED ON GLOBE' : 'INSPECT 3D'}</strong></div>
                                  </div>
                                </button>
                              )
                            })
                            : <p className="screen-message">No sampled approaches within {conjunctionReport.threshold_km} km.</p>}
                        </>
                      )}
                      {!conjunctionReport && !conjunctionLoading && !conjunctionError && (
                        <p className="screen-message">Run screening to detect close approaches across satellites and space debris.</p>
                      )}
                    </div>
                  )}
                </article>

                <article className="panel hud-panel registry-hud">
                  <div className="panel-header">
                    <div>
                      <p>CATALOG REGISTRY</p>
                      <h2>Tracked Assets & Debris</h2>
                    </div>
                    <div className="registry-controls">
                      <select value={catalogSource} onChange={(event) => setCatalogSource(event.target.value)} aria-label="Catalog source">
                        <option value="celestrak">LIVE FEED</option>
                        <option value="uploaded" disabled={uploadedCatalogCount === 0}>UPLOADED ({uploadedCatalogCount})</option>
                      </select>
                      <label className={`text-button import-tle-button ${uploadLoading ? 'disabled' : ''}`}>
                        IMPORT TLE
                        <input type="file" accept=".tle,.txt,.csv,text/plain,text/csv" onChange={handleTleUpload} disabled={uploadLoading} />
                      </label>
                    </div>
                  </div>
                  {uploadMessage && <p className="upload-message">{uploadMessage}</p>}
                  {uploadError && <p className="upload-message error-message">{uploadError}</p>}
                  <div className="satellite-list">
                    {searchedTracks.slice(0, 6).map((track) => {
                      const objType = track.satellite.object_type || 'satellite'
                      return (
                        <button
                          type="button"
                          className="satellite-row"
                          key={track.satellite.norad_id}
                          onClick={() => locateOnGlobe(track.satellite.norad_id)}
                        >
                          <div className={`sat-icon ${objType}`}>
                            {objType === 'debris' ? <Trash2 size={13} /> : <Satellite size={13} />}
                          </div>
                          <div>
                            <strong>{track.satellite.name}</strong>
                            <span>#{track.satellite.norad_id} · {objType.toUpperCase()}</span>
                          </div>
                          <div className="sat-telemetry">
                            <strong>{track.position.altitude_km.toFixed(0)} km</strong>
                            <span>{track.position.velocity_km_s.toFixed(2)} km/s</span>
                          </div>
                          <i className={`status ${objType === 'debris' ? 'caution' : 'nominal'}`} />
                        </button>
                      )
                    })}
                    {searchedTracks.length === 0 && (
                      <p className="empty-state">
                        {tracksLoading ? 'Fetching satellites & debris…' : tracksError || 'No matching orbital targets.'}
                      </p>
                    )}
                  </div>
                  <div className="panel-footer">
                    <span><i className="dot sat-dot" /> Satellite</span>
                    <span><i className="dot deb-dot" /> Debris</span>
                    <span><i className="dot stn-dot" /> Station</span>
                    <button type="button" onClick={() => setRefreshKey((key) => key + 1)} disabled={tracksLoading}>
                      <SlidersHorizontal size={12} /> SYNC
                    </button>
                  </div>
                </article>
              </aside>
            </section>
          )}

          {activeNav === 'Satellites' && renderObjectTable(
            'Active Satellites & Stations',
            'ORBITAL SURVEILLANCE // ACTIVE FLEET',
            searchedTracks.filter((track) => (track.satellite.object_type || 'satellite') !== 'debris'),
            'No active satellites available.',
          )}

          {activeNav === 'Debris' && renderObjectTable(
            'Space Debris Catalog',
            'ORBITAL SURVEILLANCE // FRAGMENTS & ROCKET BODIES',
            searchedTracks.filter((track) => track.satellite.object_type === 'debris'),
            'No space debris records available.',
          )}

          {activeNav === 'Fleet Registry' && renderObjectTable(
            'Full Orbital Catalog',
            'FLEET REGISTRY // ALL TRACKED OBJECTS',
            searchedTracks,
            'No catalog objects available.',
          )}

          {['Conjunctions', 'Alerts'].includes(activeNav) && (
            <section className="panel catalog-page">
              <div className="panel-header">
                <div>
                  <p>CONJUNCTION SCREENING // DISTANCE ANALYSIS</p>
                  <h2>Close Approaches & Screening History</h2>
                </div>
                <button type="button" className="panel-btn" onClick={runConjunctionScreening} disabled={conjunctionLoading}>
                  <Crosshair size={12} /> {conjunctionLoading ? 'SCREENING…' : 'RUN NEW SCREEN'}
                </button>
              </div>
              <div className="conjunction-page-grid">
                <div>
                  <div className="screen-controls">
                    <label>THRESHOLD KM<input type="number" min="0.1" step="0.1" value={thresholdKm} onChange={(e) => setThresholdKm(Number(e.target.value))} /></label>
                    <label>WINDOW H<input type="number" min="1" max="72" step="1" value={windowHours} onChange={(e) => setWindowHours(Number(e.target.value))} /></label>
                    <label>STEP MIN<select value={stepMinutes} onChange={(e) => setStepMinutes(Number(e.target.value))}><option value="5">5</option><option value="10">10</option><option value="15">15</option><option value="30">30</option><option value="60">60</option></select></label>
                  </div>
                  {conjunctionError && <p className="screen-message error-message">{conjunctionError}</p>}
                  {conjunctionReport ? (
                    <div className="conjunction-cards-grid">
                      {conjunctionReport.close_approaches.length === 0 ? (
                        <p className="screen-message">No close approaches under {conjunctionReport.threshold_km} km in this window.</p>
                      ) : conjunctionReport.close_approaches.map((approach) => (
                        <button
                          type="button"
                          className={`risk-card ${approach.severity}`}
                          key={`${approach.satellite_a_id}-${approach.satellite_b_id}`}
                          onClick={() => {
                            setSelectedConjunction(approach)
                            setActiveNav('Mission Control')
                          }}
                        >
                          <div className="risk-head">
                            <span><AlertTriangle size={13} /> {approach.severity.toUpperCase()}</span>
                            <strong>{new Date(approach.timestamp).toLocaleString('en-GB', { timeZone: 'UTC', hour12: false })} UTC</strong>
                          </div>
                          <h3>{approach.satellite_a_name} / {approach.satellite_b_name}</h3>
                          <div className="risk-data">
                            <div><span>Miss separation</span><strong>{approach.minimum_separation_km.toFixed(3)} km</strong></div>
                            <div><span>Action</span><strong>VIEW ON 3D GLOBE</strong></div>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="screen-message">Click RUN NEW SCREEN to compute pairwise SGP4 close approaches across up to 100 catalog objects.</p>
                  )}
                </div>
                <div className="history-panel">
                  <h3><History size={14} /> SAVED SCREENING REPORTS</h3>
                  {historyEntries.map((entry) => (
                    <button
                      type="button"
                      className="history-row"
                      key={entry.id}
                      onClick={() => setConjunctionReport(entry.report)}
                    >
                      <time>{new Date(entry.analyzed_at).toLocaleString('en-GB', { timeZone: 'UTC', hour12: false })} UTC</time>
                      <strong>{entry.close_approach_count} approaches</strong>
                      <span>{entry.threshold_km} km</span>
                    </button>
                  ))}
                  {historyEntries.length === 0 && <p className="empty-state">No saved screening reports yet.</p>}
                </div>
              </div>
            </section>
          )}

          {activeNav === 'Risk Analytics' && (
            <section className="panel catalog-page">
              <div className="panel-header">
                <div>
                  <p>ORBITAL DISTRIBUTION // CATALOG COMPOSITION</p>
                  <h2>Risk & Regime Analytics</h2>
                </div>
              </div>
              <div className="analytics-grid">
                <div className="analytics-card">
                  <h3>CATALOG OBJECT BREAKDOWN</h3>
                  {[
                    { label: 'Active Satellites', value: counts.satellites, color: '#e4e4e7' },
                    { label: 'Space Debris', value: counts.debris, color: '#ef4444' },
                    { label: 'Space Stations', value: counts.stations, color: '#facc15' },
                  ].map((item) => (
                    <div className="bar-row" key={item.label}>
                      <span>{item.label}</span>
                      <div className="bar-track">
                        <div className="bar-fill" style={{ width: `${counts.total ? (item.value / counts.total) * 100 : 0}%`, background: item.color }} />
                      </div>
                      <b>{item.value}</b>
                    </div>
                  ))}
                </div>
                <div className="analytics-card">
                  <h3>ORBITAL ALTITUDE REGIMES</h3>
                  {[
                    { label: 'LEO (< 2,000 km)', value: counts.leo, color: '#38bdf8' },
                    { label: 'MEO (2,000–35,000 km)', value: counts.meo, color: '#f59e0b' },
                    { label: 'GEO / HEO (> 35,000 km)', value: counts.geo, color: '#34d399' },
                  ].map((item) => (
                    <div className="bar-row" key={item.label}>
                      <span>{item.label}</span>
                      <div className="bar-track">
                        <div className="bar-fill" style={{ width: `${counts.total ? (item.value / counts.total) * 100 : 0}%`, background: item.color }} />
                      </div>
                      <b>{item.value}</b>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {['Maneuvers', 'Simulation', 'Maneuver Lab'].includes(activeNav) && (
            <ManeuverLab
              apiBaseUrl={apiBaseUrl}
              catalogSource={catalogSource}
              tracks={tracks}
              initialNoradId={focusNoradId}
              onShowOnGlobe={(simulation) => {
                setSelectedConjunction(null)
                setActiveManeuver(simulation)
                setActiveNav('Mission Control')
              }}
              onOpenRegistry={() => setActiveNav('Fleet Registry')}
            />
          )}

          {['Settings', 'System Health'].includes(activeNav) && (
            <section className="panel catalog-page">
              <div className="panel-header">
                <div>
                  <p>DIAGNOSTICS // SGP4 PROPAGATOR & FEED STATUS</p>
                  <h2>System Health & Configuration</h2>
                </div>
                <button type="button" className="panel-btn" onClick={() => setRefreshKey((k) => k + 1)}>
                  <RefreshCw size={12} /> RECHECK SYSTEM
                </button>
              </div>
              <div className="analytics-grid">
                <div className="analytics-card">
                  <h3>BACKEND & DATA FEED</h3>
                  <div className="health-kv"><span>API Endpoint</span><strong>{apiBaseUrl}</strong></div>
                  <div className="health-kv"><span>Backend Status</span><strong>{backendStatus.toUpperCase()}</strong></div>
                  <div className="health-kv"><span>Active TLE Provider</span><strong>{feedProvider}</strong></div>
                  <div className="health-kv"><span>Propagated Objects</span><strong>{counts.total} ({counts.debris} debris)</strong></div>
                  <div className="health-kv"><span>Skipped Invalid TLEs</span><strong>{skippedTracks}</strong></div>
                </div>
                <div className="analytics-card">
                  <h3>CATALOG SOURCE</h3>
                  <div className="health-kv">
                    <span>Selected Source</span>
                    <select value={catalogSource} onChange={(e) => setCatalogSource(e.target.value)}>
                      <option value="celestrak">Live Feed (Satellites + Debris)</option>
                      <option value="uploaded" disabled={uploadedCatalogCount === 0}>Uploaded TLE ({uploadedCatalogCount})</option>
                    </select>
                  </div>
                  <div className="health-kv">
                    <span>Uploaded TLE Records</span>
                    <strong>{uploadedCatalogCount}</strong>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  )
}

export default App
