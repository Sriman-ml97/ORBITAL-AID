import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Box,
  CloudSun,
  Crosshair,
  Eye,
  Gauge,
  Globe,
  Home,
  Orbit,
  Pause,
  Play,
  Radar,
  RotateCcw,
  Sparkles,
} from 'lucide-react'
import * as Cesium from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import './CesiumGlobe.css'
import {
  configureAtmosphereAndLighting,
  createCloudCanvas,
  createCloudLayerPrimitive,
  createStarfieldSkyBox,
} from './globe/earthTextures.js'
import {
  MODEL_SPECS,
  buildOrbitSegments,
  buildTrackSampler,
  buildTrajectoryPathPositions,
  classifySpacecraftModel,
  computeVelocityOrientation,
  parseTleMetadata,
} from './globe/orbitMath.js'
import {
  getGoogleMapsApiKey,
  loadGoogleHybrid2DProviders,
  loadGooglePhotorealisticTiles,
} from './globe/googleTiles.js'
import { createRadarVisuals } from './globe/radarEffect.js'

const TYPE_STYLE = {
  station: { color: '#facc15', orbit: '#facc15', size: 9, label: 'STATION' },
  satellite: { color: '#e4e4e7', orbit: '#38bdf8', size: 5.5, label: 'SATELLITE' },
  debris: { color: '#ef4444', orbit: '#f97316', size: 5, label: 'DEBRIS' },
}

const SPEED_OPTIONS = [1, 10, 60, 300]
const MAX_LOD_MODELS = 12
const ORBITAL_VISIBILITY_ALT_M = 1_800_000
const CLOUD_HIDE_ALT_M = 900_000

// Crisp aerospace SVG icons for satellite/station markers when zoomed out beyond GLB LOD
const SATELLITE_ICON_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">' +
  '<rect x="1" y="10" width="8" height="8" rx="1" fill="#1d4ed8" stroke="#93c5fd" stroke-width="1"/>' +
  '<line x1="5" y1="10" x2="5" y2="18" stroke="#60a5fa" stroke-width="0.6"/>' +
  '<rect x="19" y="10" width="8" height="8" rx="1" fill="#1d4ed8" stroke="#93c5fd" stroke-width="1"/>' +
  '<line x1="23" y1="10" x2="23" y2="18" stroke="#60a5fa" stroke-width="0.6"/>' +
  '<line x1="9" y1="14" x2="11" y2="14" stroke="#e4e4e7" stroke-width="1.5"/>' +
  '<line x1="17" y1="14" x2="19" y2="14" stroke="#e4e4e7" stroke-width="1.5"/>' +
  '<rect x="11" y="10" width="6" height="8" rx="1" fill="#e4e4e7" stroke="#0f172a" stroke-width="0.8"/>' +
  '<circle cx="14" cy="14" r="1.4" fill="#0f172a"/>' +
  '</svg>',
)}`

const STATION_ICON_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">' +
  '<rect x="1" y="9" width="6" height="14" rx="1" fill="#1d4ed8" stroke="#facc15" stroke-width="1"/>' +
  '<rect x="25" y="9" width="6" height="14" rx="1" fill="#1d4ed8" stroke="#facc15" stroke-width="1"/>' +
  '<line x1="7" y1="16" x2="25" y2="16" stroke="#facc15" stroke-width="2"/>' +
  '<rect x="12" y="12" width="8" height="8" rx="1.5" fill="#facc15" stroke="#0f172a" stroke-width="1"/>' +
  '<rect x="14.5" y="6" width="3" height="20" rx="1" fill="#fef08a" stroke="#0f172a" stroke-width="0.8"/>' +
  '</svg>',
)}`

function latitudeRingPositions(latitudeDeg, altitudeMeters = 15_000, steps = 96) {
  const positions = []
  for (let i = 0; i <= steps; i += 1) {
    const lon = -180 + (360 * i) / steps
    positions.push(Cesium.Cartesian3.fromDegrees(lon, latitudeDeg, altitudeMeters))
  }
  return positions
}

function extractPickedTrackProps(picked) {
  if (!picked) return null
  if (picked.id?.properties) {
    return picked.id.properties.getValue(Cesium.JulianDate.now())
  }
  if (picked.id?.noradId) {
    return picked.id
  }
  return null
}

function makeTrackProps(track, modelClass) {
  const { satellite, position } = track
  const tleMeta = parseTleMetadata(satellite.line1, satellite.line2)
  return {
    name: satellite.name,
    noradId: satellite.norad_id,
    objectType: satellite.object_type || 'satellite',
    modelClass,
    modelLabel: MODEL_SPECS[modelClass]?.label || 'SPACECRAFT',
    altitudeKm: position.altitude_km,
    velocityKmS: position.velocity_km_s,
    latitude: position.latitude_deg,
    longitude: position.longitude_deg,
    inclinationDeg: tleMeta.inclinationDeg,
    eccentricity: tleMeta.eccentricity,
    periodMin: tleMeta.periodMin,
    epochLabel: tleMeta.epochLabel,
    source: satellite.source || 'celestrak',
  }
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
  activeManeuver,
  onClearManeuver,
}) {
  const containerRef = useRef(null)
  const viewerRef = useRef(null)
  const cloudPrimitiveRef = useRef(null)
  const googleTilesRef = useRef(null)
  const radarControllerRef = useRef(null)
  const pointCollectionRef = useRef(null)
  const billboardCollectionRef = useRef(null)
  const trailParticlesRef = useRef(null)
  const orbitEntitiesRef = useRef([])
  const refRingsRef = useRef([])
  const modelEntitiesRef = useRef(new Map())
  const highlightEntitiesRef = useRef([])
  const maneuverEntitiesRef = useRef([])
  const tracksByIdRef = useRef(new Map())
  const trackEntriesRef = useRef([])
  const lodIdsRef = useRef(new Set())
  const simTimeDisplayRef = useRef(null)
  const orbitalVisibleRef = useRef(true)

  const simElapsedRef = useRef(0)
  const playbackStateRef = useRef({
    playing: true,
    speed: 60,
    modelsEnabled: true,
    trailsEnabled: true,
    radarEnabled: false,
    atmosphereEnabled: true,
    autoRotate: true,
    cameraFollow: false,
    mode: '3D',
    mapStyle: 'SATELLITE',
  })
  const activeTargetIdRef = useRef(null)

  const [mode, setMode] = useState('3D')
  const [mapStyle, setMapStyle] = useState(() => (getGoogleMapsApiKey() ? 'GOOGLE' : 'SATELLITE'))
  const [googleTilesStatus, setGoogleTilesStatus] = useState({ state: 'idle', message: '' })
  const [showAllOrbits, setShowAllOrbits] = useState(false)
  const [trailsEnabled, setTrailsEnabled] = useState(true)
  const [modelsEnabled, setModelsEnabled] = useState(true)
  const [radarEnabled, setRadarEnabled] = useState(false)
  const [atmosphereEnabled, setAtmosphereEnabled] = useState(true)
  const [autoRotate, setAutoRotate] = useState(true)
  const [cameraFollow, setCameraFollow] = useState(false)
  const [orbitPlaying, setOrbitPlaying] = useState(true)
  const [playbackSpeed, setPlaybackSpeed] = useState(60)
  const [playbackRevision, setPlaybackRevision] = useState(0)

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
    playbackStateRef.current = {
      playing: orbitPlaying,
      speed: playbackSpeed,
      modelsEnabled,
      trailsEnabled,
      radarEnabled,
      atmosphereEnabled,
      autoRotate,
      cameraFollow,
      mode,
      mapStyle,
    }
  }, [
    orbitPlaying,
    playbackSpeed,
    modelsEnabled,
    trailsEnabled,
    radarEnabled,
    atmosphereEnabled,
    autoRotate,
    cameraFollow,
    mode,
    mapStyle,
  ])

  useEffect(() => {
    activeTargetIdRef.current = selected?.noradId ?? null
  }, [selected?.noradId])

  useEffect(() => {
    const map = new Map()
    for (const track of tracks) {
      map.set(track.satellite.norad_id, track)
    }
    tracksByIdRef.current = map
  }, [tracks])

  // Initialize Cesium Viewer, Starfield SkyBox, Cloud Shell, PointPrimitiveCollections, and Radar
  useEffect(() => {
    if (!containerRef.current) return undefined

    let viewer
    let handler
    let cloudPrimitive
    let radarController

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
      viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#04070d')
      viewer.scene.skyBox = createStarfieldSkyBox()
      viewer.scene.screenSpaceCameraController.enableCollisionDetection = true
      viewer.scene.screenSpaceCameraController.minimumZoomDistance = 150
      viewer.scene.screenSpaceCameraController.maximumZoomDistance = 65_000_000
      viewer.scene.screenSpaceCameraController.inertiaSpin = 0.92
      viewer.scene.screenSpaceCameraController.inertiaZoom = 0.85

      configureAtmosphereAndLighting(viewer, true, 'RADAR')

      const cloudCanvas = createCloudCanvas()
      cloudPrimitive = createCloudLayerPrimitive(cloudCanvas)
      viewer.scene.primitives.add(cloudPrimitive)
      cloudPrimitiveRef.current = cloudPrimitive

      const points = new Cesium.PointPrimitiveCollection()
      viewer.scene.primitives.add(points)
      pointCollectionRef.current = points

      const billboards = new Cesium.BillboardCollection()
      viewer.scene.primitives.add(billboards)
      billboardCollectionRef.current = billboards

      const trailParticles = new Cesium.PointPrimitiveCollection()
      viewer.scene.primitives.add(trailParticles)
      trailParticlesRef.current = trailParticles

      radarController = createRadarVisuals(viewer)
      radarController.setVisible(false)
      radarControllerRef.current = radarController

      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(15, 20, 21_500_000),
      })

      // Equator and Tropic orbital reference rings
      const rings = []
      rings.push(
        viewer.entities.add({
          polyline: {
            positions: latitudeRingPositions(0, 15_000),
            width: 1.2,
            material: Cesium.Color.fromCssColorString('#f59e0b').withAlpha(0.32),
          },
        }),
      )
      for (const tropic of [23.5, -23.5]) {
        rings.push(
          viewer.entities.add({
            polyline: {
              positions: latitudeRingPositions(tropic, 15_000),
              width: 1,
              material: new Cesium.PolylineDashMaterialProperty({
                color: Cesium.Color.fromCssColorString('#71717a').withAlpha(0.26),
                dashLength: 10,
              }),
            },
          }),
        )
      }
      refRingsRef.current = rings

      handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas)
      handler.setInputAction((movement) => {
        if (viewer.isDestroyed()) return
        const picked = viewer.scene.pick(movement.endPosition)
        const props = extractPickedTrackProps(picked)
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
        const props = extractPickedTrackProps(picked)
        setSelected(props?.noradId ? props : null)
      }, Cesium.ScreenSpaceEventType.LEFT_CLICK)
    } catch (initializationError) {
      console.error('Cesium viewer failed to initialize:', initializationError)
      setViewerError('3D globe could not initialize. Check WebGL support.')
    }

    return () => {
      if (handler && !handler.isDestroyed()) handler.destroy()
      if (radarController) radarController.destroy()
      if (viewer && !viewer.isDestroyed()) {
        viewer.destroy()
      }
      viewerRef.current = null
      cloudPrimitiveRef.current = null
      googleTilesRef.current = null
      radarControllerRef.current = null
      pointCollectionRef.current = null
      billboardCollectionRef.current = null
      trailParticlesRef.current = null
      orbitEntitiesRef.current = []
      refRingsRef.current = []
      modelEntitiesRef.current.clear()
      highlightEntitiesRef.current = []
      maneuverEntitiesRef.current = []
    }
  }, [])

  // Atmosphere, lighting, and cloud visibility
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    configureAtmosphereAndLighting(viewer, atmosphereEnabled, mapStyle === 'GRID' ? 'RADAR' : 'EARTH')
    if (cloudPrimitiveRef.current) {
      cloudPrimitiveRef.current.show = atmosphereEnabled && mode === '3D' && mapStyle !== 'GOOGLE'
    }
  }, [atmosphereEnabled, mapStyle, mode])

  // Radar visibility toggle
  useEffect(() => {
    if (radarControllerRef.current) {
      radarControllerRef.current.setVisible(radarEnabled)
    }
  }, [radarEnabled])

  // Imagery & Google Photorealistic 3D Tiles layer controller with automatic fallback
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return undefined

    let cancelled = false
    const addedLayers = []

    const addNaturalEarthFallback = async (withGrid) => {
      try {
        const naturalEarth = await Cesium.TileMapServiceImageryProvider.fromUrl(
          Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII'),
        )
        if (cancelled || viewer.isDestroyed()) return
        const earthLayer = viewer.imageryLayers.addImageryProvider(naturalEarth)
        earthLayer.brightness = withGrid ? 0.65 : 0.92
        earthLayer.contrast = withGrid ? 1.35 : 1.1
        earthLayer.saturation = withGrid ? 0.45 : 0.85
        earthLayer.gamma = 0.92
        earthLayer.dayAlpha = 1.0
        earthLayer.nightAlpha = withGrid ? 0.34 : 0.4
        addedLayers.push(earthLayer)

        if (withGrid) {
          const gridLayer = viewer.imageryLayers.addImageryProvider(
            new Cesium.GridImageryProvider({
              cells: 16,
              color: Cesium.Color.fromCssColorString('#9a7a2c').withAlpha(0.24),
              glowColor: Cesium.Color.fromCssColorString('#f59e0b').withAlpha(0.05),
              glowWidth: 2,
              backgroundColor: Cesium.Color.TRANSPARENT,
            }),
          )
          addedLayers.push(gridLayer)
        }
      } catch (err) {
        console.warn('NaturalEarth fallback imagery error:', err)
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

    const addHybridSatelliteLayers = async () => {
      // Prefer Google Maps 2D Satellite + layerRoadmap (real Google place & street names)
      if (getGoogleMapsApiKey()) {
        try {
          const googleProviders = await loadGoogleHybrid2DProviders()
          if (googleProviders && !cancelled && !viewer.isDestroyed()) {
            const satLayer = viewer.imageryLayers.addImageryProvider(googleProviders.satelliteProvider)
            satLayer.brightness = 1.0
            satLayer.contrast = 1.05
            addedLayers.push(satLayer)

            const labelsLayer = viewer.imageryLayers.addImageryProvider(googleProviders.labelsProvider)
            labelsLayer.alpha = 0.95
            addedLayers.push(labelsLayer)
            return true
          }
        } catch (err) {
          console.warn('Google 2D Hybrid tiles unavailable; falling back to ArcGIS:', err)
        }
      }

      if (cancelled || viewer.isDestroyed()) return false
      const satImagery = viewer.imageryLayers.addImageryProvider(
        new Cesium.UrlTemplateImageryProvider({
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          maximumLevel: 19,
          credit: 'Esri, Maxar, Earthstar Geographics',
        }),
      )
      satImagery.brightness = 1.0
      satImagery.contrast = 1.06
      satImagery.saturation = 1.04
      addedLayers.push(satImagery)

      // Streets, highways, and roads overlay (Google Maps Hybrid style fallback)
      const roadsLayer = viewer.imageryLayers.addImageryProvider(
        new Cesium.UrlTemplateImageryProvider({
          url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
          maximumLevel: 19,
        }),
      )
      roadsLayer.alpha = 0.72
      addedLayers.push(roadsLayer)

      // Cities, borders, mountains, and landmark labels overlay
      const labelsLayer = viewer.imageryLayers.addImageryProvider(
        new Cesium.UrlTemplateImageryProvider({
          url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
          maximumLevel: 19,
        }),
      )
      labelsLayer.alpha = 0.9
      addedLayers.push(labelsLayer)
      return false
    }

    async function applyMapMode() {
      viewer.scene.globe.show = true

      if (mapStyle === 'GOOGLE' && mode === '3D') {
        setGoogleTilesStatus({ state: 'loading', message: 'Loading Google Photorealistic 3D Tiles…' })
        const result = await loadGooglePhotorealisticTiles(viewer)
        if (cancelled || viewer.isDestroyed()) {
          if (result.tileset && !result.tileset.isDestroyed() && viewer && !viewer.isDestroyed()) {
            viewer.scene.primitives.remove(result.tileset)
          }
          return
        }
        if (result.ok && result.tileset) {
          googleTilesRef.current = result.tileset
          viewer.scene.globe.show = false
          setGoogleTilesStatus({ state: 'active', message: result.message })
          return
        }
        setGoogleTilesStatus({ state: 'fallback', message: result.message })
        try {
          const usedGoogle2D = await addHybridSatelliteLayers()
          if (usedGoogle2D && !cancelled) {
            setGoogleTilesStatus({
              state: 'active',
              message: 'Google Maps Satellite + place & street labels active.',
            })
          }
        } catch (err) {
          console.warn('Hybrid satellite fallback failed:', err)
          await addNaturalEarthFallback(false)
        }
        return
      }

      if (mapStyle === 'GOOGLE' && mode === '2D') {
        setGoogleTilesStatus({ state: 'fallback', message: 'Google 3D Tiles require 3D mode. Showing Hybrid Satellite 2D.' })
        try {
          await addHybridSatelliteLayers()
        } catch (err) {
          console.warn('Hybrid satellite 2D fallback failed:', err)
          await addNaturalEarthFallback(false)
        }
        return
      }

      setGoogleTilesStatus({ state: 'idle', message: '' })
      if (mapStyle === 'SATELLITE') {
        try {
          const usedGoogle2D = await addHybridSatelliteLayers()
          if (usedGoogle2D && !cancelled) {
            setGoogleTilesStatus({
              state: 'active',
              message: 'Google Maps Satellite + place & street labels active.',
            })
          }
        } catch (err) {
          console.warn('ArcGIS World Imagery unavailable; using NaturalEarth fallback:', err)
          await addNaturalEarthFallback(false)
        }
        return
      }

      if (mapStyle === 'GRID') {
        await addNaturalEarthFallback(true)
      } else {
        try {
          const osmLayer = viewer.imageryLayers.addImageryProvider(
            new Cesium.OpenStreetMapImageryProvider({
              url: 'https://tile.openstreetmap.org/',
            }),
          )
          osmLayer.alpha = 0.85
          osmLayer.dayAlpha = 1.0
          osmLayer.nightAlpha = 0.42
          addedLayers.push(osmLayer)
        } catch (err) {
          console.warn('OSM imagery unavailable; using fallback:', err)
          await addNaturalEarthFallback(false)
        }
      }
    }

    applyMapMode()
    return () => {
      cancelled = true
      if (!viewer.isDestroyed()) {
        if (googleTilesRef.current) {
          viewer.scene.primitives.remove(googleTilesRef.current)
          googleTilesRef.current = null
        }
        viewer.scene.globe.show = true
        for (const layer of addedLayers) {
          viewer.imageryLayers.remove(layer, true)
        }
      }
    }
  }, [mapStyle, mode])

  // 2D / 3D scene morph
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    if (mode === '2D') viewer.scene.morphTo2D(0.8)
    else viewer.scene.morphTo3D(0.8)
  }, [mode])

  // Build orbital samplers, PointPrimitives, orbit polylines, and trail particles on track/filter updates
  useEffect(() => {
    const viewer = viewerRef.current
    const points = pointCollectionRef.current
    const billboards = billboardCollectionRef.current
    const trailParticles = trailParticlesRef.current
    if (
      !viewer
      || viewer.isDestroyed()
      || !points
      || points.isDestroyed()
      || !billboards
      || billboards.isDestroyed()
      || !trailParticles
      || trailParticles.isDestroyed()
    ) return

    points.removeAll()
    billboards.removeAll()
    trailParticles.removeAll()
    for (const entity of orbitEntitiesRef.current) viewer.entities.remove(entity)
    orbitEntitiesRef.current = []
    for (const entity of modelEntitiesRef.current.values()) viewer.entities.remove(entity)
    modelEntitiesRef.current.clear()

    const activeNorad = selected?.noradId
    if (activeNorad && !visibleTracks.some((t) => t.satellite.norad_id === activeNorad)) {
      setSelected(null)
    }

    const dimmed = Boolean(selectedConjunction)
    const entries = []
    const particleDescriptors = []
    const featuredIds = new Set()

    visibleTracks.forEach((track, index) => {
      const { satellite, position, trajectory } = track
      const objType = satellite.object_type || 'satellite'
      const style = TYPE_STYLE[objType] || TYPE_STYLE.satellite
      const modelClass = classifySpacecraftModel(satellite)
      const props = makeTrackProps(track, modelClass)
      const sampler = buildTrackSampler(track)

      const initialSample = sampler.sample(simElapsedRef.current)
      let markerPrimitive = null
      let markerKind = 'point'

      if (objType === 'debris') {
        markerPrimitive = points.add({
          id: props,
          position: initialSample.position,
          color: Cesium.Color.fromCssColorString(style.color).withAlpha(dimmed ? 0.22 : 0.95),
          outlineColor: Cesium.Color.fromCssColorString('#050505').withAlpha(dimmed ? 0.25 : 0.9),
          outlineWidth: 1,
          pixelSize: style.size,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        })
      } else {
        markerKind = 'billboard'
        markerPrimitive = billboards.add({
          id: props,
          position: initialSample.position,
          image: objType === 'station' ? STATION_ICON_URI : SATELLITE_ICON_URI,
          width: objType === 'station' ? 22 : 16,
          height: objType === 'station' ? 22 : 16,
          color: Cesium.Color.WHITE.withAlpha(dimmed ? 0.25 : 0.98),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        })
      }

      entries.push({
        noradId: satellite.norad_id,
        track,
        objType,
        modelClass,
        props,
        sampler,
        pointPrimitive: markerPrimitive,
        markerKind,
      })

      const isFeatured = objType === 'station' || index < 10
      if (isFeatured) featuredIds.add(satellite.norad_id)

      const shouldDrawOrbit = trailsEnabled && (showAllOrbits || isFeatured) && !dimmed
      if (shouldDrawOrbit) {
        for (const segment of buildOrbitSegments(trajectory)) {
          orbitEntitiesRef.current.push(
            viewer.entities.add({
              polyline: {
                positions: segment,
                width: objType === 'station' ? 2.1 : 1.2,
                material: objType === 'station'
                  ? new Cesium.PolylineGlowMaterialProperty({
                    glowPower: 0.22,
                    color: Cesium.Color.fromCssColorString(style.orbit).withAlpha(0.75),
                  })
                  : Cesium.Color.fromCssColorString(style.orbit).withAlpha(
                    showAllOrbits ? 0.24 : 0.22,
                  ),
              },
            }),
          )
        }
      }

      // Moving orbital particles along featured / station trajectories (keeps GPU count lean)
      if (trailsEnabled && !dimmed && !sampler.isStatic && (objType === 'station' || index < 12)) {
        const particlesPerOrbit = objType === 'station' ? 6 : 3
        const particleColor = Cesium.Color.fromCssColorString(style.orbit)
        for (let p = 0; p < particlesPerOrbit; p += 1) {
          const offsetFrac = p / particlesPerOrbit
          const particle = trailParticles.add({
            position: initialSample.position,
            color: particleColor.withAlpha(0.75 - offsetFrac * 0.35),
            pixelSize: objType === 'station' ? 3.5 : 2.6,
          })
          particleDescriptors.push({
            sampler,
            offsetSeconds: offsetFrac * sampler.durationSeconds,
            primitive: particle,
          })
        }
      }
    })

    trackEntriesRef.current = entries
    trailParticles._orbitalDescriptors = particleDescriptors

    // Compute initial LOD set for detailed 3D GLB models (selected + conjunction + stations + nearest)
    const lodIds = new Set()
    if (selected?.noradId) lodIds.add(selected.noradId)
    if (selectedConjunction) {
      lodIds.add(selectedConjunction.satellite_a_id)
      lodIds.add(selectedConjunction.satellite_b_id)
    }
    for (const entry of entries) {
      if (lodIds.size >= MAX_LOD_MODELS) break
      if (entry.objType === 'station') lodIds.add(entry.noradId)
    }
    for (const entry of entries) {
      if (lodIds.size >= MAX_LOD_MODELS) break
      lodIds.add(entry.noradId)
    }
    lodIdsRef.current = lodIds
  }, [visibleTracks, showAllOrbits, trailsEnabled, selectedConjunction, selected?.noradId])

  // Sync detailed GLB 3D Model entities for the active LOD subset
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return

    for (const entity of modelEntitiesRef.current.values()) {
      viewer.entities.remove(entity)
    }
    modelEntitiesRef.current.clear()

    if (!modelsEnabled) return

    const camPos = viewer.camera.positionWC
    const entries = trackEntriesRef.current
    const lodSet = new Set()

    if (selected?.noradId) lodSet.add(selected.noradId)
    if (selectedConjunction) {
      lodSet.add(selectedConjunction.satellite_a_id)
      lodSet.add(selectedConjunction.satellite_b_id)
    }
    if (activeManeuver?.satellite?.norad_id) {
      lodSet.add(activeManeuver.satellite.norad_id)
    }

    // Prioritize stations + closest satellites to current camera
    const sortedByCam = [...entries].sort((a, b) => {
      if (a.objType === 'station' && b.objType !== 'station') return -1
      if (b.objType === 'station' && a.objType !== 'station') return 1
      const da = Cesium.Cartesian3.distanceSquared(camPos, a.pointPrimitive.position)
      const db = Cesium.Cartesian3.distanceSquared(camPos, b.pointPrimitive.position)
      return da - db
    })

    for (const entry of sortedByCam) {
      if (lodSet.size >= MAX_LOD_MODELS) break
      lodSet.add(entry.noradId)
    }
    lodIdsRef.current = lodSet

    for (const entry of entries) {
      if (!lodSet.has(entry.noradId)) continue
      const spec = MODEL_SPECS[entry.modelClass] || MODEL_SPECS.commsat
      const sample = entry.sampler.sample(simElapsedRef.current)
      const orientation = computeVelocityOrientation(sample.position, sample.velocityDir)
      const isSelected = selected?.noradId === entry.noradId

      const modelEntity = viewer.entities.add({
        name: entry.track.satellite.name,
        position: sample.position,
        orientation,
        model: {
          uri: spec.uri,
          scale: isSelected ? spec.scale * 1.25 : spec.scale,
          minimumPixelSize: isSelected ? spec.minimumPixelSize + 10 : spec.minimumPixelSize,
          maximumScale: spec.maximumScale,
          silhouetteColor: isSelected
            ? Cesium.Color.fromCssColorString('#facc15')
            : Cesium.Color.TRANSPARENT,
          silhouetteSize: isSelected ? 1.5 : 0.0,
        },
        properties: entry.props,
      })
      modelEntitiesRef.current.set(entry.noradId, modelEntity)
    }
  }, [modelsEnabled, visibleTracks, selected?.noradId, selectedConjunction, activeManeuver, playbackRevision])

  // Unified high-FPS render loop: orbital animation, trail particles, cloud drift, globe spin, camera follow
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return undefined

    let lastTick = performance.now()
    let cloudAngle = 0
    let lastClockUiMs = 0

    const onPostRender = () => {
      if (viewer.isDestroyed()) return
      const now = performance.now()
      const rawDt = (now - lastTick) / 1000
      const dt = Number.isFinite(rawDt) ? Math.max(0, Math.min(rawDt, 0.1)) : 0
      lastTick = now

      const state = playbackStateRef.current
      const camHeight = viewer.camera.positionCartographic?.height ?? Number.POSITIVE_INFINITY
      const showOrbitalLayer = state.cameraFollow || camHeight >= ORBITAL_VISIBILITY_ALT_M

      // Show satellites, debris, stations, orbits, rings & radar only in orbital/global view
      if (orbitalVisibleRef.current !== showOrbitalLayer) {
        orbitalVisibleRef.current = showOrbitalLayer
        if (pointCollectionRef.current && !pointCollectionRef.current.isDestroyed()) {
          pointCollectionRef.current.show = showOrbitalLayer
        }
        if (billboardCollectionRef.current && !billboardCollectionRef.current.isDestroyed()) {
          billboardCollectionRef.current.show = showOrbitalLayer
        }
        if (trailParticlesRef.current && !trailParticlesRef.current.isDestroyed()) {
          trailParticlesRef.current.show = showOrbitalLayer && state.trailsEnabled
        }
        for (const entity of orbitEntitiesRef.current) {
          entity.show = showOrbitalLayer
        }
        for (const entity of refRingsRef.current) {
          entity.show = showOrbitalLayer
        }
        for (const entity of highlightEntitiesRef.current) {
          entity.show = showOrbitalLayer || Boolean(selectedConjunction)
        }
        if (radarControllerRef.current) {
          radarControllerRef.current.setVisible(showOrbitalLayer && state.radarEnabled)
        }
      }

      // 1. Subtle animated cloud layer drift (3D mode & orbital altitude only)
      if (cloudPrimitiveRef.current) {
        const showClouds = (
          state.atmosphereEnabled
          && viewer.scene.mode === Cesium.SceneMode.SCENE3D
          && state.mapStyle !== 'GOOGLE'
          && camHeight >= CLOUD_HIDE_ALT_M
        )
        cloudPrimitiveRef.current.show = showClouds
        if (showClouds) {
          cloudAngle += 0.008 * dt
          cloudPrimitiveRef.current.modelMatrix = Cesium.Matrix4.fromRotationTranslation(
            Cesium.Matrix3.fromRotationZ(cloudAngle),
          )
        }
      }

      // 2. Gentle Earth/camera auto-rotation (only with finite camera state & identity transform)
      if (
        state.autoRotate
        && dt > 0
        && viewer.scene.mode === Cesium.SceneMode.SCENE3D
        && !state.cameraFollow
        && !activeTargetIdRef.current
        && !selectedConjunction
        && Cesium.Matrix4.equals(viewer.camera.transform, Cesium.Matrix4.IDENTITY)
        && Number.isFinite(viewer.camera.position.x)
        && Number.isFinite(viewer.camera.direction.x)
      ) {
        viewer.scene.camera.rotate(Cesium.Cartesian3.UNIT_Z, 0.022 * dt)
      }

      // 3. Advance orbital playback time & update PointPrimitives, GLB models, and trail particles
      if (state.playing) {
        simElapsedRef.current += dt * state.speed
      }

      const elapsed = simElapsedRef.current
      const entries = trackEntriesRef.current
      const modelMap = modelEntitiesRef.current

      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i]
        const sample = entry.sampler.sample(elapsed)
        entry.pointPrimitive.position = sample.position

        const modelEntity = modelMap.get(entry.noradId)
        if (modelEntity) {
          // Hide duplicate icon/dot when detailed 3D GLB model is displayed
          entry.pointPrimitive.show = false
          modelEntity.show = showOrbitalLayer || (state.cameraFollow && entry.noradId === activeTargetIdRef.current)
          modelEntity.position = sample.position
          const spinRate = MODEL_SPECS[entry.modelClass]?.spinRate || 0
          const rollAngle = spinRate ? (now / 1000) * spinRate : 0
          modelEntity.orientation = computeVelocityOrientation(
            sample.position,
            sample.velocityDir,
            Cesium.Quaternion.IDENTITY,
            rollAngle,
          )
        } else {
          entry.pointPrimitive.show = showOrbitalLayer
        }
      }

      // Update moving orbital trail particles
      const trailCollection = trailParticlesRef.current
      if (trailCollection && trailCollection._orbitalDescriptors) {
        const descriptors = trailCollection._orbitalDescriptors
        for (let i = 0; i < descriptors.length; i += 1) {
          const item = descriptors[i]
          const s = item.sampler.sample(elapsed + item.offsetSeconds)
          item.primitive.position = s.position
        }
      }

      // 4. Camera follow mode for selected target (never call lookAtTransform while morphing)
      if (viewer.scene.mode !== Cesium.SceneMode.MORPHING) {
        if (state.cameraFollow && activeTargetIdRef.current && viewer.scene.mode === Cesium.SceneMode.SCENE3D) {
          const targetEntry = entries.find((e) => e.noradId === activeTargetIdRef.current)
          const targetPos = targetEntry?.pointPrimitive?.position
          if (
            targetPos
            && Number.isFinite(targetPos.x)
            && Number.isFinite(targetPos.y)
            && Number.isFinite(targetPos.z)
            && Cesium.Cartesian3.magnitudeSquared(targetPos) > 1.0
          ) {
            const dist = Cesium.Cartesian3.distance(viewer.camera.positionWC, targetPos)
            const camRange = Number.isFinite(dist) ? Math.min(Math.max(dist, 600_000), 4_500_000) : 2_000_000
            const radialDir = Cesium.Cartesian3.normalize(targetPos, new Cesium.Cartesian3())
            const camOffset = Cesium.Cartesian3.multiplyByScalar(radialDir, camRange, new Cesium.Cartesian3())
            if (
              Number.isFinite(camOffset.x)
              && Number.isFinite(camOffset.y)
              && Number.isFinite(camOffset.z)
              && Cesium.Cartesian3.magnitudeSquared(camOffset) > 1.0
            ) {
              viewer.camera.lookAt(targetPos, camOffset)
            }
          }
        } else if (!Cesium.Matrix4.equals(viewer.camera.transform, Cesium.Matrix4.IDENTITY)) {
          viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
        }
      }

      // 5. Update simulated time indicator directly in DOM (zero React re-renders)
      if (simTimeDisplayRef.current && now - lastClockUiMs > 200) {
        lastClockUiMs = now
        const mins = Math.floor(elapsed / 60)
        const secs = Math.floor(elapsed % 60)
        simTimeDisplayRef.current.textContent = `T+${String(mins).padStart(2, '0')}m${String(secs).padStart(2, '0')}s`
      }
    }

    const remove = viewer.scene.postRender.addEventListener(onPostRender)
    return () => {
      remove()
      if (
        !viewer.isDestroyed()
        && viewer.scene.mode !== Cesium.SceneMode.MORPHING
        && !Cesium.Matrix4.equals(viewer.camera.transform, Cesium.Matrix4.IDENTITY)
      ) {
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
      }
    }
  }, [selectedConjunction])

  // Highlight hovered/selected target in aerospace gold + Conjunction TCA warning visualization
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return

    for (const entity of highlightEntitiesRef.current) viewer.entities.remove(entity)
    highlightEntitiesRef.current = []

    const activeTarget = selected || hovered
    if (activeTarget?.noradId) {
      const entry = trackEntriesRef.current.find((e) => e.noradId === activeTarget.noradId)
      const track = tracksByIdRef.current.get(activeTarget.noradId)
      if (track) {
        const pulseStart = performance.now()
        const ring = viewer.entities.add({
          position: new Cesium.CallbackProperty(
            () => entry?.pointPrimitive?.position || Cesium.Cartesian3.fromDegrees(
              track.position.longitude_deg,
              track.position.latitude_deg,
              track.position.altitude_km * 1000,
            ),
            false,
          ),
          point: {
            color: Cesium.Color.fromCssColorString('#facc15').withAlpha(0.28),
            outlineColor: Cesium.Color.fromCssColorString('#fef08a'),
            outlineWidth: 2,
            pixelSize: new Cesium.CallbackProperty(() => {
              const t = (performance.now() - pulseStart) / 1000
              return 16 + 4 * Math.sin(t * 4)
            }, false),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        })
        highlightEntitiesRef.current.push(ring)

        // Selected satellite orbit highlighted in aerospace gold
        for (const segment of buildOrbitSegments(track.trajectory)) {
          highlightEntitiesRef.current.push(
            viewer.entities.add({
              polyline: {
                positions: segment,
                width: 2.6,
                material: new Cesium.PolylineGlowMaterialProperty({
                  glowPower: 0.25,
                  color: Cesium.Color.fromCssColorString('#facc15').withAlpha(0.95),
                }),
              },
            }),
          )
        }
      }
    }

    if (selectedConjunction) {
      const trackA = tracksByIdRef.current.get(selectedConjunction.satellite_a_id)
      const trackB = tracksByIdRef.current.get(selectedConjunction.satellite_b_id)
      const hasTcaPositions = (
        selectedConjunction.satellite_a_latitude_deg != null
        && selectedConjunction.satellite_b_latitude_deg != null
      )

      const posA = hasTcaPositions
        ? Cesium.Cartesian3.fromDegrees(
          selectedConjunction.satellite_a_longitude_deg,
          selectedConjunction.satellite_a_latitude_deg,
          selectedConjunction.satellite_a_altitude_km * 1000,
        )
        : trackA
          ? Cesium.Cartesian3.fromDegrees(
            trackA.position.longitude_deg,
            trackA.position.latitude_deg,
            trackA.position.altitude_km * 1000,
          )
          : null

      const posB = hasTcaPositions
        ? Cesium.Cartesian3.fromDegrees(
          selectedConjunction.satellite_b_longitude_deg,
          selectedConjunction.satellite_b_latitude_deg,
          selectedConjunction.satellite_b_altitude_km * 1000,
        )
        : trackB
          ? Cesium.Cartesian3.fromDegrees(
            trackB.position.longitude_deg,
            trackB.position.latitude_deg,
            trackB.position.altitude_km * 1000,
          )
          : null

      const tcaMidpoint = selectedConjunction.closest_latitude_deg != null
        ? Cesium.Cartesian3.fromDegrees(
          selectedConjunction.closest_longitude_deg,
          selectedConjunction.closest_latitude_deg,
          selectedConjunction.closest_altitude_km * 1000,
        )
        : posA && posB
          ? Cesium.Cartesian3.midpoint(posA, posB, new Cesium.Cartesian3())
          : null

      const isCritical = selectedConjunction.severity === 'critical'
      const threatColor = isCritical ? '#ef4444' : '#f97316'

      if (trackA) {
        for (const segment of buildOrbitSegments(trackA.trajectory)) {
          highlightEntitiesRef.current.push(
            viewer.entities.add({
              polyline: {
                positions: segment,
                width: 2.5,
                material: Cesium.Color.fromCssColorString('#facc15').withAlpha(0.92),
              },
            }),
          )
        }
      }
      if (trackB) {
        for (const segment of buildOrbitSegments(trackB.trajectory)) {
          highlightEntitiesRef.current.push(
            viewer.entities.add({
              polyline: {
                positions: segment,
                width: 2.5,
                material: Cesium.Color.fromCssColorString(threatColor).withAlpha(0.92),
              },
            }),
          )
        }
      }

      if (posA && posB) {
        highlightEntitiesRef.current.push(
          viewer.entities.add({
            polyline: {
              positions: [posA, posB],
              width: 3,
              material: new Cesium.PolylineDashMaterialProperty({
                color: Cesium.Color.fromCssColorString('#ef4444'),
                dashLength: 10,
              }),
            },
          }),
          viewer.entities.add({
            position: posA,
            point: {
              color: Cesium.Color.fromCssColorString('#facc15'),
              outlineColor: Cesium.Color.WHITE,
              outlineWidth: 2,
              pixelSize: 11,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          }),
          viewer.entities.add({
            position: posB,
            point: {
              color: Cesium.Color.fromCssColorString(threatColor),
              outlineColor: Cesium.Color.WHITE,
              outlineWidth: 2,
              pixelSize: 11,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          }),
        )
      }

      // Red pulsing warning animation at the sampled closest-approach location
      if (tcaMidpoint) {
        const alertStart = performance.now()
        highlightEntitiesRef.current.push(
          viewer.entities.add({
            position: tcaMidpoint,
            point: {
              color: new Cesium.CallbackProperty(() => {
                const t = (performance.now() - alertStart) / 1000
                const alpha = 0.4 + 0.55 * (0.5 + 0.5 * Math.sin(t * 5.0))
                return Cesium.Color.fromCssColorString('#ef4444').withAlpha(alpha)
              }, false),
              outlineColor: Cesium.Color.fromCssColorString('#fecaca'),
              outlineWidth: 2,
              pixelSize: new Cesium.CallbackProperty(() => {
                const t = (performance.now() - alertStart) / 1000
                return 14 + 9 * (0.5 + 0.5 * Math.sin(t * 5.0))
              }, false),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          }),
        )

        const cartographic = Cesium.Cartographic.fromCartesian(tcaMidpoint)
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromRadians(
            cartographic.longitude,
            cartographic.latitude,
            Math.max(cartographic.height + 3_200_000, 4_000_000),
          ),
          duration: 1.0,
        })
      }
    }
  }, [hovered, selected, selectedConjunction])

  // Render & animate hypothetical maneuver trajectories (nominal vs maneuvered)
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return

    for (const entity of maneuverEntitiesRef.current) viewer.entities.remove(entity)
    maneuverEntitiesRef.current = []

    if (!activeManeuver) return

    const nomPts = buildTrajectoryPathPositions(activeManeuver.nominal_trajectory)
    const manPts = buildTrajectoryPathPositions(activeManeuver.maneuvered_trajectory)

    if (nomPts.length >= 2) {
      maneuverEntitiesRef.current.push(
        viewer.entities.add({
          polyline: {
            positions: nomPts,
            width: 2.2,
            material: new Cesium.PolylineDashMaterialProperty({
              color: Cesium.Color.fromCssColorString('#34d399').withAlpha(0.85),
              dashLength: 10,
            }),
          },
        }),
      )
    }

    if (manPts.length >= 2) {
      maneuverEntitiesRef.current.push(
        viewer.entities.add({
          polyline: {
            positions: manPts,
            width: 3.0,
            material: new Cesium.PolylineGlowMaterialProperty({
              glowPower: 0.28,
              color: Cesium.Color.fromCssColorString('#facc15').withAlpha(0.95),
            }),
          },
        }),
      )
    }

    // Animated nominal & maneuvered spacecraft markers along the backend trajectories
    const startMs = performance.now()
    const samplePathPos = (pts, frac) => {
      if (pts.length === 0) return Cesium.Cartesian3.ZERO
      if (pts.length === 1) return pts[0]
      const scaled = frac * (pts.length - 1)
      const i0 = Math.min(Math.floor(scaled), pts.length - 2)
      const t = scaled - i0
      return Cesium.Cartesian3.lerp(pts[i0], pts[i0 + 1], t, new Cesium.Cartesian3())
    }

    if (nomPts.length >= 2) {
      maneuverEntitiesRef.current.push(
        viewer.entities.add({
          position: new Cesium.CallbackProperty(() => {
            const frac = ((performance.now() - startMs) / 8000) % 1
            return samplePathPos(nomPts, frac)
          }, false),
          point: {
            color: Cesium.Color.fromCssColorString('#34d399'),
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 1.5,
            pixelSize: 9,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        }),
      )
    }

    if (manPts.length >= 2) {
      maneuverEntitiesRef.current.push(
        viewer.entities.add({
          position: new Cesium.CallbackProperty(() => {
            const frac = ((performance.now() - startMs) / 8000) % 1
            return samplePathPos(manPts, frac)
          }, false),
          point: {
            color: Cesium.Color.fromCssColorString('#facc15'),
            outlineColor: Cesium.Color.fromCssColorString('#fef08a'),
            outlineWidth: 2,
            pixelSize: 11,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        }),
      )

      const firstPt = activeManeuver.maneuvered_trajectory[0]
      if (firstPt) {
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromDegrees(
            firstPt.longitude_deg,
            firstPt.latitude_deg,
            Math.max((firstPt.altitude_km + 5200) * 1000, 6_000_000),
          ),
          duration: 1.0,
        })
      }
    }
  }, [activeManeuver])

  // Smooth camera transition to focused NORAD target
  useEffect(() => {
    if (!focusNoradId) return
    const viewer = viewerRef.current
    const track = tracksByIdRef.current.get(focusNoradId)
    if (!viewer || viewer.isDestroyed() || !track) return

    const modelClass = classifySpacecraftModel(track.satellite)
    setSelected(makeTrackProps(track, modelClass))
    setPlaybackRevision((r) => r + 1)
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(
        track.position.longitude_deg,
        track.position.latitude_deg,
        Math.max((track.position.altitude_km + 4200) * 1000, 4_800_000),
      ),
      duration: 1.0,
    })
  }, [focusNoradId])

  const focusEarth = () => {
    setCameraFollow(false)
    const viewer = viewerRef.current
    if (viewer && !viewer.isDestroyed()) {
      if (
        viewer.scene.mode !== Cesium.SceneMode.MORPHING
        && !Cesium.Matrix4.equals(viewer.camera.transform, Cesium.Matrix4.IDENTITY)
      ) {
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
      }
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(15, 20, 21_500_000),
        duration: 0.9,
      })
    }
  }

  const resetPlayback = () => {
    simElapsedRef.current = 0
    if (simTimeDisplayRef.current) {
      simTimeDisplayRef.current.textContent = 'T+00m00s'
    }
    setPlaybackRevision((r) => r + 1)
  }

  const cycleSpeed = () => {
    const idx = SPEED_OPTIONS.indexOf(playbackSpeed)
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length]
    setPlaybackSpeed(next)
  }

  const focusSelectedObject = () => {
    if (!selected?.noradId) return
    const viewer = viewerRef.current
    const entry = trackEntriesRef.current.find((e) => e.noradId === selected.noradId)
    if (!viewer || viewer.isDestroyed() || !entry) return
    const pos = entry.pointPrimitive.position
    const carto = Cesium.Cartographic.fromCartesian(pos)
    if (
      viewer.scene.mode !== Cesium.SceneMode.MORPHING
      && !Cesium.Matrix4.equals(viewer.camera.transform, Cesium.Matrix4.IDENTITY)
    ) {
      viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
    }
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromRadians(
        carto.longitude,
        carto.latitude,
        Math.max(carto.height + 1_200_000, 1_500_000),
      ),
      duration: 1.0,
    })
  }

  const cycleMapStyle = () => {
    setMapStyle((prev) => {
      if (prev === 'GOOGLE') return 'SATELLITE'
      if (prev === 'SATELLITE') return 'GRID'
      if (prev === 'GRID') return 'OSM'
      return 'GOOGLE'
    })
  }

  const mapStyleLabel = mapStyle === 'GOOGLE' ? '3D EARTH' : mapStyle === 'SATELLITE' ? 'SAT MAP' : mapStyle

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

      <div className="cesium-controls" role="toolbar" aria-label="3D visualization controls">
        <button
          type="button"
          className={modelsEnabled ? 'selected' : ''}
          onClick={() => setModelsEnabled((v) => !v)}
          title="Toggle 3D GLB spacecraft models (LOD)"
        >
          <Box size={12} /> MODELS
        </button>
        <button
          type="button"
          className={trailsEnabled ? 'selected' : ''}
          onClick={() => setTrailsEnabled((v) => !v)}
          title="Toggle orbital trails and moving trajectory particles"
        >
          <Sparkles size={12} /> TRAILS
        </button>
        <button
          type="button"
          className={showAllOrbits ? 'selected' : ''}
          onClick={() => setShowAllOrbits((v) => !v)}
          title="Show all orbital rings"
        >
          <Orbit size={12} /> ORBITS
        </button>
        <button
          type="button"
          className={radarEnabled ? 'selected' : ''}
          onClick={() => setRadarEnabled((v) => !v)}
          title="Toggle visual surveillance radar sweep overlay"
        >
          <Radar size={12} /> RADAR
        </button>
        <button
          type="button"
          className={atmosphereEnabled ? 'selected' : ''}
          onClick={() => setAtmosphereEnabled((v) => !v)}
          title="Toggle atmospheric glow and cloud layer"
        >
          <CloudSun size={12} /> ATMO
        </button>
        <button
          type="button"
          className={autoRotate ? 'selected' : ''}
          onClick={() => setAutoRotate((v) => !v)}
          title="Toggle Earth rotation"
        >
          <Globe size={12} /> SPIN
        </button>
        <button
          type="button"
          className={cameraFollow ? 'selected' : ''}
          onClick={() => {
            if (!selected && !cameraFollow) return
            setCameraFollow((v) => !v)
          }}
          disabled={!selected && !cameraFollow}
          title={selected ? 'Toggle camera lock on selected target' : 'Select a satellite to enable camera follow'}
        >
          <Eye size={12} /> {cameraFollow ? 'LOCK' : 'FREE'}
        </button>
        <button type="button" className={mode === '3D' ? 'selected' : ''} onClick={() => setMode('3D')}>3D</button>
        <button type="button" className={mode === '2D' ? 'selected' : ''} onClick={() => setMode('2D')}>2D</button>
        <button
          type="button"
          className={mapStyle === 'GOOGLE' || mapStyle === 'SATELLITE' || mapStyle === 'GRID' ? 'selected' : ''}
          onClick={cycleMapStyle}
          title="Cycle basemap: Google 3D Earth / Real Satellite Map / Radar Grid / OSM"
        >
          {mapStyleLabel}
        </button>
        <button type="button" onClick={focusEarth} aria-label="Reset globe view" title="Reset camera to full Earth">
          <Home size={14} />
        </button>
      </div>

      <div className="playback-bar" role="group" aria-label="Orbital playback controls">
        <button
          type="button"
          className={orbitPlaying ? 'selected' : ''}
          onClick={() => setOrbitPlaying((p) => !p)}
          title={orbitPlaying ? 'Pause orbital propagation playback' : 'Play orbital propagation playback'}
        >
          {orbitPlaying ? <Pause size={11} /> : <Play size={11} />}
          <span>{orbitPlaying ? 'PAUSE' : 'PLAY'}</span>
        </button>
        <button type="button" onClick={resetPlayback} title="Reset playback to catalog epoch T0">
          <RotateCcw size={11} />
        </button>
        <button type="button" onClick={cycleSpeed} title="Cycle orbital animation speed">
          <Gauge size={11} />
          <span>{playbackSpeed}x</span>
        </button>
        <span className="playback-clock" ref={simTimeDisplayRef}>T+00m00s</span>
      </div>

      {activeDetails && (
        <div className={`satellite-popover ${activeDetails.objectType || 'satellite'}`}>
          {selected && (
            <button
              type="button"
              className="popover-close"
              onClick={() => {
                setSelected(null)
                setCameraFollow(false)
              }}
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
            <span>CLASS: <b>{activeDetails.modelLabel || 'SPACECRAFT'}</b></span>
            <span>ALT: <b>{Number(activeDetails.altitudeKm).toFixed(1)} km</b></span>
            <span>VEL: <b>{Number(activeDetails.velocityKmS).toFixed(2)} km/s</b></span>
            {activeDetails.inclinationDeg != null && (
              <span>INCL: <b>{activeDetails.inclinationDeg.toFixed(2)}°</b></span>
            )}
            {activeDetails.periodMin != null && (
              <span>PERIOD: <b>{activeDetails.periodMin.toFixed(1)} min</b></span>
            )}
            {activeDetails.eccentricity != null && (
              <span>ECC: <b>{activeDetails.eccentricity.toFixed(5)}</b></span>
            )}
            {activeDetails.epochLabel && (
              <span>EPOCH: <b>{activeDetails.epochLabel}</b></span>
            )}
          </div>
          <span className="popover-coords">
            LAT {Number(activeDetails.latitude).toFixed(2)}° · LON {Number(activeDetails.longitude).toFixed(2)}° · SRC {(activeDetails.source || 'celestrak').toUpperCase()}
          </span>
          {selected && (
            <div className="popover-actions">
              <button type="button" className="popover-action" onClick={focusSelectedObject}>
                <Eye size={11} /> FOCUS CAMERA
              </button>
              {onSelectForManeuver && (
                <button
                  type="button"
                  className="popover-action"
                  onClick={() => onSelectForManeuver(activeDetails.noradId)}
                >
                  <Crosshair size={11} /> MANEUVER
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {selectedConjunction && (
        <div className="intercept-hud">
          <div className="intercept-hud-head">
            <span><i /> CLOSE APPROACH ALERT</span>
            <button type="button" onClick={onClearConjunction} aria-label="Exit encounter view">×</button>
          </div>
          <div className="intercept-hud-body">
            <div><span>ASSET</span><strong>{selectedConjunction.satellite_a_name}</strong></div>
            <div><span>OBJECT B</span><strong className="threat-name">{selectedConjunction.satellite_b_name}</strong></div>
            {selectedConjunction.minimum_separation_km != null && (
              <div><span>MISS DIST</span><strong className="miss-dist">{selectedConjunction.minimum_separation_km.toFixed(3)} km</strong></div>
            )}
            {selectedConjunction.relative_velocity_km_s != null && (
              <div><span>REL VEL</span><strong>{selectedConjunction.relative_velocity_km_s.toFixed(2)} km/s</strong></div>
            )}
            {selectedConjunction.timestamp && (
              <div><span>EST TCA</span><strong>{new Date(selectedConjunction.timestamp).toLocaleTimeString('en-GB', { timeZone: 'UTC', hour12: false })} UTC</strong></div>
            )}
            {selectedConjunction.closest_latitude_deg != null && (
              <div>
                <span>TCA POS</span>
                <strong>
                  {selectedConjunction.closest_latitude_deg.toFixed(1)}°, {selectedConjunction.closest_longitude_deg.toFixed(1)}° ({selectedConjunction.closest_altitude_km.toFixed(0)} km)
                </strong>
              </div>
            )}
          </div>
          <p className="intercept-disclaimer">Sampled distance screening only · Not a collision probability</p>
        </div>
      )}

      {activeManeuver && !selectedConjunction && (
        <div className="maneuver-hud">
          <div className="maneuver-hud-head">
            <span><Orbit size={11} /> MANEUVER 3D OVERLAY</span>
            <button type="button" onClick={onClearManeuver} aria-label="Clear maneuver overlay">×</button>
          </div>
          <div className="intercept-hud-body">
            <div><span>TARGET</span><strong>{activeManeuver.satellite.name}</strong></div>
            <div><span>TOTAL ΔV</span><strong className="miss-dist">{activeManeuver.delta_v_magnitude_m_s.toFixed(2)} m/s</strong></div>
            <div><span>FINAL SEP</span><strong>{activeManeuver.final_separation_km.toFixed(3)} km</strong></div>
          </div>
        </div>
      )}

      <div className={`globe-status ${error || viewerError ? 'has-error' : ''}`}>
        <span className={error || viewerError ? 'status-light error' : loading ? 'status-light loading' : 'status-light'} />
        <span>
          {viewerError || error || (
            loading
              ? 'FETCHING SATELLITES & DEBRIS CATALOG…'
              : `${visibleTracks.length} TRACKED (${counts.satellite} SAT · ${counts.debris} DEBRIS · ${counts.station} STN) · ${source === 'uploaded' ? 'UPLOADED TLE' : (feedProvider || 'LIVE TLE').toUpperCase()} · SGP4${googleTilesStatus.message ? ` · ${googleTilesStatus.message}` : ''}`
          )}
        </span>
        {updatedAt && !loading && !error && <time>{updatedAt.toLocaleTimeString('en-GB', { hour12: false })} UTC</time>}
        {(error || tracks.length === 0) && <button type="button" onClick={onRefresh}>RETRY</button>}
      </div>
    </div>
  )
}

export default CesiumGlobe
