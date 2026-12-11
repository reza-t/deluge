# Personal Deluge Docker Image (`ghcr.io/reza-t/deluge`)

Multi-architecture (`linux/amd64`, `linux/arm64`) Deluge container image built directly from this repository's source, designed as a drop-in replacement for `lscr.io/linuxserver/deluge`.

## What's Included

- **Deluge built from source** (`deluged`, `deluge-web`, `deluge-console`, minified Web UI, translations, and all built-in plugins)
- **libtorrent 2.x** (prebuilt `manylinux` wheels for both `amd64` and `arm64`)
- **Extractor plugin archive tools**: `unrar` (RARLAB), `7zr` (`p7zip-full`), `unzip`, `tar`, `unxz`, `unlzma`, `bunzip2`
- **GeoIP peer country flags**: `pygeoip` + `/usr/share/GeoIP/GeoIP.dat`
- **LinuxServer-compatible runtime**: `PUID`, `PGID`, `UMASK`, `TZ`, `DELUGE_LOGLEVEL`, `/config`, `/downloads`, and graceful `SIGTERM` shutdown so `libtorrent` flushes fastresume data cleanly

## Quick Start (Docker Compose)

Use [`docker/docker-compose.yml`](docker-compose.yml):

```yaml
services:
  deluge:
    image: ghcr.io/reza-t/deluge:latest
    container_name: deluge
    restart: unless-stopped
    environment:
      - PUID=1000
      - PGID=1000
      - UMASK=022
      - TZ=Etc/UTC
      - DELUGE_LOGLEVEL=error
    ports:
      - "8112:8112"
      - "6881:6881"
      - "6881:6881/udp"
      - "58846:58846"
    volumes:
      - /path/to/config:/config
      - /path/to/downloads:/downloads
    stop_grace_period: 30s
```

Default Web UI password (on a fresh `/config` volume): `deluge` at `http://<host>:8112`.

## Migrating from `linuxserver/deluge`

1. Stop your existing `linuxserver/deluge` container.
2. Swap the image to `ghcr.io/reza-t/deluge:latest` while keeping the same `/config` and `/downloads` volume mounts, `PUID`, `PGID`, `UMASK`, `TZ`, and port mappings.
3. Start the container. Existing files in `/config` (including `core.conf`, `web.conf`, `auth`, `state/`, and `plugins/`) are preserved untouched.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PUID` | `1000` | User ID for file ownership and running Deluge processes |
| `PGID` | `1000` | Group ID for file ownership and running Deluge processes |
| `UMASK` | `022` | File creation mask (e.g. `002` for group-writable downloads) |
| `TZ` | `Etc/UTC` | Container timezone (e.g. `Europe/Berlin`, `America/New_York`) |
| `DELUGE_LOGLEVEL` | `error` | Deluge log level: `none`, `critical`, `error`, `warning`, `info`, `debug` |
| `DELUGE_WEB_PORT` | *(from `web.conf`, default `8112`)* | Optional override for `deluge-web` listening port |

## CLI & Console Access

Run `deluge-console` inside the running container:

```bash
docker exec -it deluge deluge-console -c /config
```

## Automated Builds & Publishing (GHCR)

The GitHub Actions workflow [`.github/workflows/docker.yml`](../.github/workflows/docker.yml):

1. Runs a build + runtime smoke test on `linux/amd64` (including pull requests).
2. Builds and publishes multi-arch images (`linux/amd64`, `linux/arm64`) to `ghcr.io/reza-t/deluge` on pushes to `develop`/`main`, tags (`deluge-*`, `v*`), or manual workflow runs.

### GHCR Visibility / Pulling

- **Public image**: After the first publish, open `https://github.com/reza-t?tab=packages` -> `deluge` -> **Package settings** -> **Change visibility** to Public (if you want to pull without `docker login`).
- **Private image**: Authenticate your host with a GitHub PAT (`read:packages` scope):

```bash
echo "$GHCR_TOKEN" | docker login ghcr.io -u reza-t --password-stdin
```

## Local Build

```bash
docker build -t ghcr.io/reza-t/deluge:local .
```
