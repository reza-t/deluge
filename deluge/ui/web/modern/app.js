/**
 * Deluge Modern Web UI — Full Application (Steps 1–5)
 * Dashboard, Search & Filters, Bulk Actions, Keyboard Shortcuts,
 * Add Torrent + Drag & Drop, Details Drawer, and Settings + 4 Plugins.
 */

import { createAddModal } from './add-modal.js';
import { api, TORRENT_KEYS } from './api.js';
import { renderDashboard } from './dashboard.js';
import { createDetailsDrawer } from './details-drawer.js';
import {
    escapeHtml,
    formatBytes,
    formatEta,
    formatLimitKiB,
    formatRatio,
    formatSpeed,
    getTorrentIssue,
    getTorrentPath,
    normalizeState,
} from './format.js';
import { createSettingsModal } from './settings-modal.js';

const POLL_MS = 2000;
const MAX_HISTORY = 60;
const THEME_KEY = 'deluge.modern.theme';
const VIEW_KEY = 'deluge.modern.view';
const SORT_KEY = 'deluge.modern.sort';

const state = {
    view: loadStorage(VIEW_KEY, 'dashboard'),
    sort: loadStorage(SORT_KEY, 'time_added:desc'),
    theme: loadStorage(THEME_KEY, 'auto'),
    connected: false,
    torrents: [],
    stats: {},
    sessionTotals: {},
    coreConfig: null,
    listenPort: null,
    hideExternalIp: loadStorage('deluge.modern.hide_ip', '0') === '1',
    enabledPlugins: [],
    labels: [],
    schedulerState: null,
    speedHistory: [],
    pollTimer: null,
    pollInFlight: false,

    // Filters & selection (Step 2)
    search: '',
    filterStatus: 'all',
    filterLabel: '',
    filterTracker: '',
    selectedIds: new Set(),

    // Pending modal targets
    pendingRemoveIds: [],
    pendingMoveIds: [],
};

const els = {
    loginView: document.getElementById('login-view'),
    loginForm: document.getElementById('login-form'),
    loginPassword: document.getElementById('login-password'),
    loginError: document.getElementById('login-error'),
    loginSubmit: document.getElementById('login-submit'),

    connectView: document.getElementById('connect-view'),
    hostsList: document.getElementById('hosts-list'),
    connectError: document.getElementById('connect-error'),
    refreshHostsBtn: document.getElementById('refresh-hosts-btn'),
    connectLogoutBtn: document.getElementById('connect-logout-btn'),

    appShell: document.getElementById('app-shell'),
    navTabs: document.querySelectorAll('.nav-tab'),
    navTorrentCount: document.getElementById('nav-torrent-count'),
    searchInput: document.getElementById('search-input'),
    searchClear: document.getElementById('search-clear'),
    addTorrentBtn: document.getElementById('add-torrent-btn'),
    settingsBtn: document.getElementById('settings-btn'),
    shortcutsBtn: document.getElementById('shortcuts-btn'),
    pollIndicator: document.getElementById('poll-indicator'),
    logoutBtn: document.getElementById('logout-btn'),

    viewDashboard: document.getElementById('view-dashboard'),
    viewTorrents: document.getElementById('view-torrents'),
    filterSidebar: document.getElementById('filter-sidebar'),
    selectAllCheckbox: document.getElementById('select-all-checkbox'),
    torrentsSummary: document.getElementById('torrents-summary'),
    clearFiltersBtn: document.getElementById('clear-filters-btn'),
    sortSelect: document.getElementById('sort-select'),
    bulkBar: document.getElementById('bulk-bar'),
    bulkCount: document.getElementById('bulk-count'),
    bulkClearBtn: document.getElementById('bulk-clear-btn'),
    bulkLabelSelect: document.getElementById('bulk-label-select'),
    torrentList: document.getElementById('torrent-list'),

    footDown: document.getElementById('foot-down'),
    footDownLimit: document.getElementById('foot-down-limit'),
    footUp: document.getElementById('foot-up'),
    footUpLimit: document.getElementById('foot-up-limit'),
    footPeers: document.getElementById('foot-peers'),
    footDht: document.getElementById('foot-dht'),
    footFree: document.getElementById('foot-free'),
    footScheduler: document.getElementById('foot-scheduler'),
    footIncoming: document.getElementById('foot-incoming'),

    removeModal: document.getElementById('remove-modal'),
    removeModalTitle: document.getElementById('remove-modal-title'),
    removeModalDesc: document.getElementById('remove-modal-desc'),
    removeWithData: document.getElementById('remove-with-data'),
    removeModalClose: document.getElementById('remove-modal-close'),
    removeCancelBtn: document.getElementById('remove-cancel-btn'),
    removeConfirmBtn: document.getElementById('remove-confirm-btn'),

    moveModal: document.getElementById('move-modal'),
    moveModalDesc: document.getElementById('move-modal-desc'),
    moveDestInput: document.getElementById('move-dest-input'),
    moveQuickChips: document.getElementById('move-quick-chips'),
    moveModalClose: document.getElementById('move-modal-close'),
    moveCancelBtn: document.getElementById('move-cancel-btn'),
    moveConfirmBtn: document.getElementById('move-confirm-btn'),

    shortcutsModal: document.getElementById('shortcuts-modal'),
    shortcutsModalClose: document.getElementById('shortcuts-modal-close'),

    toastContainer: document.getElementById('toast-container'),
};

function loadStorage(key, fallback) {
    try {
        return localStorage.getItem(key) || fallback;
    } catch (_) {
        return fallback;
    }
}

function saveStorage(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch (_) {}
}

function showToast(message, tone = 'info') {
    const el = document.createElement('div');
    el.className = `toast toast-${tone}`;
    el.textContent = message;
    els.toastContainer.appendChild(el);
    setTimeout(() => {
        el.classList.add('toast-leaving');
        setTimeout(() => el.remove(), 220);
    }, 3200);
}

function getKnownPaths(defaultPath = '/downloads') {
    const set = new Set();
    if (defaultPath) set.add(defaultPath);
    for (const t of state.torrents) {
        const p = getTorrentPath(t);
        if (p) set.add(p);
    }
    return [...set].sort();
}

const hasLabelPlugin = () => state.enabledPlugins.includes('Label');
const getLabels = () => state.labels;

/* ---------- Feature Controllers ---------- */

const detailsDrawer = createDetailsDrawer({
    getCachedTorrent: (id) => state.torrents.find((t) => t.id === id),
    onAction: (action, id) => handleTorrentAction(action, id),
    onOpenMove: (ids) => openMoveModal(ids),
    onRefresh: () => pollOnce(),
    showToast,
});

const addModal = createAddModal({
    getKnownPaths,
    getLabels,
    hasLabelPlugin,
    onAdded: () => pollOnce(),
    showToast,
});

const settingsModal = createSettingsModal({
    onConfigChanged: async () => {
        await refreshPluginMeta();
        await pollOnce();
    },
    showToast,
});

/* ---------- Theme ---------- */

function applyTheme(mode) {
    state.theme = mode;
    saveStorage(THEME_KEY, mode);
    if (mode === 'dark' || mode === 'light') {
        document.documentElement.setAttribute('data-theme', mode);
    } else {
        document.documentElement.removeAttribute('data-theme');
    }

    const icons = { auto: '◐', dark: '🌙', light: '☀' };
    const labels = {
        auto: 'Theme: System (click for Dark)',
        dark: 'Theme: Dark (click for Light)',
        light: 'Theme: Light (click for System)',
    };
    document.querySelectorAll('.theme-toggle-btn').forEach((btn) => {
        btn.textContent = icons[mode] || '◐';
        btn.title = labels[mode] || 'Toggle theme';
    });
}

function cycleTheme() {
    const order = ['auto', 'dark', 'light'];
    applyTheme(order[(order.indexOf(state.theme) + 1) % order.length]);
}

/* ---------- Screens & Views ---------- */

function showScreen(screen) {
    els.loginView.classList.toggle('hidden', screen !== 'login');
    els.connectView.classList.toggle('hidden', screen !== 'connect');
    els.appShell.classList.toggle('hidden', screen !== 'app');
}

function setView(viewName) {
    state.view = viewName === 'torrents' ? 'torrents' : 'dashboard';
    saveStorage(VIEW_KEY, state.view);

    els.navTabs.forEach((tab) => {
        tab.classList.toggle('active', tab.dataset.view === state.view);
    });
    els.viewDashboard.classList.toggle('hidden', state.view !== 'dashboard');
    els.viewTorrents.classList.toggle('hidden', state.view !== 'torrents');
    renderActiveView();
}

/* ---------- Auth & Daemon Connection ---------- */

async function boot() {
    applyTheme(state.theme);
    els.sortSelect.value = state.sort;

    try {
        const authenticated = await api.checkSession();
        if (!authenticated) {
            showScreen('login');
            els.loginPassword.focus();
            return;
        }
        await ensureDaemonConnected();
    } catch (err) {
        showScreen('login');
        showInlineError(els.loginError, err.message);
    }
}

function showInlineError(el, message) {
    if (!message) {
        el.classList.add('hidden');
        el.textContent = '';
    } else {
        el.textContent = message;
        el.classList.remove('hidden');
    }
}

async function ensureDaemonConnected() {
    const isConnected = await api.connected();
    if (isConnected) {
        await startApp();
        return;
    }

    try {
        const hosts = await api.getHosts();
        if (hosts && hosts.length === 1) {
            await api.connect(hosts[0][0]);
            if (await api.connected()) {
                await startApp();
                return;
            }
        }
    } catch (_) {}

    showScreen('connect');
    await loadHostsList();
}

async function loadHostsList() {
    showInlineError(els.connectError, '');
    els.hostsList.innerHTML = '<div class="muted">Checking available daemons…</div>';
    try {
        const hosts = await api.getHosts();
        if (!hosts || hosts.length === 0) {
            els.hostsList.innerHTML = '<div class="empty-muted">No daemons found in hostlist.conf.</div>';
            return;
        }

        const statuses = await Promise.all(
            hosts.map((h) => api.getHostStatus(h[0]).catch(() => [h[0], 'Offline', '']))
        );

        els.hostsList.innerHTML = hosts
            .map((h, idx) => {
                const [id, host, port, user] = h;
                const statusInfo = statuses[idx] || [id, 'Unknown', ''];
                const status = statusInfo[1] || 'Unknown';
                const version = statusInfo[2] || '';
                const online = status.toLowerCase() === 'online' || status.toLowerCase() === 'connected';
                return `
                    <div class="host-row">
                        <div>
                            <div class="host-addr">${escapeHtml(host)}:${escapeHtml(port)}</div>
                            <div class="muted text-xs">${escapeHtml(user || 'localclient')} · ${escapeHtml(status)}${version ? ` · v${escapeHtml(version)}` : ''}</div>
                        </div>
                        <button type="button" class="btn btn-primary btn-sm" data-connect-host="${escapeHtml(id)}" ${online ? '' : 'disabled'}>
                            Connect
                        </button>
                    </div>`;
            })
            .join('');
    } catch (err) {
        showInlineError(els.connectError, err.message);
    }
}

/* ---------- Polling & Plugin Metadata ---------- */

async function refreshPluginMeta() {
    try {
        const [plugins, cfg, port] = await Promise.all([
            api.getEnabledPlugins().catch(() => []),
            api.getConfig().catch(() => null),
            api.getListenPort().catch(() => null),
        ]);
        state.enabledPlugins = plugins || [];
        state.coreConfig = cfg;
        state.listenPort = port;
    } catch (_) {
        state.enabledPlugins = [];
    }

    if (hasLabelPlugin()) {
        try {
            state.labels = (await api.labelGetLabels()) || [];
        } catch (_) {
            state.labels = [];
        }
    } else {
        state.labels = [];
    }
}

async function startApp() {
    showScreen('app');
    setView(state.view);
    await refreshPluginMeta();
    await pollOnce();
    startPolling();
}

function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(() => {
        if (!document.hidden) pollOnce();
    }, POLL_MS);
}

function stopPolling() {
    if (state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
    }
}

async function pollOnce() {
    if (state.pollInFlight) return;
    state.pollInFlight = true;
    try {
        const ui = await api.updateUi(TORRENT_KEYS, {});
        if (!ui || ui.connected === false) {
            stopPolling();
            showScreen('connect');
            await loadHostsList();
            return;
        }

        state.connected = true;
        state.stats = ui.stats || {};
        state.torrents = Object.entries(ui.torrents || {}).map(([id, data]) => ({
            id,
            ...data,
        }));

        // Drop stale selected IDs for removed torrents
        const liveIds = new Set(state.torrents.map((t) => t.id));
        for (const id of [...state.selectedIds]) {
            if (!liveIds.has(id)) state.selectedIds.delete(id);
        }

        // Sync label list from filter tree if Label plugin is active
        if (ui.filters && Array.isArray(ui.filters.label)) {
            const fromTree = ui.filters.label
                .map(([name]) => name)
                .filter((name) => name && name !== 'All' && name !== 'No Label');
            if (fromTree.length > 0) {
                state.labels = [...new Set([...state.labels, ...fromTree])].sort();
            }
        }

        state.speedHistory.push({
            down: state.stats.download_rate || 0,
            up: state.stats.upload_rate || 0,
        });
        if (state.speedHistory.length > MAX_HISTORY) {
            state.speedHistory.shift();
        }

        try {
            state.sessionTotals = (await api.getSessionTotals()) || {};
        } catch (_) {}

        if (state.enabledPlugins.includes('Scheduler')) {
            try {
                state.schedulerState = await api.getSchedulerState();
            } catch (_) {
                state.schedulerState = null;
            }
        } else {
            state.schedulerState = null;
        }

        els.pollIndicator.className = 'status-dot connected';
        els.pollIndicator.title = 'Connected to deluged';
        els.navTorrentCount.textContent = String(state.torrents.length);

        renderFooter();
        renderActiveView();
        detailsDrawer.refreshIfOpen();
    } catch (err) {
        if (err.code === 1 || /not authenticated/i.test(err.message)) {
            stopPolling();
            showScreen('login');
            showInlineError(els.loginError, 'Session expired. Please sign in again.');
            return;
        }
        els.pollIndicator.className = 'status-dot disconnected';
        els.pollIndicator.title = `Connection error: ${err.message}`;
    } finally {
        state.pollInFlight = false;
    }
}

/* ---------- Filtering & Sorting ---------- */

function getFilteredTorrents() {
    const q = state.search.trim().toLowerCase();

    const filtered = state.torrents.filter((t) => {
        if (state.filterStatus !== 'all') {
            const norm = normalizeState(t.state);
            if (state.filterStatus === 'error') {
                if (!getTorrentIssue(t)) return false;
            } else if (norm.key !== state.filterStatus) {
                return false;
            }
        }

        if (state.filterLabel) {
            if (state.filterLabel === '__unlabeled__') {
                if (t.label) return false;
            } else if ((t.label || '') !== state.filterLabel) {
                return false;
            }
        }

        if (state.filterTracker) {
            if ((t.tracker_host || 'No tracker') !== state.filterTracker) return false;
        }

        if (q) {
            const hay = `${t.name || ''} ${t.label || ''} ${t.tracker_host || ''} ${getTorrentPath(t)}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }

        return true;
    });

    const [field, dir] = (state.sort || 'time_added:desc').split(':');
    const mult = dir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
        const av = a[field];
        const bv = b[field];
        if (typeof av === 'string' || typeof bv === 'string') {
            return String(av || '').localeCompare(String(bv || ''), undefined, { sensitivity: 'base' }) * mult;
        }
        return ((av || 0) - (bv || 0)) * mult;
    });
}

function renderSidebar() {
    const counts = { all: state.torrents.length, downloading: 0, seeding: 0, paused: 0, checking: 0, queued: 0, error: 0 };
    const labels = new Map();
    const trackers = new Map();

    for (const t of state.torrents) {
        const norm = normalizeState(t.state);
        if (counts[norm.key] !== undefined) counts[norm.key]++;
        if (getTorrentIssue(t)) counts.error++;

        const lbl = t.label ? t.label : '__unlabeled__';
        labels.set(lbl, (labels.get(lbl) || 0) + 1);

        const tr = t.tracker_host || 'No tracker';
        trackers.set(tr, (trackers.get(tr) || 0) + 1);
    }

    const statusItems = [
        ['all', 'All', counts.all, '●'],
        ['downloading', 'Downloading', counts.downloading, '↓'],
        ['seeding', 'Seeding', counts.seeding, '↑'],
        ['paused', 'Paused', counts.paused, '⏸'],
        ['checking', 'Checking', counts.checking, '↻'],
        ['queued', 'Queued', counts.queued, '⏳'],
        ['error', 'Errored', counts.error, '!'],
    ].filter(([key, , cnt]) => key === 'all' || key === 'downloading' || key === 'seeding' || key === 'paused' || cnt > 0);

    const sortedLabels = [...labels.entries()].sort((a, b) => b[1] - a[1]);
    const sortedTrackers = [...trackers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);

    els.filterSidebar.innerHTML = `
        <div class="sidebar-group">
            <div class="sidebar-heading">Status</div>
            ${statusItems
                .map(
                    ([key, label, cnt, icon]) => `
                    <button type="button" class="sidebar-item ${state.filterStatus === key ? 'active' : ''}" data-filter-status="${key}">
                        <span class="sidebar-item-label"><span class="sidebar-icon">${icon}</span>${escapeHtml(label)}</span>
                        <span class="sidebar-count">${cnt}</span>
                    </button>`
                )
                .join('')}
        </div>

        <div class="sidebar-group">
            <div class="sidebar-heading">Labels</div>
            <button type="button" class="sidebar-item ${state.filterLabel === '' ? 'active' : ''}" data-filter-label="">
                <span class="sidebar-item-label">All Labels</span>
                <span class="sidebar-count">${state.torrents.length}</span>
            </button>
            ${sortedLabels
                .map(([lbl, cnt]) => {
                    const display = lbl === '__unlabeled__' ? 'Unlabeled' : lbl;
                    return `
                    <button type="button" class="sidebar-item ${state.filterLabel === lbl ? 'active' : ''}" data-filter-label="${escapeHtml(lbl)}">
                        <span class="sidebar-item-label">${escapeHtml(display)}</span>
                        <span class="sidebar-count">${cnt}</span>
                    </button>`;
                })
                .join('')}
        </div>

        <div class="sidebar-group">
            <div class="sidebar-heading">Trackers</div>
            <button type="button" class="sidebar-item ${state.filterTracker === '' ? 'active' : ''}" data-filter-tracker="">
                <span class="sidebar-item-label">All Trackers</span>
                <span class="sidebar-count">${state.torrents.length}</span>
            </button>
            ${sortedTrackers
                .map(
                    ([tr, cnt]) => `
                    <button type="button" class="sidebar-item ${state.filterTracker === tr ? 'active' : ''}" data-filter-tracker="${escapeHtml(tr)}" title="${escapeHtml(tr)}">
                        <span class="sidebar-item-label truncate">${escapeHtml(tr)}</span>
                        <span class="sidebar-count">${cnt}</span>
                    </button>`
                )
                .join('')}
        </div>
    `;
}

function renderBulkBar(visibleList) {
    const count = state.selectedIds.size;
    els.bulkBar.classList.toggle('hidden', count === 0);
    els.bulkCount.textContent = `${count} selected`;

    const visibleIds = visibleList.map((t) => t.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => state.selectedIds.has(id));
    const someSelected = visibleIds.some((id) => state.selectedIds.has(id));
    els.selectAllCheckbox.checked = allSelected;
    els.selectAllCheckbox.indeterminate = !allSelected && someSelected;

    if (hasLabelPlugin()) {
        els.bulkLabelSelect.classList.remove('hidden');
        els.bulkLabelSelect.innerHTML = `
            <option value="__prompt__">Set Label…</option>
            <option value="">No Label (clear)</option>
            ${state.labels.map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('')}
        `;
    } else {
        els.bulkLabelSelect.classList.add('hidden');
    }
}

function renderFooter() {
    const s = state.stats || {};
    els.footDown.textContent = formatSpeed(s.download_rate || 0);
    els.footUp.textContent = formatSpeed(s.upload_rate || 0);

    const dLim = formatLimitKiB(s.max_download);
    const uLim = formatLimitKiB(s.max_upload);
    els.footDownLimit.textContent = dLim ? `/ ${dLim}` : '';
    els.footDownLimit.classList.toggle('hidden', !dLim);
    els.footUpLimit.textContent = uLim ? `/ ${uLim}` : '';
    els.footUpLimit.classList.toggle('hidden', !uLim);

    els.footPeers.textContent = String(s.num_connections ?? 0);
    els.footDht.textContent = String(s.dht_nodes ?? 0);
    els.footFree.textContent = formatBytes(s.free_space);

    if (state.schedulerState) {
        els.footScheduler.textContent = `Scheduler: ${state.schedulerState}`;
        els.footScheduler.className = `scheduler-pill badge badge-${state.schedulerState === 'Green' ? 'success' : state.schedulerState === 'Yellow' ? 'warning' : 'danger'}`;
    } else {
        els.footScheduler.classList.add('hidden');
    }

    els.footIncoming.textContent = s.has_incoming_connections ? '● Incoming OK' : '○ No incoming';
    els.footIncoming.className = `stat-item ${s.has_incoming_connections ? 'text-success' : 'muted'}`;
}

function renderActiveView() {
    if (state.view === 'dashboard') {
        renderDashboard(els.viewDashboard, state);
    } else {
        renderSidebar();
        renderTorrentList();
    }
}

function renderTorrentList() {
    const visible = getFilteredTorrents();
    const hasFilters = Boolean(
        state.search.trim() || state.filterStatus !== 'all' || state.filterLabel || state.filterTracker
    );

    els.clearFiltersBtn.classList.toggle('hidden', !hasFilters);
    els.torrentsSummary.textContent = hasFilters
        ? `Showing ${visible.length} of ${state.torrents.length}`
        : `${visible.length} ${visible.length === 1 ? 'torrent' : 'torrents'}`;

    renderBulkBar(visible);

    if (visible.length === 0) {
        els.torrentList.innerHTML = hasFilters
            ? `<div class="empty-state">
                   <div class="empty-icon">⌕</div>
                   <h3>No matching torrents</h3>
                   <p class="muted">Try clearing your search or sidebar filters.</p>
               </div>`
            : `<div class="empty-state">
                   <div class="empty-icon">↓</div>
                   <h3>No torrents yet</h3>
                   <p class="muted">Drag &amp; drop a <code>.torrent</code> file anywhere or click <strong>+ Add Torrent</strong>.</p>
               </div>`;
        return;
    }

    const activeDetailId = detailsDrawer.getCurrentId();

    els.torrentList.innerHTML = visible
        .map((t) => {
            const norm = normalizeState(t.state);
            const pct = Math.min(100, Math.max(0, t.progress || 0));
            const isPaused = norm.key === 'paused';
            const issue = getTorrentIssue(t);
            const path = getTorrentPath(t);
            const checked = state.selectedIds.has(t.id);
            const isActive = activeDetailId === t.id;

            return `
            <article class="torrent-card ${checked ? 'selected' : ''} ${isActive ? 'active' : ''}" data-id="${escapeHtml(t.id)}">
                <label class="row-check" title="Select torrent">
                    <input type="checkbox" class="torrent-checkbox" data-select-id="${escapeHtml(t.id)}" ${checked ? 'checked' : ''} />
                </label>

                <div class="torrent-main" data-open-details="${escapeHtml(t.id)}">
                    <div class="torrent-top">
                        <h3 class="torrent-name">${escapeHtml(t.name)}</h3>
                        <div class="torrent-badges">
                            ${t.label ? `<span class="badge badge-label">${escapeHtml(t.label)}</span>` : ''}
                            <span class="badge badge-${norm.tone}">${escapeHtml(norm.label)}</span>
                        </div>
                    </div>

                    <div class="progress-row">
                        <div class="progress-track">
                            <div class="progress-fill tone-${norm.tone}" style="width: ${pct.toFixed(1)}%"></div>
                        </div>
                        <span class="progress-pct tabular">${pct.toFixed(1)}%</span>
                    </div>

                    <div class="torrent-metrics tabular">
                        <span>${escapeHtml(formatBytes(t.total_done || 0))} / ${escapeHtml(formatBytes(t.total_size || 0))}</span>
                        <span class="sep">·</span>
                        <span class="${(t.download_payload_rate || 0) > 0 ? 'text-accent' : 'muted'}">↓ ${escapeHtml(formatSpeed(t.download_payload_rate || 0))}</span>
                        <span class="${(t.upload_payload_rate || 0) > 0 ? 'text-success' : 'muted'}">↑ ${escapeHtml(formatSpeed(t.upload_payload_rate || 0))}</span>
                        ${t.eta > 0 ? `<span class="sep">·</span><span>ETA ${escapeHtml(formatEta(t.eta))}</span>` : ''}
                        <span class="sep">·</span>
                        <span>Ratio ${escapeHtml(formatRatio(t.ratio))}</span>
                        <span class="sep">·</span>
                        <span class="muted">S ${t.num_seeds ?? 0}/${t.total_seeds ?? 0} · P ${t.num_peers ?? 0}/${t.total_peers ?? 0}</span>
                        ${path ? `<span class="sep">·</span><span class="muted path-pill" title="${escapeHtml(path)}">${escapeHtml(path)}</span>` : ''}
                    </div>

                    ${issue ? `<div class="torrent-error" role="status">${escapeHtml(issue)}</div>` : ''}
                </div>

                <div class="torrent-actions">
                    <button
                        type="button"
                        class="icon-btn"
                        data-action="${isPaused ? 'resume' : 'pause'}"
                        data-id="${escapeHtml(t.id)}"
                        title="${isPaused ? 'Resume torrent' : 'Pause torrent'}"
                        aria-label="${isPaused ? 'Resume' : 'Pause'} ${escapeHtml(t.name)}"
                    >${isPaused ? '▶' : '⏸'}</button>
                    <button
                        type="button"
                        class="icon-btn"
                        data-open-details="${escapeHtml(t.id)}"
                        title="Torrent details (files, peers, trackers, options)"
                        aria-label="Details for ${escapeHtml(t.name)}"
                    >⋯</button>
                    <button
                        type="button"
                        class="icon-btn icon-btn-danger"
                        data-action="remove"
                        data-id="${escapeHtml(t.id)}"
                        title="Remove torrent"
                        aria-label="Remove ${escapeHtml(t.name)}"
                    >🗑</button>
                </div>
            </article>`;
        })
        .join('');
}

/* ---------- Single & Bulk Torrent Actions ---------- */

async function handleTorrentAction(action, id) {
    const torrent = state.torrents.find((t) => t.id === id);
    if (!torrent) return;

    try {
        if (action === 'pause') {
            await api.pauseTorrents([id]);
            showToast(`Paused "${torrent.name}"`, 'info');
            await pollOnce();
        } else if (action === 'resume') {
            await api.resumeTorrents([id]);
            showToast(`Resumed "${torrent.name}"`, 'success');
            await pollOnce();
        } else if (action === 'remove') {
            openRemoveModal([id]);
        }
    } catch (err) {
        showToast(`Action failed: ${err.message}`, 'danger');
    }
}

async function handleBulkAction(action) {
    const ids = [...state.selectedIds];
    if (ids.length === 0) return;

    try {
        if (action === 'pause') {
            await api.pauseTorrents(ids);
            showToast(`Paused ${ids.length} torrents`, 'info');
            await pollOnce();
        } else if (action === 'resume') {
            await api.resumeTorrents(ids);
            showToast(`Resumed ${ids.length} torrents`, 'success');
            await pollOnce();
        } else if (action === 'recheck') {
            await api.forceRecheck(ids);
            showToast(`Recheck queued for ${ids.length} torrents`, 'info');
            await pollOnce();
        } else if (action === 'move') {
            openMoveModal(ids);
        } else if (action === 'remove') {
            openRemoveModal(ids);
        }
    } catch (err) {
        showToast(`Bulk action failed: ${err.message}`, 'danger');
    }
}

/* ---------- Remove & Move Modals ---------- */

function openRemoveModal(ids) {
    state.pendingRemoveIds = ids;
    if (ids.length === 1) {
        const t = state.torrents.find((x) => x.id === ids[0]);
        els.removeModalTitle.textContent = 'Remove Torrent';
        els.removeModalDesc.textContent = `Remove "${t ? t.name : ids[0]}" from Deluge?`;
    } else {
        els.removeModalTitle.textContent = `Remove ${ids.length} Torrents`;
        els.removeModalDesc.textContent = `Remove ${ids.length} selected torrents from Deluge?`;
    }
    els.removeWithData.checked = false;
    els.removeModal.classList.remove('hidden');
    els.removeCancelBtn.focus();
}

function closeRemoveModal() {
    state.pendingRemoveIds = [];
    els.removeModal.classList.add('hidden');
}

async function confirmRemove() {
    const ids = [...state.pendingRemoveIds];
    if (ids.length === 0) return;
    const removeData = els.removeWithData.checked;
    closeRemoveModal();

    try {
        await api.removeTorrents(ids, removeData);
        for (const id of ids) state.selectedIds.delete(id);
        if (ids.includes(detailsDrawer.getCurrentId())) detailsDrawer.close();
        showToast(
            removeData
                ? `Removed ${ids.length} ${ids.length === 1 ? 'torrent' : 'torrents'} and deleted files`
                : `Removed ${ids.length} ${ids.length === 1 ? 'torrent' : 'torrents'} (files kept)`,
            'info'
        );
        await pollOnce();
    } catch (err) {
        showToast(`Failed to remove: ${err.message}`, 'danger');
    }
}

function openMoveModal(ids) {
    state.pendingMoveIds = ids;
    const first = state.torrents.find((t) => t.id === ids[0]);
    const currentPath = first ? getTorrentPath(first) : '/downloads';
    els.moveModalDesc.textContent =
        ids.length === 1
            ? `Move "${first ? first.name : ids[0]}" to a new folder:`
            : `Move ${ids.length} selected torrents to a new folder:`;
    els.moveDestInput.value = currentPath;

    const paths = getKnownPaths(currentPath);
    els.moveQuickChips.innerHTML = paths
        .map((p) => `<button type="button" class="chip chip-neutral" data-move-chip="${escapeHtml(p)}">${escapeHtml(p)}</button>`)
        .join('');

    els.moveModal.classList.remove('hidden');
    els.moveDestInput.focus();
    els.moveDestInput.select();
}

function closeMoveModal() {
    state.pendingMoveIds = [];
    els.moveModal.classList.add('hidden');
}

async function confirmMove() {
    const ids = [...state.pendingMoveIds];
    const dest = els.moveDestInput.value.trim();
    if (ids.length === 0 || !dest) return;
    closeMoveModal();

    try {
        await api.moveStorage(ids, dest);
        showToast(`Moving ${ids.length} ${ids.length === 1 ? 'torrent' : 'torrents'} to ${dest}`, 'success');
        await pollOnce();
    } catch (err) {
        showToast(`Move failed: ${err.message}`, 'danger');
    }
}

/* ---------- Event Listeners ---------- */

els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showInlineError(els.loginError, '');
    els.loginSubmit.disabled = true;
    els.loginSubmit.textContent = 'Signing in…';

    try {
        const ok = await api.login(els.loginPassword.value);
        if (!ok) {
            showInlineError(els.loginError, 'Incorrect password. Please try again.');
            els.loginPassword.select();
            return;
        }
        els.loginPassword.value = '';
        await ensureDaemonConnected();
    } catch (err) {
        showInlineError(els.loginError, err.message);
    } finally {
        els.loginSubmit.disabled = false;
        els.loginSubmit.textContent = 'Sign In';
    }
});

els.refreshHostsBtn.addEventListener('click', loadHostsList);

els.hostsList.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-connect-host]');
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = 'Connecting…';
    try {
        await api.connect(btn.dataset.connectHost);
        await startApp();
    } catch (err) {
        showInlineError(els.connectError, err.message);
        await loadHostsList();
    }
});

async function handleLogout() {
    stopPolling();
    detailsDrawer.close();
    try {
        await api.logout();
    } catch (_) {}
    state.torrents = [];
    state.speedHistory = [];
    state.selectedIds.clear();
    showScreen('login');
    els.loginPassword.focus();
}

els.logoutBtn.addEventListener('click', handleLogout);
els.connectLogoutBtn.addEventListener('click', handleLogout);

document.querySelectorAll('.theme-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', cycleTheme);
});

els.navTabs.forEach((tab) => {
    tab.addEventListener('click', () => setView(tab.dataset.view));
});

// Search box (automatically switches to Torrents view while typing)
els.searchInput.addEventListener('input', () => {
    state.search = els.searchInput.value;
    els.searchClear.classList.toggle('hidden', !state.search);
    if (state.search && state.view !== 'torrents') {
        setView('torrents');
    } else {
        renderTorrentList();
    }
});

els.searchClear.addEventListener('click', () => {
    state.search = '';
    els.searchInput.value = '';
    els.searchClear.classList.add('hidden');
    renderTorrentList();
});

els.clearFiltersBtn.addEventListener('click', () => {
    state.search = '';
    state.filterStatus = 'all';
    state.filterLabel = '';
    state.filterTracker = '';
    els.searchInput.value = '';
    els.searchClear.classList.add('hidden');
    renderActiveView();
});

els.sortSelect.addEventListener('change', () => {
    state.sort = els.sortSelect.value;
    saveStorage(SORT_KEY, state.sort);
    renderTorrentList();
});

els.selectAllCheckbox.addEventListener('change', () => {
    const visible = getFilteredTorrents();
    if (els.selectAllCheckbox.checked) {
        for (const t of visible) state.selectedIds.add(t.id);
    } else {
        for (const t of visible) state.selectedIds.delete(t.id);
    }
    renderTorrentList();
});

els.bulkClearBtn.addEventListener('click', () => {
    state.selectedIds.clear();
    renderTorrentList();
});

els.bulkBar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-bulk]');
    if (btn) handleBulkAction(btn.dataset.bulk);
});

els.bulkLabelSelect.addEventListener('change', async () => {
    const val = els.bulkLabelSelect.value;
    if (val === '__prompt__') return;
    const ids = [...state.selectedIds];
    els.bulkLabelSelect.value = '__prompt__';
    if (ids.length === 0) return;

    try {
        await Promise.all(ids.map((id) => api.labelSetTorrent(id, val)));
        showToast(val ? `Applied label "${val}" to ${ids.length} torrents` : `Cleared label on ${ids.length} torrents`, 'success');
        await pollOnce();
    } catch (err) {
        showToast(`Label failed: ${err.message}`, 'danger');
    }
});

els.addTorrentBtn.addEventListener('click', () => addModal.open('file'));
els.settingsBtn.addEventListener('click', () => settingsModal.open('downloads'));
els.shortcutsBtn.addEventListener('click', () => els.shortcutsModal.classList.remove('hidden'));
els.shortcutsModalClose.addEventListener('click', () => els.shortcutsModal.classList.add('hidden'));
els.shortcutsModal.addEventListener('click', (e) => {
    if (e.target === els.shortcutsModal) els.shortcutsModal.classList.add('hidden');
});

// Delegated clicks across Dashboard, Sidebar, and Torrent List
document.addEventListener('click', (e) => {
    const checkbox = e.target.closest('.torrent-checkbox');
    if (checkbox) {
        const id = checkbox.dataset.selectId;
        if (checkbox.checked) state.selectedIds.add(id);
        else state.selectedIds.delete(id);
        renderTorrentList();
        return;
    }

    const actionBtn = e.target.closest('[data-action][data-id]');
    if (actionBtn) {
        handleTorrentAction(actionBtn.dataset.action, actionBtn.dataset.id);
        return;
    }

    const detailsTrigger = e.target.closest('[data-open-details]');
    if (detailsTrigger) {
        const id = detailsTrigger.dataset.openDetails;
        detailsDrawer.open(id);
        renderTorrentList();
        return;
    }

    const statusBtn = e.target.closest('[data-filter-status]');
    if (statusBtn) {
        state.filterStatus = statusBtn.dataset.filterStatus;
        renderActiveView();
        return;
    }

    const labelBtn = e.target.closest('[data-filter-label]');
    if (labelBtn) {
        state.filterLabel = labelBtn.dataset.filterLabel;
        renderActiveView();
        return;
    }

    const trackerBtn = e.target.closest('[data-filter-tracker]');
    if (trackerBtn) {
        state.filterTracker = trackerBtn.dataset.filterTracker;
        renderActiveView();
        return;
    }

    const gotoBtn = e.target.closest('[data-goto-torrents]');
    if (gotoBtn) {
        state.filterStatus = gotoBtn.dataset.gotoTorrents || 'all';
        state.filterLabel = '';
        state.filterTracker = '';
        setView('torrents');
        return;
    }

    const gotoLabelBtn = e.target.closest('[data-goto-label]');
    if (gotoLabelBtn) {
        state.filterStatus = 'all';
        state.filterLabel = gotoLabelBtn.dataset.gotoLabel;
        state.filterTracker = '';
        setView('torrents');
        return;
    }

    const moveChip = e.target.closest('[data-move-chip]');
    if (moveChip) {
        els.moveDestInput.value = moveChip.dataset.moveChip;
        return;
    }

    const openSettingsBtn = e.target.closest('[data-open-settings]');
    if (openSettingsBtn) {
        settingsModal.open(openSettingsBtn.dataset.openSettings || 'network');
        return;
    }

    const toggleIpBtn = e.target.closest('[data-toggle-ip]');
    if (toggleIpBtn) {
        state.hideExternalIp = !state.hideExternalIp;
        saveStorage('deluge.modern.hide_ip', state.hideExternalIp ? '1' : '0');
        renderActiveView();
    }
});

// Remove & Move modal controls
els.removeModalClose.addEventListener('click', closeRemoveModal);
els.removeCancelBtn.addEventListener('click', closeRemoveModal);
els.removeConfirmBtn.addEventListener('click', confirmRemove);
els.removeModal.addEventListener('click', (e) => {
    if (e.target === els.removeModal) closeRemoveModal();
});

els.moveModalClose.addEventListener('click', closeMoveModal);
els.moveCancelBtn.addEventListener('click', closeMoveModal);
els.moveConfirmBtn.addEventListener('click', confirmMove);
els.moveModal.addEventListener('click', (e) => {
    if (e.target === els.moveModal) closeMoveModal();
});

// Global Keyboard Shortcuts (Step 2)
document.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;

    if (e.key === 'Escape') {
        if (!els.removeModal.classList.contains('hidden')) return closeRemoveModal();
        if (!els.moveModal.classList.contains('hidden')) return closeMoveModal();
        if (!els.shortcutsModal.classList.contains('hidden')) return els.shortcutsModal.classList.add('hidden');
        if (addModal.isOpen()) return addModal.close();
        if (settingsModal.isOpen()) return settingsModal.close();
        if (detailsDrawer.getCurrentId()) {
            detailsDrawer.close();
            renderTorrentList();
            return;
        }
        if (state.selectedIds.size > 0) {
            state.selectedIds.clear();
            renderTorrentList();
        }
        return;
    }

    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (els.appShell.classList.contains('hidden')) return;
    if (
        addModal.isOpen() ||
        settingsModal.isOpen() ||
        !els.removeModal.classList.contains('hidden') ||
        !els.moveModal.classList.contains('hidden')
    ) {
        return;
    }

    if (e.key === '/') {
        e.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
    } else if (e.key === '1') {
        setView('dashboard');
    } else if (e.key === '2') {
        setView('torrents');
    } else if (e.key === 'a') {
        e.preventDefault();
        addModal.open('file');
    } else if (e.key === 's') {
        e.preventDefault();
        settingsModal.open('downloads');
    } else if (e.key === '?') {
        e.preventDefault();
        els.shortcutsModal.classList.toggle('hidden');
    } else if (e.key === ' ' && state.selectedIds.size > 0) {
        e.preventDefault();
        const selected = state.torrents.filter((t) => state.selectedIds.has(t.id));
        const anyPaused = selected.some((t) => normalizeState(t.state).key === 'paused');
        handleBulkAction(anyPaused ? 'resume' : 'pause');
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedIds.size > 0) {
        e.preventDefault();
        openRemoveModal([...state.selectedIds]);
    }
});

document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.connected) {
        pollOnce();
    }
});

boot();
