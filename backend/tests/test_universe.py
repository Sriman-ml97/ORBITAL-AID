from fastapi.testclient import TestClient

from app.main import app
from app.universe import _parse_horizons_vectors, get_deep_space_catalog, list_notable_small_bodies

client = TestClient(app)


def test_parse_horizons_vectors():
    sample = """
    Header text
    $$SOE
    2461404.500000000 = A.D. 2026-Dec-30 00:00:00.0000 TDB
     X = -1.674321000000000E-01 Y =  9.698765000000000E-01 Z = -4.512300000000000E-05
     VX= -1.723400000000000E-02 VY= -2.987600000000000E-03 VZ=  1.234500000000000E-07
    $$EOE
    Footer text
    """
    vec = _parse_horizons_vectors(sample)
    assert vec is not None
    assert abs(vec["x_au"] + 0.1674321) < 1e-6
    assert abs(vec["y_au"] - 0.9698765) < 1e-6
    assert 0.95 < vec["distance_au"] < 1.05


def test_universe_small_bodies_endpoint():
    response = client.get("/api/universe/small-bodies")
    assert response.status_code == 200
    payload = response.json()
    assert payload["count"] == len(list_notable_small_bodies()["items"])
    assert any(item["kind"] == "comet" for item in payload["items"])
    assert any(item["kind"] == "asteroid" for item in payload["items"])


def test_universe_deep_space_endpoint():
    response = client.get("/api/universe/deep-space")
    assert response.status_code == 200
    payload = response.json()
    assert payload["count"] == len(get_deep_space_catalog()["items"])
    categories = {item["category"] for item in payload["items"]}
    assert {"star", "cluster", "nebula", "galaxy", "black_hole"}.issubset(categories)
