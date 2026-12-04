# Stage 1: build the React frontend (vite outDir ../app/static/frontend).
FROM node:20-bookworm-slim AS frontend-build

WORKDIR /repo/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stage 2: Python backend serving the API + the built frontend.
# Pin bookworm explicitly so it matches Microsoft's debian/12 apt repo below.
FROM python:3.13-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_NO_CACHE=1 \
    TZ=America/Lima \
    FORWARDED_ALLOW_IPS=*

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl gnupg2 ca-certificates tzdata unixodbc unixodbc-dev gcc g++ \
    && curl -fsSL https://packages.microsoft.com/keys/microsoft.asc | gpg --dearmor -o /usr/share/keyrings/microsoft-prod.gpg \
    && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/microsoft-prod.gpg] https://packages.microsoft.com/debian/12/prod bookworm main" > /etc/apt/sources.list.d/mssql-release.list \
    && apt-get update \
    && ACCEPT_EULA=Y apt-get install -y --no-install-recommends msodbcsql18 \
    && apt-get purge -y gcc g++ \
    && apt-get autoremove -y \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY pyproject.toml uv.lock README.md .env.example ./
COPY app ./app
COPY syner_check ./syner_check
COPY src ./src
COPY scripts ./scripts
COPY --from=frontend-build /repo/app/static/frontend ./app/static/frontend

# Instala las versiones exactas de uv.lock, no las ultimas de PyPI: un
# rebuild no debe cambiar dependencias por su cuenta (opentelemetry-api
# 1.46.0 rompio fastapi 0.165.1; ver el pin en pyproject.toml).
RUN pip install --no-cache-dir uv \
    && uv export --frozen --no-dev --no-emit-project --output-file /tmp/requirements.txt \
    && pip install --no-cache-dir -r /tmp/requirements.txt \
    && pip install --no-cache-dir --no-deps . \
    && pip uninstall -y uv \
    && rm -f /tmp/requirements.txt \
    && useradd --create-home --shell /usr/sbin/nologin appuser \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl --fail http://localhost:8000/health || exit 1
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8000","--proxy-headers","--forwarded-allow-ips","*"]
