import asyncio
import csv
import io
import logging
import time
from typing import Literal
from urllib.parse import urlencode

import httpx

from .config import get_settings
from .models import Satellite

logger = logging.getLogger(__name__)

ObjectType = Literal["satellite", "station", "debris"]

_DEBRIS_TOKENS = (
    " DEB",
    "DEBRIS",
    " R/B",
    "R/B(",
    "ROCKET",
    "SHROUD",
    "FRAG",
    "COOLANT",
    "BREEZE-KM",
    "CENTAUR",
    "SL-12",
    "SL-16",
    "SL-8",
    "WESTFORD",
    "AKM",
)

_STATION_TOKENS = (
    "ISS (",
    "ISS [",
    "ZARYA",
    "NAUKA",
    "POISK",
    "ZVEZDA",
    "CSS (",
    "CSS [",
    "TIANHE",
    "WENTIAN",
    "MENGTIAN",
    "TIANGONG",
    "SPACE STATION",
)

_CATALOG_CACHE: dict[str, tuple[float, list[Satellite], str]] = {}
_LAST_FEED_PROVIDER = "CelesTrak"


def get_last_feed_provider() -> str:
    """Return the upstream provider used for the most recent live TLE fetch."""
    return _LAST_FEED_PROVIDER


def classify_object_type(name: str, default_type: ObjectType = "satellite") -> ObjectType:
    """Classify an orbital object as station, debris, or satellite from its catalog name."""
    upper = name.upper().strip()
    if any(token in upper for token in _STATION_TOKENS):
        return "station"
    if default_type == "debris" or upper.endswith(" DEB") or any(token in upper for token in _DEBRIS_TOKENS):
        return "debris"
    if default_type == "station":
        return "station"
    return "satellite"


def parse_tle_csv(text: str) -> list[Satellite]:
    satellites: list[Satellite] = []
    for row in csv.reader(io.StringIO(text)):
        if len(row) >= 8:
            try:
                name = row[2].strip()
                satellites.append(
                    Satellite(
                        norad_id=int(row[1]),
                        name=name,
                        line1=row[5].strip(),
                        line2=row[6].strip(),
                        object_type=classify_object_type(name),
                    )
                )
            except (ValueError, IndexError):
                continue
    return satellites


def parse_three_line_tle(
    text: str,
    source: str = "celestrak",
    default_type: ObjectType = "satellite",
) -> list[Satellite]:
    satellites: list[Satellite] = []
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    index = 0
    pending_name: str | None = None
    while index + 1 < len(lines):
        line = lines[index]
        if line.startswith("1 ") and lines[index + 1].startswith("2 "):
            try:
                norad_id = int(line[2:7])
                line2 = lines[index + 1]
                if int(line2[2:7]) != norad_id:
                    pending_name = None
                    index += 2
                    continue
                name = pending_name or f"NORAD {norad_id}"
                satellites.append(
                    Satellite(
                        norad_id=norad_id,
                        name=name,
                        line1=line,
                        line2=line2,
                        object_type=classify_object_type(name, default_type),
                        source=source,
                    )
                )
            except ValueError:
                pending_name = None
            index += 2
            pending_name = None
        else:
            if not line.startswith("2 "):
                pending_name = line
            index += 1
    return satellites


def _interleave_catalog(records: list[Satellite]) -> list[Satellite]:
    """Deduplicate by NORAD ID and balance stations, satellites, and debris."""
    seen: set[int] = set()
    stations: list[Satellite] = []
    satellites: list[Satellite] = []
    debris: list[Satellite] = []
    for record in records:
        if record.norad_id in seen:
            continue
        seen.add(record.norad_id)
        if record.object_type == "station":
            stations.append(record)
        elif record.object_type == "debris":
            debris.append(record)
        else:
            satellites.append(record)

    balanced: list[Satellite] = list(stations)
    max_len = max(len(satellites), len(debris), 0)
    for idx in range(max_len):
        if idx < len(satellites):
            balanced.append(satellites[idx])
        if idx < len(debris):
            balanced.append(debris[idx])
    return balanced


async def _fetch_celestrak_group(
    client: httpx.AsyncClient,
    group: str,
    default_type: ObjectType = "satellite",
) -> list[Satellite]:
    settings = get_settings()
    url = f"{settings.celestrak_base_url}?{urlencode({'GROUP': group, 'FORMAT': 'TLE'})}"
    response = await client.get(url)
    response.raise_for_status()
    return parse_three_line_tle(response.text, source="celestrak", default_type=default_type)


async def _fetch_from_celestrak(category: str) -> list[Satellite]:
    settings = get_settings()
    timeout = httpx.Timeout(settings.celestrak_timeout_seconds, connect=3.5)
    async with httpx.AsyncClient(timeout=timeout) as client:
        if category == "all":
            group_specs: list[tuple[str, ObjectType]] = [
                ("stations", "station"),
                ("active", "satellite"),
                ("cosmos-2251-debris", "debris"),
                ("fengyun-1c-debris", "debris"),
                ("iridium-33-debris", "debris"),
            ]
            results = await asyncio.gather(
                *[_fetch_celestrak_group(client, g, t) for g, t in group_specs],
                return_exceptions=True,
            )
            combined: list[Satellite] = []
            for result in results:
                if isinstance(result, list):
                    combined.extend(result)
            return _interleave_catalog(combined)

        if category == "debris":
            results = await asyncio.gather(
                *[
                    _fetch_celestrak_group(client, g, "debris")
                    for g in ("cosmos-2251-debris", "fengyun-1c-debris", "iridium-33-debris")
                ],
                return_exceptions=True,
            )
            combined = []
            for result in results:
                if isinstance(result, list):
                    combined.extend(result)
            return _interleave_catalog(combined)

        default_type: ObjectType = "station" if category == "stations" else "satellite"
        return await _fetch_celestrak_group(client, category, default_type)


async def _fetch_tle_api_page(client: httpx.AsyncClient, page: int, page_size: int = 100) -> list[Satellite]:
    settings = get_settings()
    response = await client.get(
        settings.tle_fallback_base_url,
        params={"page": page, "page-size": page_size},
    )
    response.raise_for_status()
    payload = response.json()
    records: list[Satellite] = []
    for item in payload.get("member", []):
        try:
            norad_id = int(item["satelliteId"])
            name = str(item.get("name") or f"NORAD {norad_id}").strip()
            line1 = str(item["line1"]).strip()
            line2 = str(item["line2"]).strip()
            records.append(
                Satellite(
                    norad_id=norad_id,
                    name=name,
                    line1=line1,
                    line2=line2,
                    object_type=classify_object_type(name),
                    source="celestrak",
                )
            )
        except (KeyError, TypeError, ValueError):
            continue
    return records


async def _fetch_from_fallback_tle_api(category: str) -> list[Satellite]:
    pages = [1, 50, 100, 150, 200] if category in ("all", "debris") else [1, 2, 3]
    async with httpx.AsyncClient(timeout=8.0) as client:
        results = await asyncio.gather(
            *[_fetch_tle_api_page(client, page, 100) for page in pages],
            return_exceptions=True,
        )
    combined: list[Satellite] = []
    for result in results:
        if isinstance(result, list):
            combined.extend(result)
    balanced = _interleave_catalog(combined)
    if category == "debris":
        return [item for item in balanced if item.object_type == "debris"]
    if category == "stations":
        return [item for item in balanced if item.object_type == "station"]
    if category == "active":
        return [item for item in balanced if item.object_type != "debris"]
    return balanced


async def fetch_celestrak(category: str = "active") -> list[Satellite]:
    """Fetch live TLE records from CelesTrak with automatic fallback to public TLE API."""
    global _LAST_FEED_PROVIDER
    settings = get_settings()
    now = time.monotonic()
    cached = _CATALOG_CACHE.get(category)
    if cached and (now - cached[0]) < settings.catalog_cache_ttl_seconds:
        _LAST_FEED_PROVIDER = cached[2]
        return cached[1]

    satellites: list[Satellite] = []
    provider = "CelesTrak"
    try:
        satellites = await _fetch_from_celestrak(category)
    except httpx.HTTPError as exc:
        logger.warning("CelesTrak request failed (%s); trying fallback TLE API.", exc)

    if not satellites:
        try:
            satellites = await _fetch_from_fallback_tle_api(category)
            provider = "TLE API (ivanstanojevic.me)"
        except httpx.HTTPError as exc:
            logger.warning("Fallback TLE API request failed: %s", exc)
            raise RuntimeError("Live TLE feeds are unavailable. Please retry or upload a TLE file.") from exc

    if not satellites:
        raise RuntimeError("Live TLE feeds returned no usable TLE records.")

    _LAST_FEED_PROVIDER = provider
    _CATALOG_CACHE[category] = (now, satellites, provider)
    return satellites
