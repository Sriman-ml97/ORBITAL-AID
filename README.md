# OrbitalAid

OrbitalAid is a space situational awareness dashboard with a FastAPI/SGP4 backend and a CesiumJS globe. Satellite markers and orbit paths come from TLE data retrieved from CelesTrak and propagated by the backend; the dashboard does not substitute hardcoded satellite positions when data is unavailable.

## Run locally on Windows

Install frontend dependencies:

```powershell
npm install
Copy-Item .env.example .env
```

In one terminal, start the backend:

```powershell
cd backend
..\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8001
```

In a second terminal at the project root, start the dashboard:

```powershell
npm run dev
```

Open the Vite URL shown in the terminal, usually `http://localhost:5173`. The API documentation is at `http://127.0.0.1:8001/docs`.

Configure the frontend API origin with `VITE_API_BASE_URL` in `.env`. The default is `http://127.0.0.1:8001`.

## Data and display

- `GET /api/tracks` retrieves TLEs from CelesTrak, propagates current satellite positions and samples one orbital period for the Cesium globe.
- Upload a `.tle`, `.txt`, or CSV file containing TLE line pairs from the Satellite Registry to use an imported catalog when CelesTrak is unreachable. Uploaded TLE records are stored in the local SQLite database; check their epoch freshness before interpreting results.
- The Cesium globe defaults to a local radar-grid style on the WGS84 ellipsoid. Use the `EARTH` map control to switch to OpenStreetMap imagery (network access required).
- If the backend or CelesTrak is unavailable, the map reports the issue and does not display fabricated satellite locations.
- Conjunction screening samples up to 100 catalog objects across a configurable window and saves reports to SQLite history. It is distance-only screening, not a collision probability; sampled intervals can miss events between samples.
- Maneuver Lab compares nominal and hypothetical impulsive RTN trajectories using an SGP4 initial state and a gravity-plus-J2 propagation model. An optional second satellite enables sampled before/after separation screening. This is educational only, not a collision probability or operational maneuver plan.

See [backend/README.md](./backend/README.md) for API details and tests.
