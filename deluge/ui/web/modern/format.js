/**
 * Pure formatting and presentation helpers.
 */

export function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function formatBytes(bytes, decimals = 1) {
    if (bytes === null || bytes === undefined || Number.isNaN(bytes) || bytes < 0) {
        return '—';
    }
    if (bytes === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, i);
    const d = i === 0 ? 0 : val >= 100 ? 0 : decimals;
    return `${val.toFixed(d)} ${units[i]}`;
}

export function formatSpeed(bytesPerSec) {
    if (!bytesPerSec || bytesPerSec <= 0) return '0 B/s';
    return `${formatBytes(bytesPerSec)}/s`;
}

export function formatLimitKiB(kibPerSec) {
    if (kibPerSec === null || kibPerSec === undefined || kibPerSec < 0) return null;
    if (kibPerSec === 0) return '0 B/s';
    return formatSpeed(kibPerSec * 1024);
}

export function formatEta(seconds) {
    if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return '—';
    if (seconds > 86400 * 365) return '∞';
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
}

export function formatRatio(ratio) {
    if (ratio === null || ratio === undefined || ratio < 0) return '∞';
    return Number(ratio).toFixed(2);
}

export function formatRelativeTime(unixSec) {
    if (!unixSec || unixSec <= 0) return '—';
    const diff = Math.max(0, Math.floor(Date.now() / 1000 - unixSec));
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}d ago`;
    return new Date(unixSec * 1000).toLocaleDateString();
}

export function formatDateTime(unixSec) {
    if (!unixSec || unixSec <= 0) return '—';
    return new Date(unixSec * 1000).toLocaleString();
}

export function formatDuration(seconds) {
    if (!seconds || seconds <= 0) return '0s';
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m`;
    return `${Math.floor(seconds)}s`;
}

export function normalizeState(state) {
    const s = (state || '').toLowerCase();
    if (s === 'downloading') return { key: 'downloading', label: 'Downloading', tone: 'accent' };
    if (s === 'seeding') return { key: 'seeding', label: 'Seeding', tone: 'success' };
    if (s === 'paused') return { key: 'paused', label: 'Paused', tone: 'warning' };
    if (s === 'checking') return { key: 'checking', label: 'Checking', tone: 'warning' };
    if (s === 'queued') return { key: 'queued', label: 'Queued', tone: 'neutral' };
    if (s === 'allocating' || s === 'moving') return { key: 'moving', label: state, tone: 'warning' };
    if (s === 'error') return { key: 'error', label: 'Error', tone: 'danger' };
    return { key: 'other', label: state || 'Unknown', tone: 'neutral' };
}

export function getTorrentIssue(torrent) {
    if ((torrent.state || '').toLowerCase() === 'error') {
        return torrent.message || 'Torrent encountered an error';
    }
    const ts = torrent.tracker_status || '';
    if (ts && /error|unregistered|timed out|refused|failure|bad gateway|404|403|500|502|503/i.test(ts)) {
        return ts;
    }
    return null;
}

export function getTorrentPath(torrent) {
    return torrent.download_location || torrent.save_path || '';
}
