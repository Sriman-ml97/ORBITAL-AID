from fastapi.testclient import TestClient

from app import main
from app.database import initialize_database
from app.models import Satellite
from app.main import app


client = TestClient(app)


def test_health_endpoint():
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_propagation_endpoint():
    response = client.post(
        "/api/propagate",
        json={
            "timestamp": "2024-11-16T12:30:00Z",
            "line1": "1 25544U 98067A   24321.52609050  .00015836  00000-0  28159-3 0  9998",
            "line2": "2 25544  51.6400 242.9206 0006825  18.2342 341.8862 15.50087464501407",
        },
    )
    assert response.status_code == 200
    position = response.json()["position"]
    assert -90 <= position["latitude_deg"] <= 90
    assert -180 <= position["longitude_deg"] <= 180
    assert position["velocity_km_s"] > 7


def test_tracks_endpoint_propagates_catalog_tle(monkeypatch):
    async def fake_catalog(_: str):
        return [
            Satellite(
                norad_id=25544,
                name="ISS (ZARYA)",
                line1="1 25544U 98067A   24321.52609050  .00015836  00000-0  28159-3 0  9998",
                line2="2 25544  51.6400 242.9206 0006825  18.2342 341.8862 15.50087464501407",
            )
        ]

    monkeypatch.setattr(main, "fetch_celestrak", fake_catalog)
    response = client.get(
        "/api/tracks?limit=1&trajectory_points=4&timestamp=2024-11-16T12:30:00Z"
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["count"] == 1
    assert payload["tracks"][0]["satellite"]["norad_id"] == 25544
    assert len(payload["tracks"][0]["trajectory"]) == 5


def test_conjunction_endpoint_finds_minimum_over_requested_window(monkeypatch, tmp_path):
    monkeypatch.setattr(main.settings, "database_path", str(tmp_path / "history.sqlite3"))
    initialize_database()

    async def fake_catalog(_: str):
        line1 = "1 25544U 98067A   24321.52609050  .00015836  00000-0  28159-3 0  9998"
        line2 = "2 25544  51.6400 242.9206 0006825  18.2342 341.8862 15.50087464501407"
        return [
            Satellite(norad_id=25544, name="ISS A", line1=line1, line2=line2),
            Satellite(norad_id=25545, name="ISS B", line1=line1, line2=line2),
        ]

    monkeypatch.setattr(main, "fetch_celestrak", fake_catalog)
    response = client.post(
        "/api/conjunctions"
        "?timestamp=2024-11-16T12:30:00Z&threshold_km=10&window_hours=1&step_minutes=30"
    )

    assert response.status_code == 200
    report = response.json()
    assert report["window_hours"] == 1
    assert report["sampling_interval_minutes"] == 30
    assert report["screened_object_count"] == 2
    assert report["catalog_truncated"] is False
    assert len(report["close_approaches"]) == 1
    approach = report["close_approaches"][0]
    assert approach["minimum_separation_km"] == 0
    assert approach["relative_velocity_km_s"] == 0
    assert approach["closest_latitude_deg"] is not None
    assert approach["closest_longitude_deg"] is not None
    assert approach["closest_altitude_km"] is not None
    assert len(client.get("/api/history/conjunctions?limit=1").json()["reports"]) == 1


def test_uploaded_tle_catalog_drives_track_endpoint(monkeypatch, tmp_path):
    monkeypatch.setattr(main.settings, "database_path", str(tmp_path / "uploaded.sqlite3"))
    initialize_database()
    line1 = "1 25544U 98067A   24321.52609050  .00015836  00000-0  28159-3 0  9998"
    line2 = "2 25544  51.6400 242.9206 0006825  18.2342 341.8862 15.50087464501407"
    upload = client.post(
        "/api/catalogs/upload",
        content=f"ISS (ZARYA)\n{line1}\n{line2}\n",
        headers={"Content-Type": "text/plain"},
    )

    assert upload.status_code == 200
    assert upload.json()["count"] == 1

    response = client.get(
        "/api/tracks?source=uploaded&limit=1&trajectory_points=4&timestamp=2024-11-16T12:30:00Z"
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["source"] == "uploaded"
    assert payload["tracks"][0]["satellite"]["source"] == "uploaded"
    assert len(payload["tracks"][0]["trajectory"]) == 5

    report = client.post(
        "/api/conjunctions?source=uploaded&timestamp=2024-11-16T12:30:00Z"
        "&threshold_km=10&window_hours=1&step_minutes=30"
    )
    assert report.status_code == 200
    assert report.json()["catalog_source"] == "uploaded"
    assert report.json()["screened_object_count"] == 1
    assert report.json()["close_approaches"] == []


def test_maneuver_simulation_compares_nominal_and_adjusted_paths(monkeypatch, tmp_path):
    monkeypatch.setattr(main.settings, "database_path", str(tmp_path / "maneuver.sqlite3"))
    initialize_database()
    line1 = "1 25544U 98067A   24321.52609050  .00015836  00000-0  28159-3 0  9998"
    line2 = "2 25544  51.6400 242.9206 0006825  18.2342 341.8862 15.50087464501407"
    main.replace_imported_satellites(
        [
            Satellite(norad_id=25544, name="ISS (ZARYA)", line1=line1, line2=line2),
            Satellite(
                norad_id=25545,
                name="Comparison object",
                line1=f"{line1[:2]}25545{line1[7:]}",
                line2=f"{line2[:2]}25545{line2[7:]}",
            ),
        ]
    )

    response = client.post(
        "/api/maneuvers/simulate?source=uploaded",
        json={
            "norad_id": 25544,
            "comparison_norad_id": 25545,
            "timestamp": "2024-11-16T12:30:00Z",
            "delta_v_along_track_m_s": 1.0,
            "duration_hours": 1,
            "sample_count": 12,
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["catalog_source"] == "uploaded"
    assert result["comparison_satellite"]["norad_id"] == 25545
    assert result["delta_v_magnitude_m_s"] == 1
    assert len(result["nominal_trajectory"]) == 13
    assert len(result["maneuvered_trajectory"]) == 13
    assert result["final_separation_km"] > 0
    assert result["maximum_separation_km"] >= result["final_separation_km"]
    assert len(result["comparison_trajectory"]) == 13
    assert result["nominal_minimum_separation_km"] == 0
    assert "Not for spacecraft operations" in result["disclaimer"]

    zero_delta_v_response = client.post(
        "/api/maneuvers/simulate?source=uploaded",
        json={
            "norad_id": 25544,
            "timestamp": "2024-11-16T12:30:00Z",
            "duration_hours": 1,
            "sample_count": 12,
        },
    )
    assert zero_delta_v_response.status_code == 200
    assert zero_delta_v_response.json()["maximum_separation_km"] == 0


def test_history_adds_default_source_to_older_reports(monkeypatch, tmp_path):
    monkeypatch.setattr(main.settings, "database_path", str(tmp_path / "legacy-history.sqlite3"))
    initialize_database()
    with main.connection() as conn:
        conn.execute(
            "INSERT INTO conjunction_reports "
            "(analyzed_at, threshold_km, close_approach_count, report_json) "
            "VALUES (?, ?, ?, ?)",
            ("2024-11-16T12:30:00+00:00", 25, 0, '{"threshold_km":25}'),
        )

    response = client.get("/api/history/conjunctions?limit=1")
    assert response.status_code == 200
    assert response.json()["reports"][0]["report"]["catalog_source"] == "celestrak"


def test_tracks_endpoint_counts_satellites_stations_and_debris(monkeypatch):
    line1 = "1 25544U 98067A   24321.52609050  .00015836  00000-0  28159-3 0  9998"
    line2 = "2 25544  51.6400 242.9206 0006825  18.2342 341.8862 15.50087464501407"

    async def fake_catalog(_: str):
        return [
            Satellite(norad_id=25544, name="ISS (ZARYA)", line1=line1, line2=line2, object_type="station"),
            Satellite(norad_id=44713, name="STARLINK-1007", line1=line1, line2=line2, object_type="satellite"),
            Satellite(norad_id=29733, name="FENGYUN 1C DEB", line1=line1, line2=line2, object_type="debris"),
        ]

    monkeypatch.setattr(main, "fetch_celestrak", fake_catalog)
    response = client.get(
        "/api/tracks?category=all&limit=10&trajectory_points=4&timestamp=2024-11-16T12:30:00Z"
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["count"] == 3
    assert payload["station_count"] == 1
    assert payload["satellite_count"] == 1
    assert payload["debris_count"] == 1
