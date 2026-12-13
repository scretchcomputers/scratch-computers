import os
from pydantic_settings import BaseSettings


def is_vercel_env() -> bool:
    return bool(os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"))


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
    """Use /tmp on Vercel (read-only filesystem) and local folder on Windows Desktop."""
    if is_vercel_env():
        path = os.path.join("/tmp", "scratch_computers", subdir)
    else:
        path = subdir
    os.makedirs(path, exist_ok=True)
    return path


def get_database_url() -> str:
    """Resolve Neon/Supabase/Vercel POSTGRES_URL or DATABASE_URL, else local SQLite/MySQL."""
    cloud_url = (
        os.environ.get("POSTGRES_URL")
        or os.environ.get("POSTGRES_PRISMA_URL")
        or os.environ.get("DATABASE_URL")
        or ""
    ).strip()

    if cloud_url and not cloud_url.startswith("sqlite"):
        if cloud_url.startswith("postgres://"):
            cloud_url = "postgresql://" + cloud_url[len("postgres://"):]
        return cloud_url

    if settings.DB_TYPE == "mysql":
        return (
            f"mysql+pymysql://{settings.DB_USER}:{settings.DB_PASSWORD}"
            f"@{settings.DB_HOST}:{settings.DB_PORT}/{settings.DB_NAME}?charset=utf8mb4"
        )

    if is_vercel_env():
        # Ephemeral fallback only if DATABASE_URL wasn't configured yet on Vercel
        return "sqlite:////tmp/scretch_tech.db"

    return settings.DATABASE_URL