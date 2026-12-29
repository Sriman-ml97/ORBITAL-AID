from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    celestrak_base_url: str = "https://celestrak.org/NORAD/elements/gp.php"
    celestrak_timeout_seconds: float = 4.5
    tle_fallback_base_url: str = "https://tle.ivanstanojevic.me/api/tle/"
    catalog_cache_ttl_seconds: int = 300
    database_path: str = "./orbitalaiddb.sqlite3"
    conjunction_threshold_km: float = 25.0
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()

