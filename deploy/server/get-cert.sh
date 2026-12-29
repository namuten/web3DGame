#!/usr/bin/env bash
# namuten.duckdns.org Let's Encrypt 인증서를 로컬(Mac)에서 DNS-01 방식으로 받아 새 서버에 올린다.
# 새 서버는 인터넷이 안 돼서 서버에서 certbot을 돌릴 수 없다. 90일마다 다시 실행한다(갱신).
# 사용: DUCKDNS_TOKEN=... deploy/server/get-cert.sh   (Docker Desktop 필요, SSH 비밀번호를 물어본다)
set -euo pipefail

DOMAIN=${DOMAIN:-namuten.duckdns.org}
SUB=${DOMAIN%%.duckdns.org}
HOST=${HOST:-testworks@220.85.41.216}
REMOTE_DIR=web3d-game
: "${DUCKDNS_TOKEN:?DUCKDNS_TOKEN을 환경 변수로 넘겨 주세요}"

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/le" "$WORK/hooks"

# DuckDNS TXT 기록을 올리고 지우는 훅 (certbot 컨테이너 안에서 실행)
cat > "$WORK/hooks/auth.sh" <<HOOK
#!/bin/sh
wget -qO- "https://www.duckdns.org/update?domains=$SUB&token=\$DUCKDNS_TOKEN&txt=\$CERTBOT_VALIDATION" && echo
sleep 60
HOOK
cat > "$WORK/hooks/cleanup.sh" <<HOOK
#!/bin/sh
wget -qO- "https://www.duckdns.org/update?domains=$SUB&token=\$DUCKDNS_TOKEN&txt=removed&clear=true" && echo
HOOK
chmod +x "$WORK/hooks/"*.sh

echo "▶ 인증서 발급 (DNS-01)"
docker run --rm -e DUCKDNS_TOKEN \
  -v "$WORK/le:/etc/letsencrypt" -v "$WORK/hooks:/hooks:ro" \
  certbot/certbot certonly --manual --preferred-challenges dns \
  --manual-auth-hook /hooks/auth.sh --manual-cleanup-hook /hooks/cleanup.sh \
  -d "$DOMAIN" --agree-tos --register-unsafely-without-email --non-interactive

echo "▶ 서버로 복사"
mkdir -p "$WORK/certs"
cp -L "$WORK/le/live/$DOMAIN/fullchain.pem" "$WORK/le/live/$DOMAIN/privkey.pem" "$WORK/certs/"
openssl x509 -in "$WORK/certs/fullchain.pem" -noout -enddate
ssh "$HOST" "mkdir -p ~/$REMOTE_DIR/certs && chmod 700 ~/$REMOTE_DIR/certs"
scp "$WORK/certs/fullchain.pem" "$WORK/certs/privkey.pem" "$HOST:~/$REMOTE_DIR/certs/"
ssh "$HOST" "chmod 600 ~/$REMOTE_DIR/certs/privkey.pem; docker exec web3d-proxy nginx -s reload 2>/dev/null && echo 'nginx reload' || echo 'proxy 미실행 (deploy.sh가 띄움)'"
