from datetime import datetime, timedelta, timezone
from math import atan2, cos, degrees, sin, sqrt

from sgp4.api import Satrec, jday
EARTH_RADIUS_KM = 6378.137
EARTH_FLATTENING = 1.0 / 298.257223563
EARTH_POLAR_RADIUS_KM = EARTH_RADIUS_KM * (1.0 - EARTH_FLATTENING)


def parse_timestamp(value: str | None) -> datetime:
    if not value:
        return datetime.now(timezone.utc)
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def datetime_to_timestamp_string(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def greenwich_sidereal_time(julian_date: float) -> float:
    days_since_j2000 = julian_date - 2451545.0
    centuries = days_since_j2000 / 36525.0
    degrees = (
        280.46061837
        + 360.98564736629 * days_since_j2000
        + 0.000387933 * centuries * centuries
        - centuries * centuries * centuries / 38710000.0
    )
    return (degrees % 360.0) * 3.141592653589793 / 180.0


def eci_to_geodetic(
    x: float,
    y: float,
    z: float,
    timestamp: datetime,
) -> tuple[float, float, float]:
    jd, fr = jday(
        timestamp.year,
        timestamp.month,
        timestamp.day,
        timestamp.hour,
        timestamp.minute,
        timestamp.second + timestamp.microsecond / 1_000_000,
    )
    gst = greenwich_sidereal_time(jd + fr)
    ecef_x = x * cos(gst) + y * sin(gst)
    ecef_y = -x * sin(gst) + y * cos(gst)
    ecef_z = z
    longitude = atan2(ecef_y, ecef_x)
    longitude = (longitude + 3.141592653589793) % (2 * 3.141592653589793) - 3.141592653589793
    eccentricity_squared = EARTH_FLATTENING * (2.0 - EARTH_FLATTENING)
    p = sqrt(ecef_x * ecef_x + ecef_y * ecef_y)
    latitude = atan2(ecef_z, p * (1.0 - eccentricity_squared))
    for _ in range(5):
        sin_latitude = sin(latitude)
        normal_radius = EARTH_RADIUS_KM / sqrt(
            1.0 - eccentricity_squared * sin_latitude * sin_latitude
        )
        latitude = atan2(
            ecef_z + eccentricity_squared * normal_radius * sin_latitude,
            p,
        )
    sin_latitude = sin(latitude)
    normal_radius = EARTH_RADIUS_KM / sqrt(
        1.0 - eccentricity_squared * sin_latitude * sin_latitude
    )
    altitude = p / cos(latitude) - normal_radius
    return degrees(latitude), degrees(longitude), altitude


def propagate_tle(line1: str, line2: str, timestamp: datetime | None = None) -> dict:
    timestamp = timestamp or datetime.now(timezone.utc)
    sat = Satrec.twoline2rv(line1, line2)
    jd, fr = jday(
        timestamp.year,
        timestamp.month,
        timestamp.day,
        timestamp.hour,
        timestamp.minute,
        timestamp.second + timestamp.microsecond / 1_000_000,
    )
    error_code, position, velocity = sat.sgp4(jd, fr)
    if error_code != 0:
        raise ValueError(f"SGP4 propagation failed with error code {error_code}")

    x, y, z = position
    vx, vy, vz = velocity
    latitude, longitude, altitude = eci_to_geodetic(x, y, z, timestamp)

    return {
        "timestamp": datetime_to_timestamp_string(timestamp),
        "latitude_deg": latitude,
        "longitude_deg": longitude,
        "altitude_km": altitude,
        "eci_x_km": x,
        "eci_y_km": y,
        "eci_z_km": z,
        "velocity_km_s": sqrt(vx * vx + vy * vy + vz * vz),
        "eci_vx_km_s": vx,
        "eci_vy_km_s": vy,
        "eci_vz_km_s": vz,
    }


def separation_km(a: dict, b: dict) -> float:
    return sqrt(
        (a["eci_x_km"] - b["eci_x_km"]) ** 2
        + (a["eci_y_km"] - b["eci_y_km"]) ** 2
        + (a["eci_z_km"] - b["eci_z_km"]) ** 2
    )


def orbital_period_minutes(line2: str) -> float:
    mean_motion_revolutions_per_day = float(line2[52:63])
    if mean_motion_revolutions_per_day <= 0:
        raise ValueError("TLE mean motion must be positive")
    return 1440.0 / mean_motion_revolutions_per_day


def propagate_trajectory(
    line1: str,
    line2: str,
    timestamp: datetime,
    sample_count: int,
) -> list[dict]:
    if sample_count < 2:
        return []
    period = orbital_period_minutes(line2)
    return [
        propagate_tle(
            line1,
            line2,
            timestamp + timedelta(minutes=period * index / sample_count),
        )
        for index in range(sample_count + 1)
    ]

