#!/usr/bin/env bash
# Avengers Portal — production deploy helper (Docker + Cloudflare Tunnel).
#
#   ./deploy.sh install        first time: Docker check, data folders, .env with generated secrets, build, start
#   ./deploy.sh update         pull the branch, build, migrate, rolling restart (no downtime for the API)
#   ./deploy.sh status         containers, readiness, tunnel connection
#   ./deploy.sh backup         database backup now (nightly backups run automatically)
#   ./deploy.sh logs [svc]     follow logs (all services, or one: api, worker, cloudflared, caddy, db …)
#   ./deploy.sh close-signup   switch to invite-only sign-up after the first admin account exists
#   ./deploy.sh stop           stop the stack (data is kept)
#
# Non-interactive install: set AV_HOSTNAME, AV_TUNNEL_TOKEN and AV_ADMIN_EMAIL (and -y to skip prompts).
# With no CLOUDFLARE_TUNNEL_TOKEN in .env the stack is served directly on ports 80/443 instead.
set -Eeuo pipefail

cd "$(dirname "$(readlink -f "$0")")"
ENV_FILE=.env
YES=false
for a in "$@"; do [[ $a == -y || $a == --yes ]] && YES=true; done

c_ok=$'\e[32m' c_warn=$'\e[33m' c_err=$'\e[31m' c_off=$'\e[0m'
[[ -t 1 ]] || { c_ok='' c_warn='' c_err='' c_off=''; }
say()  { printf '%s▸%s %s\n' "$c_ok" "$c_off" "$*"; }
warn() { printf '%s! %s%s\n' "$c_warn" "$*" "$c_off" >&2; }
die()  { printf '%s✗ %s%s\n' "$c_err" "$*" "$c_off" >&2; exit 1; }
trap 'die "failed at line $LINENO: $BASH_COMMAND"' ERR

SUDO=''
[[ $(id -u) -eq 0 ]] || SUDO='sudo'

confirm() { $YES && return 0; read -r -p "$1 [y/N] " r; [[ $r =~ ^[Yy]$ ]]; }
ask() { # ask VAR "Question" [default]
  local var=$1 q=$2 def=${3:-} v=${!1:-}
  if [[ -z $v ]]; then
    if $YES && [[ -n $def ]]; then v=$def; fi
    while [[ -z $v ]]; do read -r -p "$q${def:+ [$def]}: " v; v=${v:-$def}; done
  fi
  printf -v "$var" '%s' "$v"
}

# --- .env helpers: values are passed through the environment, so / + = & in secrets are safe
env_get() { [[ -f $ENV_FILE ]] && awk -F= -v k="$1" '$1==k { sub(/^[^=]*=/, ""); sub(/[ \t]+#.*$/, ""); print; exit }' "$ENV_FILE" || true; }
env_set() {
  local tmp; tmp=$(mktemp)
  K="$1" V="$2" awk 'BEGIN { k = ENVIRON["K"]; v = ENVIRON["V"]; done = 0 }
    index($0, k "=") == 1 { print k "=" v; done = 1; next } { print }
    END { if (!done) print k "=" v }' "$ENV_FILE" > "$tmp"
  cat "$tmp" > "$ENV_FILE" && rm -f "$tmp"
}

# A tunnel token is base64 of {"a":<account>,"t":<tunnel id>,"s":<secret>}
valid_token() {
  local t=$1
  [[ $t =~ ^eyJ[A-Za-z0-9_=+/-]{40,}$ ]] || return 1
  while (( ${#t} % 4 )); do t+='='; done
  local j; j=$(printf '%s' "$t" | tr '_-' '/+' | base64 -d 2>/dev/null) || true
  [[ $j =~ \"t\":\"[0-9a-fA-F-]{36}\" && $j =~ \"s\":\"[^\"]{8,}\"\}$ ]]   # complete, not cut off by a line wrap
}

tunnel_on() { [[ -n $(env_get CLOUDFLARE_TUNNEL_TOKEN) ]]; }
dc() { if tunnel_on; then docker compose --profile tunnel "$@"; else docker compose "$@"; fi; }

ready_url() {
  local domain; domain=$(env_get DOMAIN)
  if [[ $domain == :* ]]; then echo "http://127.0.0.1:$(env_get HTTP_PORT | grep -E '^[0-9]+$' || echo 80)/api/ready"
  else echo "https://${domain}/api/ready"; fi
}

wait_ready() {
  local url; url=$(ready_url)
  say "Waiting for the API to be ready (${url}) …"
  for _ in $(seq 1 60); do
    if curl -fsS --max-time 5 "$url" 2>/dev/null | grep -q '"ok":true'; then say "API ready"; return 0; fi
    sleep 5
  done
  warn "Not ready after 5 minutes. Check: ./deploy.sh logs api   and   ./deploy.sh status"
  return 1
}

check_tunnel() {
  tunnel_on || return 0
  if dc logs cloudflared --tail 200 2>/dev/null | grep -q 'Registered tunnel connection'; then
    say "Cloudflare Tunnel connected → $(env_get APP_URL)"
  else
    warn "Cloudflare Tunnel not connected yet. Last cloudflared messages:"
    dc logs cloudflared --tail 8 2>/dev/null | sed 's/^/    /' >&2 || true
    warn "Token rejected → re-copy only the eyJ… value into CLOUDFLARE_TUNNEL_TOKEN in .env"
    warn "QUIC/UDP errors → set CLOUDFLARED_PROTOCOL=http2 in .env, then: docker compose --profile tunnel up -d cloudflared"
    warn "Not running at all → check the db/api rows in: ./deploy.sh status"
  fi
}

need_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    [[ $(uname -s) == Linux ]] || die "Install Docker Desktop first: https://docs.docker.com/get-docker/"
    confirm "Docker isn't installed. Install it now with the official script (get.docker.com)?" || die "Docker is required"
    curl -fsSL https://get.docker.com | $SUDO sh
    if [[ -n $SUDO ]]; then
      $SUDO usermod -aG docker "$USER"
      warn "Added $USER to the docker group; log out and in again (or run: newgrp docker), then re-run this script"
      exit 0
    fi
  fi
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required (docker compose version)"
  docker info >/dev/null 2>&1 || die "Can't talk to Docker. Is it running, and is your user in the docker group? (try: newgrp docker)"
}

make_env() {
  [[ -f .env.example ]] || die ".env.example not found — run this from the repository"
  say "Creating .env (secrets are generated; nothing is sent anywhere)"
  ask AV_HOSTNAME "Public hostname (e.g. portal.avengers.com)"
  AV_HOSTNAME=${AV_HOSTNAME#https://}; AV_HOSTNAME=${AV_HOSTNAME%%/*}
  [[ $AV_HOSTNAME =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || die "That doesn't look like a hostname: $AV_HOSTNAME"
  ask AV_TUNNEL_TOKEN "Cloudflare Tunnel token (Zero Trust → Networks → Tunnels)"
  AV_TUNNEL_TOKEN=${AV_TUNNEL_TOKEN##*--token }; AV_TUNNEL_TOKEN=${AV_TUNNEL_TOKEN//[[:space:]]/}
  valid_token "$AV_TUNNEL_TOKEN" || die "That isn't a tunnel token. Zero Trust → Networks → Tunnels → Configure → Docker tab: copy only the eyJ… value after --token"
  ask AV_ADMIN_EMAIL "Your email (becomes platform super admin)"
  [[ $AV_ADMIN_EMAIL =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || die "Invalid email: $AV_ADMIN_EMAIL"

  ( umask 077; cp .env.example "$ENV_FILE" )
  env_set DOMAIN ':80'
  env_set APP_URL "https://${AV_HOSTNAME}"
  env_set PUBLISH_IP 127.0.0.1
  env_set CLOUDFLARE_TUNNEL_TOKEN "$AV_TUNNEL_TOKEN"
  env_set JWT_SECRET "$(openssl rand -base64 48 | tr -d '\n')"
  env_set ENCRYPTION_KEY "$(openssl rand -base64 32 | tr -d '\n')"
  env_set POSTGRES_PASSWORD "$(openssl rand -hex 24)"
  env_set REDIS_PASSWORD "$(openssl rand -hex 24)"
  env_set APP_VERSION "$(git rev-parse --short HEAD 2>/dev/null || echo 1.0.0)"
  env_set SIGNUP_MODE open              # until the first admin signs up — then: ./deploy.sh close-signup
  env_set SUPERADMIN_EMAILS "$AV_ADMIN_EMAIL"
  env_set SEED_DEMO false
  chmod 600 "$ENV_FILE"
  printf '\n%s  Save these two values in your password manager now (losing ENCRYPTION_KEY makes stored\n  SMTP, Telegram and storage credentials unreadable):%s\n' "$c_warn" "$c_off"
  printf '    ENCRYPTION_KEY=%s\n    POSTGRES_PASSWORD=%s\n\n' "$(env_get ENCRYPTION_KEY)" "$(env_get POSTGRES_PASSWORD)"
  $YES || read -r -p "Press Enter once they're saved… " _
}

make_dirs() {
  local d
  for k in PGDATA_DIR MEDIA_DIR BACKUP_DIR; do
    d=$(env_get "$k")
    if [[ -n $d && ! -d $d ]]; then say "Creating $d"; $SUDO mkdir -p "$d"; $SUDO chmod 750 "$d"; fi
  done
  d=$(env_get MEDIA_DIR)
  if [[ -n $d ]]; then $SUDO chown -R 1000:1000 "$d"; fi   # the API runs as uid 1000
  d=$(env_get PGDATA_DIR)
  if [[ -n $d ]]; then $SUDO chown -R 70:70 "$d"; $SUDO chmod 700 "$d"; fi   # postgres (alpine) runs as uid 70
}

preflight() {
  [[ -f $ENV_FILE ]] || die "No .env yet — run: ./deploy.sh install"
  local bad=() k
  for k in JWT_SECRET ENCRYPTION_KEY POSTGRES_PASSWORD REDIS_PASSWORD; do
    [[ $(env_get "$k") == change-me || -z $(env_get "$k") ]] && bad+=("$k")
  done
  ((${#bad[@]} == 0)) || die "Set these in .env first: ${bad[*]}"
  dc config -q || die "docker compose config failed — check .env"
  if tunnel_on && ! valid_token "$(env_get CLOUDFLARE_TUNNEL_TOKEN)"; then
    die "CLOUDFLARE_TUNNEL_TOKEN in .env isn't a valid tunnel token. Copy only the eyJ… value after --token (Zero Trust → Tunnels → Configure → Docker)"
  fi
}

cmd_install() {
  need_docker
  if [[ -f $ENV_FILE ]]; then say ".env exists — keeping it (secrets unchanged)"; else make_env; fi
  make_dirs
  preflight
  say "Building images (first build takes a few minutes) …"
  dc build
  say "Starting the stack …"
  dc up -d
  wait_ready || true
  check_tunnel
  dc ps
  cat <<EOF

${c_ok}Avengers Portal is deployed.${c_off}
  1. Open $(env_get APP_URL)/#signup and create your account with $(env_get SUPERADMIN_EMAILS)
  2. Then run:  ./deploy.sh close-signup
  3. Admin → Platform: Email → Providers (add SMTP, Send test), Branding, Telegram bot
  4. First backup:  ./deploy.sh backup
EOF
}

cmd_update() {
  need_docker; preflight
  if [[ -d .git ]]; then
    git diff --quiet || die "Local changes in the repository — commit or stash them first"
    say "Pulling $(git rev-parse --abbrev-ref HEAD) …"
    git pull --ff-only
    env_set APP_VERSION "$(git rev-parse --short HEAD)"
  fi
  say "Building …";             dc build
  say "Running migrations …"
  dc up -d migrate
  dc wait migrate >/dev/null || die "Migrations failed: ./deploy.sh logs migrate"
  say "Rolling restart …";      dc up -d --no-deps --wait api worker web
  dc up -d                      # anything else that changed (caddy, cloudflared, backup)
  wait_ready
  check_tunnel
  docker image prune -f >/dev/null 2>&1 || true
  say "Updated to $(env_get APP_VERSION)"
}

cmd_status() { preflight; dc ps; curl -fsS --max-time 5 "$(ready_url)" && echo || warn "API not ready"; check_tunnel; }
cmd_backup() { preflight; dc run --rm backup now; say "Backups are in $(env_get BACKUP_DIR)"; }
cmd_logs()   { preflight; dc logs -f --tail 200 "${@}"; }
cmd_stop()   { preflight; if confirm "Stop all services? (data is kept)"; then dc down; fi; }
cmd_close_signup() {
  preflight
  env_set SIGNUP_MODE invite
  dc up -d --no-deps api
  say "Sign-up is now invite-only (people join through invitations, SSO or SCIM)"
}

case "${1:-}" in
  install) cmd_install ;;
  update) cmd_update ;;
  status) cmd_status ;;
  backup) cmd_backup ;;
  logs) shift; args=(); for a in "$@"; do [[ $a == -y || $a == --yes ]] || args+=("$a"); done; cmd_logs "${args[@]}" ;;
  close-signup) cmd_close_signup ;;
  stop) cmd_stop ;;
  *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
