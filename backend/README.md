# OrbitalAid Backend

FastAPI backend for TLE catalog access, SGP4 propagation, conjunction screening, and SQLite history.

## Setup

```powershell
cd backend
python -m venv ..\.venv
..\.venv\Scripts\python.exe -m pip install -r requirements.txt
..\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8001
```

Swagger documentation is available at `http://127.0.0.1:8001/docs`.

## API

- `GET /api/health`
- `GET /api/satellites?category=active&limit=100`
- `GET /api/catalogs/uploaded`
- `POST /api/catalogs/upload` (UTF-8 TLE/CSV text, max 5 MB)
- `GET /api/tracks?category=active&source=celestrak&limit=24&trajectory_points=32`
- `POST /api/propagate`
- `POST /api/conjunctions?source=celestrak&threshold_km=25&window_hours=24&step_minutes=10`
- `POST /api/maneuvers/simulate?source=uploaded`
- `GET /api/history/snapshots`
- `GET /api/history/conjunctions`

The catalog endpoint retrieves live TLE data from CelesTrak. If CelesTrak is unavailable, the API returns HTTP 502 with an explanatory error rather than inventing satellite positions.

The tracks endpoint returns SGP4-propagated positions and sampled one-period trajectories for the requested catalog entries. Satellite positions are transformed for display using geodetic latitude, longitude, and altitude.

Conjunction results are sampled distance-based screening indicators across the selected window. Screening considers at most 100 catalog entries and can miss approaches between samples; results are not collision probabilities or confirmed collision risks.

An uploaded catalog can be selected with `source=uploaded` for both tracks and conjunction screening. Supported files include named three-line TLEs, unnamed two-line TLEs, and CSV files that contain NORAD IDs, names, and the two TLE lines. CSVs containing only orbital-element columns are not sufficient for this importer. Imported records replace the previous upload and are stored in SQLite. Verify TLE epoch freshness before interpreting propagated results.

The maneuver endpoint accepts a `norad_id`, optional `comparison_norad_id`, UTC `timestamp`, radial/along-track/cross-track impulsive delta-v components in m/s, a simulation window from 0.1 to 24 hours, and 2–144 samples. Each delta-v component is limited to ±50 m/s. It compares nominal and adjusted trajectories initialized from the selected catalog's SGP4 state and numerically propagated with Earth gravity plus J2. When a comparison satellite is supplied, it also reports sampled minimum pairwise distances before and after the hypothetical maneuver. This educational what-if model excludes drag, third-body forces, solar radiation pressure, finite burns, uncertainty, and collision probability; sampled distances may miss events between samples and it is not for spacecraft operations.

## Tests

```powershell
..\.venv\Scripts\python.exe -m pytest -q
```
