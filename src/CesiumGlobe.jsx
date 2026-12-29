import { useEffect, useMemo, useRef, useState } from 'react'
import { Crosshair, Home, Orbit, Pause, Play } from 'lucide-react'
import * as Cesium from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import './CesiumGlobe.css'

const TYPE_STYLE = {
  station: { color: '#facc15', orbit: '#facc15', size: 10, label: 'STATION' },
  satellite: { color: '#e4e4e7', orbit: '#38bdf8', size: 6.5, label: 'SATELLITE' },
  debris: { color: '#ef4444', orbit: '#f97316', size: 6, label: 'DEBRIS' },
}

function orbitSegments(trajectory) {
  const segments = []
  let segment = []
  let previousLongitude

  for (const point of trajectory || []) {
    if (previousLongitude !== undefined && Math.abs(point.longitude_deg - previousLongitude) > 180) {
      if (segment.length > 1) segments.push(segment)
      segment = []
    }
    segment.push(
      Cesium.Cartesian3.fromDegrees(
        point.longitude_deg,
        point.latitude_deg,
        point.altitude_km * 1000,
      ),
    )
    previousLongitude = point.longitude_deg
  }

  if (segment.length > 1) segments.push(segment)
  return segments
}

function latitudeRingPositions(latitudeDeg, altitudeMeters = 12_000, steps = 96) {
  const positions = []
  for (let i = 0; i <= steps; i += 1) {
    const lon = -180 + (360 * i) / steps
    positions.push(Cesium.Cartesian3.fromDegrees(lon, latitudeDeg, altitudeMeters))
  }
  return positions
}

function CesiumGlobe({
  tracks,
  source,
  feedProvider,
  loading,
  error,
  updatedAt,
  onRefresh,
  typeFilter,
  onTypeFilterChange,
  focusNoradId,
  selectedConjunction,
  onClearConjunction,
  onSelectForManeuver,
}) {
  const containerRef = useRef(null)
  const viewerRef = useRef(null)
  const entitiesRef = useRef([])
  const highlightEntitiesRef = useRef([])
  const tracksByIdRef = useRef(new Map())

  const [mode, setMode] = useState('3D')
  const [mapStyle, setMapStyle] = useState('RADAR')
  const [showAllOrbits, setShowAllOrbits] = useState(false)
  const [autoRotate, setAutoRotate] = useState(true)
  const [selected, setSelected] = useState(null)
  const [hovered, setHovered] = useState(null)
  const [viewerError, setViewerError] = useState('')

  const counts = useMemo(() => {
    let satellite = 0
    let station = 0
    let debris = 0
    for (const track of tracks) {
      const t = track.satellite.object_type || 'satellite'
      if (t === 'station') station += 1
      else if (t === 'debris') debris += 1
      else satellite += 1
    }
    return { all: tracks.length, satellite, station, debris }
  }, [tracks])

  const visibleTracks = useMemo(() => {
    if (!typeFilter || typeFilter === 'all') return tracks
    return tracks.filter((track) => (track.satellite.object_type || 'satellite') === typeFilter)
  }, [tracks, typeFilter])

  useEffect(() => {
    const map = new Map()
    for (const track of tracks) {
      map.set(track.satellite.norad_id, track)
    }
    tracksByIdRef.current = map
  }, [tracks])

  useEffect(() => {
    if (!containerRef.current) return undefined

    let viewer
    let handler
    try {
      viewer = new Cesium.Viewer(containerRef.current, {
        animation: false,
        baseLayer: false,
        baseLayerPicker: false,
        fullscreenButton: false,
        geocoder: false,
        homeButton: false,
        infoBox: false,
        navigationHelpButton: false,
        sceneModePicker: false,
        selectionIndicator: false,
        timeline: false,
        terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      })
      viewerRef.current = viewer
      viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#000000')
      viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#05070b')
      viewer.scene.globe.enableLighting = false
      viewer.scene.globe.showGroundAtmosphere = true
      viewer.scene.skyAtmosphere.show = true
      viewer.scene.skyAtmosphere.hueShift = -0.45
      viewer.scene.skyAtmosphere.saturationShift = -0.35
      viewer.scene.skyAtmosphere.brightnessShift = -0.35
      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(15, 20, 21_500_000),
      })

      // Equator and Tropic reference rings
      viewer.entities.add({
        polyline: {
          positions: latitudeRingPositions(0, 15_000),
          width: 1.2,
          material: Cesium.Color.fromCssColorString('#f59e0b').withAlpha(0.35),
        },
      })
      for (const tropic of [23.5, -23.5]) {
        viewer.entities.add({
          polyline: {
            positions: latitudeRingPositions(tropic, 15_000),
            width: 1,
            material: new Cesium.PolylineDashMaterialProperty({
              color: Cesium.Color.fromCssColorString('#71717a').withAlpha(0.28),
              dashLength: 10,
            }),
          },
        })
      }

      handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas)
      handler.setInputAction((movement) => {
        if (viewer.isDestroyed()) return
        const picked = viewer.scene.pick(movement.endPosition)
        const props = picked?.id?.properties?.getValue(Cesium.JulianDate.now())
        if (props?.noradId) {
          viewer.scene.canvas.style.cursor = 'pointer'
          setHovered(props)
        } else {
          viewer.scene.canvas.style.cursor = 'grab'
          setHovered(null)
        }
      }, Cesium.ScreenSpaceEventType.MOUSE_MOVE)

      handler.setInputAction((click) => {
        if (viewer.isDestroyed()) return
        const picked = viewer.scene.pick(click.position)
        const props = picked?.id?.properties?.getValue(Cesium.JulianDate.now())
        setSelected(props?.noradId ? props : null)
      }, Cesium.ScreenSpaceEventType.LEFT_CLICK)
    } catch (initializationError) {
      console.error('Cesium viewer failed to initialize:', initializationError)
      setViewerError('3D globe could not initialize. Check WebGL support.')
    }

    return () => {
      if (handler && !handler.isDestroyed()) handler.destroy()
      if (viewer && !viewer.isDestroyed()) viewer.destroy()
      viewerRef.current = null
      entitiesRef.current = []
      highlightEntitiesRef.current = []
    }
  }, [])

  // Gentle auto-rotation like OrbitalAid v1
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed() || !autoRotate || mode !== '3D' || selected || selectedConjunction) {
      return undefined
    }
    let lastTick = performance.now()
    const onPostRender = () => {
      if (viewer.isDestroyed()) return
      const now = performance.now()
      const dt = Math.min((now - lastTick) / 1000, 0.1)
      lastTick = now
      viewer.scene.camera.rotate(Cesium.Cartesian3.UNIT_Z, 0.025 * dt)
    }
    const remove = viewer.scene.postRender.addEventListener(onPostRender)
    return () => remove()
  }, [autoRotate, mode, selected, selectedConjunction])

  // Imagery layers: NaturalEarthII dark continents + Grid overlay in RADAR mode
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return undefined

    let cancelled = false
    const addedLayers = []

    async function applyImagery() {
      try {
        if (mapStyle === 'RADAR') {
          const naturalEarth = await Cesium.TileMapServiceImageryProvider.fromUrl(
            Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII'),
          )
          if (cancelled || viewer.isDestroyed()) return
          const earthLayer = viewer.imageryLayers.addImageryProvider(naturalEarth)
          earthLayer.brightness = 0.32
          earthLayer.contrast = 1.6
          earthLayer.saturation = 0.18
          earthLayer.gamma = 0.8
          addedLayers.push(earthLayer)

          const gridLayer = viewer.imageryLayers.addImageryProvider(
            new Cesium.GridImageryProvider({
              cells: 16,
              color: Cesium.Color.fromCssColorString('#9a7a2c').withAlpha(0.26),
              glowColor: Cesium.Color.fromCssColorString('#f59e0b').withAlpha(0.06),
              glowWidth: 2,
              backgroundColor: Cesium.Color.TRANSPARENT,
            }),
          )
          addedLayers.push(gridLayer)
        } else {
          const osmLayer = viewer.imageryLayers.addImageryProvider(
            new Cesium.OpenStreetMapImageryProvider({
              url: 'https://tile.openstreetmap.org/',
            }),
          )
          osmLayer.alpha = 0.62
          addedLayers.push(osmLayer)
        }
      } catch (err) {
        console.warn('Imagery layer setup fallback:', err)
        if (!cancelled && !viewer.isDestroyed()) {
          const gridLayer = viewer.imageryLayers.addImageryProvider(
            new Cesium.GridImageryProvider({
              cells: 16,
              color: Cesium.Color.fromCssColorString('#68562b').withAlpha(0.44),
              glowColor: Cesium.Color.fromCssColorString('#d6a826').withAlpha(0.08),
              glowWidth: 2,
              backgroundColor: Cesium.Color.fromCssColorString('#030405'),
            }),
          )
          addedLayers.push(gridLayer)
        }
      }
    }

    applyImagery()
    return () => {
      cancelled = true
      if (!viewer.isDestroyed()) {
        for (const layer of addedLayers) {
          viewer.imageryLayers.remove(layer, true)
        }
      }
    }
  }, [mapStyle])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    if (mode === '2D') viewer.scene.morphTo2D(0.8)
    else viewer.scene.morphTo3D(0.8)
  }, [mode])

  // Render satellite, station, and debris entities
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return

    for (const entity of entitiesRef.current) viewer.entities.remove(entity)
    entitiesRef.current = []

    const activeNorad = selected?.noradId
    if (activeNorad && !visibleTracks.some((t) => t.satellite.norad_id === activeNorad)) {
      setSelected(null)
    }

    visibleTracks.forEach((track, index) => {
      const { satellite, position, trajectory } = track
      const objType = satellite.object_type || 'satellite'
      const style = TYPE_STYLE[objType] || TYPE_STYLE.satellite
      const dimmed = Boolean(selectedConjunction)

      const satelliteEntity = viewer.entities.add({
        id: `target-${satellite.norad_id}`,
        name: satellite.name,
        position: Cesium.Cartesian3.fromDegrees(
          position.longitude_deg,
          position.latitude_deg,
          position.altitude_km * 1000,
        ),
        point: {
          color: Cesium.Color.fromCssColorString(style.color).withAlpha(dimmed ? 0.22 : 0.95),
          outlineColor: Cesium.Color.fromCssColorString('#050505').withAlpha(dimmed ? 0.25 : 0.9),
          outlineWidth: objType === 'station' ? 2 : 1,
          pixelSize: style.size,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: {
          name: satellite.name,
          noradId: satellite.norad_id,
          objectType: objType,
          altitudeKm: position.altitude_km,
          velocityKmS: position.velocity_km_s,
          latitude: position.latitude_deg,
          longitude: position.longitude_deg,
        },
      })
      entitiesRef.current.push(satelliteEntity)

      const shouldDrawOrbit = showAllOrbits || objType === 'station' || index < 8
      if (shouldDrawOrbit && !dimmed) {
        for (const segment of orbitSegments(trajectory)) {
          const orbitEntity = viewer.entities.add({
            polyline: {
              positions: segment,
              width: objType === 'station' ? 1.6 : 1.0,
              material: Cesium.Color.fromCssColorString(style.orbit).withAlpha(
                objType === 'station' ? 0.55 : showAllOrbits ? 0.22 : 0.18,
              ),
            },
          })
          entitiesRef.current.push(orbitEntity)
        }
      }
    })
  }, [visibleTracks, showAllOrbits, selectedConjunction, selected?.noradId])

  // Render highlighted orbit for hovered/selected target and conjunction intercept vector
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return

    for (const entity of highlightEntitiesRef.current) viewer.entities.remove(entity)
    highlightEntitiesRef.current = []

    const activeTarget = selected || hovered
    if (activeTarget?.noradId) {
      const track = tracksByIdRef.current.get(activeTarget.noradId)
      if (track) {
        const objType = track.satellite.object_type || 'satellite'
        const style = TYPE_STYLE[objType] || TYPE_STYLE.satellite
        const ring = viewer.entities.add({
          position: Cesium.Cartesian3.fromDegrees(
            track.position.longitude_deg,
            track.position.latitude_deg,
            track.position.altitude_km * 1000,
          ),
          point: {
            color: Cesium.Color.fromCssColorString('#f59e0b'),
            outlineColor: Cesium.Color.fromCssColorString('#fef08a'),
            outlineWidth: 2,
            pixelSize: 12,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        })
        highlightEntitiesRef.current.push(ring)

        for (const segment of orbitSegments(track.trajectory)) {
          const orbitLine = viewer.entities.add({
            polyline: {
              positions: segment,
              width: 2.2,
              material: Cesium.Color.fromCssColorString(style.orbit).withAlpha(0.88),
            },
          })
          highlightEntitiesRef.current.push(orbitLine)
        }
      }
    }

    if (selectedConjunction) {
      const trackA = tracksByIdRef.current.get(selectedConjunction.satellite_a_id)
      const trackB = tracksByIdRef.current.get(selectedConjunction.satellite_b_id)
      if (trackA && trackB) {
        const posA = Cesium.Cartesian3.fromDegrees(
          trackA.position.longitude_deg,
          trackA.position.latitude_deg,
          trackA.position.altitude_km * 1000,
        )
        const posB = Cesium.Cartesian3.fromDegrees(
          trackB.position.longitude_deg,
          trackB.position.latitude_deg,
          trackB.position.altitude_km * 1000,
        )
        const isCritical = selectedConjunction.severity === 'critical'
        const threatColor = isCritical ? '#ef4444' : '#f97316'

        for (const segment of orbitSegments(trackA.trajectory)) {
          highlightEntitiesRef.current.push(
            viewer.entities.add({
              polyline: {
                positions: segment,
                width: 2.4,
                material: Cesium.Color.fromCssColorString('#ffffff').withAlpha(0.9),
              },
            }),
          )
        }
        for (const segment of orbitSegments(trackB.trajectory)) {
          highlightEntitiesRef.current.push(
            viewer.entities.add({
              polyline: {
                positions: segment,
                width: 2.4,
                material: Cesium.Color.fromCssColorString(threatColor).withAlpha(0.9),
              },
            }),
          )
        }
        highlightEntitiesRef.current.push(
          viewer.entities.add({
            polyline: {
              positions: [posA, posB],
              width: 2.5,
              material: new Cesium.PolylineDashMaterialProperty({
                color: Cesium.Color.fromCssColorString('#f59e0b'),
                dashLength: 12,
              }),
            },
          }),
        )
        highlightEntitiesRef.current.push(
          viewer.entities.add({
            position: posA,
            point: { color: Cesium.Color.WHITE, pixelSize: 11, disableDepthTestDistance: Number.POSITIVE_INFINITY },
          }),
          viewer.entities.add({
            position: posB,
            point: {
              color: Cesium.Color.fromCssColorString(threatColor),
              pixelSize: 11,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          }),
        )
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromDegrees(
            trackA.position.longitude_deg,
            trackA.position.latitude_deg,
            Math.max((trackA.position.altitude_km + 3800) * 1000, 4_500_000),
          ),
          duration: 1.0,
        })
      }
    }
  }, [hovered, selected, selectedConjunction])

  // Fly to focused NORAD target from Registry / Satellites / Debris tabs
  useEffect(() => {
    if (!focusNoradId) return
    const viewer = viewerRef.current
    const track = tracksByIdRef.current.get(focusNoradId)
    if (!viewer || viewer.isDestroyed() || !track) return

    setSelected({
      name: track.satellite.name,
      noradId: track.satellite.norad_id,
      objectType: track.satellite.object_type || 'satellite',
      altitudeKm: track.position.altitude_km,
      velocityKmS: track.position.velocity_km_s,
      latitude: track.position.latitude_deg,
      longitude: track.position.longitude_deg,
    })
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(
        track.position.longitude_deg,
        track.position.latitude_deg,
        Math.max((track.position.altitude_km + 5200) * 1000, 6_000_000),
      ),
      duration: 1.0,
    })
  }, [focusNoradId])

  const focusEarth = () => {
    const viewer = viewerRef.current
    if (viewer && !viewer.isDestroyed()) {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(15, 20, 21_500_000),
        duration: 0.9,
      })
    }
  }

  const activeDetails = selected || hovered

  return (
    <div className="cesium-map">
      <div className="cesium-container" ref={containerRef} />

      <div className="globe-filter-bar" role="group" aria-label="Filter orbital object types">
        {[
          { key: 'all', label: 'ALL', count: counts.all, dot: '#facc15' },
          { key: 'satellite', label: 'SATELLITES', count: counts.satellite, dot: '#e4e4e7' },
          { key: 'debris', label: 'SPACE DEBRIS', count: counts.debris, dot: '#ef4444' },
          { key: 'station', label: 'STATIONS', count: counts.station, dot: '#facc15' },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            className={(typeFilter || 'all') === item.key ? 'filter-pill active' : 'filter-pill'}
            onClick={() => onTypeFilterChange?.(item.key)}
          >
            <i style={{ background: item.dot }} />
            <span>{item.label}</span>
            <b>{item.count}</b>
          </button>
        ))}
      </div>

      <div className="cesium-controls">
        <button
          type="button"
          className={showAllOrbits ? 'selected' : ''}
          onClick={() => setShowAllOrbits(!showAllOrbits)}
          title="Toggle all orbital rings"
        >
          <Orbit size={12} /> ORBITS
        </button>
        <button
          type="button"
          className={autoRotate ? 'selected' : ''}
          onClick={() => setAutoRotate(!autoRotate)}
          title="Toggle globe rotation"
        >
          {autoRotate ? <Pause size={11} /> : <Play size={11} />}
        </button>
        <button type="button" className={mode === '3D' ? 'selected' : ''} onClick={() => setMode('3D')}>3D</button>
        <button type="button" className={mode === '2D' ? 'selected' : ''} onClick={() => setMode('2D')}>2D</button>
        <button type="button" className={mapStyle === 'RADAR' ? 'selected' : ''} onClick={() => setMapStyle(mapStyle === 'RADAR' ? 'EARTH' : 'RADAR')}>
          {mapStyle}
        </button>
        <button type="button" onClick={focusEarth} aria-label="Reset globe view"><Home size={14} /></button>
      </div>

      {activeDetails && (
        <div className={`satellite-popover ${activeDetails.objectType || 'satellite'}`}>
          {selected && (
            <button
              type="button"
              className="popover-close"
              onClick={() => setSelected(null)}
              aria-label="Close satellite details"
            >
              ×
            </button>
          )}
          <div className="popover-head">
            <span className="target-acquired">
              <i /> TARGET ACQUIRED
            </span>
            <span className="target-norad">#{activeDetails.noradId}</span>
          </div>
          <strong>{activeDetails.name}</strong>
          <div className="popover-grid">
            <span>TYPE: <b>{(activeDetails.objectType || 'satellite').toUpperCase()}</b></span>
            <span>STATUS: <b className="status-tracked">TRACKED</b></span>
            <span>ALT: <b>{Number(activeDetails.altitudeKm).toFixed(1)} km</b></span>
            <span>VEL: <b>{Number(activeDetails.velocityKmS).toFixed(2)} km/s</b></span>
          </div>
          <span className="popover-coords">
            LAT {Number(activeDetails.latitude).toFixed(2)}° · LON {Number(activeDetails.longitude).toFixed(2)}°
          </span>
          {selected && onSelectForManeuver && (
            <button
              type="button"
              className="popover-action"
              onClick={() => onSelectForManeuver(activeDetails.noradId)}
            >
              <Crosshair size={11} /> SIMULATE MANEUVER
            </button>
          )}
        </div>
      )}

      {selectedConjunction && (
        <div className="intercept-hud">
          <div className="intercept-hud-head">
            <span><i /> INTERCEPT VECTOR</span>
            <button type="button" onClick={onClearConjunction} aria-label="Exit encounter view">×</button>
          </div>
          <div className="intercept-hud-body">
            <div><span>ASSET</span><strong>{selectedConjunction.satellite_a_name}</strong></div>
            <div><span>THREAT</span><strong className="threat-name">{selectedConjunction.satellite_b_name}</strong></div>
            <div><span>MISS DIST</span><strong className="miss-dist">{selectedConjunction.minimum_separation_km.toFixed(3)} km</strong></div>
            <div><span>TCA (UTC)</span><strong>{new Date(selectedConjunction.timestamp).toLocaleTimeString('en-GB', { timeZone: 'UTC', hour12: false })} UTC</strong></div>
          </div>
        </div>
      )}

      <div className={`globe-status ${error || viewerError ? 'has-error' : ''}`}>
        <span className={error || viewerError ? 'status-light error' : loading ? 'status-light loading' : 'status-light'} />
        <span>
          {viewerError || error || (
            loading
              ? 'FETCHING SATELLITES & DEBRIS CATALOG…'
              : `${visibleTracks.length} TRACKED (${counts.satellite} SAT · ${counts.debris} DEBRIS · ${counts.station} STN) · ${source === 'uploaded' ? 'UPLOADED TLE' : (feedProvider || 'LIVE TLE').toUpperCase()} · SGP4`
          )}
        </span>
        {updatedAt && !loading && !error && <time>{updatedAt.toLocaleTimeString('en-GB', { hour12: false })} UTC</time>}
        {(error || tracks.length === 0) && <button type="button" onClick={onRefresh}>RETRY</button>}
      </div>
    </div>
  )
}

export default CesiumGlobe
