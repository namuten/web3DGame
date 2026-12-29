#!/usr/bin/env bash
# 새 서버(220.85.41.216)에 배포: 로컬에서 linux/amd64 이미지 빌드 → 저장 → scp → docker load → compose up.
# 사용: deploy/server/deploy.sh  (Docker Desktop이 켜져 있어야 함, SSH 비밀번호를 물어본다)
# 서버 쪽 ~/web3d-game/.env 에 DB_PASSWORD, ADMIN_PASSWORD가 있어야 한다 (git에 올리지 않음).
set -euo pipefail
umask 022 # 호출한 셸의 umask(예: 077)가 이미지 안 정적 파일 권한(600 → nginx 403)으로 새지 않게

HOST=${HOST:-testworks@220.85.41.216}
PUBLIC_URL=${PUBLIC_URL:-https://namuten.duckdns.org}
REMOTE_DIR=web3d-game
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# git이 추적하는 파일 + 무시되지 않은 새 파일만 복사 (로컬 .env, node_modules, dist 제외)
echo "▶ 소스 복사"
(cd "$ROOT" && git ls-files -co --exclude-standard -z -- client server admin) \
  | (cd "$ROOT" && xargs -0 tar cf -) | (cd "$WORK" && tar xf -)
chmod -R a+rX "$WORK"

# 빌드 때 박히는 서버 주소 (.env.production.local이 가장 우선)
echo "VITE_SERVER_URL=$PUBLIC_URL" >  "$WORK/client/.env.production.local"
echo "VITE_API_URL=$PUBLIC_URL"    >> "$WORK/client/.env.production.local"
echo "VITE_API_URL=$PUBLIC_URL"    >  "$WORK/admin/.env.production.local"

echo "▶ 이미지 빌드 (linux/amd64)"
for app in client server admin; do
  docker build --platform linux/amd64 -t "web3d-$app:latest" "$WORK/$app"
done
docker pull --platform linux/amd64 nginx:stable-alpine

echo "▶ 이미지 저장"
docker save web3d-client:latest web3d-server:latest web3d-admin:latest nginx:stable-alpine | gzip > "$WORK/web3d-images.tar.gz"
ls -lh "$WORK/web3d-images.tar.gz"

echo "▶ 업로드"
ssh "$HOST" "mkdir -p ~/$REMOTE_DIR/uploads"
# 업로드 볼륨이 비어 있으면 처음 한 번만 로컬 server/public/uploads를 채운다 (어드민 업로드 파일 보존)
if [ "$(ssh "$HOST" "ls -A ~/$REMOTE_DIR/uploads | head -1")" = "" ]; then
  echo "  업로드 파일 첫 복사"
  tar czf - -C "$ROOT/server/public/uploads" . | ssh "$HOST" "tar xzf - -C ~/$REMOTE_DIR/uploads"
fi
scp "$WORK/web3d-images.tar.gz" "$ROOT/deploy/server/docker-compose.yml" "$ROOT/deploy/server/nginx.conf" "$HOST:~/$REMOTE_DIR/"

echo "▶ 서버에서 로드·실행"
ssh "$HOST" "cd ~/$REMOTE_DIR && test -f certs/fullchain.pem || { echo 'certs 없음: get-cert.sh 먼저'; exit 1; }; test -f .env || { echo '.env 없음 (DB_PASSWORD, ADMIN_PASSWORD)'; exit 1; }; \
  gunzip -c web3d-images.tar.gz | docker load && rm web3d-images.tar.gz && \
  docker compose up -d --force-recreate && docker compose ps"

echo "▶ 확인: $PUBLIC_URL"
curl -fsS -o /dev/null -w '게임 %{http_code}\n' "$PUBLIC_URL/" || true
curl -fsS -o /dev/null -w 'API  %{http_code}\n' "$PUBLIC_URL/api/maps" || true
