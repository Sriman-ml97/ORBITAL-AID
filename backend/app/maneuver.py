from datetime import datetime, timedelta
from math import ceil, sqrt

from .orbital import datetime_to_timestamp_string, eci_to_geodetic, propagate_tle

EARTH_MU_KM3_S2 = 398600.4418
EARTH_EQUATORIAL_RADIUS_KM = 6378.137
EARTH_J2 = 1.08262668e-3
MAX_INTEGRATION_STEP_SECONDS = 10.0

Vector = tuple[float, float, float]
State = tuple[Vector, Vector]


def _add(a: Vector, b: Vector) -> Vector:
    return a[0] + b[0], a[1] + b[1], a[2] + b[2]


def _scale(vector: Vector, factor: float) -> Vector:
    return vector[0] * factor, vector[1] * factor, vector[2] * factor


def _cross(a: Vector, b: Vector) -> Vector:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _norm(vector: Vector) -> float:
    return sqrt(vector[0] ** 2 + vector[1] ** 2 + vector[2] ** 2)


def _unit(vector: Vector) -> Vector:
    magnitude = _norm(vector)
    if magnitude == 0:
        raise ValueError("Cannot construct an RTN frame from a zero-length vector.")
    return _scale(vector, 1.0 / magnitude)


def _acceleration(position: Vector) -> Vector:
    radius_squared = sum(component * component for component in position)
    if radius_squared == 0:
        raise ValueError("Cannot propagate a state at the Earth's center.")

    radius = sqrt(radius_squared)
    z_ratio_squared = position[2] ** 2 / radius_squared
    central_factor = -EARTH_MU_KM3_S2 / radius**3
    j2_factor = (
        1.5
        * EARTH_J2
        * EARTH_MU_KM3_S2
        * EARTH_EQUATORIAL_RADIUS_KM**2
        / radius**5
    )
    return (
        central_factor * position[0] + j2_factor * position[0] * (5 * z_ratio_squared - 1),
        central_factor * position[1] + j2_factor * position[1] * (5 * z_ratio_squared - 1),
        central_factor * position[2] + j2_factor * position[2] * (5 * z_ratio_squared - 3),
    )


def _derivative(state: State) -> State:
    position, velocity = state
    return velocity, _acceleration(position)


def _offset_state(state: State, derivative: State, factor: float) -> State:
    return (
        _add(state[0], _scale(derivative[0], factor)),
        _add(state[1], _scale(derivative[1], factor)),
    )


def _integrate_step(state: State, step_seconds: float) -> State:
    k1 = _derivative(state)
    k2 = _derivative(_offset_state(state, k1, step_seconds / 2))
    k3 = _derivative(_offset_state(state, k2, step_seconds / 2))
    k4 = _derivative(_offset_state(state, k3, step_seconds))

    position_increment = _scale(
        _add(_add(k1[0], _scale(k2[0], 2)), _add(_scale(k3[0], 2), k4[0])),
        step_seconds / 6,
    )
    velocity_increment = _scale(
        _add(_add(k1[1], _scale(k2[1], 2)), _add(_scale(k3[1], 2), k4[1])),
        step_seconds / 6,
    )
    return _add(state[0], position_increment), _add(state[1], velocity_increment)


def _integrate(state: State, duration_seconds: float) -> State:
    step_count = max(1, ceil(abs(duration_seconds) / MAX_INTEGRATION_STEP_SECONDS))
    step_seconds = duration_seconds / step_count
    for _ in range(step_count):
        state = _integrate_step(state, step_seconds)
    return state


def _point(state: State, timestamp: datetime) -> dict:
    latitude, longitude, altitude = eci_to_geodetic(
        state[0][0],
        state[0][1],
        state[0][2],
        timestamp,
    )
    return {
        "timestamp": datetime_to_timestamp_string(timestamp),
        "latitude_deg": latitude,
        "longitude_deg": longitude,
        "altitude_km": altitude,
    }


def _separation_km(a: State, b: State) -> float:
    return _norm(
        (
            a[0][0] - b[0][0],
            a[0][1] - b[0][1],
            a[0][2] - b[0][2],
        )
    )


def simulate_maneuver(
    line1: str,
    line2: str,
    burn_time: datetime,
    delta_v_radial_m_s: float,
    delta_v_along_track_m_s: float,
    delta_v_cross_track_m_s: float,
    duration_hours: float,
    sample_count: int,
    comparison_tle: tuple[str, str] | None = None,
) -> dict:
    initial_position = propagate_tle(line1, line2, burn_time)
    nominal_state: State = (
        (
            initial_position["eci_x_km"],
            initial_position["eci_y_km"],
            initial_position["eci_z_km"],
        ),
        (
            initial_position["eci_vx_km_s"],
            initial_position["eci_vy_km_s"],
            initial_position["eci_vz_km_s"],
        ),
    )

    radial = _unit(nominal_state[0])
    cross_track = _unit(_cross(nominal_state[0], nominal_state[1]))
    along_track = _cross(cross_track, radial)
    delta_v_eci_km_s = _add(
        _add(
            _scale(radial, delta_v_radial_m_s / 1000),
            _scale(along_track, delta_v_along_track_m_s / 1000),
        ),
        _scale(cross_track, delta_v_cross_track_m_s / 1000),
    )
    maneuvered_state: State = (
        nominal_state[0],
        _add(nominal_state[1], delta_v_eci_km_s),
    )

    duration_seconds = duration_hours * 3600
    sample_interval_seconds = duration_seconds / sample_count
    nominal_trajectory = [_point(nominal_state, burn_time)]
    maneuvered_trajectory = [_point(maneuvered_state, burn_time)]
    separations = [0.0]
    comparison_state: State | None = None
    comparison_trajectory = None
    nominal_minimum_separation = None
    nominal_closest_time = None
    maneuvered_minimum_separation = None
    maneuvered_closest_time = None
    if comparison_tle is not None:
        comparison_position = propagate_tle(*comparison_tle, burn_time)
        comparison_state = (
            (
                comparison_position["eci_x_km"],
                comparison_position["eci_y_km"],
                comparison_position["eci_z_km"],
            ),
            (
                comparison_position["eci_vx_km_s"],
                comparison_position["eci_vy_km_s"],
                comparison_position["eci_vz_km_s"],
            ),
        )
        comparison_trajectory = []
        nominal_minimum_separation = _separation_km(nominal_state, comparison_state)
        nominal_closest_time = burn_time
        maneuvered_minimum_separation = _separation_km(maneuvered_state, comparison_state)
        maneuvered_closest_time = burn_time
        comparison_trajectory.append({
            "timestamp": datetime_to_timestamp_string(burn_time),
            "nominal_separation_km": nominal_minimum_separation,
            "maneuvered_separation_km": maneuvered_minimum_separation,
        })

    for index in range(1, sample_count + 1):
        nominal_state = _integrate(nominal_state, sample_interval_seconds)
        maneuvered_state = _integrate(maneuvered_state, sample_interval_seconds)
        timestamp = burn_time + timedelta(seconds=sample_interval_seconds * index)
        if comparison_state is not None:
            comparison_state = _integrate(comparison_state, sample_interval_seconds)
            nominal_pair_separation = _separation_km(nominal_state, comparison_state)
            maneuvered_pair_separation = _separation_km(maneuvered_state, comparison_state)
            if nominal_pair_separation < nominal_minimum_separation:
                nominal_minimum_separation = nominal_pair_separation
                nominal_closest_time = timestamp
            if maneuvered_pair_separation < maneuvered_minimum_separation:
                maneuvered_minimum_separation = maneuvered_pair_separation
                maneuvered_closest_time = timestamp
            comparison_trajectory.append({
                "timestamp": datetime_to_timestamp_string(timestamp),
                "nominal_separation_km": nominal_pair_separation,
                "maneuvered_separation_km": maneuvered_pair_separation,
            })
        nominal_trajectory.append(_point(nominal_state, timestamp))
        maneuvered_trajectory.append(_point(maneuvered_state, timestamp))
        separations.append(_separation_km(nominal_state, maneuvered_state))

    delta_v_magnitude_m_s = sqrt(
        delta_v_radial_m_s**2
        + delta_v_along_track_m_s**2
        + delta_v_cross_track_m_s**2
    )
    return {
        "burn_time": burn_time.isoformat().replace("+00:00", "Z"),
        "duration_hours": duration_hours,
        "delta_v_radial_m_s": delta_v_radial_m_s,
        "delta_v_along_track_m_s": delta_v_along_track_m_s,
        "delta_v_cross_track_m_s": delta_v_cross_track_m_s,
        "delta_v_magnitude_m_s": delta_v_magnitude_m_s,
        "final_separation_km": separations[-1],
        "maximum_separation_km": max(separations),
        "nominal_trajectory": nominal_trajectory,
        "maneuvered_trajectory": maneuvered_trajectory,
        "separation_trajectory": [
            {
                "timestamp": point["timestamp"],
                "separation_km": separation,
            }
            for point, separation in zip(nominal_trajectory, separations)
        ],
        "comparison_trajectory": comparison_trajectory,
        "nominal_minimum_separation_km": nominal_minimum_separation,
        "nominal_closest_approach_time": (
            datetime_to_timestamp_string(nominal_closest_time)
            if nominal_closest_time is not None else None
        ),
        "maneuvered_minimum_separation_km": maneuvered_minimum_separation,
        "maneuvered_closest_approach_time": (
            datetime_to_timestamp_string(maneuvered_closest_time)
            if maneuvered_closest_time is not None else None
        ),
        "simulation_model": "SGP4 initial state; numerical Earth gravity plus J2 propagation",
        "disclaimer": (
            "Educational what-if simulation only. Uses an impulsive RTN delta-v and "
            "Earth gravity plus J2; excludes drag, third-body forces, solar radiation "
            "pressure, finite burns, uncertainty, and collision probability. TLE epoch "
            "age affects initial-state accuracy. Pairwise distances are screening only, "
            "not collision probabilities. "
            "Not for spacecraft operations."
        ),
    }
