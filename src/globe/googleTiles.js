import * as Cesium from 'cesium'

/**
 * Reads the Google Maps Platform API key strictly from Vite environment variables.
 * Never hardcode API keys in source files.
 */
export function getGoogleMapsApiKey() {
  const key = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim()
  if (!key || key === 'YOUR_REGENERATED_API_KEY') return ''
  return key
}

/**
 * Loads Google Photorealistic 3D Tiles via Cesium's official helper,
 * backed by https://tile.googleapis.com/v1/3dtiles/root.json.
 *
 * Returns a status object so callers can gracefully fall back to
 * NaturalEarthII / OpenStreetMap imagery when the key is missing or fails.
 */
export async function loadGooglePhotorealisticTiles(viewer) {
  const apiKey = getGoogleMapsApiKey()
  if (!apiKey) {
    return {
      ok: false,
      reason: 'missing_key',
      message: 'Google Maps API key not set (VITE_GOOGLE_MAPS_API_KEY). Using fallback Earth layer.',
      tileset: null,
    }
  }

  try {
    const tileset = await Cesium.createGooglePhotorealistic3DTileset(
      {
        key: apiKey,
        onlyUsingWithGoogleGeocoder: true,
      },
      {
        showCreditsOnScreen: true,
        maximumScreenSpaceError: 8,
        cacheBytes: 512 * 1024 * 1024,
        maximumCacheOverflowBytes: 256 * 1024 * 1024,
      },
    )

    if (!viewer || viewer.isDestroyed()) {
      if (!tileset.isDestroyed()) tileset.destroy()
      return { ok: false, reason: 'destroyed', message: 'Viewer destroyed.', tileset: null }
    }

    viewer.scene.primitives.add(tileset)
    return {
      ok: true,
      reason: 'loaded',
      message: 'Google Photorealistic 3D Tiles active.',
      tileset,
    }
  } catch (err) {
    const detail = err?.message || 'Unable to reach Google Map Tiles API.'
    console.warn('Google Photorealistic 3D Tiles unavailable; falling back:', err)
    return {
      ok: false,
      reason: 'api_error',
      message: `Google 3D Tiles fallback active (${detail}).`,
      tileset: null,
    }
  }
}

/**
 * Loads Google Maps 2D Satellite basemap + transparent layerRoadmap overlay
 * (real Google Maps place names, street names, highways, and landmarks).
 */
export async function loadGoogleHybrid2DProviders() {
  const apiKey = getGoogleMapsApiKey()
  if (!apiKey) return null

  const [satelliteProvider, labelsProvider] = await Promise.all([
    Cesium.Google2DImageryProvider.fromUrl({
      key: apiKey,
      mapType: 'satellite',
      language: 'en_US',
    }),
    Cesium.Google2DImageryProvider.fromUrl({
      key: apiKey,
      overlayLayerType: 'layerRoadmap',
      language: 'en_US',
    }),
  ])

  return { satelliteProvider, labelsProvider }
}
