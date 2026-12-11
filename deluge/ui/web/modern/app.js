/**
 * Deluge Modern Web UI — Step 1 Core Application
 * Handles auth, daemon connection, live polling, Dashboard & Torrents views,
 * dark/light theme toggle, and single-torrent Pause / Resume / Remove.
 */

import { api, TORRENT_KEYS } from './api.js';
import { renderDashboard } from './dashboard.js';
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
    enabledPlugins: [],
    schedulerState: null,
    speedHistory: [],
    pollTimer: null,
    pollInFlight: false,
    pendingRemoveId: null,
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
    pollIndicator: document.getElementById('poll-indicator'),
    logoutBtn: document.getElementById('logout-btn'),

    viewDashboard: document.getElementById('view-dashboard'),
    viewTorrents: document.getElementById('view-torrents'),
    torrentsSummary: document.getElementById('torrents-summary'),
    sortSelect: document.getElementById('sort-select'),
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
    removeModalDesc: document.getElementById('remove-modal-desc'),
    removeWithData: document.getElementById('remove-with-data'),
    removeModalClose: document.getElementById('remove-modal-close'),
    removeCancelBtn: document.getElementById('remove-cancel-btn'),
    removeConfirmBtn: document.getElementById('remove-confirm-btn'),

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

/* ---------- Theme ---------- */

function applyTheme(mode) {
    state.theme = mode;
    saveStorage(THEME_KEY, mode);
    if (mode === 'dark' || mode === 'light') {
        document.documentElement.setAttribute('data-theme', mode);
    } else {
        document.documentElement.removeAttribute('data-theme');
    }

    const icons = {
        auto: '◐',
        dark: '🌙',
        light: '☀',
    };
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
    const next = order[(order.indexOf(state.theme) + 1) % order.length];
    applyTheme(next);
}

/* ---------- Toasts ---------- */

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

/* ---------- Screens ---------- */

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

    // Try auto-connecting if there is a single local/online daemon
    try {
        const hosts = await api.getHosts();
        if (hosts && hosts.length === 1) {
            const hostId = hosts[0][0];
            await api.connect(hostId);
            if (await api.connected()) {
                await startApp();
                return;
            }
        }
    } catch (_) {
        // Fall through to manual host selector
    }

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

/* ---------- App Polling & Rendering ---------- */

async function startApp() {
    showScreen('app');
    setView(state.view);

    try {
        state.enabledPlugins = (await api.getEnabledPlugins()) || [];
    } catch (_) {
        state.enabledPlugins = [];
    }

    await pollOnce();
    startPolling();
}

function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(() => {
        if (!document.hidden) {
            pollOnce();
        }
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

        state.speedHistory.push({
            down: state.stats.download_rate || 0,
            up: state.stats.upload_rate || 0,
        });
        if (state.speedHistory.length > MAX_HISTORY) {
            state.speedHistory.shift();
        }

        // Fetch session totals (best-effort)
        try {
            state.sessionTotals = (await api.getSessionTotals()) || {};
        } catch (_) {}

        // Fetch Scheduler state if plugin is active (best-effort)
        if (state.enabledPlugins.includes('Scheduler')) {
            try {
                state.schedulerState = await api.getSchedulerState();
            } catch (_) {
                state.schedulerState = null;
            }
        }

        els.pollIndicator.className = 'status-dot connected';
        els.pollIndicator.title = 'Connected to deluged';
        els.navTorrentCount.textContent = String(state.torrents.length);

        renderFooter();
        renderActiveView();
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
        renderTorrentList();
    }
}

function sortTorrents(list) {
    const [field, dir] = (state.sort || 'time_added:desc').split(':');
    const mult = dir === 'asc' ? 1 : -1;

    return [...list].sort((a, b) => {
        const av = a[field];
        const bv = b[field];
        if (typeof av === 'string' || typeof bv === 'string') {
            return String(av || '').localeCompare(String(bv || ''), undefined, { sensitivity: 'base' }) * mult;
        }
        return ((av || 0) - (bv || 0)) * mult;
    });
}

function renderTorrentList() {
    const sorted = sortTorrents(state.torrents);
    els.torrentsSummary.textContent = `${sorted.length} ${sorted.length === 1 ? 'torrent' : 'torrents'}`;

    if (sorted.length === 0) {
        els.torrentList.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">↓</div>
                <h3>No torrents yet</h3>
                <p class="muted">Torrents added to Deluge will appear here automatically.</p>
            </div>
        `;
        return;
    }

    els.torrentList.innerHTML = sorted
        .map((t) => {
            const norm = normalizeState(t.state);
            const pct = Math.min(100, Math.max(0, t.progress || 0));
            const isPaused = norm.key === 'paused';
            const issue = getTorrentIssue(t);
            const path = getTorrentPath(t);

            return `
            <article class="torrent-card" data-id="${escapeHtml(t.id)}">
                <div class="torrent-main">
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

/* ---------- Torrent Actions ---------- */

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
            openRemoveModal(torrent);
        }
    } catch (err) {
        showToast(`Action failed: ${err.message}`, 'danger');
    }
}

function openRemoveModal(torrent) {
    state.pendingRemoveId = torrent.id;
    els.removeModalDesc.textContent = `Remove "${torrent.name}" from Deluge?`;
    els.removeWithData.checked = false;
    els.removeModal.classList.remove('hidden');
    els.removeCancelBtn.focus();
}

function closeRemoveModal() {
    state.pendingRemoveId = null;
    els.removeModal.classList.add('hidden');
}

async function confirmRemove() {
    const id = state.pendingRemoveId;
    if (!id) return;
    const removeData = els.removeWithData.checked;
    closeRemoveModal();

    try {
        await api.removeTorrents([id], removeData);
        showToast(removeData ? 'Removed torrent and deleted files' : 'Removed torrent (files kept)', 'info');
        await pollOnce();
    } catch (err) {
        showToast(`Failed to remove torrent: ${err.message}`, 'danger');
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
    try {
        await api.logout();
    } catch (_) {}
    state.torrents = [];
    state.speedHistory = [];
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

els.sortSelect.addEventListener('change', () => {
    state.sort = els.sortSelect.value;
    saveStorage(SORT_KEY, state.sort);
    renderTorrentList();
});

// Delegated actions for both Dashboard & Torrent List
document.addEventListener('click', (e) => {
    const actionBtn = e.target.closest('[data-action][data-id]');
    if (actionBtn) {
        handleTorrentAction(actionBtn.dataset.action, actionBtn.dataset.id);
        return;
    }

    const gotoBtn = e.target.closest('[data-goto-torrents]');
    if (gotoBtn) {
        setView('torrents');
    }
});

els.removeModalClose.addEventListener('click', closeRemoveModal);
els.removeCancelBtn.addEventListener('click', closeRemoveModal);
els.removeConfirmBtn.addEventListener('click', confirmRemove);
els.removeModal.addEventListener('click', (e) => {
    if (e.target === els.removeModal) closeRemoveModal();
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.removeModal.classList.contains('hidden')) {
        closeRemoveModal();
    }
});

document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.connected) {
        pollOnce();
    }
});

boot();
