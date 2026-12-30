import * as THREE from 'three'

function makeRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (1664525 * s + 1013904223) >>> 0
    return s / 0x100000000
  }
}

function makeCanvas(w = 512, h = 256) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return canvas
}

function createPlanetTexture(id) {
  const canvas = makeCanvas(512, 256)
  const ctx = canvas.getContext('2d')
  const { width: w, height: h } = canvas

  if (id === 'sun') {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#f59e0b')
    grad.addColorStop(0.5, '#fef08a')
    grad.addColorStop(1, '#ea580c')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)
    const rand = makeRng(10)
    for (let i = 0; i < 600; i += 1) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,250,200,0.22)' : 'rgba(234,88,12,0.28)'
      ctx.beginPath()
      ctx.arc(rand() * w, rand() * h, 4 + rand() * 18, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (id === 'mercury' || id === 'moon') {
    ctx.fillStyle = id === 'moon' ? '#b8bcc4' : '#96928b'
    ctx.fillRect(0, 0, w, h)
    const rand = makeRng(id === 'moon' ? 301 : 199)
    // Lunar maria / dark plains
    for (let i = 0; i < 24; i += 1) {
      ctx.fillStyle = id === 'moon' ? 'rgba(80,84,96,0.32)' : 'rgba(92,86,80,0.25)'
      ctx.beginPath()
      ctx.ellipse(rand() * w, rand() * h, 22 + rand() * 48, 12 + rand() * 28, rand() * Math.PI, 0, Math.PI * 2)
      ctx.fill()
    }
    // Craters
    for (let i = 0; i < 220; i += 1) {
      const r = 1.5 + rand() * 9
      const x = rand() * w
      const y = rand() * h
      ctx.fillStyle = 'rgba(55,58,64,0.36)'
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = 'rgba(235,238,244,0.25)'
      ctx.lineWidth = 0.8
      ctx.stroke()
    }
  } else if (id === 'venus') {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#c89b54')
    grad.addColorStop(0.5, '#ebd08a')
    grad.addColorStop(1, '#b5843c')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)
    const rand = makeRng(299)
    for (let y = 0; y < h; y += 8) {
      ctx.fillStyle = `rgba(255,236,184,${(0.08 + rand() * 0.16).toFixed(2)})`
      ctx.fillRect(0, y, w, 4 + rand() * 10)
    }
  } else if (id === 'earth') {
    const ocean = ctx.createLinearGradient(0, 0, 0, h)
    ocean.addColorStop(0, '#1e3a8a')
    ocean.addColorStop(0.5, '#0b3d91')
    ocean.addColorStop(1, '#1e3a8a')
    ctx.fillStyle = ocean
    ctx.fillRect(0, 0, w, h)
    const rand = makeRng(399)
    // Stylized continents
    for (let i = 0; i < 26; i += 1) {
      ctx.fillStyle = rand() > 0.3 ? 'rgba(52,126,72,0.88)' : 'rgba(168,145,98,0.82)'
      ctx.beginPath()
      ctx.ellipse(rand() * w, 30 + rand() * (h - 60), 18 + rand() * 44, 10 + rand() * 24, rand() * Math.PI, 0, Math.PI * 2)
      ctx.fill()
    }
    // Polar ice caps
    ctx.fillStyle = 'rgba(235,244,255,0.88)'
    ctx.fillRect(0, 0, w, 14)
    ctx.fillRect(0, h - 14, w, 14)
    // Soft cloud wisps
    for (let i = 0; i < 90; i += 1) {
      ctx.fillStyle = 'rgba(255,255,255,0.22)'
      ctx.beginPath()
      ctx.ellipse(rand() * w, rand() * h, 14 + rand() * 34, 3 + rand() * 6, 0, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (id === 'mars') {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#b45339')
    grad.addColorStop(0.5, '#c96242')
    grad.addColorStop(1, '#8c3b28')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)
    const rand = makeRng(499)
    for (let i = 0; i < 80; i += 1) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(92,34,20,0.26)' : 'rgba(230,138,94,0.22)'
      ctx.beginPath()
      ctx.ellipse(rand() * w, rand() * h, 10 + rand() * 34, 5 + rand() * 18, rand() * Math.PI, 0, Math.PI * 2)
      ctx.fill()
    }
    // Polar caps
    ctx.fillStyle = 'rgba(245,235,228,0.82)'
    ctx.fillRect(0, 0, w, 9)
    ctx.fillRect(0, h - 9, w, 9)
  } else if (id === 'jupiter') {
    const bands = ['#c8a882', '#9d6b4b', '#e2ccb0', '#b87d56', '#d8c0a2', '#8f593b', '#e6d4be', '#a66d4a']
    const bandH = h / bands.length
    bands.forEach((color, idx) => {
      ctx.fillStyle = color
      ctx.fillRect(0, idx * bandH, w, bandH + 2)
    })
    const rand = makeRng(599)
    for (let i = 0; i < 140; i += 1) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,244,225,0.16)' : 'rgba(120,66,36,0.18)'
      ctx.fillRect(rand() * w, rand() * h, 24 + rand() * 80, 2 + rand() * 5)
    }
    // Great Red Spot
    ctx.fillStyle = '#b4462f'
    ctx.beginPath()
    ctx.ellipse(w * 0.62, h * 0.64, 24, 13, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#e5b899'
    ctx.lineWidth = 2.5
    ctx.stroke()
  } else if (id === 'saturn') {
    const bands = ['#d8c596', '#c2aa76', '#e8dab2', '#b89e68', '#dfd0a4', '#c9b27e']
    const bandH = h / bands.length
    bands.forEach((color, idx) => {
      ctx.fillStyle = color
      ctx.fillRect(0, idx * bandH, w, bandH + 2)
    })
    const rand = makeRng(699)
    for (let i = 0; i < 80; i += 1) {
      ctx.fillStyle = 'rgba(255,248,220,0.12)'
      ctx.fillRect(0, rand() * h, w, 2 + rand() * 6)
    }
  } else if (id === 'uranus') {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#67c6df')
    grad.addColorStop(0.5, '#9ce4f0')
    grad.addColorStop(1, '#58b4ce')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)
  } else if (id === 'neptune') {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#1e40af')
    grad.addColorStop(0.5, '#2563eb')
    grad.addColorStop(1, '#1d4ed8')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)
    const rand = makeRng(899)
    for (let i = 0; i < 40; i += 1) {
      ctx.fillStyle = 'rgba(147,197,253,0.18)'
      ctx.fillRect(rand() * w, rand() * h, 40 + rand() * 90, 2 + rand() * 4)
    }
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  return texture
}

function createRingTexture(isSaturn = true) {
  const canvas = makeCanvas(512, 32)
  const ctx = canvas.getContext('2d')
  for (let x = 0; x < 512; x += 1) {
    const t = x / 512
    const wave = Math.sin(t * 95) * 0.15 + Math.sin(t * 240) * 0.1
    const edge = Math.sin(t * Math.PI)
    const cassini = isSaturn && t > 0.56 && t < 0.62 ? 0.15 : 1.0
    const alpha = Math.max(0, Math.min(0.88, (0.45 + wave) * edge * cassini * (isSaturn ? 1 : 0.45)))
    if (isSaturn) {
      ctx.fillStyle = `rgba(226, 206, 162, ${alpha.toFixed(3)})`
    } else {
      ctx.fillStyle = `rgba(150, 220, 240, ${alpha.toFixed(3)})`
    }
    ctx.fillRect(x, 0, 1, 32)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function createPlanetMaterial(id) {
  const map = createPlanetTexture(id)
  if (id === 'sun') {
    return new THREE.MeshBasicMaterial({ map })
  }
  return new THREE.MeshStandardMaterial({
    map,
    roughness: id === 'earth' ? 0.65 : 0.85,
    metalness: 0.05,
  })
}

export function createRingMesh(innerR, outerR, isSaturn = true) {
  const geom = new THREE.RingGeometry(innerR, outerR, 72)
  const pos = geom.attributes.position
  const uv = geom.attributes.uv
  const v3 = new THREE.Vector3()
  for (let i = 0; i < pos.count; i += 1) {
    v3.fromBufferAttribute(pos, i)
    const r = v3.length()
    uv.setXY(i, (r - innerR) / (outerR - innerR), 0.5)
  }
  const mat = new THREE.MeshBasicMaterial({
    map: createRingTexture(isSaturn),
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  })
  const mesh = new THREE.Mesh(geom, mat)
  mesh.rotation.x = Math.PI / 2
  return mesh
}

export function createGlowSprite(colorCss, size = 10, opacity = 0.65) {
  const canvas = makeCanvas(128, 128)
  const ctx = canvas.getContext('2d')
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62)
  grad.addColorStop(0, colorCss)
  grad.addColorStop(0.32, `${colorCss}99`)
  grad.addColorStop(0.65, `${colorCss}22`)
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 128, 128)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  const sprite = new THREE.Sprite(mat)
  sprite.scale.set(size, size, 1)
  return sprite
}
