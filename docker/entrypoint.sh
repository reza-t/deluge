#!/usr/bin/env bash
set -euo pipefail

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
UMASK="${UMASK:-022}"
TZ="${TZ:-Etc/UTC}"
DELUGE_LOGLEVEL="${DELUGE_LOGLEVEL:-error}"
DELUGE_WEB_PORT="${DELUGE_WEB_PORT:-}"
CONFIG_DIR="/config"
DOWNLOADS_DIR="/downloads"

# Apply umask for created files (configs and downloads)
umask "$UMASK"

# Configure timezone when running as root
if [ "$(id -u)" -eq 0 ] && [ -n "$TZ" ] && [ -f "/usr/share/zoneinfo/$TZ" ]; then
    ln -snf "/usr/share/zoneinfo/$TZ" /etc/localtime
    echo "$TZ" > /etc/timezone
fi

# Adjust deluge user/group UID/GID to match PUID/PGID when running as root
RUN_PREFIX=()
if [ "$(id -u)" -eq 0 ]; then
    current_gid="$(id -g deluge)"
    if [ "$current_gid" != "$PGID" ]; then
        groupmod -o -g "$PGID" deluge
    fi

    current_uid="$(id -u deluge)"
    if [ "$current_uid" != "$PUID" ]; then
        usermod -o -u "$PUID" deluge
    fi

    mkdir -p "$CONFIG_DIR" "$DOWNLOADS_DIR"

    # Seed default core.conf on first run without overwriting existing configs
    if [ ! -f "$CONFIG_DIR/core.conf" ] && [ -f /defaults/core.conf ]; then
        cp /defaults/core.conf "$CONFIG_DIR/core.conf"
    fi

    # Remove stale PID file left behind after an unclean container stop
    rm -f "$CONFIG_DIR/deluged.pid"

    # Own /config recursively; only chown /downloads if it is still root-owned
    # (e.g. a fresh Docker volume) so host NAS/media bind-mount permissions stay intact
    chown -R "${PUID}:${PGID}" "$CONFIG_DIR"
    if [ "$(stat -c '%u:%g' "$DOWNLOADS_DIR" 2>/dev/null || true)" = "0:0" ]; then
        chown "${PUID}:${PGID}" "$DOWNLOADS_DIR" 2>/dev/null || true
    fi

    RUN_PREFIX=(gosu "${PUID}:${PGID}")
else
    mkdir -p "$CONFIG_DIR" "$DOWNLOADS_DIR" 2>/dev/null || true
    if [ ! -f "$CONFIG_DIR/core.conf" ] && [ -f /defaults/core.conf ]; then
        cp /defaults/core.conf "$CONFIG_DIR/core.conf"
    fi
    rm -f "$CONFIG_DIR/deluged.pid"
fi

# Allow running arbitrary commands (e.g. deluge-console, bash)
if [ "$#" -gt 0 ]; then
    exec "${RUN_PREFIX[@]}" "$@"
fi

echo "Starting Deluge (PUID=${PUID}, PGID=${PGID}, UMASK=${UMASK}, TZ=${TZ}, LOGLEVEL=${DELUGE_LOGLEVEL})"

DAEMON_PID=""
WEB_PID=""
SHUTTING_DOWN=0

shutdown() {
    if [ "$SHUTTING_DOWN" -eq 1 ]; then
        return
    fi
    SHUTTING_DOWN=1
    echo "Shutting down Deluge gracefully..."

    if [ -n "$WEB_PID" ] && kill -0 "$WEB_PID" 2>/dev/null; then
        kill -TERM "$WEB_PID" 2>/dev/null || true
        wait "$WEB_PID" 2>/dev/null || true
    fi

    if [ -n "$DAEMON_PID" ] && kill -0 "$DAEMON_PID" 2>/dev/null; then
        kill -TERM "$DAEMON_PID" 2>/dev/null || true
        wait "$DAEMON_PID" 2>/dev/null || true
    fi

    echo "Deluge stopped."
}

trap 'shutdown; exit 0' SIGTERM SIGINT SIGQUIT

# Start deluged in foreground mode
"${RUN_PREFIX[@]}" deluged -c "$CONFIG_DIR" -d --loglevel="$DELUGE_LOGLEVEL" &
DAEMON_PID=$!

# Start deluge-web in foreground mode
WEB_ARGS=(-c "$CONFIG_DIR" -d --loglevel="$DELUGE_LOGLEVEL")
if [ -n "$DELUGE_WEB_PORT" ]; then
    WEB_ARGS+=(-p "$DELUGE_WEB_PORT")
fi
"${RUN_PREFIX[@]}" deluge-web "${WEB_ARGS[@]}" &
WEB_PID=$!

# Wait for either process to exit; if one exits unexpectedly, stop the other cleanly
set +e
wait -n "$DAEMON_PID" "$WEB_PID"
EXIT_CODE=$?
set -e

if [ "$SHUTTING_DOWN" -eq 0 ]; then
    echo "A Deluge process exited unexpectedly (code ${EXIT_CODE}), shutting down..." >&2
    shutdown
    exit "${EXIT_CODE:-1}"
fi
