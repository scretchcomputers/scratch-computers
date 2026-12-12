import os
from pydantic_settings import BaseSettings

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

def get_database_url() -> str:
    if settings.DB_TYPE == "mysql":
        return f"mysql+pymysql://{settings.DB_USER}:{settings.DB_PASSWORD}@{settings.DB_HOST}:{settings.DB_PORT}/{settings.DB_NAME}?charset=utf8mb4"
    return settings.DATABASE_URL
