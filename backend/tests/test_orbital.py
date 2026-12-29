from datetime import datetime, timezone

from app.orbital import propagate_tle, propagate_trajectory, separation_km
from app.catalog import classify_object_type, parse_three_line_tle


ISS_LINE1 = "1 25544U 98067A   24321.52609050  .00015836  00000-0  28159-3 0  9998"
ISS_LINE2 = "2 25544  51.6400 242.9206 0006825  18.2342 341.8862 15.50087464501407"


def test_sgp4_propagates_known_tle():
    timestamp = datetime(2024, 11, 16, 12, 30, 0, tzinfo=timezone.utc)
    position = propagate_tle(ISS_LINE1, ISS_LINE2, timestamp)

    assert 400 < position["altitude_km"] < 450
    assert -90 <= position["latitude_deg"] <= 90
    assert -180 <= position["longitude_deg"] <= 180
    assert position["velocity_km_s"] > 7


def test_separation_uses_eci_coordinates():
    a = {"eci_x_km": 1, "eci_y_km": 2, "eci_z_km": 3}
    b = {"eci_x_km": 4, "eci_y_km": 6, "eci_z_km": 3}
    assert separation_km(a, b) == 5


def test_orbit_trajectory_includes_complete_period():
    timestamp = datetime(2024, 11, 16, 12, 30, 0, tzinfo=timezone.utc)
    trajectory = propagate_trajectory(ISS_LINE1, ISS_LINE2, timestamp, 8)

    assert len(trajectory) == 9
    first = datetime.fromisoformat(trajectory[0]["timestamp"].replace("Z", "+00:00"))
    last = datetime.fromisoformat(trajectory[-1]["timestamp"].replace("Z", "+00:00"))
    assert 90 * 60 < (last - first).total_seconds() < 100 * 60


def test_three_line_tle_parser():
    text = "\n".join([
        "ISS (ZARYA)",
        ISS_LINE1,
        ISS_LINE2,
    ])
    satellites = parse_three_line_tle(text)
    assert len(satellites) == 1
    assert satellites[0].norad_id == 25544
    assert satellites[0].name == "ISS (ZARYA)"


def test_two_line_tle_parser_assigns_catalog_name():
    satellites = parse_three_line_tle(f"{ISS_LINE1}\n{ISS_LINE2}")
    assert len(satellites) == 1
    assert satellites[0].name == "NORAD 25544"


def test_object_type_classification_identifies_station_debris_and_satellite():
    assert classify_object_type("ISS (ZARYA)") == "station"
    assert classify_object_type("FENGYUN 1C DEB") == "debris"
    assert classify_object_type("CZ-6A R/B") == "debris"
    assert classify_object_type("STARLINK-1007") == "satellite"
