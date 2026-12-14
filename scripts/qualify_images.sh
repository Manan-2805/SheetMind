#!/usr/bin/env bash
set -euo pipefail

assets=${1:?Pass the directory containing the verified preview archives}
for part in desktop-preview web-preview; do
  docker load -i "$assets/SheetMind-$VERSION-$part-linux-amd64.tar.gz"
done
docker build -t "sheetmind-web-backend:$VERSION" web-application/backend
scanner=aquasec/trivy@sha256:be1190afcb28352bfddc4ddeb71470835d16462af68d310f9f4bca710961a41e
work=$(mktemp -d)
export POSTGRES_DB=sheetmind POSTGRES_USER=sheetmind WEB_HOST_BIND=127.0.0.1 WEB_HOST_PORT=18080
POSTGRES_PASSWORD=$(openssl rand -hex 24)
export POSTGRES_PASSWORD
cat > "$work/images.yml" <<YAML
services:
  backend:
    image: sheetmind-web-backend:$VERSION
  frontend:
    image: sheetmind-web-preview:$VERSION
YAML
compose=(docker compose --project-name "sheetmind-qualify-$GITHUB_RUN_ID" -f web-application/docker-compose.yml -f web-application/docker-compose.prod.yml -f "$work/images.yml")
trap '"${compose[@]}" down --volumes; rm -rf -- "$work"' EXIT
for part in desktop-preview web-preview web-backend; do
  docker save "sheetmind-$part:$VERSION" -o "$work/image.tar"
  docker run --rm -v "$work:/scan" "$scanner" image --input /scan/image.tar --scanners secret --exit-code 1
done
"${compose[@]}" up --no-build --wait --wait-timeout 160
curl --fail --silent --show-error --retry 10 --retry-all-errors http://127.0.0.1:18080/api/health | jq -e '.data.database == "connected"'
curl -fsS http://127.0.0.1:18080/docs | grep -Fq SheetMind
