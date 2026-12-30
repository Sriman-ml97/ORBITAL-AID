from typing import Literal

from pydantic import BaseModel, Field


class Satellite(BaseModel):
    norad_id: int
    name: str
    line1: str
    line2: str
    object_type: Literal["satellite", "station", "debris"] = "satellite"
    source: str = "celestrak"


class Position(BaseModel):
    timestamp: str
    latitude_deg: float
    longitude_deg: float
    altitude_km: float
    eci_x_km: float
    eci_y_km: float
    eci_z_km: float
    velocity_km_s: float


class SatellitePosition(BaseModel):
    satellite: Satellite
    position: Position


class TrajectoryPoint(BaseModel):
    timestamp: str
    latitude_deg: float
    longitude_deg: float
    altitude_km: float


class SatelliteTrack(BaseModel):
    satellite: Satellite
    position: Position
    trajectory: list[TrajectoryPoint]


class SatelliteTracksResponse(BaseModel):
    timestamp: str
    source: str
    feed_provider: str = "CelesTrak"
    count: int
    skipped_count: int
    total_catalog_count: int = 0
    satellite_count: int = 0
    station_count: int = 0
    debris_count: int = 0
    tracks: list[SatelliteTrack]


class PropagationRequest(BaseModel):
    timestamp: str | None = None
    line1: str
    line2: str


class Conjunction(BaseModel):
    satellite_a_id: int
    satellite_a_name: str
    satellite_b_id: int
    satellite_b_name: str
    timestamp: str
    minimum_separation_km: float
    severity: str
    is_confirmed_collision_risk: bool = False
    relative_velocity_km_s: float | None = None
    closest_latitude_deg: float | None = None
    closest_longitude_deg: float | None = None
    closest_altitude_km: float | None = None
    satellite_a_latitude_deg: float | None = None
    satellite_a_longitude_deg: float | None = None
    satellite_a_altitude_km: float | None = None
    satellite_b_latitude_deg: float | None = None
    satellite_b_longitude_deg: float | None = None
    satellite_b_altitude_km: float | None = None


class ConjunctionReport(BaseModel):
    catalog_source: str
    threshold_km: float
    timestamp: str
    window_hours: float
    sampling_interval_minutes: int
    screened_object_count: int
    skipped_object_count: int
    catalog_truncated: bool
    sample_or_simulated: bool
    screening_disclaimer: str
    close_approaches: list[Conjunction]


class ManeuverSimulationRequest(BaseModel):
    norad_id: int = Field(gt=0)
    comparison_norad_id: int | None = Field(default=None, gt=0)
    timestamp: str | None = None
    delta_v_radial_m_s: float = Field(default=0, ge=-50, le=50, allow_inf_nan=False)
    delta_v_along_track_m_s: float = Field(default=0, ge=-50, le=50, allow_inf_nan=False)
    delta_v_cross_track_m_s: float = Field(default=0, ge=-50, le=50, allow_inf_nan=False)
    duration_hours: float = Field(default=6, ge=0.1, le=24, allow_inf_nan=False)
    sample_count: int = Field(default=48, ge=2, le=144)


class ManeuverPoint(BaseModel):
    timestamp: str
    latitude_deg: float
    longitude_deg: float
    altitude_km: float


class ManeuverSeparationPoint(BaseModel):
    timestamp: str
    separation_km: float


class ManeuverComparisonPoint(BaseModel):
    timestamp: str
    nominal_separation_km: float
    maneuvered_separation_km: float


class ManeuverSimulationResponse(BaseModel):
    catalog_source: str
    satellite: Satellite
    comparison_satellite: Satellite | None
    burn_time: str
    duration_hours: float
    delta_v_radial_m_s: float
    delta_v_along_track_m_s: float
    delta_v_cross_track_m_s: float
    delta_v_magnitude_m_s: float
    final_separation_km: float
    maximum_separation_km: float
    nominal_trajectory: list[ManeuverPoint]
    maneuvered_trajectory: list[ManeuverPoint]
    separation_trajectory: list[ManeuverSeparationPoint]
    comparison_trajectory: list[ManeuverComparisonPoint] | None
    nominal_minimum_separation_km: float | None
    nominal_closest_approach_time: str | None
    maneuvered_minimum_separation_km: float | None
    maneuvered_closest_approach_time: str | None
    simulation_model: str
    disclaimer: str

