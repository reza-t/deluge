/**
 * Dashboard view: live overview of speeds, transfers, storage, labels, and alerts.
 */

import {
    escapeHtml,
    formatBytes,
    formatEta,
    formatLimitKiB,
    formatRatio,
    formatRelativeTime,
    formatSpeed,
    getTorrentIssue,
    getTorrentPath,
    normalizeState,
} from './format.js';

function buildSpeedChartSvg(history) {
    const width = 640;
    const height = 160;
    const padX = 8;
    const padTop = 14;
    const padBottom = 8;
    const innerW = width - padX * 2;
    const innerH = height - padTop - padBottom;

    const samples = history.length >= 2 ? history : [{ down: 0, up: 0 }, { down: 0, up: 0 }];
    const peak = Math.max(
        1024,
        ...samples.map((p) => Math.max(p.down || 0, p.up || 0))
    );

    const makePoints = (key) =>
        samples.map((p, idx) => {
            const x = padX + (idx / (samples.length - 1)) * innerW;
            const y = padTop + innerH - ((p[key] || 0) / peak) * innerH;
            return [x.toFixed(1), y.toFixed(1)];
        });

    const downPts = makePoints('down');
    const upPts = makePoints('up');

    const toLine = (pts) => pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
    const toArea = (pts) => {
        const bottom = (padTop + innerH).toFixed(1);
        return `${toLine(pts)} L${pts[pts.length - 1][0]},${bottom} L${pts[0][0]},${bottom} Z`;
    };

    const gridLines = [0.25, 0.5, 0.75, 1].map((frac) => {
        const y = (padTop + innerH * (1 - frac)).toFixed(1);
        return `<line x1="${padX}" y1="${y}" x2="${width - padX}" y2="${y}" class="chart-grid" />`;
    });

    return {
        peak,
        svg: `
            <svg viewBox="0 0 ${width} ${height}" class="speed-chart-svg" preserveAspectRatio="none" role="img" aria-label="Live download and upload speed chart">
                <defs>
                    <linearGradient id="grad-down" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.32" />
                        <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.02" />
                    </linearGradient>
                    <linearGradient id="grad-up" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stop-color="var(--success)" stop-opacity="0.28" />
                        <stop offset="100%" stop-color="var(--success)" stop-opacity="0.02" />
                    </linearGradient>
                </defs>
                ${gridLines.join('')}
                <path d="${toArea(upPts)}" fill="url(#grad-up)" />
                <path d="${toArea(downPts)}" fill="url(#grad-down)" />
                <path d="${toLine(upPts)}" fill="none" stroke="var(--success)" stroke-width="2" stroke-linejoin="round" />
                <path d="${toLine(downPts)}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round" />
            </svg>
        `,
    };
}

export function renderDashboard(container, state) {
    const torrents = state.torrents;
    const stats = state.stats || {};
    const totals = state.sessionTotals || {};

    const counts = {
        all: torrents.length,
        downloading: 0,
        seeding: 0,
        paused: 0,
        checking: 0,
        error: 0,
    };

    let totalSize = 0;
    let totalUploaded = 0;
    let totalDownloaded = 0;
    const labelCounts = new Map();
    const issues = [];

    for (const t of torrents) {
        const norm = normalizeState(t.state);
        if (norm.key === 'downloading') counts.downloading++;
        else if (norm.key === 'seeding') counts.seeding++;
        else if (norm.key === 'paused') counts.paused++;
        else if (norm.key === 'checking' || norm.key === 'moving') counts.checking++;
        else if (norm.key === 'error') counts.error++;

        totalSize += t.total_size || 0;
        totalUploaded += t.total_uploaded || 0;
        totalDownloaded += t.all_time_download || t.total_done || 0;

        const lbl = t.label ? t.label : 'Unlabeled';
        labelCounts.set(lbl, (labelCounts.get(lbl) || 0) + 1);

        const issue = getTorrentIssue(t);
        if (issue) {
            issues.push({ torrent: t, issue });
        }
    }

    const globalRatio = totalDownloaded > 0 ? totalUploaded / totalDownloaded : 0;
    const downLimit = formatLimitKiB(stats.max_download);
    const upLimit = formatLimitKiB(stats.max_upload);
    const freeSpace = stats.free_space;
    const lowDisk = typeof freeSpace === 'number' && freeSpace >= 0 && freeSpace < 20 * 1024 ** 3;

    const activeTorrents = torrents
        .filter((t) => (t.download_payload_rate || 0) > 0 || (t.upload_payload_rate || 0) > 0 || normalizeState(t.state).key === 'downloading')
        .sort((a, b) => ((b.download_payload_rate || 0) + (b.upload_payload_rate || 0)) - ((a.download_payload_rate || 0) + (a.upload_payload_rate || 0)))
        .slice(0, 8);

    const recentTorrents = [...torrents]
        .sort((a, b) => Math.max(b.completed_time || 0, b.time_added || 0) - Math.max(a.completed_time || 0, a.time_added || 0))
        .slice(0, 6);

    const sortedLabels = [...labelCounts.entries()].sort((a, b) => b[1] - a[1]);
    const chart = buildSpeedChartSvg(state.speedHistory);

    const schedulerHtml = state.schedulerState
        ? `<span class="badge badge-${state.schedulerState === 'Green' ? 'success' : state.schedulerState === 'Yellow' ? 'warning' : 'danger'}">Scheduler: ${escapeHtml(state.schedulerState)}</span>`
        : '';

    const netSecurityHtml = renderNetworkSecurityPanel(state);

    container.innerHTML = `
        <div class="dash-grid-kpi">
            <article class="kpi-card">
                <div class="kpi-header">
                    <span class="kpi-label">Download</span>
                    ${downLimit ? `<span class="badge badge-neutral">Cap ${escapeHtml(downLimit)}</span>` : '<span class="badge badge-accent">Unlimited</span>'}
                </div>
                <div class="kpi-value text-accent">${escapeHtml(formatSpeed(stats.download_rate || 0))}</div>
                <div class="kpi-meta">
                    <span>Session: <strong>${escapeHtml(formatBytes(totals.total_payload_download ?? 0))}</strong></span>
                    <span>${counts.downloading} active</span>
                </div>
            </article>

            <article class="kpi-card">
                <div class="kpi-header">
                    <span class="kpi-label">Upload</span>
                    ${upLimit ? `<span class="badge badge-neutral">Cap ${escapeHtml(upLimit)}</span>` : '<span class="badge badge-success">Unlimited</span>'}
                </div>
                <div class="kpi-value text-success">${escapeHtml(formatSpeed(stats.upload_rate || 0))}</div>
                <div class="kpi-meta">
                    <span>Session: <strong>${escapeHtml(formatBytes(totals.total_payload_upload ?? 0))}</strong></span>
                    <span>Avg ratio: <strong>${escapeHtml(formatRatio(globalRatio))}</strong></span>
                </div>
            </article>

            <article class="kpi-card">
                <div class="kpi-header">
                    <span class="kpi-label">Transfers</span>
                    <button type="button" class="text-link text-xs" data-goto-torrents="all">View all →</button>
                </div>
                <div class="kpi-value">${counts.all} <span class="kpi-unit">torrents</span></div>
                <div class="kpi-chips">
                    <button type="button" class="chip chip-accent" data-goto-torrents="downloading">↓ ${counts.downloading}</button>
                    <button type="button" class="chip chip-success" data-goto-torrents="seeding">↑ ${counts.seeding}</button>
                    <button type="button" class="chip chip-warning" data-goto-torrents="paused">⏸ ${counts.paused}</button>
                    ${counts.error > 0 ? `<button type="button" class="chip chip-danger" data-goto-torrents="error">! ${counts.error}</button>` : ''}
                </div>
            </article>

            <article class="kpi-card">
                <div class="kpi-header">
                    <span class="kpi-label">Storage &amp; Network</span>
                    ${schedulerHtml || `<span class="badge badge-${stats.has_incoming_connections ? 'success' : 'neutral'}">${stats.has_incoming_connections ? 'Port Open' : 'No Incoming'}</span>`}
                </div>
                <div class="kpi-value ${lowDisk ? 'text-danger' : ''}">${escapeHtml(formatBytes(freeSpace))} <span class="kpi-unit">free</span></div>
                <div class="kpi-meta">
                    <span>Library: <strong>${escapeHtml(formatBytes(totalSize))}</strong></span>
                    <span>DHT: <strong>${stats.dht_nodes ?? 0}</strong> · Peers: <strong>${stats.num_connections ?? 0}</strong></span>
                </div>
            </article>
        </div>

        <div class="dash-grid-main">
            <section class="panel panel-chart">
                <div class="panel-header">
                    <div>
                        <h3 class="panel-title">Live Activity</h3>
                        <p class="panel-subtitle">Real-time throughput (last ~2 minutes)</p>
                    </div>
                    <div class="chart-legend">
                        <span class="legend-item"><i class="dot dot-accent"></i>Download</span>
                        <span class="legend-item"><i class="dot dot-success"></i>Upload</span>
                        <span class="muted text-xs">Peak: ${escapeHtml(formatSpeed(chart.peak))}</span>
                    </div>
                </div>
                <div class="chart-wrap">
                    ${chart.svg}
                </div>
            </section>

            <section class="panel">
                <div class="panel-header">
                    <div>
                        <h3 class="panel-title">Needs Attention</h3>
                        <p class="panel-subtitle">Errors and tracker issues</p>
                    </div>
                    ${issues.length > 0 ? `<span class="badge badge-danger">${issues.length}</span>` : '<span class="badge badge-success">Healthy</span>'}
                </div>
                ${
                    issues.length === 0
                        ? `<div class="empty-calm">
                               <span class="calm-check">✓</span>
                               <div>
                                   <strong>All clear</strong>
                                   <div class="muted text-xs">No torrent or tracker errors detected.</div>
                               </div>
                           </div>`
                        : `<div class="issue-list">
                               ${issues
                                   .slice(0, 6)
                                   .map(
                                       ({ torrent, issue }) => `
                                       <div class="issue-item">
                                           <div class="issue-name">${escapeHtml(torrent.name)}</div>
                                           <div class="issue-msg">${escapeHtml(issue)}</div>
                                       </div>`
                                   )
                                   .join('')}
                           </div>`
                }
            </section>
        </div>

        <div class="dash-grid-bottom">
            <section class="panel">
                <div class="panel-header">
                    <div>
                        <h3 class="panel-title">Active Now</h3>
                        <p class="panel-subtitle">Currently downloading or uploading</p>
                    </div>
                    <button type="button" class="text-link text-xs" data-goto-torrents="all">All torrents →</button>
                </div>
                ${
                    activeTorrents.length === 0
                        ? `<div class="empty-muted">No active transfers right now.</div>`
                        : `<div class="compact-list">
                               ${activeTorrents
                                   .map((t) => {
                                       const norm = normalizeState(t.state);
                                       const pct = Math.min(100, Math.max(0, t.progress || 0));
                                       const isPaused = norm.key === 'paused';
                                       return `
                                       <div class="compact-row">
                                           <div class="compact-info">
                                               <div class="compact-title" title="${escapeHtml(t.name)}">${escapeHtml(t.name)}</div>
                                               <div class="progress-track progress-sm">
                                                   <div class="progress-fill tone-${norm.tone}" style="width: ${pct.toFixed(1)}%"></div>
                                               </div>
                                               <div class="compact-meta">
                                                   <span class="badge badge-${norm.tone}">${escapeHtml(norm.label)}</span>
                                                   <span>${pct.toFixed(1)}%</span>
                                                   ${(t.download_payload_rate || 0) > 0 ? `<span class="text-accent">↓ ${escapeHtml(formatSpeed(t.download_payload_rate))}</span>` : ''}
                                                   ${(t.upload_payload_rate || 0) > 0 ? `<span class="text-success">↑ ${escapeHtml(formatSpeed(t.upload_payload_rate))}</span>` : ''}
                                                   ${t.eta > 0 ? `<span>ETA ${escapeHtml(formatEta(t.eta))}</span>` : ''}
                                               </div>
                                           </div>
                                           <button
                                               type="button"
                                               class="icon-btn"
                                               data-action="${isPaused ? 'resume' : 'pause'}"
                                               data-id="${escapeHtml(t.id)}"
                                               title="${isPaused ? 'Resume' : 'Pause'}"
                                               aria-label="${isPaused ? 'Resume' : 'Pause'} ${escapeHtml(t.name)}"
                                           >${isPaused ? '▶' : '⏸'}</button>
                                       </div>`;
                                   })
                                   .join('')}
                           </div>`
                }
            </section>

            <section class="panel">
                <div class="panel-header">
                    <div>
                        <h3 class="panel-title">By Label</h3>
                        <p class="panel-subtitle">Distribution across categories</p>
                    </div>
                </div>
                ${
                    sortedLabels.length === 0
                        ? `<div class="empty-muted">No torrents loaded yet.</div>`
                        : `<div class="label-bars">
                               ${sortedLabels
                                   .map(([label, count]) => {
                                       const pct = torrents.length > 0 ? (count / torrents.length) * 100 : 0;
                                       const filterVal = label === 'Unlabeled' ? '__unlabeled__' : label;
                                       return `
                                       <button type="button" class="label-bar-row label-bar-btn" data-goto-label="${escapeHtml(filterVal)}">
                                           <div class="label-bar-head">
                                               <span class="label-name">${escapeHtml(label)}</span>
                                               <span class="muted tabular">${count}</span>
                                           </div>
                                           <div class="progress-track progress-xs">
                                               <div class="progress-fill tone-accent" style="width: ${pct.toFixed(1)}%"></div>
                                           </div>
                                       </button>`;
                                   })
                                   .join('')}
                           </div>`
                }

                <div class="panel-divider"></div>
                <div class="panel-header panel-header-tight">
                    <h3 class="panel-title">Recent Activity</h3>
                </div>
                ${
                    recentTorrents.length === 0
                        ? `<div class="empty-muted">No recent torrents.</div>`
                        : `<div class="recent-list">
                               ${recentTorrents
                                   .map((t) => {
                                       const norm = normalizeState(t.state);
                                       const isDone = t.is_finished || (t.progress || 0) >= 100;
                                       const ts = isDone && t.completed_time ? t.completed_time : t.time_added;
                                       const path = getTorrentPath(t);
                                       return `
                                       <div class="recent-item">
                                           <div class="recent-name" title="${escapeHtml(t.name)}">${escapeHtml(t.name)}</div>
                                           <div class="recent-meta">
                                               <span class="badge badge-${norm.tone}">${escapeHtml(norm.label)}</span>
                                               ${path ? `<span class="muted path-pill">${escapeHtml(path)}</span>` : ''}
                                               <span class="muted">${isDone ? 'Done' : 'Added'} ${escapeHtml(formatRelativeTime(ts))}</span>
                                           </div>
                                       </div>`;
                                   })
                                   .join('')}
                           </div>`
                }
            </section>
        </div>

        ${netSecurityHtml}
    `;
}

const PROXY_TYPES = {
    0: 'None',
    1: 'SOCKS4',
    2: 'SOCKS5',
    3: 'SOCKS5 (Auth)',
    4: 'HTTP',
    5: 'HTTP (Auth)',
    6: 'I2P',
};

const ENC_POLICY = {
    0: { label: 'Forced', tone: 'success' },
    1: { label: 'Enabled', tone: 'accent' },
    2: { label: 'Disabled', tone: 'danger' },
};

const ENC_LEVEL = {
    0: 'Handshake',
    1: 'Full Stream',
    2: 'Either',
};

function renderNetworkSecurityPanel(state) {
    const cfg = state.coreConfig || {};
    const stats = state.stats || {};
    const proxy = cfg.proxy || {};
    const proxyType = Number(proxy.type ?? 0);
    const proxyEnabled = proxyType > 0;

    const rawIp = stats.external_ip || '';
    const ipDisplay = !rawIp
        ? 'Not reported yet'
        : state.hideExternalIp
          ? '•••.•••.•••.•••'
          : rawIp;

    const activePort = state.listenPort || (Array.isArray(cfg.listen_ports) ? cfg.listen_ports[0] : null);
    const listenIf = cfg.listen_interface || 'All interfaces (0.0.0.0)';
    const outgoingIf = cfg.outgoing_interface || 'Default route';

    const encIn = ENC_POLICY[cfg.enc_in_policy ?? 1] || ENC_POLICY[1];
    const encOut = ENC_POLICY[cfg.enc_out_policy ?? 1] || ENC_POLICY[1];
    const encLevel = ENC_LEVEL[cfg.enc_level ?? 2] || 'Either';

    const isHttps = window.location.protocol === 'https:';
    const hasBlocklist = (state.enabledPlugins || []).includes('Blocklist');
    const allowRemote = Boolean(cfg.allow_remote);
    const daemonPort = cfg.daemon_port || 58846;

    const protocolBadges = [
        ['DHT', cfg.dht],
        ['PeX', cfg.utpex],
        ['LSD', cfg.lsd],
        ['UPnP', cfg.upnp],
        ['NAT-PMP', cfg.natpmp],
        ['SSL Torrents', cfg.ssl_torrents],
        ['Blocklist', hasBlocklist],
    ];

    const proxyFlags = [];
    if (proxyEnabled) {
        if (proxy.force_proxy) proxyFlags.push(['Force Proxy', 'success']);
        if (proxy.anonymous_mode) proxyFlags.push(['Anonymous Mode', 'success']);
        if (proxy.proxy_hostnames) proxyFlags.push(['Proxy DNS', 'accent']);
        if (proxy.proxy_peer_connections) proxyFlags.push(['Peers', 'neutral']);
        if (proxy.proxy_tracker_connections) proxyFlags.push(['Trackers', 'neutral']);
    }

    return `
        <section class="panel netsec-panel">
            <div class="panel-header">
                <div>
                    <h3 class="panel-title">Network &amp; Security</h3>
                    <p class="panel-subtitle">Live external IP, port &amp; interfaces, proxy setup, and encryption posture</p>
                </div>
                <div class="row gap-sm">
                    <button type="button" class="btn btn-secondary btn-sm" data-open-settings="proxy">Proxy Settings</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-open-settings="network">Network &amp; Security</button>
                </div>
            </div>

            <div class="netsec-grid">
                <div class="netsec-card">
                    <div class="netsec-head">
                        <span class="kpi-label">IP &amp; Connectivity</span>
                        <span class="badge badge-${stats.has_incoming_connections ? 'success' : 'warning'}">
                            ${stats.has_incoming_connections ? 'Incoming Open' : 'No Incoming'}
                        </span>
                    </div>
                    <div class="netsec-kv-list">
                        <div class="netsec-kv">
                            <span>External IP</span>
                            <div class="row gap-sm">
                                <strong class="mono">${escapeHtml(ipDisplay)}</strong>
                                ${
                                    rawIp
                                        ? `<button type="button" class="icon-btn icon-btn-xs" data-toggle-ip title="${state.hideExternalIp ? 'Show IP address' : 'Hide IP address'}" aria-label="Toggle external IP visibility">${state.hideExternalIp ? '👁' : '🙈'}</button>`
                                        : ''
                                }
                            </div>
                        </div>
                        <div class="netsec-kv">
                            <span>Listen Port</span>
                            <strong class="mono tabular">${activePort ? escapeHtml(activePort) : '—'}${cfg.random_port ? ' (random)' : ' (fixed)'}</strong>
                        </div>
                        <div class="netsec-kv">
                            <span>Listen Interface</span>
                            <strong class="mono">${escapeHtml(listenIf)}</strong>
                        </div>
                        <div class="netsec-kv">
                            <span>Outgoing Interface</span>
                            <strong class="mono">${escapeHtml(outgoingIf)}</strong>
                        </div>
                    </div>
                </div>

                <div class="netsec-card">
                    <div class="netsec-head">
                        <span class="kpi-label">Proxy Setup</span>
                        <span class="badge badge-${proxyEnabled ? 'success' : 'neutral'}">
                            ${escapeHtml(PROXY_TYPES[proxyType] || 'None')}
                        </span>
                    </div>
                    ${
                        proxyEnabled
                            ? `<div class="netsec-kv-list">
                                   <div class="netsec-kv">
                                       <span>Endpoint</span>
                                       <strong class="mono">${escapeHtml(proxy.hostname || '—')}:${escapeHtml(proxy.port || '')}</strong>
                                   </div>
                                   <div class="netsec-kv">
                                       <span>Authentication</span>
                                       <strong>${proxy.username ? `User "${escapeHtml(proxy.username)}"` : 'No credentials'}</strong>
                                   </div>
                               </div>
                               <div class="netsec-badges">
                                   ${proxyFlags.map(([lbl, tone]) => `<span class="badge badge-${tone}">${escapeHtml(lbl)}</span>`).join('')}
                               </div>`
                            : `<div class="netsec-empty">
                                   <strong>Direct connection (no proxy)</strong>
                                   <div class="muted text-xs">Configure SOCKS5, HTTP, or I2P under Proxy Settings if needed.</div>
                               </div>`
                    }
                </div>

                <div class="netsec-card">
                    <div class="netsec-head">
                        <span class="kpi-label">Encryption &amp; Access</span>
                        <span class="badge badge-${encOut.tone === 'danger' || encIn.tone === 'danger' ? 'danger' : encOut.tone === 'success' && encIn.tone === 'success' ? 'success' : 'accent'}">
                            ${escapeHtml(encLevel)}
                        </span>
                    </div>
                    <div class="netsec-kv-list">
                        <div class="netsec-kv">
                            <span>Peer Encryption</span>
                            <strong>In: <span class="text-${encIn.tone === 'danger' ? 'danger' : encIn.tone === 'success' ? 'success' : 'accent'}">${encIn.label}</span> · Out: <span class="text-${encOut.tone === 'danger' ? 'danger' : encOut.tone === 'success' ? 'success' : 'accent'}">${encOut.label}</span></strong>
                        </div>
                        <div class="netsec-kv">
                            <span>Remote RPC (:${escapeHtml(daemonPort)})</span>
                            <strong>${allowRemote ? 'Remote clients allowed' : 'Localhost only'}</strong>
                        </div>
                        <div class="netsec-kv">
                            <span>Web UI Transport</span>
                            <strong class="${isHttps ? 'text-success' : 'muted'}">${isHttps ? 'HTTPS (encrypted)' : 'HTTP (local LAN)'}</strong>
                        </div>
                    </div>
                    <div class="netsec-badges">
                        ${protocolBadges
                            .map(
                                ([lbl, on]) =>
                                    `<span class="badge badge-${on ? 'accent' : 'neutral'}" style="${on ? '' : 'opacity:0.55'}">${escapeHtml(lbl)}: ${on ? 'On' : 'Off'}</span>`
                            )
                            .join('')}
                    </div>
                </div>
            </div>
        </section>
    `;
}
