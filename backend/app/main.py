import json
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from math import ceil, sqrt
from typing import Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware

from .catalog import (
    fetch_celestrak,
    get_last_feed_provider,
    parse_three_line_tle,
    parse_tle_csv,
)
from .config import get_settings
from .database import (
    connection,
    imported_catalog_status,
    initialize_database,
    load_imported_satellites,
    replace_imported_satellites,
)
from .maneuver import simulate_maneuver
from .universe import (
    fetch_nasa_apod,
    fetch_small_body,
    fetch_solar_system_ephemeris,
    get_deep_space_catalog,
    list_notable_small_bodies,
    search_nasa_images,
)
from .models import (
    Conjunction,
    ConjunctionReport,
    ManeuverSimulationRequest,
    ManeuverSimulationResponse,
    PropagationRequest,
    SatellitePosition,
    Satellite,
    SatelliteTrack,
    SatelliteTracksResponse,
    TrajectoryPoint,
)
from .orbital import (
    datetime_to_timestamp_string,
    eci_to_geodetic,
    parse_timestamp,
    propagate_tle,
    propagate_trajectory,
    separation_km,
)

@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_database()
    yield


app = FastAPI(
    title="OrbitalAid API",
    version="1.0.0",
    description="TLE/SGP4 propagation and distance-based conjunction screening.",
    lifespan=lifespan,
)

settings = get_settings()
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "sgp4": "available", "data_source": "CelesTrak"}


@app.get("/api/satellites")
async def satellites(category: str = "active", limit: int = Query(default=100, ge=1, le=1000)):
    try:
        records = await fetch_celestrak(category)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    selected = records[:limit]
    with connection() as conn:
        conn.execute(
            "INSERT INTO catalog_snapshots (captured_at, source, satellite_count) VALUES (?, ?, ?)",
            (datetime.now(timezone.utc).isoformat(), "CelesTrak", len(records)),
        )
    return {"count": len(records), "satellites": selected}


@app.get("/api/catalogs/uploaded")
def uploaded_catalog_status():
    return imported_catalog_status()


@app.post("/api/catalogs/upload")
async def upload_tle_catalog(request: Request):
    content = await request.body()
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="TLE file must be 5 MB or smaller.")
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="TLE file must be UTF-8 text.") from exc

    records = parse_three_line_tle(text, source="uploaded")
    if not records:
        records = [
            satellite.model_copy(update={"source": "uploaded"})
            for satellite in parse_tle_csv(text)
        ]
    if not records:
        raise HTTPException(
            status_code=422,
            detail="No usable TLE records found. Upload a named 3-line TLE, 2-line TLE, or CelesTrak CSV file.",
        )
    if len({satellite.norad_id for satellite in records}) != len(records):
        raise HTTPException(status_code=422, detail="TLE file contains duplicate catalog IDs.")

    imported_at = replace_imported_satellites(records)
    return {"source": "uploaded", "count": len(records), "imported_at": imported_at}


async def resolve_catalog(source: Literal["celestrak", "uploaded"], category: str = "active"):
    if source == "uploaded":
        records = load_imported_satellites()
        if not records:
            raise HTTPException(status_code=404, detail="No uploaded TLE catalog is available.")
        return records
    try:
        return await fetch_celestrak(category)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/propagate", response_model=SatellitePosition)
async def propagate(request: PropagationRequest):
    timestamp = parse_timestamp(request.timestamp)
    try:
        position = propagate_tle(request.line1, request.line2, timestamp)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=f"Unable to propagate TLE: {exc}") from exc

    return SatellitePosition(
        satellite={
            "norad_id": int(request.line1[2:7]),
            "name": "Selected satellite",
            "line1": request.line1,
            "line2": request.line2,
        },
        position=position,
    )


@app.post("/api/maneuvers/simulate", response_model=ManeuverSimulationResponse)
async def maneuver_simulation(
    request: ManeuverSimulationRequest,
    source: Literal["celestrak", "uploaded"] = "celestrak",
    category: str = "all",
):
    catalog = await resolve_catalog(source, category)
    satellite = next(
        (record for record in catalog if record.norad_id == request.norad_id),
        None,
    )
    if satellite is None:
        raise HTTPException(
            status_code=404,
            detail=f"Satellite {request.norad_id} is not in the selected catalog.",
        )
    comparison_satellite = None
    comparison_tle = None
    if request.comparison_norad_id is not None:
        if request.comparison_norad_id == request.norad_id:
            raise HTTPException(status_code=422, detail="Choose a different comparison satellite.")
        comparison_satellite = next(
            (record for record in catalog if record.norad_id == request.comparison_norad_id),
            None,
        )
        if comparison_satellite is None:
            raise HTTPException(
                status_code=404,
                detail=f"Comparison satellite {request.comparison_norad_id} is not in the selected catalog.",
            )
        comparison_tle = (comparison_satellite.line1, comparison_satellite.line2)

    try:
        burn_time = parse_timestamp(request.timestamp)
        simulation = simulate_maneuver(
            satellite.line1,
            satellite.line2,
            burn_time,
            request.delta_v_radial_m_s,
            request.delta_v_along_track_m_s,
            request.delta_v_cross_track_m_s,
            request.duration_hours,
            request.sample_count,
            comparison_tle,
        )
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=f"Unable to simulate maneuver: {exc}") from exc

    return {
        "catalog_source": source,
        "satellite": satellite,
        "comparison_satellite": comparison_satellite,
        **simulation,
    }


@app.get("/api/tracks", response_model=SatelliteTracksResponse)
async def satellite_tracks(
    category: str = "all",
    source: Literal["celestrak", "uploaded"] = "celestrak",
    limit: int = Query(default=250, ge=1, le=500),
    trajectory_points: int = Query(default=24, ge=0, le=64),
    timestamp: str | None = None,
):
    catalog = await resolve_catalog(source, category)
    feed_provider = "Uploaded TLE" if source == "uploaded" else get_last_feed_provider()

    analysis_time = parse_timestamp(timestamp)
    tracks: list[SatelliteTrack] = []
    skipped_count = 0
    for satellite in catalog[:limit]:
        try:
            position = propagate_tle(satellite.line1, satellite.line2, analysis_time)
            trajectory = propagate_trajectory(
                satellite.line1,
                satellite.line2,
                analysis_time,
                trajectory_points,
            )
        except (ValueError, TypeError):
            skipped_count += 1
            continue

        tracks.append(
            SatelliteTrack(
                satellite=satellite,
                position=position,
                trajectory=[
                    TrajectoryPoint(
                        timestamp=point["timestamp"],
                        latitude_deg=point["latitude_deg"],
                        longitude_deg=point["longitude_deg"],
                        altitude_km=point["altitude_km"],
                    )
                    for point in trajectory
                ],
            )
        )

    satellite_count = sum(1 for t in tracks if t.satellite.object_type == "satellite")
    station_count = sum(1 for t in tracks if t.satellite.object_type == "station")
    debris_count = sum(1 for t in tracks if t.satellite.object_type == "debris")

    with connection() as conn:
        conn.execute(
            "INSERT INTO catalog_snapshots (captured_at, source, satellite_count) VALUES (?, ?, ?)",
            (
                datetime.now(timezone.utc).isoformat(),
                feed_provider,
                len(tracks),
            ),
        )
    return SatelliteTracksResponse(
        timestamp=datetime_to_timestamp_string(analysis_time),
        source=source,
        feed_provider=feed_provider,
        count=len(tracks),
        skipped_count=skipped_count,
        total_catalog_count=len(catalog),
        satellite_count=satellite_count,
        station_count=station_count,
        debris_count=debris_count,
        tracks=tracks,
    )


@app.post("/api/conjunctions", response_model=ConjunctionReport)
async def conjunctions(
    source: Literal["celestrak", "uploaded"] = "celestrak",
    category: str = "all",
    timestamp: str | None = None,
    threshold_km: float = Query(default=None, ge=0.1),
    window_hours: float = Query(default=24, ge=1, le=72),
    step_minutes: int = Query(default=10, ge=5, le=60),
):
    effective_threshold = threshold_km if threshold_km is not None else settings.conjunction_threshold_km
    catalog = await resolve_catalog(source, category)

    try:
        analysis_time = parse_timestamp(timestamp)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Invalid analysis timestamp: {exc}") from exc

    candidates = catalog[:100]
    window_minutes = window_hours * 60
    sample_count = ceil(window_minutes / step_minutes)
    sample_times = [
        analysis_time + timedelta(minutes=min(index * step_minutes, window_minutes))
        for index in range(sample_count + 1)
    ]
    propagated: list[tuple[Satellite, list[dict]]] = []
    skipped_count = 0
    for satellite in candidates:
        try:
            positions = [
                propagate_tle(satellite.line1, satellite.line2, sample_time)
                for sample_time in sample_times
            ]
        except (ValueError, TypeError):
            skipped_count += 1
            continue
        propagated.append((satellite, positions))

    close_approaches: list[Conjunction] = []
    for first_index, (first, first_positions) in enumerate(propagated):
        for second, second_positions in propagated[first_index + 1:]:
            closest_distance = float("inf")
            closest_time = analysis_time
            closest_first_pos = None
            closest_second_pos = None
            for sample_time, first_position, second_position in zip(
                sample_times,
                first_positions,
                second_positions,
            ):
                distance = separation_km(first_position, second_position)
                if distance < closest_distance:
                    closest_distance = distance
                    closest_time = sample_time
                    closest_first_pos = first_position
                    closest_second_pos = second_position
            if closest_distance <= effective_threshold:
                rel_vel = None
                mid_lat = None
                mid_lon = None
                mid_alt = None
                if closest_first_pos is not None and closest_second_pos is not None:
                    dvx = closest_first_pos["eci_vx_km_s"] - closest_second_pos["eci_vx_km_s"]
                    dvy = closest_first_pos["eci_vy_km_s"] - closest_second_pos["eci_vy_km_s"]
                    dvz = closest_first_pos["eci_vz_km_s"] - closest_second_pos["eci_vz_km_s"]
                    rel_vel = round(sqrt(dvx * dvx + dvy * dvy + dvz * dvz), 3)
                    mid_x = 0.5 * (closest_first_pos["eci_x_km"] + closest_second_pos["eci_x_km"])
                    mid_y = 0.5 * (closest_first_pos["eci_y_km"] + closest_second_pos["eci_y_km"])
                    mid_z = 0.5 * (closest_first_pos["eci_z_km"] + closest_second_pos["eci_z_km"])
                    mid_lat, mid_lon, mid_alt = eci_to_geodetic(mid_x, mid_y, mid_z, closest_time)

                close_approaches.append(
                    Conjunction(
                        satellite_a_id=first.norad_id,
                        satellite_a_name=first.name,
                        satellite_b_id=second.norad_id,
                        satellite_b_name=second.name,
                        timestamp=datetime_to_timestamp_string(closest_time),
                        minimum_separation_km=round(closest_distance, 3),
                        severity="critical" if closest_distance < effective_threshold * 0.2 else "warning",
                        relative_velocity_km_s=rel_vel,
                        closest_latitude_deg=round(mid_lat, 4) if mid_lat is not None else None,
                        closest_longitude_deg=round(mid_lon, 4) if mid_lon is not None else None,
                        closest_altitude_km=round(mid_alt, 3) if mid_alt is not None else None,
                        satellite_a_latitude_deg=round(closest_first_pos["latitude_deg"], 4) if closest_first_pos else None,
                        satellite_a_longitude_deg=round(closest_first_pos["longitude_deg"], 4) if closest_first_pos else None,
                        satellite_a_altitude_km=round(closest_first_pos["altitude_km"], 3) if closest_first_pos else None,
                        satellite_b_latitude_deg=round(closest_second_pos["latitude_deg"], 4) if closest_second_pos else None,
                        satellite_b_longitude_deg=round(closest_second_pos["longitude_deg"], 4) if closest_second_pos else None,
                        satellite_b_altitude_km=round(closest_second_pos["altitude_km"], 3) if closest_second_pos else None,
                    )
                )

    close_approaches.sort(key=lambda item: item.minimum_separation_km)
    report = ConjunctionReport(
        catalog_source=source,
        threshold_km=effective_threshold,
        timestamp=datetime_to_timestamp_string(analysis_time),
        window_hours=window_hours,
        sampling_interval_minutes=step_minutes,
        screened_object_count=len(propagated),
        skipped_object_count=skipped_count,
        catalog_truncated=len(catalog) > len(candidates),
        sample_or_simulated=False,
        screening_disclaimer=(
            f"Sampled {len(sample_times)} points over {window_hours:g} hours at "
            f"{step_minutes}-minute intervals. Distance-only screening can miss events "
            "between samples and is not a collision probability or confirmed collision risk."
        ),
        close_approaches=close_approaches[:50],
    )
    with connection() as conn:
        conn.execute(
            "INSERT INTO conjunction_reports "
            "(analyzed_at, threshold_km, close_approach_count, report_json) "
            "VALUES (?, ?, ?, ?)",
            (
                datetime.now(timezone.utc).isoformat(),
                effective_threshold,
                len(report.close_approaches),
                report.model_dump_json(),
            ),
        )
    return report


@app.get("/api/history/snapshots")
def history_snapshots(limit: int = Query(default=20, ge=1, le=100)):
    with connection() as conn:
        rows = conn.execute(
            "SELECT id, captured_at, source, satellite_count "
            "FROM catalog_snapshots ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return {"snapshots": [dict(row) for row in rows]}


@app.get("/api/history/conjunctions")
def history_conjunctions(limit: int = Query(default=20, ge=1, le=100)):
    with connection() as conn:
        rows = conn.execute(
            "SELECT id, analyzed_at, threshold_km, close_approach_count, report_json "
            "FROM conjunction_reports ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
    reports = []
    for row in rows:
        item = dict(row)
        report = json.loads(item.pop("report_json"))
        report.setdefault("catalog_source", "celestrak")
        item["report"] = report
        reports.append(item)
    return {"reports": reports}


# ---------------------------------------------------------------------------
# Universe Explorer APIs (separate domain from SGP4 Earth satellite tracking)
# ---------------------------------------------------------------------------

@app.get("/api/universe/ephemeris")
async def universe_ephemeris(timestamp: str | None = None):
    return await fetch_solar_system_ephemeris(timestamp)


@app.get("/api/universe/small-bodies")
def universe_small_bodies():
    return list_notable_small_bodies()


@app.get("/api/universe/small-body")
async def universe_small_body(q: str = Query(..., min_length=1, max_length=64)):
    try:
        return await fetch_small_body(q)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"JPL SBDB lookup failed: {exc}") from exc


@app.get("/api/universe/deep-space")
def universe_deep_space():
    return get_deep_space_catalog()


@app.get("/api/universe/apod")
async def universe_apod():
    try:
        return await fetch_nasa_apod()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"NASA APOD unavailable: {exc}") from exc


@app.get("/api/universe/images")
async def universe_images(q: str = Query(..., min_length=1, max_length=64), limit: int = Query(default=6, ge=1, le=12)):
    try:
        return await search_nasa_images(q, limit=limit)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"NASA Image Library unavailable: {exc}") from exc
