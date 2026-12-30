import * as Cesium from 'cesium'

function createRng(seed) {
  let state = seed >>> 0
  return () => {
    state = (1664525 * state + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function drawStarfieldFace(seed, bandBias = 0) {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')

  ctx.fillStyle = '#010205'
  ctx.fillRect(0, 0, size, size)

  if (bandBias !== 0) {
    const grad = ctx.createLinearGradient(0, 0, size, size)
    grad.addColorStop(0, 'rgba(8, 16, 36, 0)')
    grad.addColorStop(0.5, `rgba(22, 34, 62, ${0.18 * Math.abs(bandBias)})`)
    grad.addColorStop(1, 'rgba(8, 16, 36, 0)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, size, size)
  }

  const rand = createRng(seed)
  const starCount = 340
  for (let i = 0; i < starCount; i += 1) {
    const x = rand() * size
    const y = rand() * size
    const magnitude = rand()
    const radius = magnitude > 0.96 ? 1.45 : magnitude > 0.8 ? 0.95 : 0.55
    const alpha = 0.22 + magnitude * 0.68

    let color = `rgba(228, 236, 255, ${alpha.toFixed(2)})`
    if (magnitude > 0.92 && rand() > 0.55) {
      color = `rgba(253, 224, 150, ${(alpha * 0.9).toFixed(2)})`
    } else if (magnitude > 0.85 && rand() > 0.5) {
      color = `rgba(170, 205, 255, ${alpha.toFixed(2)})`
    }

    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }

  return canvas.toDataURL('image/png')
}

export function createStarfieldSkyBox() {
  return new Cesium.SkyBox({
    sources: {
      positiveX: drawStarfieldFace(101, 0.8),
      negativeX: drawStarfieldFace(202, 0.6),
      positiveY: drawStarfieldFace(303, 0.4),
      negativeY: drawStarfieldFace(404, 0.5),
      positiveZ: drawStarfieldFace(505, 0),
      negativeZ: drawStarfieldFace(606, 0),
    },
  })
}

function periodicNoise2D(nx, ny, periodX, periodY, seed) {
  const ix0 = ((Math.floor(nx) % periodX) + periodX) % periodX
  const iy0 = ((Math.floor(ny) % periodY) + periodY) % periodY
  const ix1 = (ix0 + 1) % periodX
  const iy1 = (iy0 + 1) % periodY
  const fx = nx - Math.floor(nx)
  const fy = ny - Math.floor(ny)
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)

  const hash = (x, y) => {
    const h = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123
    return h - Math.floor(h)
  }

  const n00 = hash(ix0, iy0)
  const n10 = hash(ix1, iy0)
  const n01 = hash(ix0, iy1)
  const n11 = hash(ix1, iy1)
  const nx0 = n00 + (n10 - n00) * ux
  const nx1 = n01 + (n11 - n01) * ux
  return nx0 + (nx1 - nx0) * uy
}

export function createCloudCanvas() {
  const width = 512
  const height = 256
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(width, height)
  const data = img.data

  for (let y = 0; y < height; y += 1) {
    const v = y / height
    const latWeight = Math.sin(v * Math.PI)
    const bandBoost = 0.85 + 0.25 * Math.sin(v * Math.PI * 5.0)
    for (let x = 0; x < width; x += 1) {
      const u = x / width
      const n1 = periodicNoise2D(u * 8, v * 4, 8, 4, 11)
      const n2 = periodicNoise2D(u * 16 + 1.3, v * 8, 16, 8, 29) * 0.5
      const n3 = periodicNoise2D(u * 32, v * 16 + 2.7, 32, 16, 53) * 0.25
      const value = (n1 + n2 + n3) / 1.75
      const density = Math.max(0, value * bandBoost - 0.52) * 2.2 * (0.45 + 0.55 * latWeight)
      const alpha = Math.min(92, Math.round(density * 145))

      const idx = (y * width + x) * 4
      data[idx] = 218
      data[idx + 1] = 230
      data[idx + 2] = 248
      data[idx + 3] = alpha
    }
  }

  ctx.putImageData(img, 0, 0)
  return canvas
}

export function createCloudLayerPrimitive(cloudCanvas) {
  const geometry = new Cesium.EllipsoidGeometry({
    radii: new Cesium.Cartesian3(6378137 + 32000, 6378137 + 32000, 6356752.314 + 32000),
    stackPartitions: 48,
    slicePartitions: 64,
    vertexFormat: Cesium.EllipsoidSurfaceAppearance.VERTEX_FORMAT,
  })

  const material = Cesium.Material.fromType('Image', {
    image: cloudCanvas,
    repeat: new Cesium.Cartesian2(1, 1),
  })

  return new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({
      geometry,
      id: 'orbitalaid-cloud-shell',
    }),
    appearance: new Cesium.EllipsoidSurfaceAppearance({
      material,
      translucent: true,
      aboveGround: true,
      flat: true,
    }),
    allowPicking: false,
    asynchronous: false,
  })
}

export function configureAtmosphereAndLighting(viewer, atmosphereEnabled, mapStyle) {
  if (!viewer || viewer.isDestroyed()) return
  const { scene } = viewer
  const { globe, skyAtmosphere, sun } = scene

  if (sun) {
    sun.show = true
  }

  globe.enableLighting = mapStyle === 'RADAR'
  globe.dynamicAtmosphereLighting = atmosphereEnabled
  globe.dynamicAtmosphereLightingFromSun = atmosphereEnabled
  globe.showGroundAtmosphere = atmosphereEnabled
  globe.lambertDiffuseMultiplier = mapStyle === 'RADAR' ? 0.72 : 1.0
  globe.atmosphereLightIntensity = atmosphereEnabled ? 11.5 : 0
  globe.nightFadeInDistance = 24_000_000
  globe.nightFadeOutDistance = 6_000_000

  if (skyAtmosphere) {
    skyAtmosphere.show = atmosphereEnabled
    skyAtmosphere.perFragmentAtmosphere = true
    skyAtmosphere.atmosphereLightIntensity = 12.0
    skyAtmosphere.hueShift = mapStyle === 'RADAR' ? -0.14 : 0.0
    skyAtmosphere.saturationShift = mapStyle === 'RADAR' ? -0.18 : 0.08
    skyAtmosphere.brightnessShift = mapStyle === 'RADAR' ? -0.18 : -0.05
  }
}
