FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /opt/umon
COPY requirements.deploy.txt .
RUN --mount=type=secret,id=pip_ca,target=/etc/ssl/certs/ca-certificates.crt \
    PIP_CERT=/etc/ssl/certs/ca-certificates.crt \
    python -m pip install --require-hashes -r requirements.deploy.txt

RUN groupadd --system --gid 10001 umon \
    && useradd --system --uid 10001 --gid umon --no-create-home umon
COPY app/ app/
RUN chmod -R u=rwX,go=rX app/

USER 10001:10001
EXPOSE 8001 8002
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]
