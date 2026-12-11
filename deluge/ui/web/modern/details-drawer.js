/**
 * Step 4: Collapsible Details Drawer (Overview, Files, Peers, Trackers, Options).
 * Reads and updates strictly via Deluge's existing JSON-RPC API.
 */

import { api, BASE, DETAIL_KEYS } from './api.js';
import {
    escapeHtml,
    formatBytes,
    formatDateTime,
    formatDuration,
    formatEta,
    formatRatio,
    formatSpeed,
    getTorrentIssue,
    getTorrentPath,
    normalizeState,
} from './format.js';

const PRIORITY_OPTIONS = [
    { value: 0, label: 'Skip' },
    { value: 1, label: 'Low' },
    { value: 4, label: 'Normal' },
    { value: 7, label: 'High' },
];

function flattenFileEntries(node, prefix = '') {
    const rows = [];
    if (!node || typeof node !== 'object') return rows;
    const contents = node.contents || node;
    const entries = Object.entries(contents).sort((a, b) => {
        const aDir = a[1]?.type === 'dir' ? 0 : 1;
        const bDir = b[1]?.type === 'dir' ? 0 : 1;
        return aDir - bDir || a[0].localeCompare(b[0]);
    });
    for (const [name, item] of entries) {
        const fullPath = prefix ? `${prefix}/${name}` : name;
        if (item?.type === 'dir' && item.contents) {
            rows.push(...flattenFileEntries(item, fullPath));
        } else if (item && typeof item.index === 'number') {
            rows.push({
                index: item.index,
                path: fullPath,
                size: item.size || 0,
                progress: (item.progress || 0) * 100,
                priority: item.priority ?? 4,
            });
        }
    }
    return rows;
}

export function createDetailsDrawer({ getCachedTorrent, onAction, onOpenMove, onRefresh, showToast }) {
    const backdrop = document.getElementById('details-drawer-backdrop');
    const drawer = document.getElementById('details-drawer');
    let currentId = null;
    let activeTab = 'overview';
    let detailData = null;
    let filesData = null;
    let loading = false;
    let loadError = null;

    async function loadDetails(silent = false) {
        if (!currentId) return;
        loadError = null;
        if (!silent && !detailData) {
            loading = true;
            render();
        }
        try {
            const [status, files] = await Promise.all([
                api.getTorrentStatus(currentId, DETAIL_KEYS),
                activeTab === 'files' ? api.getTorrentFiles(currentId) : Promise.resolve(filesData),
            ]);
            if (!status || Object.keys(status).length === 0) {
                close();
                return;
            }
            detailData = { id: currentId, ...status };
            if (activeTab === 'files') filesData = files;
            loading = false;
            render();
        } catch (err) {
            loading = false;
            loadError = err.message || 'Could not load torrent details';
            render();
            if (!silent) showToast(`Could not load details: ${loadError}`, 'danger');
        }
    }

    function render() {
        if (!currentId) {
            backdrop.classList.add('hidden');
            return;
        }
        backdrop.classList.remove('hidden');

        if ((loading || !detailData) && !loadError) {
            drawer.innerHTML = `
                <div class="drawer-header">
                    <div class="drawer-title">Loading torrent details…</div>
                    <button type="button" class="icon-btn" id="drawer-close" aria-label="Close details">✕</button>
                </div>`;
            drawer.querySelector('#drawer-close').addEventListener('click', close);
            return;
        }

        if (loadError && !detailData) {
            drawer.innerHTML = `
                <div class="drawer-header">
                    <div class="drawer-title">Torrent Details</div>
                    <button type="button" class="icon-btn" id="drawer-close" aria-label="Close details">✕</button>
                </div>
                <div class="drawer-body">
                    <div class="inline-error">${escapeHtml(loadError)}</div>
                </div>`;
            drawer.querySelector('#drawer-close').addEventListener('click', close);
            return;
        }

        const t = detailData;
        const norm = normalizeState(t.state);
        const isPaused = norm.key === 'paused';

        drawer.innerHTML = `
            <div class="drawer-header">
                <div class="drawer-title-group">
                    <h3 class="drawer-title" title="${escapeHtml(t.name)}">${escapeHtml(t.name)}</h3>
                    <div class="row gap-sm">
                        <span class="badge badge-${norm.tone}">${escapeHtml(norm.label)}</span>
                        ${t.label ? `<span class="badge badge-label">${escapeHtml(t.label)}</span>` : ''}
                    </div>
                </div>
                <div class="drawer-head-actions">
                    <button type="button" class="btn btn-secondary btn-sm" data-drawer-act="${isPaused ? 'resume' : 'pause'}">${isPaused ? '▶ Resume' : '⏸ Pause'}</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-drawer-act="recheck" title="Force recheck">Recheck</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-drawer-act="reannounce" title="Update tracker">Reannounce</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-drawer-act="move">Move</button>
                    <button type="button" class="btn btn-danger btn-sm" data-drawer-act="remove">Remove</button>
                    <button type="button" class="icon-btn" id="drawer-close" aria-label="Close details">✕</button>
                </div>
            </div>

            <div class="drawer-tabs" role="tablist">
                ${[
                    ['overview', 'Overview'],
                    ['files', `Files${t.num_files ? ` (${t.num_files})` : ''}`],
                    ['peers', `Peers (${(t.peers || []).length})`],
                    ['trackers', `Trackers (${(t.trackers || []).length})`],
                    ['options', 'Options'],
                ]
                    .map(
                        ([key, label]) =>
                            `<button type="button" class="drawer-tab ${activeTab === key ? 'active' : ''}" data-drawer-tab="${key}">${escapeHtml(label)}</button>`
                    )
                    .join('')}
            </div>

            <div class="drawer-body">
                ${renderTabBody(t)}
            </div>
        `;

        wireDrawerEvents();
    }

    function renderTabBody(t) {
        if (activeTab === 'overview') return renderOverview(t);
        if (activeTab === 'files') return renderFiles();
        if (activeTab === 'peers') return renderPeers(t.peers || []);
        if (activeTab === 'trackers') return renderTrackers(t.trackers || [], t.tracker_status);
        if (activeTab === 'options') return renderOptions(t);
        return '';
    }

    function renderOverview(t) {
        const issue = getTorrentIssue(t);
        const path = getTorrentPath(t);
        const pct = Math.min(100, Math.max(0, t.progress || 0));

        return `
            ${issue ? `<div class="inline-error" style="margin-top:0;margin-bottom:14px">${escapeHtml(issue)}</div>` : ''}
            <div class="detail-grid">
                <div class="detail-kv"><span>Progress</span><strong>${pct.toFixed(2)}% (${escapeHtml(formatBytes(t.total_done || 0))} / ${escapeHtml(formatBytes(t.total_size || 0))})</strong></div>
                <div class="detail-kv"><span>Uploaded / Ratio</span><strong>${escapeHtml(formatBytes(t.total_uploaded || 0))} · Ratio ${escapeHtml(formatRatio(t.ratio))}</strong></div>
                <div class="detail-kv"><span>Speed</span><strong>↓ ${escapeHtml(formatSpeed(t.download_payload_rate || 0))} · ↑ ${escapeHtml(formatSpeed(t.upload_payload_rate || 0))}</strong></div>
                <div class="detail-kv"><span>ETA</span><strong>${escapeHtml(formatEta(t.eta))}</strong></div>
                <div class="detail-kv"><span>Seeds / Peers</span><strong>${t.num_seeds ?? 0} (${t.total_seeds ?? 0}) / ${t.num_peers ?? 0} (${t.total_peers ?? 0})</strong></div>
                <div class="detail-kv"><span>Active / Seeding</span><strong>${escapeHtml(formatDuration(t.active_time))} / ${escapeHtml(formatDuration(t.seeding_time))}</strong></div>
                <div class="detail-kv"><span>Added</span><strong>${escapeHtml(formatDateTime(t.time_added))}</strong></div>
                <div class="detail-kv"><span>Completed</span><strong>${escapeHtml(formatDateTime(t.completed_time))}</strong></div>
                <div class="detail-kv detail-kv-wide"><span>Save Path</span><strong class="mono">${escapeHtml(path || '—')}</strong></div>
                <div class="detail-kv detail-kv-wide">
                    <span>Info Hash</span>
                    <strong class="mono copyable" data-copy="${escapeHtml(t.hash || t.id)}" title="Click to copy">${escapeHtml(t.hash || t.id)}</strong>
                </div>
                <div class="detail-kv detail-kv-wide"><span>Tracker Status</span><strong>${escapeHtml(t.tracker_status || '—')}</strong></div>
                ${t.comment ? `<div class="detail-kv detail-kv-wide"><span>Comment</span><strong>${escapeHtml(t.comment)}</strong></div>` : ''}
            </div>
        `;
    }

    function renderFiles() {
        if (!filesData) {
            return '<div class="muted">Loading files…</div>';
        }
        const rows = flattenFileEntries(filesData);
        if (rows.length === 0) {
            return '<div class="empty-muted">Metadata not yet available for this torrent.</div>';
        }

        return `
            <div class="files-toolbar">
                <span class="muted text-xs">${rows.length} ${rows.length === 1 ? 'file' : 'files'}</span>
                <div class="row gap-sm">
                    <button type="button" class="btn btn-secondary btn-sm" data-bulk-prio="4">Set All Normal</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-bulk-prio="0">Skip All</button>
                </div>
            </div>
            <div class="data-table-wrap">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>File</th>
                            <th class="num">Size</th>
                            <th class="num">Progress</th>
                            <th class="num">Priority</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows
                            .map(
                                (r) => `
                                <tr>
                                    <td class="file-path-cell" title="${escapeHtml(r.path)}">${escapeHtml(r.path)}</td>
                                    <td class="num tabular">${escapeHtml(formatBytes(r.size))}</td>
                                    <td class="num tabular">${r.progress.toFixed(1)}%</td>
                                    <td class="num">
                                        <select class="select select-xs" data-file-prio="${r.index}">
                                            ${PRIORITY_OPTIONS.map(
                                                (o) =>
                                                    `<option value="${o.value}" ${Number(r.priority) === o.value ? 'selected' : ''}>${o.label}</option>`
                                            ).join('')}
                                        </select>
                                    </td>
                                </tr>`
                            )
                            .join('')}
                    </tbody>
                </table>
            </div>
        `;
    }

    function renderPeers(peers) {
        if (!peers || peers.length === 0) {
            return '<div class="empty-muted">No connected peers right now.</div>';
        }
        const sorted = [...peers].sort(
            (a, b) => (b.down_speed || 0) + (b.up_speed || 0) - ((a.down_speed || 0) + (a.up_speed || 0))
        );

        return `
            <div class="data-table-wrap">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>Peer</th>
                            <th>Client</th>
                            <th class="num">Progress</th>
                            <th class="num">Down</th>
                            <th class="num">Up</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${sorted
                            .map((p) => {
                                const cc = (p.country || '').trim().toLowerCase();
                                const flag = cc && cc !== '  '
                                    ? `<img src="${BASE}flag/${escapeHtml(cc)}" alt="${escapeHtml(cc.toUpperCase())}" class="peer-flag" onerror="this.style.display='none'" />`
                                    : '';
                                return `
                                <tr>
                                    <td class="mono">${flag}${escapeHtml(p.ip || '')}</td>
                                    <td>${escapeHtml(p.client || '—')}</td>
                                    <td class="num tabular">${((p.progress || 0) * 100).toFixed(1)}%</td>
                                    <td class="num tabular text-accent">${escapeHtml(formatSpeed(p.down_speed || 0))}</td>
                                    <td class="num tabular text-success">${escapeHtml(formatSpeed(p.up_speed || 0))}</td>
                                </tr>`;
                            })
                            .join('')}
                    </tbody>
                </table>
            </div>
        `;
    }

    function renderTrackers(trackers, trackerStatus) {
        if (!trackers || trackers.length === 0) {
            return '<div class="empty-muted">No trackers configured (DHT/PEX only).</div>';
        }
        return `
            ${trackerStatus ? `<div class="muted text-xs" style="margin-bottom:10px">Current status: <strong>${escapeHtml(trackerStatus)}</strong></div>` : ''}
            <div class="data-table-wrap">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>Tier</th>
                            <th>Tracker URL</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${trackers
                            .map(
                                (tr) => `
                                <tr>
                                    <td class="tabular">${tr.tier ?? 0}</td>
                                    <td class="mono file-path-cell">${escapeHtml(tr.url || '')}</td>
                                </tr>`
                            )
                            .join('')}
                    </tbody>
                </table>
            </div>
        `;
    }

    function renderOptions(t) {
        return `
            <form id="torrent-options-form" class="options-form">
                <div class="form-grid-2">
                    <div>
                        <label class="field-label" for="opt-max-down">Max Download Speed (KiB/s, -1 = unlimited)</label>
                        <input id="opt-max-down" type="number" step="1" class="input" value="${t.max_download_speed ?? -1}" />
                    </div>
                    <div>
                        <label class="field-label" for="opt-max-up">Max Upload Speed (KiB/s, -1 = unlimited)</label>
                        <input id="opt-max-up" type="number" step="1" class="input" value="${t.max_upload_speed ?? -1}" />
                    </div>
                    <div>
                        <label class="field-label" for="opt-max-conn">Max Connections (-1 = unlimited)</label>
                        <input id="opt-max-conn" type="number" step="1" class="input" value="${t.max_connections ?? -1}" />
                    </div>
                    <div>
                        <label class="field-label" for="opt-stop-ratio">Stop Seed Ratio</label>
                        <input id="opt-stop-ratio" type="number" step="0.1" min="0" class="input" value="${t.stop_ratio ?? 2.0}" />
                    </div>
                </div>

                <div class="form-section">
                    <label class="inline-check" style="margin-bottom:8px">
                        <input type="checkbox" id="opt-move-completed" ${t.move_completed ? 'checked' : ''} />
                        <span>Move completed files to:</span>
                    </label>
                    <input id="opt-move-path" type="text" class="input mono" value="${escapeHtml(t.move_completed_path || '')}" />
                </div>

                <div class="checkbox-grid">
                    <label class="inline-check">
                        <input type="checkbox" id="opt-auto-managed" ${t.auto_managed ? 'checked' : ''} />
                        <span>Auto managed</span>
                    </label>
                    <label class="inline-check">
                        <input type="checkbox" id="opt-stop-at-ratio" ${t.stop_at_ratio ? 'checked' : ''} />
                        <span>Stop at ratio</span>
                    </label>
                    <label class="inline-check">
                        <input type="checkbox" id="opt-remove-at-ratio" ${t.remove_at_ratio ? 'checked' : ''} />
                        <span>Remove at ratio</span>
                    </label>
                    <label class="inline-check">
                        <input type="checkbox" id="opt-sequential" ${t.sequential_download ? 'checked' : ''} />
                        <span>Sequential download</span>
                    </label>
                    <label class="inline-check">
                        <input type="checkbox" id="opt-first-last" ${t.prioritize_first_last_pieces ? 'checked' : ''} />
                        <span>Prioritize first &amp; last pieces</span>
                    </label>
                </div>

                <div class="form-actions">
                    <button type="submit" class="btn btn-primary btn-sm">Apply Options</button>
                </div>
            </form>
        `;
    }

    function wireDrawerEvents() {
        drawer.querySelector('#drawer-close')?.addEventListener('click', close);

        drawer.querySelectorAll('[data-drawer-tab]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                activeTab = btn.dataset.drawerTab;
                if (activeTab === 'files') {
                    filesData = null;
                    render();
                    await loadDetails(true);
                } else {
                    render();
                }
            });
        });

        drawer.querySelectorAll('[data-drawer-act]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const act = btn.dataset.drawerAct;
                if (act === 'move') {
                    onOpenMove([currentId]);
                } else if (act === 'recheck') {
                    await api.forceRecheck([currentId]);
                    showToast('Recheck queued', 'info');
                    await onRefresh();
                } else if (act === 'reannounce') {
                    await api.forceReannounce([currentId]);
                    showToast('Tracker reannounce requested', 'info');
                } else {
                    await onAction(act, currentId);
                }
            });
        });

        drawer.querySelectorAll('[data-copy]').forEach((el) => {
            el.addEventListener('click', async () => {
                try {
                    await navigator.clipboard.writeText(el.dataset.copy);
                    showToast('Copied hash to clipboard', 'info');
                } catch (_) {}
            });
        });

        // File priority updates
        const applyFilePriorities = async (updateFn) => {
            const rows = flattenFileEntries(filesData);
            const maxIdx = rows.reduce((m, r) => Math.max(m, r.index), -1);
            if (maxIdx < 0) return;
            const priorities = new Array(maxIdx + 1).fill(4);
            for (const r of rows) priorities[r.index] = Number(r.priority ?? 4);
            updateFn(priorities);
            try {
                await api.setTorrentOptions([currentId], { file_priorities: priorities });
                showToast('Updated file priorities', 'success');
                await loadDetails(true);
            } catch (err) {
                showToast(`Failed to update priorities: ${err.message}`, 'danger');
            }
        };

        drawer.querySelectorAll('[data-file-prio]').forEach((sel) => {
            sel.addEventListener('change', () => {
                const idx = Number(sel.dataset.filePrio);
                const val = Number(sel.value);
                applyFilePriorities((prios) => {
                    prios[idx] = val;
                });
            });
        });

        drawer.querySelectorAll('[data-bulk-prio]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const val = Number(btn.dataset.bulkPrio);
                applyFilePriorities((prios) => prios.fill(val));
            });
        });

        // Per-torrent options submit
        const optForm = drawer.querySelector('#torrent-options-form');
        if (optForm) {
            optForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const opts = {
                    max_download_speed: Number(drawer.querySelector('#opt-max-down').value),
                    max_upload_speed: Number(drawer.querySelector('#opt-max-up').value),
                    max_connections: Number(drawer.querySelector('#opt-max-conn').value),
                    stop_ratio: Number(drawer.querySelector('#opt-stop-ratio').value),
                    move_completed: drawer.querySelector('#opt-move-completed').checked,
                    move_completed_path: drawer.querySelector('#opt-move-path').value.trim(),
                    auto_managed: drawer.querySelector('#opt-auto-managed').checked,
                    stop_at_ratio: drawer.querySelector('#opt-stop-at-ratio').checked,
                    remove_at_ratio: drawer.querySelector('#opt-remove-at-ratio').checked,
                    sequential_download: drawer.querySelector('#opt-sequential').checked,
                    prioritize_first_last_pieces: drawer.querySelector('#opt-first-last').checked,
                };
                try {
                    await api.setTorrentOptions([currentId], opts);
                    showToast('Torrent options saved', 'success');
                    await loadDetails(true);
                    await onRefresh();
                } catch (err) {
                    showToast(`Failed to save options: ${err.message}`, 'danger');
                }
            });
        }
    }

    async function open(torrentId) {
        if (currentId !== torrentId) {
            currentId = torrentId;
            const cached = getCachedTorrent ? getCachedTorrent(torrentId) : null;
            detailData = cached ? { ...cached } : null;
            filesData = null;
            loadError = null;
        }
        render();
        await loadDetails(false);
    }

    function close() {
        currentId = null;
        detailData = null;
        filesData = null;
        loadError = null;
        backdrop.classList.add('hidden');
        document.querySelectorAll('.torrent-card.active').forEach((c) => c.classList.remove('active'));
    }

    backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) close();
    });

    function refreshIfOpen() {
        // Don't clobber the Options form while the user is editing inputs
        if (currentId && activeTab !== 'options') {
            loadDetails(true);
        }
    }

    function getCurrentId() {
        return currentId;
    }

    return { open, close, refreshIfOpen, getCurrentId };
}
