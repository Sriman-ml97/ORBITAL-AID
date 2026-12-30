import * as Cesium from 'cesium'

export const MODEL_SPECS = {
  iss: {
    uri: '/models/iss.glb',
    label: 'SPACE STATION',
    scale: 18000,
    minimumPixelSize: 42,
    maximumScale: 32000,
    color: '#facc15',
  },
  telescope: {
    uri: '/models/telescope.glb',
    label: 'SPACE TELESCOPE',
    scale: 14000,
    minimumPixelSize: 34,
    maximumScale: 24000,
    color: '#38bdf8',
  },
  commsat: {
    uri: '/models/commsat.glb',
    label: 'COMM / NAV SAT',
    scale: 13000,
    minimumPixelSize: 30,
    maximumScale: 22000,
    color: '#e4e4e7',
  },
  cubesat: {
    uri: '/models/cubesat.glb',
    label: 'CUBESAT / LEO',
    scale: 12000,
    minimumPixelSize: 28,
    maximumScale: 20000,
    color: '#93c5fd',
  },
  debris: {
    uri: '/models/debris.glb',
    label: 'DEBRIS FRAGMENT',
    scale: 12000,
    minimumPixelSize: 26,
    maximumScale: 20000,
    color: '#ef4444',
    spinRate: 0.45,
  },
  comet: {
    uri: '/models/comet.glb',
    label: 'COMET / TAIL',
    scale: 22000,
    minimumPixelSize: 38,
    maximumScale: 36000,
    color: '#7dd3fc',
    spinRate: 0.12,
  },
}

const TELESCOPE_TOKENS = [
  'HST', 'HUBBLE', 'JWST', 'WEBB', 'CHANDRA', 'TESS', 'FERMI',
  'SWIFT', 'GAIA', 'KEPLER', 'SPITZER', 'XMM', 'NUSTAR', 'IXPE', 'EUCLID',
]

const CUBESAT_TOKENS = [
  'CUBESAT', 'FLOCK', 'DOVE', 'LEMUR', 'SPIRE', 'PLANET', 'ASTROCAST',
  'SWARM', 'KEPLER-', 'BRITE', 'AERO', '1U', '3U', '6U', '12U',
]

const COMET_TOKENS = ['COMET', 'HALLEY', 'NEOWISE', 'TSUCHINSHAN', 'C/20', 'P/20', '1P/', '67P']

export function classifySpacecraftModel(satellite) {
  const objType = satellite?.object_type || 'satellite'
  const upper = (satellite?.name || '').toUpperCase()

  if (objType === 'station') return 'iss'
  if (objType === 'debris') return 'debris'
  if (COMET_TOKENS.some((tok) => upper.includes(tok))) return 'comet'
  if (TELESCOPE_TOKENS.some((tok) => upper.includes(tok))) return 'telescope'
  if (CUBESAT_TOKENS.some((tok) => upper.includes(tok))) return 'cubesat'
  return 'commsat'
}

/**
 * Extracts real orbital parameters from backend-supplied TLE line1/line2.
 * Returns null fields if lines are unavailable or unparseable.
 */
export function parseTleMetadata(line1, line2) {
  const result = {
    inclinationDeg: null,
    eccentricity: null,
    meanMotionRevDay: null,
    periodMin: null,
    epochLabel: null,
  }
  if (typeof line2 === 'string' && line2.length >= 63) {
    const inc = Number.parseFloat(line2.slice(8, 16))
    const eccRaw = line2.slice(26, 33).trim()
    const mm = Number.parseFloat(line2.slice(52, 63))
    if (Number.isFinite(inc)) result.inclinationDeg = inc
    if (/^\d+$/.test(eccRaw)) result.eccentricity = Number.parseFloat(`0.${eccRaw}`)
    if (Number.isFinite(mm) && mm > 0) {
      result.meanMotionRevDay = mm
      result.periodMin = 1440 / mm
    }
  }
  if (typeof line1 === 'string' && line1.length >= 32) {
    const yr2 = Number.parseInt(line1.slice(18, 20), 10)
    const day = Number.parseFloat(line1.slice(20, 32))
    if (Number.isFinite(yr2) && Number.isFinite(day)) {
      const year = yr2 < 57 ? 2000 + yr2 : 1900 + yr2
      result.epochLabel = `${year} · D${day.toFixed(1)}`
    }
  }
  return result
}

export function buildTrackSampler(track) {
  const pts = track.trajectory && track.trajectory.length >= 2 ? track.trajectory : null
  if (!pts) {
    const pos = Cesium.Cartesian3.fromDegrees(
      track.position.longitude_deg,
      track.position.latitude_deg,
      track.position.altitude_km * 1000,
    )
    return {
      isStatic: true,
      staticPosition: pos,
      durationSeconds: 0,
      sample: () => ({ position: pos, velocityDir: null }),
    }
  }

  const property = new Cesium.SampledPositionProperty()
  property.setInterpolationOptions({
    interpolationDegree: pts.length >= 3 ? 2 : 1,
    interpolationAlgorithm: Cesium.LagrangePolynomialApproximation,
  })
  property.forwardExtrapolationType = Cesium.ExtrapolationType.HOLD
  property.backwardExtrapolationType = Cesium.ExtrapolationType.HOLD

  const startTime = Cesium.JulianDate.fromIso8601(pts[0].timestamp)
  const stopTime = Cesium.JulianDate.fromIso8601(pts[pts.length - 1].timestamp)
  const durationSeconds = Math.max(Cesium.JulianDate.secondsDifference(stopTime, startTime), 1)

  for (const pt of pts) {
    property.addSample(
      Cesium.JulianDate.fromIso8601(pt.timestamp),
      Cesium.Cartesian3.fromDegrees(pt.longitude_deg, pt.latitude_deg, pt.altitude_km * 1000),
    )
  }

  const scratchT = new Cesium.JulianDate()
  const scratchTNext = new Cesium.JulianDate()
  const scratchPos = new Cesium.Cartesian3()
  const scratchNext = new Cesium.Cartesian3()
  const scratchVel = new Cesium.Cartesian3()

  const fallbackPos = Cesium.Cartesian3.fromDegrees(
    track.position.longitude_deg,
    track.position.latitude_deg,
    track.position.altitude_km * 1000,
  )

  return {
    isStatic: false,
    startTime,
    durationSeconds,
    sample: (elapsedSeconds) => {
      const safeElapsed = Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0
      const wrapped = ((safeElapsed % durationSeconds) + durationSeconds) % durationSeconds
      Cesium.JulianDate.addSeconds(startTime, wrapped, scratchT)
      const position = property.getValue(scratchT, new Cesium.Cartesian3())
      if (
        !position
        || !Number.isFinite(position.x)
        || !Number.isFinite(position.y)
        || !Number.isFinite(position.z)
      ) {
        return {
          position: fallbackPos,
          velocityDir: null,
        }
      }

      const dt = Math.min(2.0, durationSeconds * 0.05)
      const nextWrapped = wrapped + dt <= durationSeconds ? wrapped + dt : Math.max(0, wrapped - dt)
      Cesium.JulianDate.addSeconds(startTime, nextWrapped, scratchTNext)
      const nextPos = property.getValue(scratchTNext, scratchNext)
      let velocityDir = null
      if (nextPos) {
        if (wrapped + dt <= durationSeconds) {
          Cesium.Cartesian3.subtract(nextPos, position, scratchVel)
        } else {
          Cesium.Cartesian3.subtract(position, nextPos, scratchVel)
        }
        if (Cesium.Cartesian3.magnitudeSquared(scratchVel) > 1e-6) {
          velocityDir = Cesium.Cartesian3.normalize(scratchVel, new Cesium.Cartesian3())
        }
      }
      Cesium.Cartesian3.clone(position, scratchPos)
      return { position, velocityDir }
    },
  }
}

const scratchRadial = new Cesium.Cartesian3()
const scratchSide = new Cesium.Cartesian3()
const scratchOrthoVel = new Cesium.Cartesian3()
const scratchMat3 = new Cesium.Matrix3()

export function computeVelocityOrientation(
  position,
  velocityDir,
  fallback = Cesium.Quaternion.IDENTITY,
  rollAngleRad = 0,
) {
  if (!position || !velocityDir) return fallback
  const radial = Cesium.Cartesian3.normalize(position, scratchRadial)
  const side = Cesium.Cartesian3.cross(radial, velocityDir, scratchSide)
  if (Cesium.Cartesian3.magnitudeSquared(side) < 1e-8) return fallback
  Cesium.Cartesian3.normalize(side, side)
  const orthoVel = Cesium.Cartesian3.cross(side, radial, scratchOrthoVel)
  Cesium.Cartesian3.normalize(orthoVel, orthoVel)

  // Columns: +X = velocity, +Y = lateral wingspan, +Z = zenith/radial
  Cesium.Matrix3.setColumn(scratchMat3, 0, orthoVel, scratchMat3)
  Cesium.Matrix3.setColumn(scratchMat3, 1, side, scratchMat3)
  Cesium.Matrix3.setColumn(scratchMat3, 2, radial, scratchMat3)
  const baseQuat = Cesium.Quaternion.fromRotationMatrix(scratchMat3)
  if (!rollAngleRad) return baseQuat
  const spinQuat = Cesium.Quaternion.fromAxisAngle(Cesium.Cartesian3.UNIT_X, rollAngleRad)
  return Cesium.Quaternion.multiply(baseQuat, spinQuat, new Cesium.Quaternion())
}

export function buildOrbitSegments(trajectory) {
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

export function buildTrajectoryPathPositions(trajectory) {
  if (!trajectory || trajectory.length < 2) return []
  return trajectory.map((pt) =>
    Cesium.Cartesian3.fromDegrees(pt.longitude_deg, pt.latitude_deg, pt.altitude_km * 1000),
  )
}
