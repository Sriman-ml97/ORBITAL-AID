import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Orbit, Play } from 'lucide-react'

function formatTimestamp(value) {
  return new Date(value).toLocaleString('en-GB', {
    timeZone: 'UTC',
    hour12: false,
  })
}

function ManeuverLab({ apiBaseUrl, catalogSource, tracks, initialNoradId, onShowOnGlobe, onOpenRegistry }) {
  const [noradId, setNoradId] = useState('')
  const [comparisonNoradId, setComparisonNoradId] = useState('')
  const [radial, setRadial] = useState(0)
  const [alongTrack, setAlongTrack] = useState(1)
  const [crossTrack, setCrossTrack] = useState(0)
  const [durationHours, setDurationHours] = useState(6)
  const [simulation, setSimulation] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (initialNoradId && tracks.some((track) => track.satellite.norad_id === initialNoradId)) {
      setNoradId(String(initialNoradId))
      setSimulation(null)
    }
  }, [initialNoradId, tracks])

  useEffect(() => {
    if (tracks.length === 0) {
      setNoradId('')
      setComparisonNoradId('')
      setSimulation(null)
      return
    }

    if (!tracks.some((track) => String(track.satellite.norad_id) === noradId)) {
      setNoradId(String(tracks[0].satellite.norad_id))
      setSimulation(null)
    }
    if (
      comparisonNoradId
      && (
        comparisonNoradId === noradId
        || !tracks.some((track) => String(track.satellite.norad_id) === comparisonNoradId)
      )
    ) {
      setComparisonNoradId('')
      setSimulation(null)
    }
  }, [tracks, noradId, comparisonNoradId])

  const selectedTrack = tracks.find((track) => String(track.satellite.norad_id) === noradId)
  const separationPoints = simulation?.separation_trajectory || []
  const comparisonPoints = simulation?.comparison_trajectory || []
  const altitudeChart = useMemo(() => {
    if (!simulation) return null
    const nominal = simulation.nominal_trajectory.map((point) => point.altitude_km)
    const maneuvered = simulation.maneuvered_trajectory.map((point) => point.altitude_km)
    const minimum = Math.min(...nominal, ...maneuvered)
    const maximum = Math.max(...nominal, ...maneuvered)
    const range = maximum - minimum || 1
    const coordinates = (values) => values.map((value, index) => {
      const x = 36 + (index / (values.length - 1)) * 528
      const y = 108 - ((value - minimum) / range) * 74
      return `${x},${y}`
    }).join(' ')
    return {
      nominal: coordinates(nominal),
      maneuvered: coordinates(maneuvered),
      minimum,
      maximum,
    }
  }, [simulation])
  const chart = useMemo(() => {
    if (separationPoints.length < 2) return null
    const maximum = Math.max(...separationPoints.map((point) => point.separation_km), 0.001)
    const points = separationPoints.map((point, index) => {
      const x = 36 + (index / (separationPoints.length - 1)) * 528
      const y = 112 - (point.separation_km / maximum) * 82
      return `${x},${y}`
    })
    return { points: points.join(' '), maximum }
  }, [separationPoints])
  const comparisonChart = useMemo(() => {
    if (comparisonPoints.length < 2) return null
    const maximum = Math.max(
      ...comparisonPoints.map((point) => Math.max(
        point.nominal_separation_km,
        point.maneuvered_separation_km,
      )),
      0.001,
    )
    const coordinates = (key) => comparisonPoints.map((point, index) => {
      const x = 36 + (index / (comparisonPoints.length - 1)) * 528
      const y = 112 - (point[key] / maximum) * 82
      return `${x},${y}`
    }).join(' ')
    return {
      nominal: coordinates('nominal_separation_km'),
      maneuvered: coordinates('maneuvered_separation_km'),
      maximum,
    }
  }, [comparisonPoints])

  const runSimulation = async (event) => {
    event.preventDefault()
    if (!selectedTrack) return

    setLoading(true)
    setError('')
    setSimulation(null)
    try {
      const response = await fetch(
        `${apiBaseUrl}/api/maneuvers/simulate?source=${catalogSource}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            norad_id: Number(noradId),
            comparison_norad_id: comparisonNoradId ? Number(comparisonNoradId) : null,
            timestamp: new Date().toISOString(),
            delta_v_radial_m_s: radial,
            delta_v_along_track_m_s: alongTrack,
            delta_v_cross_track_m_s: crossTrack,
            duration_hours: durationHours,
            sample_count: 48,
          }),
        },
      )
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.detail || `Maneuver simulation failed (${response.status})`)
      }
      setSimulation(payload)
    } catch (requestError) {
      setError(requestError instanceof TypeError
        ? `Backend unavailable at ${apiBaseUrl}. Start FastAPI and retry.`
        : requestError.message || 'Unable to simulate maneuver.')
    } finally {
      setLoading(false)
    }
  }

  if (tracks.length === 0) {
    return (
      <section className="maneuver-empty panel">
        <Orbit size={28} />
        <h2>No satellites in the selected catalog</h2>
        <p>Load a catalog before running a maneuver what-if simulation.</p>
        <button className="maneuver-submit" onClick={onOpenRegistry}>OPEN SATELLITE REGISTRY</button>
      </section>
    )
  }

  return (
    <section className="maneuver-lab panel">
      <div className="maneuver-heading">
        <div>
          <p>EDUCATIONAL WHAT-IF · {catalogSource.toUpperCase()} CATALOG</p>
          <h2>Impulsive Maneuver Simulation</h2>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {simulation && onShowOnGlobe && (
            <button type="button" className="maneuver-submit" onClick={() => onShowOnGlobe(simulation)}>
              <Orbit size={13} /> ANIMATE ON 3D GLOBE
            </button>
          )}
          <span className="maneuver-model">SGP4 INITIAL STATE + J2</span>
        </div>
      </div>
      <form className="maneuver-form" onSubmit={runSimulation}>
        <label className="maneuver-satellite">
          SATELLITE
          <select value={noradId} onChange={(event) => setNoradId(event.target.value)}>
            {tracks.map((track) => (
              <option key={track.satellite.norad_id} value={track.satellite.norad_id}>
                {track.satellite.name} · NORAD {track.satellite.norad_id}
              </option>
            ))}
          </select>
        </label>
        <label className="maneuver-comparison">
          COMPARISON TARGET · OPTIONAL
          <select value={comparisonNoradId} onChange={(event) => setComparisonNoradId(event.target.value)}>
            <option value="">None · orbit divergence only</option>
            {tracks
              .filter((track) => String(track.satellite.norad_id) !== noradId)
              .map((track) => (
                <option key={track.satellite.norad_id} value={track.satellite.norad_id}>
                  {track.satellite.name} · NORAD {track.satellite.norad_id}
                </option>
              ))}
          </select>
        </label>
        <fieldset>
          <legend>IMPULSIVE ΔV · METERS PER SECOND</legend>
          <label>
            RADIAL
            <input type="number" min="-50" max="50" step="0.1" value={radial} onChange={(event) => setRadial(Number(event.target.value))} />
          </label>
          <label>
            ALONG-TRACK
            <input type="number" min="-50" max="50" step="0.1" value={alongTrack} onChange={(event) => setAlongTrack(Number(event.target.value))} />
          </label>
          <label>
            CROSS-TRACK
            <input type="number" min="-50" max="50" step="0.1" value={crossTrack} onChange={(event) => setCrossTrack(Number(event.target.value))} />
          </label>
        </fieldset>
        <label className="maneuver-duration">
          SIMULATION WINDOW
          <select value={durationHours} onChange={(event) => setDurationHours(Number(event.target.value))}>
            <option value="1">1 hour</option>
            <option value="3">3 hours</option>
            <option value="6">6 hours</option>
            <option value="12">12 hours</option>
            <option value="24">24 hours</option>
          </select>
        </label>
        <button className="maneuver-submit" type="submit" disabled={loading || !selectedTrack}>
          <Play size={14} /> {loading ? 'PROPAGATING…' : 'RUN WHAT-IF'}
        </button>
      </form>

      {error && <p className="maneuver-error">{error}</p>}
      {!simulation && !error && !loading && (
        <p className="maneuver-hint">
          The maneuver is a hypothetical instantaneous burn at the current analysis time. It does not command a spacecraft.
        </p>
      )}
      {loading && <p className="maneuver-hint">Propagating nominal and maneuvered states with 10-second integration steps…</p>}

      {simulation && (
        <div className="maneuver-results">
          <div className="maneuver-summary">
            <article><span>TOTAL ΔV</span><strong>{simulation.delta_v_magnitude_m_s.toFixed(2)} m/s</strong></article>
            <article><span>FINAL SEPARATION</span><strong>{simulation.final_separation_km.toFixed(3)} km</strong></article>
            <article><span>MAX SEPARATION</span><strong>{simulation.maximum_separation_km.toFixed(3)} km</strong></article>
            {simulation.comparison_satellite && (
              <>
                <article>
                  <span>NOMINAL MINIMUM TO {simulation.comparison_satellite.name.toUpperCase()}</span>
                  <strong>{simulation.nominal_minimum_separation_km.toFixed(3)} km</strong>
                  <small>{formatTimestamp(simulation.nominal_closest_approach_time)} UTC</small>
                </article>
                <article>
                  <span>MANEUVERED MINIMUM</span>
                  <strong>{simulation.maneuvered_minimum_separation_km.toFixed(3)} km</strong>
                  <small>{formatTimestamp(simulation.maneuvered_closest_approach_time)} UTC</small>
                </article>
              </>
            )}
          </div>
          {simulation.comparison_satellite && (
            <div className="separation-chart pairwise-chart">
              <div className="chart-heading">
                <div><span>SAMPLED PAIRWISE SEPARATION</span><strong>{simulation.satellite.name} · {simulation.comparison_satellite.name}</strong></div>
                <span>MAX {comparisonChart.maximum.toFixed(3)} km</span>
              </div>
              <svg viewBox="0 0 600 140" role="img" aria-label="Nominal and maneuvered distance to the comparison satellite over time">
                <line x1="36" y1="112" x2="564" y2="112" />
                <line x1="36" y1="30" x2="36" y2="112" />
                <polyline className="nominal" points={comparisonChart.nominal} />
                <polyline className="maneuvered" points={comparisonChart.maneuvered} />
                <text x="36" y="132">BURN · {formatTimestamp(simulation.burn_time)}</text>
                <text x="564" y="132" textAnchor="end">{simulation.duration_hours} H</text>
              </svg>
              <div className="maneuver-paths">
                <div><span className="path-line nominal-line" /> NOMINAL</div>
                <ArrowRight size={14} />
                <div><span className="path-line maneuver-line" /> MANEUVERED</div>
              </div>
            </div>
          )}
          <div className="separation-chart altitude-chart">
            <div className="chart-heading">
              <div><span>NOMINAL VS MANEUVERED ALTITUDE</span><strong>{simulation.satellite.name} · {simulation.duration_hours} h</strong></div>
              <span>{altitudeChart.minimum.toFixed(1)}–{altitudeChart.maximum.toFixed(1)} km</span>
            </div>
            <svg viewBox="0 0 600 140" role="img" aria-label="Nominal and maneuvered altitude comparison over time">
              <line x1="36" y1="108" x2="564" y2="108" />
              <line x1="36" y1="34" x2="36" y2="108" />
              <polyline className="nominal" points={altitudeChart.nominal} />
              <polyline className="maneuvered" points={altitudeChart.maneuvered} />
              <text x="36" y="128">BURN · {formatTimestamp(simulation.burn_time)}</text>
              <text x="564" y="128" textAnchor="end">{simulation.duration_hours} H</text>
            </svg>
            <div className="maneuver-paths">
              <div><span className="path-line nominal-line" /> NOMINAL</div>
              <ArrowRight size={14} />
              <div><span className="path-line maneuver-line" /> MANEUVERED</div>
            </div>
          </div>
          <div className="separation-chart">
            <div className="chart-heading">
              <div><span>RELATIVE POSITION CHANGE</span><strong>{simulation.duration_hours} h simulation</strong></div>
              <span>MAX {chart.maximum.toFixed(3)} km</span>
            </div>
            <svg viewBox="0 0 600 140" role="img" aria-label="Separation between nominal and maneuvered trajectories over time">
              <line x1="36" y1="112" x2="564" y2="112" />
              <line x1="36" y1="30" x2="36" y2="112" />
              <polyline points={chart.points} />
              <text x="36" y="132">BURN · {formatTimestamp(simulation.burn_time)}</text>
              <text x="564" y="132" textAnchor="end">{simulation.duration_hours} H</text>
            </svg>
          </div>
          <p className="maneuver-disclaimer"><AlertTriangle size={13} /> {simulation.disclaimer}</p>
        </div>
      )}
    </section>
  )
}

export default ManeuverLab
