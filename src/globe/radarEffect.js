import * as Cesium from 'cesium'

/**
 * Ground surveillance radar stations for visual radar sweep overlay.
 * Note: This is a visual radar simulation layer, distinct from SGP4 physical measurements.
 */
const RADAR_STATIONS = [
  { name: 'VANDENBERG SSA', lon: -120.57, lat: 34.74 },
  { name: 'FYLINGDALES BMEWS', lon: -0.67, lat: 54.36 },
  { name: 'CLEAR SFS ALASKA', lon: -149.19, lat: 64.29 },
  { name: 'KWAJALEIN RADAR', lon: 167.73, lat: 8.72 },
]

function sectorArcPositions(centerLon, centerLat, radiusKm, startBearingDeg, sweepDeg, steps = 18) {
  const positions = [Cesium.Cartesian3.fromDegrees(centerLon, centerLat, 22_000)]
  const earthRadiusKm = 6371.0
  const lat1 = Cesium.Math.toRadians(centerLat)
  const lon1 = Cesium.Math.toRadians(centerLon)
  const angDist = radiusKm / earthRadiusKm

  for (let i = 0; i <= steps; i += 1) {
    const bearing = Cesium.Math.toRadians(startBearingDeg + (sweepDeg * i) / steps)
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angDist) +
      Math.cos(lat1) * Math.sin(angDist) * Math.cos(bearing),
    )
    const lon2 = lon1 + Math.atan2(
      Math.sin(bearing) * Math.sin(angDist) * Math.cos(lat1),
      Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2),
    )
    positions.push(
      Cesium.Cartesian3.fromDegrees(
        Cesium.Math.toDegrees(lon2),
        Cesium.Math.toDegrees(lat2),
        22_000,
      ),
    )
  }
  positions.push(Cesium.Cartesian3.fromDegrees(centerLon, centerLat, 22_000))
  return positions
}

function ringPositions(centerLon, centerLat, radiusKm, steps = 48) {
  const positions = []
  const earthRadiusKm = 6371.0
  const lat1 = Cesium.Math.toRadians(centerLat)
  const lon1 = Cesium.Math.toRadians(centerLon)
  const angDist = radiusKm / earthRadiusKm

  for (let i = 0; i <= steps; i += 1) {
    const bearing = (i / steps) * Math.PI * 2
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angDist) +
      Math.cos(lat1) * Math.sin(angDist) * Math.cos(bearing),
    )
    const lon2 = lon1 + Math.atan2(
      Math.sin(bearing) * Math.sin(angDist) * Math.cos(lat1),
      Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2),
    )
    positions.push(
      Cesium.Cartesian3.fromDegrees(
        Cesium.Math.toDegrees(lon2),
        Cesium.Math.toDegrees(lat2),
        20_000,
      ),
    )
  }
  return positions
}

export function createRadarVisuals(viewer) {
  const entities = []
  const startMs = performance.now()

  // Global orbital sweep meridian beam (subtle aerospace yellow)
  const beamEntity = viewer.entities.add({
    polyline: {
      positions: new Cesium.CallbackProperty(() => {
        const elapsed = (performance.now() - startMs) / 1000
        const lon = ((elapsed * 18) % 360) - 180
        const pts = []
        for (let lat = -85; lat <= 85; lat += 10) {
          pts.push(Cesium.Cartesian3.fromDegrees(lon, lat, 45_000))
        }
        return pts
      }, false),
      width: 2.2,
      material: new Cesium.PolylineGlowMaterialProperty({
        glowPower: 0.35,
        color: Cesium.Color.fromCssColorString('#facc15').withAlpha(0.55),
      }),
    },
  })
  entities.push(beamEntity)

  RADAR_STATIONS.forEach((station, idx) => {
    const phase = idx * 1.4

    // Static outer surveillance footprint ring
    entities.push(
      viewer.entities.add({
        polyline: {
          positions: ringPositions(station.lon, station.lat, 1450),
          width: 1.0,
          material: Cesium.Color.fromCssColorString('#eab308').withAlpha(0.28),
        },
      }),
    )

    // Rotating subtle yellow scanning beam wedge
    entities.push(
      viewer.entities.add({
        polygon: {
          hierarchy: new Cesium.CallbackProperty(() => {
            const elapsed = (performance.now() - startMs) / 1000
            const bearing = (elapsed * 42 + idx * 90) % 360
            return new Cesium.PolygonHierarchy(
              sectorArcPositions(station.lon, station.lat, 1450, bearing, 34),
            )
          }, false),
          height: 22_000,
          material: Cesium.Color.fromCssColorString('#facc15').withAlpha(0.14),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString('#fde047').withAlpha(0.32),
        },
      }),
    )

    // Pulsing ground radar detection marker (visual simulation only)
    entities.push(
      viewer.entities.add({
        position: Cesium.Cartesian3.fromDegrees(station.lon, station.lat, 28_000),
        point: {
          color: new Cesium.CallbackProperty(() => {
            const t = (performance.now() - startMs) / 1000 + phase
            const alpha = 0.45 + 0.45 * Math.sin(t * 3.2)
            return Cesium.Color.fromCssColorString('#fbbf24').withAlpha(alpha)
          }, false),
          pixelSize: new Cesium.CallbackProperty(() => {
            const t = (performance.now() - startMs) / 1000 + phase
            return 5 + 3.5 * (0.5 + 0.5 * Math.sin(t * 3.2))
          }, false),
          outlineColor: Cesium.Color.fromCssColorString('#fef08a').withAlpha(0.65),
          outlineWidth: 1,
        },
      }),
    )
  })

  return {
    setVisible(visible) {
      for (const entity of entities) {
        entity.show = visible
      }
    },
    destroy() {
      if (!viewer.isDestroyed()) {
        for (const entity of entities) {
          viewer.entities.remove(entity)
        }
      }
    },
  }
}
