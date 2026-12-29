import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from .catalog import classify_object_type
from .config import get_settings
from .models import Satellite


def connection() -> sqlite3.Connection:
    path = Path(get_settings().database_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    return conn


def initialize_database() -> None:
    with connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS catalog_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                captured_at TEXT NOT NULL,
                source TEXT NOT NULL,
                satellite_count INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS conjunction_reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                analyzed_at TEXT NOT NULL,
                threshold_km REAL NOT NULL,
                close_approach_count INTEGER NOT NULL,
                report_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS imported_satellites (
                norad_id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                line1 TEXT NOT NULL,
                line2 TEXT NOT NULL,
                imported_at TEXT NOT NULL
            );
            """
        )


def replace_imported_satellites(satellites: list[Satellite]) -> str:
    imported_at = datetime.now(timezone.utc).isoformat()
    with connection() as conn:
        conn.execute("DELETE FROM imported_satellites")
        conn.executemany(
            "INSERT INTO imported_satellites (norad_id, name, line1, line2, imported_at) "
            "VALUES (?, ?, ?, ?, ?)",
            [
                (sat.norad_id, sat.name, sat.line1, sat.line2, imported_at)
                for sat in satellites
            ],
        )
    return imported_at


def load_imported_satellites() -> list[Satellite]:
    with connection() as conn:
        rows = conn.execute(
            "SELECT norad_id, name, line1, line2 FROM imported_satellites ORDER BY name"
        ).fetchall()
    return [
        Satellite(
            norad_id=row["norad_id"],
            name=row["name"],
            line1=row["line1"],
            line2=row["line2"],
            object_type=classify_object_type(row["name"]),
            source="uploaded",
        )
        for row in rows
    ]


def imported_catalog_status() -> dict:
    with connection() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS count, MAX(imported_at) AS imported_at FROM imported_satellites"
        ).fetchone()
    return {"count": row["count"], "imported_at": row["imported_at"]}

