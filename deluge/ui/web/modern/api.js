/**
 * Lightweight JSON-RPC client for Deluge Web UI (/json).
 * Talks strictly to Deluge's existing endpoints using same-origin cookies.
 */

const BASE = window.__DELUGE_BASE__ || '/';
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

export const api = {
    checkSession: () => rpc('auth.check_session'),
    login: (password) => rpc('auth.login', [password]),
    logout: () => rpc('auth.delete_session'),

    connected: () => rpc('web.connected'),
    getHosts: () => rpc('web.get_hosts'),
    getHostStatus: (hostId) => rpc('web.get_host_status', [hostId]),
    connect: (hostId) => rpc('web.connect', [hostId]),

    updateUi: (keys = TORRENT_KEYS, filterDict = {}) =>
        rpc('web.update_ui', [keys, filterDict]),

    getSessionTotals: () =>
        rpc('core.get_session_status', [['total_payload_download', 'total_payload_upload']]),

    getEnabledPlugins: () => rpc('core.get_enabled_plugins'),
    getSchedulerState: () => rpc('scheduler.get_state'),

    pauseTorrents: (ids) => rpc('core.pause_torrents', [ids]),
    resumeTorrents: (ids) => rpc('core.resume_torrents', [ids]),
    removeTorrents: (ids, removeData = false) =>
        rpc('core.remove_torrents', [ids, Boolean(removeData)]),
};
