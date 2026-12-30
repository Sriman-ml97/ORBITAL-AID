"""
Dedicated astronomical data service for OrbitalAid Universe Explorer.

Kept strictly separate from Earth-orbiting SGP4 / CelesTrak logic in orbital.py & catalog.py.
Uses only free, public scientific APIs and curated open astronomical catalogs:
  - JPL Horizons API (https://ssd.jpl.nasa.gov/api/horizons.api)
  - JPL Small-Body Database API (https://ssd-api.jpl.nasa.gov/sbdb.api)
  - NASA Open APIs / APOD (https://api.nasa.gov/planetary/apod)
  - NASA Image & Video Library (https://images-api.nasa.gov/search)
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import time
from datetime import datetime, timedelta, timezone
from math import cos, pi, sin, sqrt
from typing import Any

import httpx

logger = logging.getLogger(__name__)

_CACHE: dict[str, tuple[float, Any]] = {}

HORIZONS_URL = "https://ssd.jpl.nasa.gov/api/horizons.api"
SBDB_URL = "https://ssd-api.jpl.nasa.gov/sbdb.api"
APOD_URL = "https://api.nasa.gov/planetary/apod"
NASA_IMAGES_URL = "https://images-api.nasa.gov/search"

AU_KM = 149_597_870.7

# Static physical & mean orbital reference metadata (JPL / NASA Planetary Fact Sheets)
PLANET_SPECS: list[dict[str, Any]] = [
    {
        "id": "sun",
        "name": "Sun",
        "horizons_id": "10",
        "category": "star",
        "radius_km": 696_340,
        "visual_radius": 3.4,
        "orbit_au": 0.0,
        "visual_orbit_r": 0.0,
        "period_days": 0.0,
        "inclination_deg": 0.0,
        "eccentricity": 0.0,
        "rotation_hours": 609.12,
        "moons_count": 0,
        "mass_kg": "1.989 × 10³⁰",
        "surface_temp": "5,500 °C (photosphere)",
        "description": "G2V main-sequence star containing 99.86% of the Solar System's mass.",
        "color": "#fbbf24",
    },
    {
        "id": "mercury",
        "name": "Mercury",
        "horizons_id": "199",
        "category": "planet",
        "radius_km": 2_439.7,
        "visual_radius": 0.42,
        "orbit_au": 0.387,
        "visual_orbit_r": 7.0,
        "period_days": 87.97,
        "inclination_deg": 7.0,
        "eccentricity": 0.2056,
        "rotation_hours": 1407.6,
        "moons_count": 0,
        "mass_kg": "3.30 × 10²³",
        "surface_temp": "-180 to 430 °C",
        "description": "Smallest and innermost terrestrial planet with a heavily cratered silicate crust.",
        "color": "#a8a29e",
    },
    {
        "id": "venus",
        "name": "Venus",
        "horizons_id": "299",
        "category": "planet",
        "radius_km": 6_051.8,
        "visual_radius": 0.78,
        "orbit_au": 0.723,
        "visual_orbit_r": 10.5,
        "period_days": 224.70,
        "inclination_deg": 3.39,
        "eccentricity": 0.0068,
        "rotation_hours": -5832.5,
        "moons_count": 0,
        "mass_kg": "4.87 × 10²⁴",
        "surface_temp": "465 °C",
        "description": "Shrouded in sulfuric acid clouds with a dense CO₂ atmosphere and retrograde spin.",
        "color": "#e9c46a",
    },
    {
        "id": "earth",
        "name": "Earth",
        "horizons_id": "399",
        "category": "planet",
        "radius_km": 6_371.0,
        "visual_radius": 0.86,
        "orbit_au": 1.0,
        "visual_orbit_r": 14.5,
        "period_days": 365.256,
        "inclination_deg": 0.0,
        "eccentricity": 0.0167,
        "rotation_hours": 23.93,
        "moons_count": 1,
        "mass_kg": "5.97 × 10²⁴",
        "surface_temp": "15 °C avg",
        "description": "Our home planet and the operational domain of OrbitalAid's SGP4 satellite tracking.",
        "color": "#38bdf8",
    },
    {
        "id": "moon",
        "name": "Moon",
        "horizons_id": "301",
        "parent_id": "earth",
        "category": "moon",
        "radius_km": 1_737.4,
        "visual_radius": 0.28,
        "orbit_au": 0.00257,
        "visual_orbit_r": 1.9,
        "period_days": 27.32,
        "inclination_deg": 5.145,
        "eccentricity": 0.0549,
        "rotation_hours": 655.7,
        "moons_count": 0,
        "mass_kg": "7.35 × 10²²",
        "surface_temp": "-173 to 127 °C",
        "description": "Earth's only natural satellite, tidally locked at ~384,400 km average distance.",
        "color": "#d4d4d8",
    },
    {
        "id": "mars",
        "name": "Mars",
        "horizons_id": "499",
        "category": "planet",
        "radius_km": 3_389.5,
        "visual_radius": 0.6,
        "orbit_au": 1.524,
        "visual_orbit_r": 19.2,
        "period_days": 686.98,
        "inclination_deg": 1.85,
        "eccentricity": 0.0934,
        "rotation_hours": 24.62,
        "moons_count": 2,
        "mass_kg": "6.42 × 10²³",
        "surface_temp": "-63 °C avg",
        "description": "The Red Planet, host to Olympus Mons, Valles Marineris, Phobos, and Deimos.",
        "color": "#e07a5f",
    },
    {
        "id": "jupiter",
        "name": "Jupiter",
        "horizons_id": "599",
        "category": "planet",
        "radius_km": 69_911,
        "visual_radius": 2.0,
        "orbit_au": 5.204,
        "visual_orbit_r": 29.0,
        "period_days": 4332.59,
        "inclination_deg": 1.3,
        "eccentricity": 0.0489,
        "rotation_hours": 9.93,
        "moons_count": 95,
        "mass_kg": "1.90 × 10²⁷",
        "surface_temp": "-110 °C (cloud tops)",
        "description": "Largest gas giant in the Solar System with banded ammonia clouds and the Great Red Spot.",
        "color": "#d4a373",
    },
    {
        "id": "saturn",
        "name": "Saturn",
        "horizons_id": "699",
        "category": "planet",
        "radius_km": 58_232,
        "visual_radius": 1.72,
        "orbit_au": 9.582,
        "visual_orbit_r": 39.0,
        "period_days": 10759.22,
        "inclination_deg": 2.49,
        "eccentricity": 0.0565,
        "rotation_hours": 10.7,
        "moons_count": 146,
        "mass_kg": "5.68 × 10²⁶",
        "surface_temp": "-140 °C (cloud tops)",
        "description": "Gas giant renowned for its expansive icy ring system and major moon Titan.",
        "color": "#e9d8a6",
        "has_rings": True,
    },
    {
        "id": "uranus",
        "name": "Uranus",
        "horizons_id": "799",
        "category": "planet",
        "radius_km": 25_362,
        "visual_radius": 1.15,
        "orbit_au": 19.201,
        "visual_orbit_r": 48.0,
        "period_days": 30688.5,
        "inclination_deg": 0.77,
        "eccentricity": 0.0457,
        "rotation_hours": -17.24,
        "moons_count": 28,
        "mass_kg": "8.68 × 10²⁵",
        "surface_temp": "-195 °C",
        "description": "Ice giant tilted ~98° on its side with a pale cyan methane-tinted atmosphere.",
        "color": "#7dd3fc",
        "has_rings": True,
    },
    {
        "id": "neptune",
        "name": "Neptune",
        "horizons_id": "899",
        "category": "planet",
        "radius_km": 24_622,
        "visual_radius": 1.12,
        "orbit_au": 30.047,
        "visual_orbit_r": 56.0,
        "period_days": 60195.0,
        "inclination_deg": 1.77,
        "eccentricity": 0.0113,
        "rotation_hours": 16.11,
        "moons_count": 16,
        "mass_kg": "1.02 × 10²⁶",
        "surface_temp": "-200 °C",
        "description": "Outermost major ice giant driven by supersonic winds up to 2,100 km/h.",
        "color": "#3b82f6",
    },
]

NOTABLE_SMALL_BODIES: list[dict[str, Any]] = [
    {"id": "1", "name": "1 Ceres", "kind": "asteroid", "classification": "Dwarf Planet / Main Belt (MBA)", "diameter_km": 939.4, "eccentricity": 0.0758, "inclination_deg": 10.59, "semi_major_axis_au": 2.767},
    {"id": "4", "name": "4 Vesta", "kind": "asteroid", "classification": "Main Belt Asteroid (MBA)", "diameter_km": 525.4, "eccentricity": 0.0887, "inclination_deg": 7.14, "semi_major_axis_au": 2.362},
    {"id": "2", "name": "2 Pallas", "kind": "asteroid", "classification": "Main Belt Asteroid (MBA)", "diameter_km": 512.0, "eccentricity": 0.2313, "inclination_deg": 34.84, "semi_major_axis_au": 2.773},
    {"id": "433", "name": "433 Eros", "kind": "asteroid", "classification": "Near-Earth Asteroid (Amor)", "diameter_km": 16.84, "eccentricity": 0.2229, "inclination_deg": 10.83, "semi_major_axis_au": 1.458},
    {"id": "101955", "name": "101955 Bennu", "kind": "asteroid", "classification": "NEO / PHA (Apollo)", "diameter_km": 0.49, "eccentricity": 0.2037, "inclination_deg": 6.03, "semi_major_axis_au": 1.126},
    {"id": "162173", "name": "162173 Ryugu", "kind": "asteroid", "classification": "NEO / PHA (Apollo)", "diameter_km": 0.896, "eccentricity": 0.1902, "inclination_deg": 5.88, "semi_major_axis_au": 1.19},
    {"id": "99942", "name": "99942 Apophis", "kind": "asteroid", "classification": "NEO / PHA (Aten)", "diameter_km": 0.34, "eccentricity": 0.1912, "inclination_deg": 3.33, "semi_major_axis_au": 0.922},
    {"id": "25143", "name": "25143 Itokawa", "kind": "asteroid", "classification": "NEO / PHA (Apollo)", "diameter_km": 0.33, "eccentricity": 0.2801, "inclination_deg": 1.62, "semi_major_axis_au": 1.324},
    {"id": "1P", "name": "1P/Halley", "kind": "comet", "classification": "Halley-type Comet (HTC)", "diameter_km": 11.0, "eccentricity": 0.9671, "inclination_deg": 162.26, "semi_major_axis_au": 17.834},
    {"id": "67P", "name": "67P/Churyumov-Gerasimenko", "kind": "comet", "classification": "Jupiter-family Comet (JFc)", "diameter_km": 4.1, "eccentricity": 0.641, "inclination_deg": 7.04, "semi_major_axis_au": 3.463},
    {"id": "C/2020 F3", "name": "C/2020 F3 (NEOWISE)", "kind": "comet", "classification": "Long-period Comet (COM)", "diameter_km": 5.0, "eccentricity": 0.9992, "inclination_deg": 128.94, "semi_major_axis_au": 358.0},
    {"id": "C/2023 A3", "name": "C/2023 A3 (Tsuchinshan-ATLAS)", "kind": "comet", "classification": "Hyperbolic / Long-period Comet", "diameter_km": None, "eccentricity": 1.0001, "inclination_deg": 139.11, "semi_major_axis_au": None},
    {"id": "2I", "name": "2I/Borisov", "kind": "comet", "classification": "Interstellar Comet (HYP)", "diameter_km": 1.0, "eccentricity": 3.357, "inclination_deg": 44.05, "semi_major_axis_au": -0.851},
]

# Curated open-source astronomical catalog (Hipparcos / Messier / NGC / EHT published values)
DEEP_SPACE_CATALOG: list[dict[str, Any]] = [
    # Nearby Stars
    {"id": "proxima-cen", "name": "Proxima Centauri", "category": "star", "distance_ly": 4.246, "spectral_or_class": "M5.5Ve Red Dwarf", "ra_deg": 217.43, "dec_deg": -62.68, "visual_mag": 11.13, "description": "Nearest known star to the Sun; hosts rocky exoplanet Proxima b.", "data_basis": "observed_catalog", "source": "Hipparcos / Gaia DR3"},
    {"id": "alpha-cen", "name": "Alpha Centauri A/B", "category": "star", "distance_ly": 4.344, "spectral_or_class": "G2V / K1V Binary", "ra_deg": 219.90, "dec_deg": -60.83, "visual_mag": -0.27, "description": "Closest Sun-like star system, third-brightest star in Earth's night sky.", "data_basis": "observed_catalog", "source": "Hipparcos"},
    {"id": "sirius", "name": "Sirius (Alpha CMa)", "category": "star", "distance_ly": 8.60, "spectral_or_class": "A1V + DA2 Binary", "ra_deg": 101.29, "dec_deg": -16.72, "visual_mag": -1.46, "description": "Brightest star in Earth's night sky with white dwarf companion Sirius B.", "data_basis": "observed_catalog", "source": "Hipparcos"},
    {"id": "tau-ceti", "name": "Tau Ceti", "category": "star", "distance_ly": 11.91, "spectral_or_class": "G8.5V Main Sequence", "ra_deg": 26.02, "dec_deg": -15.94, "visual_mag": 3.50, "description": "Nearby solar analogue with a prominent debris disk.", "data_basis": "observed_catalog", "source": "Hipparcos"},
    {"id": "vega", "name": "Vega (Alpha Lyr)", "category": "star", "distance_ly": 25.04, "spectral_or_class": "A0Va", "ra_deg": 279.23, "dec_deg": 38.78, "visual_mag": 0.03, "description": "Rapidly rotating blue-white photometric reference star in Lyra.", "data_basis": "observed_catalog", "source": "Hipparcos"},
    {"id": "trappist-1", "name": "TRAPPIST-1", "category": "star", "distance_ly": 40.66, "spectral_or_class": "M8V Ultra-cool Dwarf", "ra_deg": 346.62, "dec_deg": -5.04, "visual_mag": 18.8, "description": "Hosts seven known Earth-sized temperate terrestrial exoplanets.", "data_basis": "observed_catalog", "source": "Gaia DR3 / NASA Exoplanet Archive"},
    {"id": "betelgeuse", "name": "Betelgeuse (Alpha Ori)", "category": "star", "distance_ly": 548.0, "spectral_or_class": "M1-2 Red Supergiant", "ra_deg": 88.79, "dec_deg": 7.41, "visual_mag": 0.50, "description": "Evolved red supergiant in Orion, hundreds of times larger than the Sun.", "data_basis": "observed_catalog", "source": "Published Radio/Optical Astrometry"},
    {"id": "polaris", "name": "Polaris (Alpha UMi)", "category": "star", "distance_ly": 433.0, "spectral_or_class": "F7Ib Cepheid Variable", "ra_deg": 37.95, "dec_deg": 89.26, "visual_mag": 1.98, "description": "North Star triple system serving as celestial navigation pole marker.", "data_basis": "observed_catalog", "source": "Hipparcos"},
    # Star Clusters & Nebulae
    {"id": "m45-pleiades", "name": "Pleiades (M45)", "category": "cluster", "distance_ly": 444.0, "spectral_or_class": "Open Star Cluster", "ra_deg": 56.75, "dec_deg": 24.12, "visual_mag": 1.6, "description": "Young hot B-type open cluster surrounded by faint blue reflection dust.", "data_basis": "observed_catalog", "source": "Messier / Gaia DR3"},
    {"id": "m42-orion", "name": "Orion Nebula (M42)", "category": "nebula", "distance_ly": 1_344.0, "spectral_or_class": "H II Diffuse Emission Nebula", "ra_deg": 83.82, "dec_deg": -5.39, "visual_mag": 4.0, "description": "Closest massive star-forming region visible to the naked eye.", "data_basis": "observed_catalog", "source": "Messier / VLBA"},
    {"id": "m57-ring", "name": "Ring Nebula (M57)", "category": "nebula", "distance_ly": 2_567.0, "spectral_or_class": "Planetary Nebula", "ra_deg": 283.40, "dec_deg": 33.03, "visual_mag": 8.8, "description": "Glowing ionized shell expelled by an aging star evolving into a white dwarf.", "data_basis": "observed_catalog", "source": "Messier / Gaia DR3"},
    {"id": "m16-eagle", "name": "Eagle Nebula (M16)", "category": "nebula", "distance_ly": 5_700.0, "spectral_or_class": "Star-Forming Nebula & Cluster", "ra_deg": 274.70, "dec_deg": -13.80, "visual_mag": 6.0, "description": "Home to the iconic 'Pillars of Creation' interstellar gas columns.", "data_basis": "observed_catalog", "source": "Messier / NASA HST & JWST"},
    {"id": "m1-crab", "name": "Crab Nebula (M1)", "category": "nebula", "distance_ly": 6_500.0, "spectral_or_class": "Supernova Remnant (SN 1054)", "ra_deg": 83.63, "dec_deg": 22.01, "visual_mag": 8.4, "description": "Expanding supernova remnant powered by a rapidly spinning central pulsar.", "data_basis": "observed_catalog", "source": "Messier / Chandra / HST"},
    # Milky Way & Known Galaxies
    {"id": "milky-way", "name": "Milky Way Galaxy", "category": "galaxy", "distance_ly": 26_670.0, "spectral_or_class": "SBbc Barred Spiral (~105,700 ly)", "ra_deg": 266.42, "dec_deg": -29.01, "visual_mag": None, "description": "Our home barred spiral galaxy containing 100–400 billion stars. Distance shown is to the Galactic Center.", "data_basis": "observed_catalog", "source": "GRAVITY / Gaia"},
    {"id": "lmc", "name": "Large Magellanic Cloud", "category": "galaxy", "distance_ly": 163_000.0, "spectral_or_class": "SB(s)m Satellite Galaxy", "ra_deg": 80.89, "dec_deg": -69.76, "visual_mag": 0.9, "description": "Largest active satellite galaxy orbiting the Milky Way.", "data_basis": "observed_catalog", "source": "NED / NASA"},
    {"id": "smc", "name": "Small Magellanic Cloud", "category": "galaxy", "distance_ly": 200_000.0, "spectral_or_class": "SB(s)m pec Dwarf Galaxy", "ra_deg": 13.19, "dec_deg": -72.83, "visual_mag": 2.7, "description": "Irregular dwarf satellite galaxy paired with the LMC.", "data_basis": "observed_catalog", "source": "NED / NASA"},
    {"id": "m31-andromeda", "name": "Andromeda Galaxy (M31)", "category": "galaxy", "distance_ly": 2_537_000.0, "spectral_or_class": "SA(s)b Spiral Galaxy", "ra_deg": 10.68, "dec_deg": 41.27, "visual_mag": 3.44, "description": "Nearest major spiral galaxy to the Milky Way in the Local Group.", "data_basis": "observed_catalog", "source": "Messier / NED"},
    {"id": "m33-triangulum", "name": "Triangulum Galaxy (M33)", "category": "galaxy", "distance_ly": 2_730_000.0, "spectral_or_class": "SA(s)cd Spiral Galaxy", "ra_deg": 23.46, "dec_deg": 30.66, "visual_mag": 5.72, "description": "Third-largest member of the Local Group behind Andromeda and Milky Way.", "data_basis": "observed_catalog", "source": "Messier / NED"},
    {"id": "m51-whirlpool", "name": "Whirlpool Galaxy (M51)", "category": "galaxy", "distance_ly": 23_500_000.0, "spectral_or_class": "SA(s)bc Grand-Design Spiral", "ra_deg": 202.47, "dec_deg": 47.20, "visual_mag": 8.4, "description": "Classic interacting grand-design spiral galaxy in Canes Venatici.", "data_basis": "observed_catalog", "source": "Messier / NASA"},
    {"id": "m104-sombrero", "name": "Sombrero Galaxy (M104)", "category": "galaxy", "distance_ly": 29_350_000.0, "spectral_or_class": "SA(s)a Edge-On Spiral", "ra_deg": 189.99, "dec_deg": -11.62, "visual_mag": 8.0, "description": "Bright bulge and symmetric equatorial dust lane spanning ~50,000 ly.", "data_basis": "observed_catalog", "source": "Messier / NASA"},
    # Black Holes (reliable published mass/distance measurements)
    {"id": "cygnus-x1", "name": "Cygnus X-1", "category": "black_hole", "distance_ly": 7_200.0, "spectral_or_class": "Stellar-Mass Black Hole (~21 M☉)", "ra_deg": 299.59, "dec_deg": 35.20, "visual_mag": 8.95, "description": "Well-studied X-ray binary black hole accreting matter from blue supergiant HDE 226868.", "data_basis": "observed_catalog", "source": "VLBA / Miller-Jones et al."},
    {"id": "sgr-a-star", "name": "Sagittarius A*", "category": "black_hole", "distance_ly": 26_670.0, "spectral_or_class": "Supermassive Black Hole (~4.15×10⁶ M☉)", "ra_deg": 266.42, "dec_deg": -29.01, "visual_mag": None, "description": "Central supermassive black hole of the Milky Way, directly imaged by EHT.", "data_basis": "observed_catalog", "source": "Event Horizon Telescope / GRAVITY"},
    {"id": "m87-star", "name": "M87* (Virgo A)", "category": "black_hole", "distance_ly": 53_500_000.0, "spectral_or_class": "Supermassive Black Hole (~6.5×10⁹ M☉)", "ra_deg": 187.71, "dec_deg": 12.39, "visual_mag": None, "description": "First black hole ever directly imaged by the Event Horizon Telescope (2019).", "data_basis": "observed_catalog", "source": "Event Horizon Telescope"},
]


def _cache_get(key: str, ttl_seconds: float) -> Any | None:
    entry = _CACHE.get(key)
    if entry and (time.monotonic() - entry[0]) < ttl_seconds:
        return entry[1]
    return None


def _cache_set(key: str, value: Any) -> Any:
    _CACHE[key] = (time.monotonic(), value)
    return value


def _parse_horizons_vectors(text: str) -> dict[str, float] | None:
    """Parse X, Y, Z, VX, VY, VZ from a JPL Horizons $$SOE ... $$EOE vector block."""
    match = re.search(r"\$\$SOE(.*?)\$\$EOE", text, flags=re.DOTALL)
    if not match:
        return None
    block = match.group(1)

    def grab(pattern: str) -> float | None:
        m = re.search(pattern, block)
        return float(m.group(1)) if m else None

    x = grab(r"X\s*=\s*([+-]?\d+\.\d+E[+-]\d+)")
    y = grab(r"Y\s*=\s*([+-]?\d+\.\d+E[+-]\d+)")
    z = grab(r"Z\s*=\s*([+-]?\d+\.\d+E[+-]\d+)")
    vx = grab(r"VX\s*=\s*([+-]?\d+\.\d+E[+-]\d+)")
    vy = grab(r"VY\s*=\s*([+-]?\d+\.\d+E[+-]\d+)")
    vz = grab(r"VZ\s*=\s*([+-]?\d+\.\d+E[+-]\d+)")
    if None in (x, y, z):
        return None
    return {
        "x_au": x,
        "y_au": y,
        "z_au": z,
        "vx_au_d": vx or 0.0,
        "vy_au_d": vy or 0.0,
        "vz_au_d": vz or 0.0,
        "distance_au": sqrt(x * x + y * y + z * z),
        "distance_km": sqrt(x * x + y * y + z * z) * AU_KM,
    }


def _kepler_reference_vector(spec: dict[str, Any], dt: datetime) -> dict[str, float]:
    """Circular/inclined mean-motion reference vector used ONLY when Horizons is unreachable."""
    if spec["period_days"] <= 0:
        return {"x_au": 0.0, "y_au": 0.0, "z_au": 0.0, "distance_au": 0.0, "distance_km": 0.0}
    j2000 = datetime(2000, 1, 1, 12, 0, tzinfo=timezone.utc)
    days = (dt - j2000).total_seconds() / 86400.0
    angle = (2 * pi * days / spec["period_days"]) % (2 * pi)
    inc = spec["inclination_deg"] * pi / 180.0
    r = spec["orbit_au"]
    x = r * cos(angle)
    y = r * sin(angle) * cos(inc)
    z = r * sin(angle) * sin(inc)
    return {
        "x_au": x,
        "y_au": y,
        "z_au": z,
        "vx_au_d": 0.0,
        "vy_au_d": 0.0,
        "vz_au_d": 0.0,
        "distance_au": r,
        "distance_km": r * AU_KM,
    }


async def _fetch_horizons_body(
    client: httpx.AsyncClient,
    spec: dict[str, Any],
    start_str: str,
    stop_str: str,
) -> dict[str, Any] | None:
    if spec["id"] == "sun":
        return {"x_au": 0.0, "y_au": 0.0, "z_au": 0.0, "vx_au_d": 0.0, "vy_au_d": 0.0, "vz_au_d": 0.0, "distance_au": 0.0, "distance_km": 0.0}

    center = "'500@399'" if spec["id"] == "moon" else "'500@10'"
    params = {
        "format": "text",
        "COMMAND": f"'{spec['horizons_id']}'",
        "OBJ_DATA": "'NO'",
        "MAKE_EPHEM": "'YES'",
        "EPHEM_TYPE": "'VECTORS'",
        "CENTER": center,
        "START_TIME": f"'{start_str}'",
        "STOP_TIME": f"'{stop_str}'",
        "STEP_SIZE": "'1 d'",
        "OUT_UNITS": "'AU-D'",
        "REF_PLANE": "'ECLIPTIC'",
    }
    try:
        resp = await client.get(HORIZONS_URL, params=params)
        resp.raise_for_status()
        return _parse_horizons_vectors(resp.text)
    except httpx.HTTPError as exc:
        logger.warning("JPL Horizons request failed for %s: %s", spec["name"], exc)
        return None


async def fetch_solar_system_ephemeris(timestamp_iso: str | None = None) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    if timestamp_iso:
        try:
            dt = datetime.fromisoformat(timestamp_iso.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            dt = dt.astimezone(timezone.utc)
        except ValueError:
            dt = now
    else:
        dt = now

    date_key = dt.strftime("%Y-%m-%d")
    cache_key = f"ephemeris:{date_key}"
    cached = _cache_get(cache_key, ttl_seconds=3600 * 6)
    if cached is not None:
        return cached

    start_str = dt.strftime("%Y-%m-%d")
    stop_str = (dt + timedelta(days=1)).strftime("%Y-%m-%d")

    live_count = 0
    bodies: list[dict[str, Any]] = []
    sem = asyncio.Semaphore(3)

    async def _bounded_fetch(spec: dict[str, Any]):
        async with sem:
            return await _fetch_horizons_body(client, spec, start_str, stop_str)

    async with httpx.AsyncClient(timeout=httpx.Timeout(12.0, connect=4.0)) as client:
        results = await asyncio.gather(
            *[_bounded_fetch(spec) for spec in PLANET_SPECS],
            return_exceptions=True,
        )

    for spec, res in zip(PLANET_SPECS, results):
        if isinstance(res, dict):
            vec = res
            data_basis = "calculated_ephemeris" if spec["id"] != "sun" else "reference_origin"
            if spec["id"] != "sun":
                live_count += 1
        else:
            vec = _kepler_reference_vector(spec, dt)
            data_basis = "keplerian_reference"

        bodies.append({
            **spec,
            "position": vec,
            "data_basis": data_basis,
            "source": "JPL Horizons API" if data_basis == "calculated_ephemeris" else "NASA Mean Orbital Reference",
        })

    payload = {
        "timestamp": dt.isoformat().replace("+00:00", "Z"),
        "source": "JPL Horizons" if live_count > 0 else "Mean Orbital Reference (Horizons unavailable)",
        "horizons_live_count": live_count,
        "total_bodies": len(bodies),
        "scale_note": "Planetary radii and orbital distances are compressed for 3D visualization (NOT TO SCALE).",
        "bodies": bodies,
    }
    return _cache_set(cache_key, payload)


def list_notable_small_bodies() -> dict[str, Any]:
    return {
        "count": len(NOTABLE_SMALL_BODIES),
        "source": "JPL Small-Body Database (curated starter list)",
        "items": NOTABLE_SMALL_BODIES,
    }


async def fetch_small_body(query: str) -> dict[str, Any]:
    clean = query.strip()
    if not clean:
        raise ValueError("Search query cannot be empty.")

    cache_key = f"sbdb:{clean.lower()}"
    cached = _cache_get(cache_key, ttl_seconds=3600 * 6)
    if cached is not None:
        return cached

    async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=4.0)) as client:
        resp = await client.get(SBDB_URL, params={"sstr": clean, "phys-par": "true"})
        resp.raise_for_status()
        data = resp.json()

    obj = data.get("object")
    if not obj:
        raise LookupError(data.get("message") or f"No small body found for '{clean}'.")

    orbit = data.get("orbit", {})
    elements = {el.get("name"): el.get("value") for el in orbit.get("elements", []) if isinstance(el, dict)}
    phys = {p.get("name"): {"value": p.get("value"), "units": p.get("units")} for p in data.get("phys_par", []) if isinstance(p, dict)}

    def to_float(v: Any) -> float | None:
        try:
            return float(v)
        except (TypeError, ValueError):
            return None

    payload = {
        "fullname": obj.get("fullname") or clean,
        "des": obj.get("des"),
        "spkid": obj.get("spkid"),
        "kind": "comet" if str(obj.get("kind", "")).startswith("c") else "asteroid",
        "neo": bool(obj.get("neo")),
        "pha": bool(obj.get("pha")),
        "orbit_class": (obj.get("orbit_class") or {}).get("name") or obj.get("orbit_class"),
        "epoch": orbit.get("epoch"),
        "elements": {
            "eccentricity": to_float(elements.get("e")),
            "semi_major_axis_au": to_float(elements.get("a")),
            "perihelion_au": to_float(elements.get("q")),
            "aphelion_au": to_float(elements.get("ad")),
            "inclination_deg": to_float(elements.get("i")),
            "asc_node_deg": to_float(elements.get("om")),
            "arg_peri_deg": to_float(elements.get("w")),
            "period_days": to_float(elements.get("per")),
        },
        "physical": {
            "diameter_km": to_float((phys.get("diameter") or {}).get("value")),
            "abs_magnitude_h": to_float((phys.get("H") or {}).get("value")),
            "rotation_period_h": to_float((phys.get("rot_per") or {}).get("value")),
            "albedo": to_float((phys.get("albedo") or {}).get("value")),
        },
        "data_basis": "calculated_ephemeris",
        "source": "JPL Small-Body Database API (ssd-api.jpl.nasa.gov)",
    }
    return _cache_set(cache_key, payload)


async def fetch_nasa_apod() -> dict[str, Any]:
    cache_key = "nasa:apod"
    cached = _cache_get(cache_key, ttl_seconds=3600 * 4)
    if cached is not None:
        return cached

    api_key = os.environ.get("NASA_API_KEY") or "DEMO_KEY"
    async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=4.0)) as client:
        resp = await client.get(APOD_URL, params={"api_key": api_key})
        resp.raise_for_status()
        data = resp.json()

    payload = {
        "title": data.get("title"),
        "date": data.get("date"),
        "explanation": data.get("explanation"),
        "media_type": data.get("media_type"),
        "url": data.get("url"),
        "copyright": data.get("copyright"),
        "source": "NASA Astronomy Picture of the Day (api.nasa.gov)",
    }
    return _cache_set(cache_key, payload)


async def search_nasa_images(query: str, limit: int = 6) -> dict[str, Any]:
    clean = query.strip()
    cache_key = f"nasa:img:{clean.lower()}:{limit}"
    cached = _cache_get(cache_key, ttl_seconds=3600 * 6)
    if cached is not None:
        return cached

    async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=4.0)) as client:
        resp = await client.get(
            NASA_IMAGES_URL,
            params={"q": clean, "media_type": "image", "page_size": max(1, min(limit, 12))},
        )
        resp.raise_for_status()
        data = resp.json()

    items = []
    for raw in data.get("collection", {}).get("items", [])[:limit]:
        meta = (raw.get("data") or [{}])[0]
        link = (raw.get("links") or [{}])[0]
        items.append({
            "title": meta.get("title"),
            "description": (meta.get("description") or "")[:240],
            "date_created": meta.get("date_created"),
            "center": meta.get("center"),
            "nasa_id": meta.get("nasa_id"),
            "thumb_url": link.get("href"),
        })

    payload = {
        "query": clean,
        "count": len(items),
        "source": "NASA Image and Video Library (images-api.nasa.gov)",
        "items": items,
    }
    return _cache_set(cache_key, payload)


def get_deep_space_catalog() -> dict[str, Any]:
    return {
        "count": len(DEEP_SPACE_CATALOG),
        "note": (
            "Representative open-source catalog of nearby stars, Messier/NGC nebulae & clusters, "
            "known galaxies, and published black holes. Deep-space 3D layout uses radial/galactic "
            "coordinates compressed logarithmically for exploration (NOT TO SCALE)."
        ),
        "items": DEEP_SPACE_CATALOG,
    }
