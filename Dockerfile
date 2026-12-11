# syntax=docker/dockerfile:1

ARG PYTHON_VERSION=3.13

# ---------------------------------------------------------------------------
# Stage 1: Build Deluge and Python dependencies in an isolated virtual env
# ---------------------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim-bookworm AS builder

ARG DELUGE_VERSION=2.2.0.dev0

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    VIRTUAL_ENV=/opt/venv \
    PATH="/opt/venv/bin:${PATH}"

WORKDIR /src

# Create virtual environment and install build + runtime Python dependencies
# Copy requirements first for optimal Docker layer caching
COPY requirements.txt ./
RUN python -m venv "${VIRTUAL_ENV}" \
    && pip install --no-cache-dir wheel "setuptools<82" rjsmin \
    && pip install --no-cache-dir -r requirements.txt

# Copy Deluge source code and build/install from source
COPY . .

# Ensure version.py can resolve a PEP 440 version when .git is absent
RUN if [ ! -f RELEASE-VERSION ]; then \
        echo "${DELUGE_VERSION}" > RELEASE-VERSION; \
    fi \
    && pip install --no-cache-dir --no-build-isolation --no-deps . \
    && python -c "import deluge.common, libtorrent, pygeoip; print('Deluge:', deluge.common.get_version(), 'libtorrent:', libtorrent.__version__)"

# ---------------------------------------------------------------------------
# Stage 2: Minimal LinuxServer-compatible runtime image
# ---------------------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim-bookworm AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    VIRTUAL_ENV=/opt/venv \
    PATH="/opt/venv/bin:${PATH}" \
    HOME=/config \
    XDG_CONFIG_HOME=/config \
    PUID=1000 \
    PGID=1000 \
    UMASK=022 \
    TZ=Etc/UTC \
    DELUGE_LOGLEVEL=error

# Enable Debian non-free for official RARLAB unrar (amd64 + arm64), and install:
# - gosu: clean privilege drop for PUID/PGID
# - tzdata: timezone support via TZ
# - geoip-database: provides /usr/share/GeoIP/GeoIP.dat for peer country flags
# - unrar, p7zip-full (7zr), unzip, tar, bzip2, xz-utils: Extractor plugin tools
RUN sed -i 's/^Components:.*/Components: main contrib non-free/' /etc/apt/sources.list.d/debian.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        bzip2 \
        geoip-database \
        gosu \
        p7zip-full \
        tar \
        tzdata \
        unrar \
        unzip \
        xz-utils \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 1000 deluge \
    && useradd -u 1000 -g 1000 -d /config -s /usr/sbin/nologin -M deluge \
    && mkdir -p /config /downloads /defaults \
    && chown -R deluge:deluge /config /downloads

# Copy built virtualenv from builder stage
COPY --from=builder /opt/venv /opt/venv

# Copy default config and entrypoint
COPY docker/default-core.conf /defaults/core.conf
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh

# Web UI (8112), BitTorrent P2P (6881 TCP/UDP), deluged RPC (58846)
EXPOSE 8112/tcp 6881/tcp 6881/udp 58846/tcp

VOLUME ["/config", "/downloads"]

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
    CMD python -c "import os, socket; s = socket.create_connection(('127.0.0.1', int(os.environ.get('DELUGE_WEB_PORT') or 8112)), timeout=5); s.close()"

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
