/**
 * Generates 5 optimized, valid glTF 2.0 binary (.glb) spacecraft models into public/models/.
 * Coordinate convention matches Cesium VelocityOrientationProperty:
 *   +X = velocity / forward nose axis
 *   +Z = zenith / radial-outward axis
 *   +Y = port/starboard lateral axis (solar array wingspan)
 */
import fs from 'node:fs'
import path from 'node:path'

const OUT_DIR = path.resolve('public', 'models')

class MeshBuilder {
  constructor() {
    this.primitives = []
  }

  addBox(cx, cy, cz, sx, sy, sz, materialIndex, rotX = 0, rotY = 0, rotZ = 0) {
    const hx = sx / 2
    const hy = sy / 2
    const hz = sz / 2
    const faces = [
      // +X
      { n: [1, 0, 0], v: [[hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz], [hx, -hy, hz]] },
      // -X
      { n: [-1, 0, 0], v: [[-hx, hy, -hz], [-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz]] },
      // +Y
      { n: [0, 1, 0], v: [[hx, hy, -hz], [-hx, hy, -hz], [-hx, hy, hz], [hx, hy, hz]] },
      // -Y
      { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
      // +Z
      { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
      // -Z
      { n: [0, 0, -1], v: [[-hx, hy, -hz], [hx, hy, -hz], [hx, -hy, -hz], [-hx, -hy, -hz]] },
    ]

    const positions = []
    const normals = []
    const indices = []
    let base = 0

    for (const face of faces) {
      const rn = rotateVec(face.n, rotX, rotY, rotZ)
      for (const vert of face.v) {
        const rv = rotateVec(vert, rotX, rotY, rotZ)
        positions.push(rv[0] + cx, rv[1] + cy, rv[2] + cz)
        normals.push(rn[0], rn[1], rn[2])
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      base += 4
    }

    this.primitives.push({ positions, normals, indices, material: materialIndex })
  }

  addCylinder(cx, cy, cz, radiusTop, radiusBottom, length, axis, segments, materialIndex) {
    const positions = []
    const normals = []
    const indices = []
    const half = length / 2

    const makePoint = (t, angle, radius) => {
      const c = Math.cos(angle) * radius
      const s = Math.sin(angle) * radius
      if (axis === 'x') return [cx + t, cy + c, cz + s]
      if (axis === 'y') return [cx + c, cy + t, cz + s]
      return [cx + c, cy + s, cz + t]
    }
    const makeNormal = (angle, slope = 0) => {
      const c = Math.cos(angle)
      const s = Math.sin(angle)
      const len = Math.hypot(c, s, slope) || 1
      if (axis === 'x') return [slope / len, c / len, s / len]
      if (axis === 'y') return [c / len, slope / len, s / len]
      return [c / len, s / len, slope / len]
    }

    const slope = (radiusBottom - radiusTop) / (length || 1)
    let base = 0
    for (let i = 0; i < segments; i += 1) {
      const a0 = (i / segments) * Math.PI * 2
      const a1 = ((i + 1) / segments) * Math.PI * 2
      const p00 = makePoint(-half, a0, radiusBottom)
      const p10 = makePoint(-half, a1, radiusBottom)
      const p11 = makePoint(half, a1, radiusTop)
      const p01 = makePoint(half, a0, radiusTop)
      const n0 = makeNormal(a0, slope)
      const n1 = makeNormal(a1, slope)

      positions.push(...p00, ...p10, ...p11, ...p01)
      normals.push(...n0, ...n1, ...n1, ...n0)
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      base += 4
    }

    // End caps
    const addCap = (t, radius, sign) => {
      if (radius <= 0) return
      const centerIdx = positions.length / 3
      const center = makePoint(t, 0, 0)
      const capNormal = axis === 'x' ? [sign, 0, 0] : axis === 'y' ? [0, sign, 0] : [0, 0, sign]
      positions.push(...center)
      normals.push(...capNormal)
      for (let i = 0; i <= segments; i += 1) {
        const a = (i / segments) * Math.PI * 2
        positions.push(...makePoint(t, a, radius))
        normals.push(...capNormal)
      }
      for (let i = 0; i < segments; i += 1) {
        if (sign > 0) {
          indices.push(centerIdx, centerIdx + 1 + i, centerIdx + 2 + i)
        } else {
          indices.push(centerIdx, centerIdx + 2 + i, centerIdx + 1 + i)
        }
      }
    }

    addCap(half, radiusTop, 1)
    addCap(-half, radiusBottom, -1)

    this.primitives.push({ positions, normals, indices, material: materialIndex })
  }

  addDish(cx, cy, cz, radius, depth, axis, segments, materialIndex) {
    const positions = []
    const normals = []
    const indices = []
    const rings = 4

    const mapPoint = (rFrac, angle) => {
      const r = radius * rFrac
      const d = depth * (rFrac * rFrac)
      const c = Math.cos(angle) * r
      const s = Math.sin(angle) * r
      if (axis === 'x') return [cx + d, cy + c, cz + s]
      if (axis === 'y') return [cx + c, cy + d, cz + s]
      return [cx + c, cy + s, cz + d]
    }
    const mapNormal = (rFrac, angle, flip = 1) => {
      const slope = (2 * depth * rFrac) / (radius || 1)
      const c = -Math.cos(angle) * slope * flip
      const s = -Math.sin(angle) * slope * flip
      const n = 1 * flip
      const len = Math.hypot(c, s, n) || 1
      if (axis === 'x') return [n / len, c / len, s / len]
      if (axis === 'y') return [c / len, n / len, s / len]
      return [c / len, s / len, n / len]
    }

    for (let ring = 0; ring < rings; ring += 1) {
      const r0 = ring / rings
      const r1 = (ring + 1) / rings
      for (let i = 0; i < segments; i += 1) {
        const a0 = (i / segments) * Math.PI * 2
        const a1 = ((i + 1) / segments) * Math.PI * 2
        const base = positions.length / 3
        positions.push(
          ...mapPoint(r0, a0),
          ...mapPoint(r1, a0),
          ...mapPoint(r1, a1),
          ...mapPoint(r0, a1),
        )
        normals.push(
          ...mapNormal(r0, a0, 1),
          ...mapNormal(r1, a0, 1),
          ...mapNormal(r1, a1, 1),
          ...mapNormal(r0, a1, 1),
        )
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      }
    }

    this.primitives.push({ positions, normals, indices, material: materialIndex })
  }
}

function rotateVec([x, y, z], rx, ry, rz) {
  let vx = x
  let vy = y
  let vz = z
  if (rx) {
    const c = Math.cos(rx)
    const s = Math.sin(rx)
    const ny = vy * c - vz * s
    const nz = vy * s + vz * c
    vy = ny
    vz = nz
  }
  if (ry) {
    const c = Math.cos(ry)
    const s = Math.sin(ry)
    const nx = vx * c + vz * s
    const nz = -vx * s + vz * c
    vx = nx
    vz = nz
  }
  if (rz) {
    const c = Math.cos(rz)
    const s = Math.sin(rz)
    const nx = vx * c - vy * s
    const ny = vx * s + vy * c
    vx = nx
    vy = ny
  }
  return [vx, vy, vz]
}

function exportGlb(name, builder, materials) {
  // Merge primitives by material index to minimize draw calls
  const grouped = new Map()
  for (const prim of builder.primitives) {
    let bucket = grouped.get(prim.material)
    if (!bucket) {
      bucket = { positions: [], normals: [], indices: [] }
      grouped.set(prim.material, bucket)
    }
    const offset = bucket.positions.length / 3
    bucket.positions.push(...prim.positions)
    bucket.normals.push(...prim.normals)
    for (const idx of prim.indices) bucket.indices.push(idx + offset)
  }

  const bufferChunks = []
  let byteOffset = 0
  const bufferViews = []
  const accessors = []
  const meshPrimitives = []

  const appendTypedArray = (typedArray, target) => {
    const bytes = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength)
    const pad = (4 - (bytes.length % 4)) % 4
    const viewIndex = bufferViews.length
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: bytes.length,
      target,
    })
    bufferChunks.push(bytes)
    if (pad > 0) bufferChunks.push(Buffer.alloc(pad))
    byteOffset += bytes.length + pad
    return viewIndex
  }

  for (const [materialIndex, bucket] of grouped.entries()) {
    const posArr = new Float32Array(bucket.positions)
    const normArr = new Float32Array(bucket.normals)
    const idxArr = new Uint16Array(bucket.indices)

    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < posArr.length; i += 3) {
      for (let k = 0; k < 3; k += 1) {
        if (posArr[i + k] < min[k]) min[k] = posArr[i + k]
        if (posArr[i + k] > max[k]) max[k] = posArr[i + k]
      }
    }

    const posView = appendTypedArray(posArr, 34962)
    const normView = appendTypedArray(normArr, 34962)
    const idxView = appendTypedArray(idxArr, 34963)

    const posAcc = accessors.length
    accessors.push({
      bufferView: posView,
      componentType: 5126,
      count: posArr.length / 3,
      type: 'VEC3',
      min,
      max,
    })

    const normAcc = accessors.length
    accessors.push({
      bufferView: normView,
      componentType: 5126,
      count: normArr.length / 3,
      type: 'VEC3',
    })

    const idxAcc = accessors.length
    accessors.push({
      bufferView: idxView,
      componentType: 5123,
      count: idxArr.length,
      type: 'SCALAR',
    })

    meshPrimitives.push({
      attributes: {
        POSITION: posAcc,
        NORMAL: normAcc,
      },
      indices: idxAcc,
      material: materialIndex,
    })
  }

  const gltf = {
    asset: { version: '2.0', generator: 'OrbitalAid GLB Asset Generator' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name: `${name}_mesh`, primitives: meshPrimitives }],
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }],
  }

  const jsonString = JSON.stringify(gltf)
  const jsonPad = (4 - (Buffer.byteLength(jsonString) % 4)) % 4
  const jsonBuffer = Buffer.concat([Buffer.from(jsonString, 'utf8'), Buffer.alloc(jsonPad, 0x20)])
  const binBuffer = Buffer.concat(bufferChunks)

  const totalLength = 12 + 8 + jsonBuffer.length + 8 + binBuffer.length
  const header = Buffer.alloc(12)
  header.write('glTF', 0, 4, 'ascii')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(totalLength, 8)

  const jsonHeader = Buffer.alloc(8)
  jsonHeader.writeUInt32LE(jsonBuffer.length, 0)
  jsonHeader.writeUInt32LE(0x4e4f534a, 4)

  const binHeader = Buffer.alloc(8)
  binHeader.writeUInt32LE(binBuffer.length, 0)
  binHeader.writeUInt32LE(0x004e4942, 4)

  const outPath = path.join(OUT_DIR, `${name}.glb`)
  fs.writeFileSync(outPath, Buffer.concat([header, jsonHeader, jsonBuffer, binHeader, binBuffer]))
  console.log(`Generated ${outPath} (${totalLength} bytes, ${meshPrimitives.length} primitives)`)
}

// Shared Aerospace PBR Material Palette
const MATERIALS = [
  // 0: Brushed Titanium / Hull White
  { name: 'HullWhite', pbrMetallicRoughness: { baseColorFactor: [0.86, 0.88, 0.92, 1], metallicFactor: 0.35, roughnessFactor: 0.42 } },
  // 1: Aerospace Gold Kapton Foil
  { name: 'KaptonGold', pbrMetallicRoughness: { baseColorFactor: [0.95, 0.72, 0.18, 1], metallicFactor: 0.9, roughnessFactor: 0.28 } },
  // 2: Photovoltaic Solar Cell (Deep Sapphire Blue + Subtle Emissive Rim)
  { name: 'SolarBlue', pbrMetallicRoughness: { baseColorFactor: [0.09, 0.24, 0.56, 1], metallicFactor: 0.75, roughnessFactor: 0.22 }, emissiveFactor: [0.02, 0.06, 0.15] },
  // 3: Structural Dark Carbon / Gunmetal
  { name: 'DarkMetal', pbrMetallicRoughness: { baseColorFactor: [0.16, 0.18, 0.22, 1], metallicFactor: 0.7, roughnessFactor: 0.5 } },
  // 4: Copper / Radiator Bronze
  { name: 'CopperAccent', pbrMetallicRoughness: { baseColorFactor: [0.78, 0.46, 0.22, 1], metallicFactor: 0.82, roughnessFactor: 0.32 } },
  // 5: Debris Scorched / Red Hazard Tint
  { name: 'DebrisHazard', pbrMetallicRoughness: { baseColorFactor: [0.76, 0.22, 0.18, 1], metallicFactor: 0.55, roughnessFactor: 0.55 }, emissiveFactor: [0.12, 0.02, 0.01] },
  // 6: Comet Icy Nucleus
  { name: 'CometNucleus', pbrMetallicRoughness: { baseColorFactor: [0.58, 0.68, 0.78, 1], metallicFactor: 0.15, roughnessFactor: 0.78 }, emissiveFactor: [0.08, 0.18, 0.28] },
  // 7: Comet Glowing Ion Tail
  { name: 'CometTail', alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorFactor: [0.42, 0.82, 1.0, 0.58], metallicFactor: 0.0, roughnessFactor: 0.9 }, emissiveFactor: [0.28, 0.65, 0.95] },
]

function buildISS() {
  const m = new MeshBuilder()
  // Integrated Truss along Y axis (port-starboard)
  m.addBox(0, 0, 0, 0.42, 12.0, 0.38, 3)
  // Pressurized core spine along X axis
  m.addCylinder(0.2, 0, 0, 0.44, 0.44, 5.2, 'x', 14, 0)
  // Forward Harmony / Columbus / Kibo lab modules
  m.addCylinder(1.8, 0, 0, 0.38, 0.38, 1.4, 'x', 12, 0)
  m.addCylinder(1.8, 1.15, 0, 0.34, 0.34, 1.7, 'y', 12, 0)
  m.addCylinder(1.8, -1.15, 0, 0.34, 0.34, 1.5, 'y', 12, 0)
  // Cupola & docking adapters
  m.addCylinder(0, 0, 0.45, 0.25, 0.32, 0.35, 'z', 10, 1)
  m.addCylinder(-2.6, 0, 0, 0.28, 0.38, 0.9, 'x', 12, 1)
  // Thermal radiators on truss
  m.addBox(-0.6, 1.9, 0.65, 1.6, 0.55, 0.04, 0)
  m.addBox(-0.6, -1.9, 0.65, 1.6, 0.55, 0.04, 0)
  // 4 pairs of dual solar array wings (starboard & port)
  const yPositions = [-5.4, -3.7, 3.7, 5.4]
  for (const y of yPositions) {
    // Wing masts
    m.addBox(0, y, 0, 0.1, 0.14, 6.2, 3)
    // Fore & Aft photovoltaic blankets with gold grid spine
    m.addBox(2.0, y, 0, 3.2, 0.82, 0.04, 2)
    m.addBox(-2.0, y, 0, 3.2, 0.82, 0.04, 2)
    m.addBox(2.0, y, 0.03, 3.1, 0.08, 0.02, 1)
    m.addBox(-2.0, y, 0.03, 3.1, 0.08, 0.02, 1)
  }
  exportGlb('iss', m, MATERIALS)
}

function buildCubeSat() {
  const m = new MeshBuilder()
  // 3U CubeSat chassis along +X
  m.addBox(0, 0, 0, 1.6, 0.55, 0.55, 3)
  // Gold thermal end caps & rails
  m.addBox(0.75, 0, 0, 0.15, 0.58, 0.58, 1)
  m.addBox(-0.75, 0, 0, 0.15, 0.58, 0.58, 1)
  // Optical payload aperture on nose (+X)
  m.addCylinder(0.86, 0, 0, 0.16, 0.18, 0.12, 'x', 12, 0)
  // Deployable solar wings (angled 25 deg for crisp silhouette)
  m.addBox(0, 1.35, 0.1, 1.25, 1.85, 0.04, 2, 0.18, 0, 0)
  m.addBox(0, -1.35, 0.1, 1.25, 1.85, 0.04, 2, -0.18, 0, 0)
  // Gold solar bus frames
  m.addBox(0, 1.35, 0.08, 1.28, 0.06, 0.05, 1, 0.18, 0, 0)
  m.addBox(0, -1.35, 0.08, 1.28, 0.06, 0.05, 1, -0.18, 0, 0)
  // UHF whip antennas
  m.addCylinder(-0.65, 0.25, 0.45, 0.015, 0.02, 0.9, 'z', 6, 0)
  m.addCylinder(-0.65, -0.25, 0.45, 0.015, 0.02, 0.9, 'z', 6, 0)
  exportGlb('cubesat', m, MATERIALS)
}

function buildCommSat() {
  const m = new MeshBuilder()
  // Gold MLI spacecraft bus
  m.addBox(0, 0, 0, 1.5, 1.3, 1.35, 1)
  // Structural top/bottom deck plates
  m.addBox(0, 0, 0.72, 1.4, 1.2, 0.08, 3)
  m.addBox(0, 0, -0.72, 1.4, 1.2, 0.08, 3)
  // Thruster bell aft (-X)
  m.addCylinder(-0.92, 0, 0, 0.18, 0.34, 0.38, 'x', 12, 3)
  // Dual parabolic high-gain reflector dishes
  m.addDish(0.9, 0.65, 0, 0.62, 0.18, 'x', 14, 0)
  m.addDish(0.9, -0.65, 0, 0.62, 0.18, 'x', 14, 0)
  m.addCylinder(1.25, 0.65, 0, 0.04, 0.06, 0.45, 'x', 8, 1)
  m.addCylinder(1.25, -0.65, 0, 0.04, 0.06, 0.45, 'x', 8, 1)
  // Twin extended solar wings along +/-Y
  m.addCylinder(0, 1.2, 0, 0.07, 0.07, 1.1, 'y', 8, 3)
  m.addCylinder(0, -1.2, 0, 0.07, 0.07, 1.1, 'y', 8, 3)
  m.addBox(0, 3.3, 0, 1.35, 3.8, 0.05, 2)
  m.addBox(0, -3.3, 0, 1.35, 3.8, 0.05, 2)
  m.addBox(0, 3.3, 0.04, 0.08, 3.7, 0.02, 1)
  m.addBox(0, -3.3, 0.04, 0.08, 3.7, 0.02, 1)
  exportGlb('commsat', m, MATERIALS)
}

function buildTelescope() {
  const m = new MeshBuilder()
  // Main Optical Telescope Assembly cylinder along +X
  m.addCylinder(0.4, 0, 0, 0.72, 0.72, 3.6, 'x', 16, 0)
  // Dark interior optical baffle & angled sun-shield hood
  m.addCylinder(2.25, 0, 0, 0.62, 0.66, 0.25, 'x', 16, 3)
  m.addBox(2.28, 0, 0.56, 0.75, 0.9, 0.06, 0, 0, -0.5, 0)
  // Aft Spacecraft Systems Module & gold thermal collar
  m.addCylinder(-1.75, 0, 0, 0.88, 0.88, 0.95, 'x', 16, 1)
  m.addCylinder(-2.35, 0, 0, 0.58, 0.82, 0.35, 'x', 14, 3)
  // Twin solar wings with copper yoke
  m.addCylinder(0.1, 1.0, 0, 0.06, 0.06, 0.8, 'y', 8, 4)
  m.addCylinder(0.1, -1.0, 0, 0.06, 0.06, 0.8, 'y', 8, 4)
  m.addBox(0.1, 2.55, 0, 0.95, 2.8, 0.04, 2)
  m.addBox(0.1, -2.55, 0, 0.95, 2.8, 0.04, 2)
  exportGlb('telescope', m, MATERIALS)
}

function buildDebris() {
  const m = new MeshBuilder()
  // Jagged spent stage / hull fragment cluster
  m.addBox(0, 0, 0, 1.15, 0.75, 0.28, 5, 0.35, -0.25, 0.4)
  m.addBox(0.35, -0.28, 0.22, 0.65, 0.32, 0.14, 3, -0.45, 0.6, -0.2)
  m.addCylinder(-0.35, 0.22, -0.1, 0.12, 0.22, 0.95, 'x', 8, 4)
  m.addBox(-0.2, -0.35, -0.18, 0.8, 0.08, 0.08, 0, 0.2, 0.5, -0.5)
  exportGlb('debris', m, MATERIALS)
}

function buildComet() {
  const m = new MeshBuilder()
  // Irregular icy nucleus core near +X leading edge
  m.addCylinder(0.4, 0, 0, 0.34, 0.52, 1.1, 'x', 10, 6)
  m.addBox(0.6, 0.18, -0.12, 0.55, 0.42, 0.38, 6, 0.4, 0.2, -0.3)
  // Elongated glowing ion tail trailing along -X
  m.addCylinder(-1.8, 0, 0, 0.42, 0.06, 4.2, 'x', 12, 7)
  // Secondary dust fan plume slightly angled
  m.addBox(-2.2, 0.22, 0.1, 3.8, 0.52, 0.18, 7, 0.08, 0.06, 0.12)
  exportGlb('comet', m, MATERIALS)
}

fs.mkdirSync(OUT_DIR, { recursive: true })
buildISS()
buildCubeSat()
buildCommSat()
buildTelescope()
buildDebris()
buildComet()
