import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Camera,
  Compass,
  Gauge,
  Globe2,
  Image,
  Maximize2,
  Minimize2,
  Orbit,
  Pause,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Telescope,
  X,
} from 'lucide-react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { createGlowSprite, createPlanetMaterial, createRingMesh } from './universe/planetTextures.js'
import './UniverseExplorer.css'

const SPEED_STEPS = [1, 5, 20, 60]

const DEEP_SPACE_COLORS = {
  star: '#fde68a',
  cluster: '#93c5fd',
  nebula: '#f472b6',
  galaxy: '#c084fc',
  black_hole: '#f97316',
}

function makeStarfield(count = 2400, radius = 320) {
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i += 1) {
    const r = radius * (0.65 + Math.random() * 0.35)
    const theta = Math.random() * Math.PI * 2
    const phi = Math.acos(2 * Math.random() - 1)
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta)
    positions[i * 3 + 1] = r * Math.cos(phi)
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta)
    const tint = 0.78 + Math.random() * 0.22
    colors[i * 3] = tint
    colors[i * 3 + 1] = tint * (0.94 + Math.random() * 0.06)
    colors[i * 3 + 2] = 1.0
  }
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const mat = new THREE.PointsMaterial({
    size: 0.75,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
  })
  return new THREE.Points(geom, mat)
}

function makeAsteroidBelt(count = 900, innerR = 22.0, outerR = 26.2) {
  const positions = new Float32Array(count * 3)
  for (let i = 0; i < count; i += 1) {
    const r = innerR + Math.random() * (outerR - innerR)
    const angle = Math.random() * Math.PI * 2
    const y = (Math.random() - 0.5) * 1.4
    positions[i * 3] = Math.cos(angle) * r
    positions[i * 3 + 1] = y
    positions[i * 3 + 2] = Math.sin(angle) * r
  }
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  const mat = new THREE.PointsMaterial({
    color: 0xa8a29e,
    size: 0.28,
    transparent: true,
    opacity: 0.75,
  })
  return new THREE.Points(geom, mat)
}

function makeMilkyWaySpiral(count = 5500, maxR = 46) {
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const arms = 4
  const coreColor = new THREE.Color('#fde68a')
  const armColor = new THREE.Color('#60a5fa')
  const outerColor = new THREE.Color('#a78bfa')

  for (let i = 0; i < count; i += 1) {
    const frac = Math.random() ** 1.35
    const r = frac * maxR
    const arm = i % arms
    const spin = r * 0.22
    const angle = (arm / arms) * Math.PI * 2 + spin + (Math.random() - 0.5) * (0.45 + frac * 0.7)
    const spreadY = (1 - frac * 0.75) * 2.2
    positions[i * 3] = Math.cos(angle) * r
    positions[i * 3 + 1] = (Math.random() - 0.5) * spreadY
    positions[i * 3 + 2] = Math.sin(angle) * r

    const c = frac < 0.25
      ? coreColor.clone().lerp(armColor, frac / 0.25)
      : armColor.clone().lerp(outerColor, (frac - 0.25) / 0.75)
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const mat = new THREE.PointsMaterial({
    size: 0.34,
    vertexColors: true,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  return new THREE.Points(geom, mat)
}

function makeOrbitRing(radius, color = '#334155', opacity = 0.55) {
  const pts = []
  const segs = 128
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius))
  }
  const geom = new THREE.BufferGeometry().setFromPoints(pts)
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity })
  return new THREE.Line(geom, mat)
}

function makeCometGroup() {
  const group = new THREE.Group()
  // Icy irregular nucleus
  const nucGeom = new THREE.DodecahedronGeometry(0.42, 1)
  const nucMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.85, metalness: 0.1 })
  const nucleus = new THREE.Mesh(nucGeom, nucMat)
  group.add(nucleus)

  // Glowing coma
  const coma = createGlowSprite('#7dd3fc', 2.9, 0.85)
  group.add(coma)

  // Ion tail (blue, straight away from Sun along +X local)
  const ionGeom = new THREE.ConeGeometry(0.42, 8.5, 16, 1, true)
  ionGeom.rotateZ(-Math.PI / 2)
  ionGeom.translate(4.4, 0, 0)
  const ionMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  const ionTail = new THREE.Mesh(ionGeom, ionMat)
  group.add(ionTail)

  // Dust tail (warm gold/white, broader & slightly curved/angled)
  const dustGeom = new THREE.ConeGeometry(0.75, 6.2, 16, 1, true)
  dustGeom.rotateZ(-Math.PI / 2)
  dustGeom.rotateY(0.18)
  dustGeom.translate(3.2, 0.08, -0.35)
  const dustMat = new THREE.MeshBasicMaterial({
    color: 0xfde68a,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  const dustTail = new THREE.Mesh(dustGeom, dustMat)
  group.add(dustTail)

  group.userData = { nucleus, ionTail, dustTail }
  return group
}

function disposeObjectTree(obj) {
  obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose()
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material]
      for (const mat of mats) {
        if (mat.map) mat.map.dispose()
        mat.dispose()
      }
    }
  })
}

function UniverseExplorer({ apiBaseUrl, onReturnToMissionControl }) {
  const rootRef = useRef(null)
  const canvasHostRef = useRef(null)

  const sceneRef = useRef(null)
  const cameraRef = useRef(null)
  const controlsRef = useRef(null)
  const modeGroupsRef = useRef({})
  const planetMeshesRef = useRef(new Map())
  const deepSpaceMeshesRef = useRef(new Map())
  const focusTargetRef = useRef(null)
  const lerpGoalRef = useRef(null)
  const animStateRef = useRef({ playing: true, speed: 5, viewMode: 'solar' })
  const simDaysRef = useRef(0)

  const [viewMode, setViewMode] = useState('solar') // 'solar' | 'small_bodies' | 'deep_space'
  const [ephemeris, setEphemeris] = useState(null)
  const [ephemLoading, setEphemLoading] = useState(true)
  const [ephemError, setEphemError] = useState('')

  const [smallBodyList, setSmallBodyList] = useState([])
  const [smallBodyQuery, setSmallBodyQuery] = useState('')
  const [smallBodyDetail, setSmallBodyDetail] = useState(null)
  const [smallBodyLoading, setSmallBodyLoading] = useState(false)
  const [smallBodyError, setSmallBodyError] = useState('')

  const [deepSpaceData, setDeepSpaceData] = useState({ items: [], note: '' })
  const [deepCategory, setDeepCategory] = useState('all')
  const [searchText, setSearchText] = useState('')

  const [selectedBody, setSelectedBody] = useState(null)
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(5)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [sceneReady, setSceneReady] = useState(0)

  const [apodOpen, setApodOpen] = useState(false)
  const [apodData, setApodData] = useState(null)
  const [apodLoading, setApodLoading] = useState(false)
  const [nasaImages, setNasaImages] = useState([])
  const [nasaImagesLoading, setNasaImagesLoading] = useState(false)

  useEffect(() => {
    animStateRef.current = { playing, speed, viewMode }
  }, [playing, speed, viewMode])

  // Load Solar System Ephemeris, Small Bodies starter list, and Deep Space Catalog
  useEffect(() => {
    const controller = new AbortController()
    const loadAll = async () => {
      setEphemLoading(true)
      setEphemError('')
      try {
        const [eRes, sRes, dRes] = await Promise.all([
          fetch(`${apiBaseUrl}/api/universe/ephemeris`, { signal: controller.signal }),
          fetch(`${apiBaseUrl}/api/universe/small-bodies`, { signal: controller.signal }),
          fetch(`${apiBaseUrl}/api/universe/deep-space`, { signal: controller.signal }),
        ])
        if (eRes.ok) {
          const eJson = await eRes.json()
          setEphemeris(eJson)
          const earth = eJson.bodies.find((b) => b.id === 'earth')
          if (earth) setSelectedBody(earth)
        } else {
          setEphemError(`Ephemeris API error (${eRes.status})`)
        }
        if (sRes.ok) {
          const sJson = await sRes.json()
          setSmallBodyList(sJson.items || [])
        }
        if (dRes.ok) {
          const dJson = await dRes.json()
          setDeepSpaceData(dJson)
        }
      } catch (err) {
        if (err.name !== 'AbortError') {
          setEphemError(err.message || 'Unable to load astronomical data.')
        }
      } finally {
        if (!controller.signal.aborted) setEphemLoading(false)
      }
    }
    loadAll()
    return () => controller.abort()
  }, [apiBaseUrl])

  // Initialize Three.js renderer, lighting, Solar System, Comet showcase, and Deep Space scenes
  useEffect(() => {
    const host = canvasHostRef.current
    if (!host) return undefined

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(host.clientWidth || 800, host.clientHeight || 500)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.1
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#020308')
    sceneRef.current = scene

    const camera = new THREE.PerspectiveCamera(
      48,
      (host.clientWidth || 800) / Math.max(host.clientHeight || 500, 1),
      0.1,
      900,
    )
    camera.position.set(0, 34, 62)
    cameraRef.current = camera

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.06
    controls.minDistance = 2.2
    controls.maxDistance = 180
    controlsRef.current = controls

    // Shared ambient + hemisphere + starfield
    scene.add(new THREE.AmbientLight(0x9eb8dc, 0.6))
    scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x1e293b, 0.65))
    const starfield = makeStarfield(2600, 320)
    scene.add(starfield)

    // Mode groups
    const solarGroup = new THREE.Group()
    const cometShowcaseGroup = new THREE.Group()
    const deepSpaceGroup = new THREE.Group()
    scene.add(solarGroup, cometShowcaseGroup, deepSpaceGroup)
    modeGroupsRef.current = {
      solar: solarGroup,
      small_bodies: cometShowcaseGroup,
      deep_space: deepSpaceGroup,
    }
    setSceneReady((v) => v + 1)

    // --- 1. SOLAR SYSTEM ---
    const sunLight = new THREE.PointLight(0xfff4d6, 3.2, 320, 0.25)
    solarGroup.add(sunLight)
    solarGroup.add(makeAsteroidBelt(950, 22.0, 26.2))

    // Animated comet orbiting Sun in Solar System view
    const orbitComet = makeCometGroup()
    orbitComet.scale.setScalar(0.85)
    solarGroup.add(orbitComet)
    const cometOrbitPts = []
    for (let i = 0; i <= 128; i += 1) {
      const a = (i / 128) * Math.PI * 2
      cometOrbitPts.push(new THREE.Vector3(Math.cos(a) * 32 - 11, Math.sin(a) * 4.5, Math.sin(a) * 18))
    }
    solarGroup.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(cometOrbitPts),
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.32 }),
    ))

    // --- 2. SMALL BODY / COMET SHOWCASE ---
    const showcaseLight = new THREE.DirectionalLight(0xfff2cc, 2.4)
    showcaseLight.position.set(-14, 6, 8)
    cometShowcaseGroup.add(showcaseLight)
    cometShowcaseGroup.add(new THREE.AmbientLight(0x7090b8, 0.45))
    const showcaseComet = makeCometGroup()
    showcaseComet.scale.setScalar(2.4)
    cometShowcaseGroup.add(showcaseComet)

    // --- 3. DEEP SPACE / MILKY WAY ---
    const milkyWay = makeMilkyWaySpiral(5800, 44)
    deepSpaceGroup.add(milkyWay)
    deepSpaceGroup.add(createGlowSprite('#fde68a', 14, 0.7))

    // Raycaster picking
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let downX = 0
    let downY = 0
    const onPointerDown = (e) => {
      downX = e.clientX
      downY = e.clientY
    }
    const onPointerUp = (e) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)

      const mode = animStateRef.current.viewMode
      if (mode === 'solar') {
        const meshes = Array.from(planetMeshesRef.current.values()).map((entry) => entry.mesh)
        const hits = raycaster.intersectObjects(meshes, false)
        if (hits.length > 0 && hits[0].object.userData?.body) {
          const body = hits[0].object.userData.body
          setSelectedBody(body)
          focusTargetRef.current = hits[0].object
          lerpGoalRef.current = null
        }
      } else if (mode === 'deep_space') {
        const meshes = Array.from(deepSpaceMeshesRef.current.values())
        const hits = raycaster.intersectObjects(meshes, false)
        if (hits.length > 0 && hits[0].object.userData?.deepItem) {
          setSelectedBody(hits[0].object.userData.deepItem)
          focusTargetRef.current = hits[0].object
          lerpGoalRef.current = null
        }
      }
    }
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointerup', onPointerUp)

    const onResize = () => {
      if (!host) return
      const w = host.clientWidth || window.innerWidth || 800
      const h = Math.max(host.clientHeight || window.innerHeight - 160 || 500, 1)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }
    onResize()
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null
    if (resizeObserver) resizeObserver.observe(host)
    window.addEventListener('resize', onResize)

    let rafId = 0
    let lastMs = performance.now()
    const tempVec = new THREE.Vector3()
    const radialOut = new THREE.Vector3()

    const animate = () => {
      rafId = requestAnimationFrame(animate)
      const now = performance.now()
      const dt = Math.min((now - lastMs) / 1000, 0.1)
      lastMs = now

      const { playing: isPlaying, speed: speedVal, viewMode: mode } = animStateRef.current
      solarGroup.visible = mode === 'solar'
      cometShowcaseGroup.visible = mode === 'small_bodies'
      deepSpaceGroup.visible = mode === 'deep_space'

      if (mode === 'solar') {
        if (isPlaying) {
          simDaysRef.current += dt * speedVal * 0.45
        }
        const simDays = simDaysRef.current
        const earthEntry = planetMeshesRef.current.get('earth')

        for (const [id, entry] of planetMeshesRef.current.entries()) {
          const { body, mesh, baseAngle } = entry
          if (id === 'sun') {
            mesh.rotation.y += dt * 0.08
          } else if (id === 'moon' && earthEntry) {
            const moonAngle = baseAngle + (simDays / Math.max(body.period_days, 1)) * Math.PI * 2
            const mr = body.visual_orbit_r || 1.9
            mesh.position.set(
              earthEntry.mesh.position.x + Math.cos(moonAngle) * mr,
              Math.sin(moonAngle) * 0.2,
              earthEntry.mesh.position.z + Math.sin(moonAngle) * mr,
            )
            mesh.rotation.y += dt * 0.25
          } else if (body.visual_orbit_r > 0 && body.period_days > 0) {
            const angle = baseAngle + (simDays / body.period_days) * Math.PI * 2
            const r = body.visual_orbit_r
            const incRad = ((body.inclination_deg || 0) * Math.PI) / 180
            mesh.position.set(
              Math.cos(angle) * r,
              Math.sin(angle) * Math.sin(incRad) * r * 0.35,
              Math.sin(angle) * r,
            )
            mesh.rotation.y += dt * (body.rotation_hours < 0 ? -0.25 : 0.35)
          }
        }

        // Orbiting comet with tail always pointing away from Sun
        const ca = simDays * 0.025
        orbitComet.position.set(Math.cos(ca) * 32 - 11, Math.sin(ca) * 4.5, Math.sin(ca) * 18)
        radialOut.copy(orbitComet.position).normalize()
        orbitComet.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), radialOut)
      } else if (mode === 'small_bodies') {
        if (isPlaying) {
          showcaseComet.userData.nucleus.rotation.y += dt * 0.55
          showcaseComet.userData.nucleus.rotation.x += dt * 0.22
        }
        const pulse = 0.92 + 0.1 * Math.sin(now * 0.004)
        showcaseComet.userData.ionTail.scale.set(pulse, 1, 1)
      } else if (mode === 'deep_space') {
        if (isPlaying) {
          milkyWay.rotation.y += dt * 0.015 * Math.max(speedVal / 5, 0.5)
        }
      }

      // Smooth focus target follow
      if (focusTargetRef.current && mode === 'solar') {
        focusTargetRef.current.getWorldPosition(tempVec)
        controls.target.lerp(tempVec, 0.08)
      } else if (lerpGoalRef.current) {
        controls.target.lerp(lerpGoalRef.current.target, 0.08)
        camera.position.lerp(lerpGoalRef.current.position, 0.08)
        if (camera.position.distanceTo(lerpGoalRef.current.position) < 0.25) {
          lerpGoalRef.current = null
        }
      }

      controls.update()
      renderer.render(scene, camera)
    }

    animate()

    return () => {
      cancelAnimationFrame(rafId)
      if (resizeObserver) resizeObserver.disconnect()
      window.removeEventListener('resize', onResize)
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      controls.dispose()
      disposeObjectTree(scene)
      renderer.dispose()
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement)
      sceneRef.current = null
      cameraRef.current = null
      controlsRef.current = null
      planetMeshesRef.current.clear()
      deepSpaceMeshesRef.current.clear()
    }
  }, [])

  // Build planet meshes once ephemeris arrives
  useEffect(() => {
    const solarGroup = modeGroupsRef.current.solar
    if (!solarGroup || !ephemeris?.bodies?.length) return

    for (const entry of planetMeshesRef.current.values()) {
      solarGroup.remove(entry.mesh)
      if (entry.orbitLine) solarGroup.remove(entry.orbitLine)
      disposeObjectTree(entry.mesh)
    }
    planetMeshesRef.current.clear()

    for (const body of ephemeris.bodies) {
      const geom = new THREE.SphereGeometry(body.visual_radius || 0.7, 32, 24)
      const mat = createPlanetMaterial(body.id)
      const mesh = new THREE.Mesh(geom, mat)
      mesh.userData = { body }

      if (body.id === 'sun') {
        mesh.add(createGlowSprite('#fbbf24', 15, 0.85))
      } else if (body.id === 'earth') {
        mesh.add(createGlowSprite('#38bdf8', body.visual_radius * 3.1, 0.35))
      } else if (body.has_rings) {
        const ring = createRingMesh(
          body.visual_radius * 1.35,
          body.visual_radius * (body.id === 'saturn' ? 2.4 : 1.75),
          body.id === 'saturn',
        )
        if (body.id === 'uranus') ring.rotation.z = Math.PI * 0.48
        mesh.add(ring)
      }

      // Use JPL Horizons heliocentric XY angle as starting orbital angle
      const vx = body.position?.x_au ?? 1
      const vy = body.position?.y_au ?? 0
      const baseAngle = body.id === 'sun' ? 0 : Math.atan2(vy, vx)

      let orbitLine = null
      if (body.visual_orbit_r > 0 && body.id !== 'moon') {
        orbitLine = makeOrbitRing(body.visual_orbit_r, body.color || '#475569', 0.38)
        solarGroup.add(orbitLine)
      }

      solarGroup.add(mesh)
      planetMeshesRef.current.set(body.id, { body, mesh, orbitLine, baseAngle })
    }
  }, [ephemeris, sceneReady])

  // Build deep-space marker nodes once catalog arrives
  useEffect(() => {
    const deepGroup = modeGroupsRef.current.deep_space
    if (!deepGroup || !deepSpaceData?.items?.length) return

    for (const mesh of deepSpaceMeshesRef.current.values()) {
      deepGroup.remove(mesh)
      disposeObjectTree(mesh)
    }
    deepSpaceMeshesRef.current.clear()

    deepSpaceData.items.forEach((item) => {
      const distLog = Math.log10(Math.max(item.distance_ly, 1))
      const r = item.id === 'milky-way' || item.id === 'sgr-a-star' ? 0.5 : 4 + distLog * 6.5
      const ra = ((item.ra_deg || 0) * Math.PI) / 180
      const dec = ((item.dec_deg || 0) * Math.PI) / 180

      const colorHex = DEEP_SPACE_COLORS[item.category] || '#e4e4e7'
      const size = item.category === 'galaxy' ? 1.15 : item.category === 'black_hole' ? 0.9 : 0.6
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(size, 16, 12),
        new THREE.MeshBasicMaterial({ color: item.category === 'black_hole' ? '#050505' : colorHex }),
      )
      mesh.position.set(
        r * Math.cos(dec) * Math.cos(ra),
        r * Math.sin(dec) * 0.6,
        r * Math.cos(dec) * Math.sin(ra),
      )
      mesh.add(createGlowSprite(colorHex, size * 4.5, item.category === 'black_hole' ? 0.9 : 0.65))
      mesh.userData = { deepItem: item }
      deepGroup.add(mesh)
      deepSpaceMeshesRef.current.set(item.id, mesh)
    })
  }, [deepSpaceData, sceneReady])

  // Update camera framing when switching tabs
  useEffect(() => {
    focusTargetRef.current = null
    if (viewMode === 'solar') {
      lerpGoalRef.current = { position: new THREE.Vector3(0, 34, 62), target: new THREE.Vector3(0, 0, 0) }
    } else if (viewMode === 'small_bodies') {
      lerpGoalRef.current = { position: new THREE.Vector3(-4, 5, 18), target: new THREE.Vector3(4, 0, 0) }
    } else {
      lerpGoalRef.current = { position: new THREE.Vector3(0, 42, 74), target: new THREE.Vector3(0, 0, 0) }
    }
  }, [viewMode])

  const focusBody = (body) => {
    setSelectedBody(body)
    const entry = planetMeshesRef.current.get(body.id)
    if (entry && cameraRef.current) {
      focusTargetRef.current = entry.mesh
      const offset = Math.max((body.visual_radius || 1) * 4.5, 4.0)
      const worldPos = new THREE.Vector3()
      entry.mesh.getWorldPosition(worldPos)
      lerpGoalRef.current = {
        position: new THREE.Vector3(worldPos.x + offset, worldPos.y + offset * 0.5, worldPos.z + offset),
        target: worldPos.clone(),
      }
    }
  }

  const lookupSmallBody = async (query) => {
    const q = (query || smallBodyQuery).trim()
    if (!q) return
    setSmallBodyLoading(true)
    setSmallBodyError('')
    setSmallBodyDetail(null)
    try {
      const res = await fetch(`${apiBaseUrl}/api/universe/small-body?q=${encodeURIComponent(q)}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || `Lookup failed (${res.status})`)
      setSmallBodyDetail(data)
    } catch (err) {
      setSmallBodyError(err.message || 'Unable to reach JPL Small-Body Database.')
    } finally {
      setSmallBodyLoading(false)
    }
  }

  const openApod = async () => {
    setApodOpen(true)
    if (apodData) return
    setApodLoading(true)
    try {
      const res = await fetch(`${apiBaseUrl}/api/universe/apod`)
      if (res.ok) setApodData(await res.json())
    } finally {
      setApodLoading(false)
    }
  }

  const fetchImagesFor = async (query) => {
    if (!query) return
    setNasaImagesLoading(true)
    setNasaImages([])
    try {
      const res = await fetch(`${apiBaseUrl}/api/universe/images?q=${encodeURIComponent(query)}&limit=4`)
      if (res.ok) {
        const data = await res.json()
        setNasaImages(data.items || [])
      }
    } finally {
      setNasaImagesLoading(false)
    }
  }

  const toggleFullscreen = async () => {
    if (!rootRef.current) return
    if (!document.fullscreenElement) {
      await rootRef.current.requestFullscreen?.()
      setIsFullscreen(true)
    } else {
      await document.exitFullscreen?.()
      setIsFullscreen(false)
    }
  }

  const resetCamera = () => {
    focusTargetRef.current = null
    if (viewMode === 'solar') {
      lerpGoalRef.current = { position: new THREE.Vector3(0, 34, 62), target: new THREE.Vector3(0, 0, 0) }
    } else if (viewMode === 'small_bodies') {
      lerpGoalRef.current = { position: new THREE.Vector3(-4, 5, 18), target: new THREE.Vector3(4, 0, 0) }
    } else {
      lerpGoalRef.current = { position: new THREE.Vector3(0, 42, 74), target: new THREE.Vector3(0, 0, 0) }
    }
  }

  const filteredBodies = useMemo(() => {
    const q = searchText.trim().toLowerCase()
    const list = ephemeris?.bodies || []
    if (!q) return list
    return list.filter((b) => `${b.name} ${b.category}`.toLowerCase().includes(q))
  }, [ephemeris, searchText])

  const filteredDeepSpace = useMemo(() => {
    const q = searchText.trim().toLowerCase()
    return (deepSpaceData?.items || []).filter((item) => {
      if (deepCategory !== 'all' && item.category !== deepCategory) return false
      if (!q) return true
      return `${item.name} ${item.spectral_or_class} ${item.category}`.toLowerCase().includes(q)
    })
  }, [deepSpaceData, deepCategory, searchText])

  return (
    <section className="universe-shell" ref={rootRef}>
      <div className="universe-canvas" ref={canvasHostRef} />

      <div className="universe-topbar">
        <div className="universe-mode-tabs" role="tablist">
          <button type="button" className={viewMode === 'solar' ? 'active' : ''} onClick={() => setViewMode('solar')}>
            <Orbit size={12} /> SOLAR SYSTEM
          </button>
          <button type="button" className={viewMode === 'small_bodies' ? 'active' : ''} onClick={() => setViewMode('small_bodies')}>
            <Sparkles size={12} /> ASTEROIDS & COMETS
          </button>
          <button type="button" className={viewMode === 'deep_space' ? 'active' : ''} onClick={() => setViewMode('deep_space')}>
            <Telescope size={12} /> DEEP SPACE
          </button>
        </div>

        <div className="universe-actions">
          <button type="button" onClick={openApod} title="View NASA Astronomy Picture of the Day">
            <Image size={12} /> NASA APOD
          </button>
          <button type="button" onClick={() => setPlaying((p) => !p)}>
            {playing ? <Pause size={12} /> : <Play size={12} />} {playing ? 'PAUSE' : 'PLAY'}
          </button>
          <button
            type="button"
            onClick={() => {
              const i = SPEED_STEPS.indexOf(speed)
              setSpeed(SPEED_STEPS[(i + 1) % SPEED_STEPS.length])
            }}
          >
            <Gauge size={12} /> {speed}x
          </button>
          <button type="button" onClick={resetCamera} title="Reset Camera">
            <RotateCcw size={12} />
          </button>
          <button type="button" onClick={toggleFullscreen} title="Toggle Fullscreen">
            {isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          {onReturnToMissionControl && (
            <button type="button" className="return-mc-btn" onClick={onReturnToMissionControl}>
              <Globe2 size={12} /> MISSION CONTROL
            </button>
          )}
        </div>
      </div>

      {/* Left Explorer Navigation Panel */}
      <aside className="universe-left-panel">
        <div className="u-panel-head">
          <Compass size={13} />
          <span>
            {viewMode === 'solar'
              ? 'SOLAR SYSTEM NAV'
              : viewMode === 'small_bodies'
                ? 'SMALL BODY EXPLORER'
                : 'DEEP SPACE CATALOG'}
          </span>
        </div>

        {viewMode !== 'small_bodies' && (
          <label className="u-search">
            <Search size={12} />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search object..."
            />
          </label>
        )}

        {viewMode === 'solar' && (
          <div className="u-list">
            {ephemLoading && <p className="u-empty">Loading JPL Horizons ephemeris…</p>}
            {ephemError && <p className="u-empty u-err">{ephemError}</p>}
            {filteredBodies.map((body) => (
              <button
                type="button"
                key={body.id}
                className={selectedBody?.id === body.id ? 'u-item active' : 'u-item'}
                onClick={() => focusBody(body)}
              >
                <i style={{ background: body.color }} />
                <span>{body.name}</span>
                <b>{body.orbit_au > 0 ? `${body.position?.distance_au?.toFixed(2) ?? body.orbit_au.toFixed(2)} AU` : 'STAR'}</b>
              </button>
            ))}
          </div>
        )}

        {viewMode === 'small_bodies' && (
          <>
            <form
              className="u-search"
              onSubmit={(e) => {
                e.preventDefault()
                lookupSmallBody(smallBodyQuery)
              }}
            >
              <Search size={12} />
              <input
                value={smallBodyQuery}
                onChange={(e) => setSmallBodyQuery(e.target.value)}
                placeholder="Query JPL SBDB (e.g. Apophis)..."
              />
            </form>
            <div className="u-list">
              {smallBodyList.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={smallBodyDetail?.fullname?.includes(item.name) ? 'u-item active' : 'u-item'}
                  onClick={() => {
                    setSmallBodyQuery(item.name)
                    lookupSmallBody(item.id)
                  }}
                >
                  <i style={{ background: item.kind === 'comet' ? '#38bdf8' : '#a8a29e' }} />
                  <span>{item.name}</span>
                  <b>{item.kind.toUpperCase()}</b>
                </button>
              ))}
            </div>
          </>
        )}

        {viewMode === 'deep_space' && (
          <>
            <div className="u-cat-pills">
              {[
                { key: 'all', label: 'ALL' },
                { key: 'star', label: 'STARS' },
                { key: 'nebula', label: 'NEBULAE' },
                { key: 'cluster', label: 'CLUSTERS' },
                { key: 'galaxy', label: 'GALAXIES' },
                { key: 'black_hole', label: 'BH' },
              ].map((cat) => (
                <button
                  type="button"
                  key={cat.key}
                  className={deepCategory === cat.key ? 'active' : ''}
                  onClick={() => setDeepCategory(cat.key)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <div className="u-list">
              {filteredDeepSpace.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={selectedBody?.id === item.id ? 'u-item active' : 'u-item'}
                  onClick={() => {
                    setSelectedBody(item)
                    const m = deepSpaceMeshesRef.current.get(item.id)
                    if (m) {
                      focusTargetRef.current = m
                      const p = m.position
                      lerpGoalRef.current = {
                        position: new THREE.Vector3(p.x + 8, p.y + 4, p.z + 10),
                        target: p.clone(),
                      }
                    }
                  }}
                >
                  <i style={{ background: DEEP_SPACE_COLORS[item.category] || '#e4e4e7' }} />
                  <span>{item.name}</span>
                  <b>{item.distance_ly >= 1e6 ? `${(item.distance_ly / 1e6).toFixed(1)}M ly` : `${item.distance_ly.toLocaleString()} ly`}</b>
                </button>
              ))}
            </div>
          </>
        )}
      </aside>

      {/* Right Object Info Card */}
      {(selectedBody || (viewMode === 'small_bodies' && (smallBodyDetail || smallBodyLoading || smallBodyError))) && (
        <aside className="universe-info-card">
          <div className="u-info-head">
            <span>
              {viewMode === 'small_bodies'
                ? 'JPL SMALL-BODY DB'
                : (selectedBody?.data_basis || 'observed_catalog').replace(/_/g, ' ').toUpperCase()}
            </span>
            <button type="button" onClick={() => { setSelectedBody(null); setSmallBodyDetail(null); setNasaImages([]) }}>
              <X size={13} />
            </button>
          </div>

          {viewMode === 'small_bodies' ? (
            <>
              {smallBodyLoading && <p className="u-empty">Querying JPL SBDB API…</p>}
              {smallBodyError && <p className="u-empty u-err">{smallBodyError}</p>}
              {smallBodyDetail && (
                <>
                  <h3>{smallBodyDetail.fullname}</h3>
                  <p className="u-desc">
                    {smallBodyDetail.orbit_class || smallBodyDetail.kind.toUpperCase()}
                    {smallBodyDetail.pha ? ' · Potentially Hazardous Asteroid (PHA)' : ''}
                    {smallBodyDetail.neo ? ' · NEO' : ''}
                  </p>
                  <div className="u-kv-grid">
                    <span>ECCENTRICITY<b>{smallBodyDetail.elements.eccentricity?.toFixed(4) ?? '—'}</b></span>
                    <span>INCLINATION<b>{smallBodyDetail.elements.inclination_deg != null ? `${smallBodyDetail.elements.inclination_deg.toFixed(2)}°` : '—'}</b></span>
                    <span>SEMI-MAJOR (a)<b>{smallBodyDetail.elements.semi_major_axis_au != null ? `${smallBodyDetail.elements.semi_major_axis_au.toFixed(3)} AU` : '—'}</b></span>
                    <span>PERIHELION (q)<b>{smallBodyDetail.elements.perihelion_au != null ? `${smallBodyDetail.elements.perihelion_au.toFixed(3)} AU` : '—'}</b></span>
                    <span>DIAMETER<b>{smallBodyDetail.physical.diameter_km != null ? `${smallBodyDetail.physical.diameter_km} km` : '—'}</b></span>
                    <span>ABS MAG (H)<b>{smallBodyDetail.physical.abs_magnitude_h ?? '—'}</b></span>
                  </div>
                  <p className="u-source">{smallBodyDetail.source}</p>
                  <button type="button" className="u-action-btn" onClick={() => fetchImagesFor(smallBodyDetail.fullname)}>
                    <Camera size={12} /> {nasaImagesLoading ? 'SEARCHING NASA...' : 'NASA IMAGES'}
                  </button>
                </>
              )}
            </>
          ) : (
            selectedBody && (
              <>
                <h3>{selectedBody.name}</h3>
                <p className="u-desc">{selectedBody.description}</p>
                <div className="u-kv-grid">
                  {selectedBody.radius_km != null && (
                    <span>RADIUS<b>{selectedBody.radius_km.toLocaleString()} km</b></span>
                  )}
                  {selectedBody.position?.distance_au != null && selectedBody.id !== 'sun' && (
                    <span>DISTANCE<b>{selectedBody.position.distance_au.toFixed(3)} AU</b></span>
                  )}
                  {selectedBody.period_days > 0 && (
                    <span>ORBIT PERIOD<b>{selectedBody.period_days.toFixed(1)} d</b></span>
                  )}
                  {selectedBody.inclination_deg != null && (
                    <span>INCLINATION<b>{selectedBody.inclination_deg.toFixed(2)}°</b></span>
                  )}
                  {selectedBody.moons_count != null && selectedBody.category === 'planet' && (
                    <span>KNOWN MOONS<b>{selectedBody.moons_count}</b></span>
                  )}
                  {selectedBody.surface_temp && (
                    <span>TEMPERATURE<b>{selectedBody.surface_temp}</b></span>
                  )}
                  {selectedBody.distance_ly != null && (
                    <span>DISTANCE<b>{selectedBody.distance_ly.toLocaleString()} ly</b></span>
                  )}
                  {selectedBody.spectral_or_class && (
                    <span>CLASS<b>{selectedBody.spectral_or_class}</b></span>
                  )}
                  {selectedBody.visual_mag != null && (
                    <span>MAGNITUDE<b>{selectedBody.visual_mag}</b></span>
                  )}
                </div>
                <p className="u-source">Source: {selectedBody.source}</p>
                <div className="u-btn-row">
                  {viewMode === 'solar' && (
                    <button type="button" className="u-action-btn" onClick={() => focusBody(selectedBody)}>
                      <Camera size={12} /> FOCUS
                    </button>
                  )}
                  <button type="button" className="u-action-btn" onClick={() => fetchImagesFor(selectedBody.name)}>
                    <Image size={12} /> {nasaImagesLoading ? 'LOADING...' : 'NASA PHOTOS'}
                  </button>
                </div>
              </>
            )
          )}

          {nasaImages.length > 0 && (
            <div className="u-nasa-thumbs">
              {nasaImages.map((img) => (
                <a key={img.nasa_id || img.thumb_url} href={img.thumb_url} target="_blank" rel="noreferrer" title={img.title}>
                  <img src={img.thumb_url} alt={img.title} loading="lazy" />
                </a>
              ))}
            </div>
          )}
        </aside>
      )}

      {/* Bottom Scale & Data Attribution Strip */}
      <div className="universe-footer-strip">
        <span className="u-badge">NOT TO SCALE</span>
        <span>
          {viewMode === 'solar'
            ? `Ephemeris: ${ephemeris?.source || 'Loading…'} (${ephemeris?.horizons_live_count ?? 0}/9 live JPL Horizons vectors)`
            : viewMode === 'small_bodies'
              ? 'Source: JPL Small-Body Database API (ssd-api.jpl.nasa.gov) · Animated comet tail is illustrative'
              : (deepSpaceData?.note || 'Observed open astronomical catalog')}
        </span>
      </div>

      {/* NASA APOD Modal */}
      {apodOpen && (
        <div className="u-modal-backdrop" onClick={() => setApodOpen(false)}>
          <div className="u-modal" onClick={(e) => e.stopPropagation()}>
            <div className="u-info-head">
              <span>NASA ASTRONOMY PICTURE OF THE DAY</span>
              <button type="button" onClick={() => setApodOpen(false)}><X size={14} /></button>
            </div>
            {apodLoading && <p className="u-empty">Loading from api.nasa.gov…</p>}
            {apodData && (
              <>
                <h3>{apodData.title}</h3>
                <p className="u-source">{apodData.date}{apodData.copyright ? ` · © ${apodData.copyright}` : ''}</p>
                {apodData.media_type === 'image' && apodData.url && (
                  <img className="u-apod-img" src={apodData.url} alt={apodData.title} />
                )}
                <p className="u-desc">{apodData.explanation}</p>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

export default UniverseExplorer
