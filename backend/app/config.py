from functools import lru_cache
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Umon Commerce API"
    environment: str = "development"
    api_prefix: str = "/api"

    mongodb_uri: str
    mongodb_db: str = "umon"

    clerk_jwks_url: str
    clerk_issuer: str
    clerk_authorized_party: str | None = None
    admin_clerk_user_ids: str = ""

    razorpay_key_id: str | None = None
    razorpay_key_secret: str | None = None
    razorpay_webhook_secret: str | None = None
    razorpay_currency: str = "INR"

    merchant_id: str = "umon-mart"
    merchant_name: str = "Umon Mart"

    groq_api_key: SecretStr | None = None
    groq_model: str = "openai/gpt-oss-20b"

    mcp_public_url: str | None = None
    store_mcp_url: str | None = None

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
