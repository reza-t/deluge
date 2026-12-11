/**
 * Complete JSON-RPC & HTTP client for Deluge Web UI (/json, /upload).
 * Talks strictly to Deluge's existing endpoints using same-origin cookies.
 */

export const BASE = window.__DELUGE_BASE__ || '/';
let rpcId = 1;

export class DelugeRpcError extends Error {
    constructor(message, code = null) {
        super(message);
        this.name = 'DelugeRpcError';
        this.code = code;
    }
}

export async function rpc(method, params = []) {
    const id = rpcId++;
    const response = await fetch(`${BASE}json`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify({ id, method, params }),
    });

    if (!response.ok) {
        throw new DelugeRpcError(`HTTP ${response.status} ${response.statusText}`, response.status);
    }

    const data = await response.json();
    if (data.error) {
        const msg = data.error.message || `RPC error calling ${method}`;
        throw new DelugeRpcError(msg, data.error.code ?? null);
    }
    return data.result;
}

export async function uploadTorrentFiles(fileList) {
    const formData = new FormData();
    for (const file of fileList) {
        formData.append('file', file, file.name);
    }
    const response = await fetch(`${BASE}upload`, {
        method: 'POST',
        credentials: 'same-origin',
        body: formData,
    });
    if (!response.ok) {
        throw new DelugeRpcError(`Upload failed: HTTP ${response.status}`, response.status);
    }
    const data = await response.json();
    if (!data || !data.success) {
        throw new DelugeRpcError('Upload failed — server rejected the torrent file(s).');
    }
    return data.files || [];
}

export const TORRENT_KEYS = [
    'name',
    'state',
    'progress',
    'download_payload_rate',
    'upload_payload_rate',
    'eta',
    'ratio',
    'total_size',
    'total_done',
    'total_uploaded',
    'all_time_download',
    'num_seeds',
    'total_seeds',
    'num_peers',
    'total_peers',
    'download_location',
    'save_path',
    'tracker_host',
    'tracker_status',
    'message',
    'label',
    'time_added',
    'completed_time',
    'is_finished',
    'queue',
];

export const DETAIL_KEYS = [
    ...TORRENT_KEYS,
    'hash',
    'comment',
    'active_time',
    'seeding_time',
    'num_files',
    'num_pieces',
    'piece_length',
    'private',
    'peers',
    'trackers',
    'max_download_speed',
    'max_upload_speed',
    'max_connections',
    'max_upload_slots',
    'auto_managed',
    'stop_at_ratio',
    'stop_ratio',
    'remove_at_ratio',
    'move_completed',
    'move_completed_path',
    'prioritize_first_last_pieces',
    'sequential_download',
    'super_seeding',
];

export const api = {
    // Auth
    checkSession: () => rpc('auth.check_session'),
    login: (password) => rpc('auth.login', [password]),
    logout: () => rpc('auth.delete_session'),

    // Daemon connection
    connected: () => rpc('web.connected'),
    getHosts: () => rpc('web.get_hosts'),
    getHostStatus: (hostId) => rpc('web.get_host_status', [hostId]),
    connect: (hostId) => rpc('web.connect', [hostId]),

    // Live UI & status
    updateUi: (keys = TORRENT_KEYS, filterDict = {}) =>
        rpc('web.update_ui', [keys, filterDict]),
    getSessionTotals: () =>
        rpc('core.get_session_status', [['total_payload_download', 'total_payload_upload']]),
    getTorrentStatus: (torrentId, keys = DETAIL_KEYS) =>
        rpc('web.get_torrent_status', [torrentId, keys]),
    getTorrentFiles: (torrentId) =>
        rpc('web.get_torrent_files', [torrentId]),

    // Torrent actions
    pauseTorrents: (ids) => rpc('core.pause_torrents', [ids]),
    resumeTorrents: (ids) => rpc('core.resume_torrents', [ids]),
    removeTorrents: (ids, removeData = false) =>
        rpc('core.remove_torrents', [ids, Boolean(removeData)]),
    moveStorage: (ids, dest) => rpc('core.move_storage', [ids, dest]),
    forceRecheck: (ids) => rpc('core.force_recheck', [ids]),
    forceReannounce: (ids) => rpc('core.force_reannounce', [ids]),
    setTorrentOptions: (ids, options) => rpc('core.set_torrent_options', [ids, options]),

    // Adding torrents
    uploadTorrentFiles,
    getTorrentInfo: (filename) => rpc('web.get_torrent_info', [filename]),
    getMagnetInfo: (uri) => rpc('web.get_magnet_info', [uri]),
    downloadTorrentFromUrl: (url, cookie = '') =>
        rpc('web.download_torrent_from_url', [url, cookie || null]),
    addTorrents: (torrents) => rpc('web.add_torrents', [torrents]),

    // Core config & plugin lifecycle
    getConfig: () => rpc('core.get_config'),
    setConfig: (config) => rpc('core.set_config', [config]),
    getListenPort: () => rpc('core.get_listen_port'),
    getEnabledPlugins: () => rpc('core.get_enabled_plugins'),
    getAvailablePlugins: () => rpc('core.get_available_plugins'),
    enablePlugin: (name) => rpc('core.enable_plugin', [name]),
    disablePlugin: (name) => rpc('core.disable_plugin', [name]),

    // Label plugin
    labelGetLabels: () => rpc('label.get_labels'),
    labelAdd: (labelId) => rpc('label.add', [labelId]),
    labelRemove: (labelId) => rpc('label.remove', [labelId]),
    labelSetTorrent: (torrentId, labelId) => rpc('label.set_torrent', [torrentId, labelId]),
    labelGetOptions: (labelId) => rpc('label.get_options', [labelId]),
    labelSetOptions: (labelId, options) => rpc('label.set_options', [labelId, options]),

    // Extractor plugin
    extractorGetConfig: () => rpc('extractor.get_config'),
    extractorSetConfig: (config) => rpc('extractor.set_config', [config]),

    // AutoAdd plugin
    autoaddGetWatchdirs: () => rpc('autoadd.get_watchdirs'),
    autoaddAdd: (options) => rpc('autoadd.add', [options]),
    autoaddRemove: (watchdirId) => rpc('autoadd.remove', [watchdirId]),
    autoaddSetOptions: (watchdirId, options) => rpc('autoadd.set_options', [watchdirId, options]),
    autoaddEnableWatchdir: (watchdirId) => rpc('autoadd.enable_watchdir', [watchdirId]),
    autoaddDisableWatchdir: (watchdirId) => rpc('autoadd.disable_watchdir', [watchdirId]),

    // Scheduler plugin
    schedulerGetConfig: () => rpc('scheduler.get_config'),
    schedulerSetConfig: (config) => rpc('scheduler.set_config', [config]),
    schedulerGetState: () => rpc('scheduler.get_state'),
};
