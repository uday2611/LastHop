FROM node:24-slim AS ui
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
# scikit-learn needs the OpenMP runtime.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/lasthop ./lasthop
COPY backend/models ./models
COPY --from=ui /ui/dist /app/frontend/dist
ENV LASTHOP_PUBLIC=1 LASTHOP_DB=/tmp/audit.db PORT=8000
USER nobody
CMD ["sh", "-c", "exec uvicorn lasthop.api:app --host 0.0.0.0 --port $PORT"]
