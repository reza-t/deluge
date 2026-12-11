/**
 * Step 3: Modern Add Torrent modal + global drag-and-drop (.torrent & magnet/URL).
 * Uses Deluge's existing /upload, web.get_torrent_info, web.download_torrent_from_url,
 * web.add_torrents, and label.set_torrent RPCs.
 */

import { api } from './api.js';
import { escapeHtml, formatBytes } from './format.js';

function flattenFilesTree(tree, prefix = '') {
    const out = [];
    if (!tree || typeof tree !== 'object') return out;
    const contents = tree.contents || tree;
    for (const [name, node] of Object.entries(contents)) {
        const path = prefix ? `${prefix}/${name}` : name;
        if (node && node.type === 'dir' && node.contents) {
            out.push(...flattenFilesTree(node, path));
        } else if (node && typeof node.size === 'number') {
            out.push({ path, size: node.size });
        }
    }
    return out;
}

export function createAddModal({ getKnownPaths, getLabels, hasLabelPlugin, onAdded, showToast }) {
    const backdrop = document.getElementById('add-modal');
    const dropOverlay = document.getElementById('global-drop-overlay');
    let queuedFiles = []; // { serverPath, name, size, fileCount, files }
    let activeTab = 'file';
    let defaultLocation = '/downloads';
    let dragCounter = 0;

    async function loadDefaults() {
        try {
            const cfg = await api.getConfig();
            if (cfg && cfg.download_location) {
                defaultLocation = cfg.download_location;
            }
        } catch (_) {}
    }

    function render() {
        const paths = getKnownPaths(defaultLocation);
        const labels = hasLabelPlugin() ? getLabels() : [];

        backdrop.innerHTML = `
            <div class="modal-card modal-card-lg">
                <div class="modal-header">
                    <h3>Add Torrent</h3>
                    <button type="button" class="icon-btn" id="add-modal-close" aria-label="Close">✕</button>
                </div>

                <div class="modal-body add-modal-body">
                    <div class="seg-tabs" role="tablist">
                        <button type="button" class="seg-tab ${activeTab === 'file' ? 'active' : ''}" data-add-tab="file">
                            Upload .torrent Files
                        </button>
                        <button type="button" class="seg-tab ${activeTab === 'magnet' ? 'active' : ''}" data-add-tab="magnet">
                            Magnet / URL
                        </button>
                    </div>

                    <div id="add-pane-file" class="${activeTab === 'file' ? '' : 'hidden'}">
                        <label class="dropzone" id="add-dropzone">
                            <input type="file" id="add-file-input" accept=".torrent,application/x-bittorrent" multiple class="sr-only" />
                            <div class="dropzone-icon">⬆</div>
                            <div class="dropzone-title">Drop <code>.torrent</code> files here or click to browse</div>
                            <div class="muted text-xs">You can add multiple torrent files at once</div>
                        </label>
                        <div id="add-file-queue" class="file-queue">
                            ${renderQueuedFiles()}
                        </div>
                    </div>

                    <div id="add-pane-magnet" class="${activeTab === 'magnet' ? '' : 'hidden'}">
                        <label for="add-magnet-input" class="field-label">Magnet links or .torrent URLs (one per line)</label>
                        <textarea
                            id="add-magnet-input"
                            class="input textarea"
                            rows="4"
                            placeholder="magnet:?xt=urn:btih:...&#10;https://example.com/file.torrent"
                        ></textarea>
                    </div>

                    <div class="form-section">
                        <label for="add-location" class="field-label">Download Folder</label>
                        <input id="add-location" type="text" class="input mono" value="${escapeHtml(defaultLocation)}" />
                        ${
                            paths.length > 0
                                ? `<div class="quick-chips" aria-label="Quick folder presets">
                                       ${paths
                                           .map(
                                               (p) =>
                                                   `<button type="button" class="chip chip-neutral" data-pick-path="${escapeHtml(p)}">${escapeHtml(p)}</button>`
                                           )
                                           .join('')}
                                   </div>`
                                : ''
                        }
                    </div>

                    <div class="form-grid-2">
                        ${
                            hasLabelPlugin()
                                ? `<div>
                                       <label for="add-label" class="field-label">Label</label>
                                       <select id="add-label" class="select select-full">
                                           <option value="">No Label</option>
                                           ${labels
                                               .map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`)
                                               .join('')}
                                       </select>
                                   </div>`
                                : ''
                        }
                        <div>
                            <label for="add-move-path" class="field-label">Move Completed To (optional)</label>
                            <input id="add-move-path" type="text" class="input mono" placeholder="Leave blank for default" />
                        </div>
                    </div>

                    <div class="checkbox-grid">
                        <label class="inline-check">
                            <input type="checkbox" id="add-paused" />
                            <span>Add paused</span>
                        </label>
                        <label class="inline-check">
                            <input type="checkbox" id="add-sequential" />
                            <span>Sequential download</span>
                        </label>
                        <label class="inline-check">
                            <input type="checkbox" id="add-first-last" />
                            <span>Prioritize first &amp; last pieces</span>
                        </label>
                    </div>

                    <div id="add-modal-error" class="inline-error hidden" role="alert"></div>
                </div>

                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary" id="add-cancel-btn">Cancel</button>
                    <button type="button" class="btn btn-primary" id="add-submit-btn">Add Torrent</button>
                </div>
            </div>
        `;

        wireEvents();
    }

    function renderQueuedFiles() {
        if (queuedFiles.length === 0) return '';
        return queuedFiles
            .map(
                (item, idx) => `
                <div class="queued-file">
                    <div class="queued-file-info">
                        <div class="queued-file-name">${escapeHtml(item.name)}</div>
                        <div class="muted text-xs tabular">${item.fileCount} ${item.fileCount === 1 ? 'file' : 'files'} · ${escapeHtml(formatBytes(item.size))}</div>
                    </div>
                    <button type="button" class="icon-btn" data-remove-queued="${idx}" aria-label="Remove from queue">✕</button>
                </div>`
            )
            .join('');
    }

    function wireEvents() {
        backdrop.querySelector('#add-modal-close').addEventListener('click', close);
        backdrop.querySelector('#add-cancel-btn').addEventListener('click', close);
        backdrop.querySelector('#add-submit-btn').addEventListener('click', handleSubmit);

        backdrop.querySelectorAll('[data-add-tab]').forEach((btn) => {
            btn.addEventListener('click', () => {
                activeTab = btn.dataset.addTab;
                backdrop.querySelectorAll('[data-add-tab]').forEach((b) =>
                    b.classList.toggle('active', b.dataset.addTab === activeTab)
                );
                backdrop.querySelector('#add-pane-file').classList.toggle('hidden', activeTab !== 'file');
                backdrop.querySelector('#add-pane-magnet').classList.toggle('hidden', activeTab !== 'magnet');
                if (activeTab === 'magnet') {
                    backdrop.querySelector('#add-magnet-input').focus();
                }
            });
        });

        backdrop.querySelectorAll('[data-pick-path]').forEach((chip) => {
            chip.addEventListener('click', () => {
                backdrop.querySelector('#add-location').value = chip.dataset.pickPath;
            });
        });

        const fileInput = backdrop.querySelector('#add-file-input');
        fileInput.addEventListener('change', async () => {
            if (fileInput.files && fileInput.files.length > 0) {
                await ingestLocalFiles(fileInput.files);
                fileInput.value = '';
            }
        });

        const dropzone = backdrop.querySelector('#add-dropzone');
        dropzone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropzone.classList.add('dragover');
        });
        dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
        dropzone.addEventListener('drop', async (e) => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
            if (e.dataTransfer?.files?.length) {
                await ingestLocalFiles(e.dataTransfer.files);
            }
        });

        backdrop.querySelector('#add-file-queue').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-remove-queued]');
            if (!btn) return;
            queuedFiles.splice(Number(btn.dataset.removeQueued), 1);
            backdrop.querySelector('#add-file-queue').innerHTML = renderQueuedFiles();
        });
    }

    async function ingestLocalFiles(fileList) {
        const torrentFiles = [...fileList].filter(
            (f) => f.name.toLowerCase().endsWith('.torrent') || f.type === 'application/x-bittorrent'
        );
        if (torrentFiles.length === 0) {
            showModalError('Please select one or more .torrent files.');
            return;
        }
        showModalError('');

        try {
            const serverPaths = await api.uploadTorrentFiles(torrentFiles);
            for (let i = 0; i < serverPaths.length; i++) {
                const serverPath = serverPaths[i];
                const fallbackName = torrentFiles[i]?.name || serverPath.split('/').pop();
                let info = null;
                try {
                    info = await api.getTorrentInfo(serverPath);
                } catch (_) {}
                const files = info ? flattenFilesTree(info.files_tree) : [];
                const totalSize = files.reduce((acc, f) => acc + (f.size || 0), 0);
                queuedFiles.push({
                    serverPath,
                    infoHash: info?.info_hash || null,
                    name: info?.name || fallbackName,
                    size: totalSize,
                    fileCount: files.length || 1,
                });
            }
            const queueEl = backdrop.querySelector('#add-file-queue');
            if (queueEl) queueEl.innerHTML = renderQueuedFiles();
        } catch (err) {
            showModalError(err.message);
        }
    }

    function showModalError(msg) {
        const el = backdrop.querySelector('#add-modal-error');
        if (!el) return;
        if (!msg) {
            el.classList.add('hidden');
            el.textContent = '';
        } else {
            el.textContent = msg;
            el.classList.remove('hidden');
        }
    }

    async function handleSubmit() {
        showModalError('');
        const submitBtn = backdrop.querySelector('#add-submit-btn');
        const downloadLocation = backdrop.querySelector('#add-location').value.trim();
        const movePath = backdrop.querySelector('#add-move-path').value.trim();
        const labelEl = backdrop.querySelector('#add-label');
        const selectedLabel = labelEl ? labelEl.value : '';

        const options = {
            add_paused: backdrop.querySelector('#add-paused').checked,
            sequential_download: backdrop.querySelector('#add-sequential').checked,
            prioritize_first_last_pieces: backdrop.querySelector('#add-first-last').checked,
        };
        if (downloadLocation) options.download_location = downloadLocation;
        if (movePath) {
            options.move_completed = true;
            options.move_completed_path = movePath;
        }

        const toAdd = [];

        if (activeTab === 'file') {
            if (queuedFiles.length === 0) {
                showModalError('Add at least one .torrent file first.');
                return;
            }
            for (const q of queuedFiles) {
                toAdd.push({ path: q.serverPath, options });
            }
        } else {
            const raw = backdrop.querySelector('#add-magnet-input').value;
            const lines = raw
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);
            if (lines.length === 0) {
                showModalError('Paste at least one magnet link or .torrent URL.');
                return;
            }
            submitBtn.disabled = true;
            submitBtn.textContent = 'Adding…';
            try {
                for (const line of lines) {
                    if (line.startsWith('magnet:')) {
                        toAdd.push({ path: line, options });
                    } else if (/^https?:\/\//i.test(line)) {
                        const tmpPath = await api.downloadTorrentFromUrl(line);
                        toAdd.push({ path: tmpPath, options });
                    } else {
                        throw new Error(`Unsupported link: ${line.slice(0, 60)}`);
                    }
                }
            } catch (err) {
                showModalError(err.message);
                submitBtn.disabled = false;
                submitBtn.textContent = 'Add Torrent';
                return;
            }
        }

        submitBtn.disabled = true;
        submitBtn.textContent = 'Adding…';

        try {
            const results = await api.addTorrents(toAdd);
            // Apply label to any newly added torrent IDs if Label plugin is active
            if (selectedLabel && hasLabelPlugin() && Array.isArray(results)) {
                for (const entry of results) {
                    const torrentId = Array.isArray(entry) ? entry[1] : entry;
                    if (typeof torrentId === 'string' && torrentId.length >= 20) {
                        try {
                            await api.labelSetTorrent(torrentId, selectedLabel);
                        } catch (_) {}
                    }
                }
            }
            showToast(`Added ${toAdd.length} ${toAdd.length === 1 ? 'torrent' : 'torrents'}`, 'success');
            close();
            await onAdded();
        } catch (err) {
            showModalError(err.message);
            submitBtn.disabled = false;
            submitBtn.textContent = 'Add Torrent';
        }
    }

    async function open(initialTab = 'file', initialFiles = null) {
        activeTab = initialTab;
        queuedFiles = [];
        await loadDefaults();
        render();
        backdrop.classList.remove('hidden');
        if (initialFiles && initialFiles.length > 0) {
            await ingestLocalFiles(initialFiles);
        } else if (activeTab === 'magnet') {
            backdrop.querySelector('#add-magnet-input')?.focus();
        }
    }

    function close() {
        queuedFiles = [];
        backdrop.classList.add('hidden');
    }

    function isOpen() {
        return !backdrop.classList.contains('hidden');
    }

    backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) close();
    });

    // Global drag-and-drop for .torrent files anywhere on the window
    window.addEventListener('dragenter', (e) => {
        if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
        if (document.getElementById('app-shell').classList.contains('hidden')) return;
        e.preventDefault();
        dragCounter++;
        dropOverlay.classList.remove('hidden');
    });

    window.addEventListener('dragover', (e) => {
        if (dragCounter > 0) e.preventDefault();
    });

    window.addEventListener('dragleave', () => {
        if (dragCounter > 0) {
            dragCounter--;
            if (dragCounter === 0) dropOverlay.classList.add('hidden');
        }
    });

    window.addEventListener('drop', async (e) => {
        if (dragCounter > 0) {
            e.preventDefault();
            dragCounter = 0;
            dropOverlay.classList.add('hidden');
            if (e.dataTransfer?.files?.length) {
                await open('file', e.dataTransfer.files);
            }
        }
    });

    return { open, close, isOpen };
}
