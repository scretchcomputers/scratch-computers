import os
import sys
from pydantic_settings import BaseSettings


def is_vercel_env() -> bool:
    return bool(os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"))


def is_frozen_exe() -> bool:
    return bool(getattr(sys, "frozen", False))


def get_offline_app_dir() -> str:
    """Dedicated local folder for offline executable data, isolated from cloud/dev DBs."""
    base_dir = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    offline_dir = os.path.join(base_dir, "ScratchComputers", "offline_data")
    os.makedirs(offline_dir, exist_ok=True)
    return offline_dir


class Settings(BaseSettings):
    APP_NAME: str = "Scratch Computers"
    APP_ENV: str = "development"
    DEBUG: bool = True

    DB_TYPE: str = "sqlite"
    DB_HOST: str = "127.0.0.1"
    DB_PORT: int = 3306
    DB_USER: str = "root"
    DB_PASSWORD: str = "root"
    DB_NAME: str = "scretch_tech"
    DATABASE_URL: str = "sqlite:///./scretch_tech.db"

    BACKUP_DIR: str = "./backups"

    class Config:
        env_file = ".env"
        extra = "ignore"


settings = Settings()


def get_runtime_dir(subdir: str) -> str:
    """Use /tmp on Vercel, dedicated LocalAppData folder for offline EXE, and local folder in dev."""
    if is_vercel_env():
        path = os.path.join("/tmp", "scratch_computers", subdir)
    elif is_frozen_exe():
        path = os.path.join(get_offline_app_dir(), subdir)
    else:
        path = subdir
    os.makedirs(path, exist_ok=True)
    return path


def get_detected_db_env_keys() -> list[str]:
    """Return names of Postgres-related env vars present (never values)."""
    return sorted(
        k
        for k, v in os.environ.items()
        if ("POSTGRES" in k or "DATABASE_URL" in k or "NEON" in k) and (v or "").strip()
    )


def get_database_url() -> str:
    """Use a dedicated local SQLite DB in offline EXE mode; resolve cloud Postgres on Vercel/server."""
    if is_frozen_exe() and not is_vercel_env():
        offline_db_path = os.path.join(get_offline_app_dir(), "scratch_computers_offline.db").replace("\\", "/")
        return f"sqlite:///{offline_db_path}"

    candidate_keys = [
        "DATABASE_URL",
        "POSTGRES_URL",
        "POSTGRES_PRISMA_URL",
        "POSTGRES_URL_NON_POOLING",
        "NEON_DATABASE_URL",
    ]
    cloud_url = ""
    for key in candidate_keys:
        val = (os.environ.get(key) or "").strip()
        if val and not val.startswith("sqlite"):
            cloud_url = val
            break

    # Catch prefixed Vercel Neon variables such as STORAGE_DATABASE_URL or STORAGE_POSTGRES_URL
    if not cloud_url:
        for key, val in os.environ.items():
            if key.endswith(("_POSTGRES_URL", "_DATABASE_URL", "_POSTGRES_PRISMA_URL", "_POSTGRES_URL_NON_POOLING")):
                cleaned = (val or "").strip()
                if cleaned.startswith(("postgres://", "postgresql://")):
                    cloud_url = cleaned
                    break

    if cloud_url:
        if cloud_url.startswith("postgres://"):
            cloud_url = "postgresql+psycopg2://" + cloud_url[len("postgres://"):]
        elif cloud_url.startswith("postgresql://") and not cloud_url.startswith("postgresql+"):
            cloud_url = "postgresql+psycopg2://" + cloud_url[len("postgresql://"):]
        return cloud_url

    if settings.DB_TYPE == "mysql":
        return (
            f"mysql+pymysql://{settings.DB_USER}:{settings.DB_PASSWORD}"
            f"@{settings.DB_HOST}:{settings.DB_PORT}/{settings.DB_NAME}?charset=utf8mb4"
        )

    if is_vercel_env():
        return "sqlite:////tmp/scretch_tech.db"

    return settings.DATABASE_URL