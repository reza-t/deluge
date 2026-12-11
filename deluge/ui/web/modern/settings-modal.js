/**
 * Step 5: Settings & Plugins Modal.
 * Reads and writes 100% through Deluge's existing RPC API:
 * - core.get_config / core.set_config
 * - core.get_available_plugins / core.enable_plugin / core.disable_plugin
 * - label.* / extractor.* / autoadd.* / scheduler.*
 */

import { api } from './api.js';
import { escapeHtml } from './format.js';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SCHED_NAMES = ['Normal (Green)', 'Slow (Yellow)', 'Stop (Red)'];

export function createSettingsModal({ onConfigChanged, showToast }) {
    const backdrop = document.getElementById('settings-modal');
    let activeSection = 'downloads';
    let coreConfig = null;
    let enabledPlugins = [];
    let availablePlugins = [];

    // Plugin caches
    let labelList = [];
    let selectedLabel = null;
    let labelOptions = null;
    let extractorCfg = null;
    let autoaddDirs = {};
    let schedulerCfg = null;
    let schedBrush = 1; // 0=green, 1=yellow, 2=red
    let schedPainting = false;

    async function loadCore() {
        const [cfg, enabled, avail] = await Promise.all([
            api.getConfig(),
            api.getEnabledPlugins(),
            api.getAvailablePlugins().catch(() => []),
        ]);
        coreConfig = cfg || {};
        enabledPlugins = enabled || [];
        availablePlugins = avail || [];
    }

    async function loadSectionData(section) {
        if (section === 'label' && enabledPlugins.includes('Label')) {
            labelList = (await api.labelGetLabels()) || [];
            if (selectedLabel && !labelList.includes(selectedLabel)) {
                selectedLabel = null;
                labelOptions = null;
            }
            if (!selectedLabel && labelList.length > 0) {
                selectedLabel = labelList[0];
            }
            if (selectedLabel) {
                labelOptions = await api.labelGetOptions(selectedLabel);
            }
        } else if (section === 'extractor' && enabledPlugins.includes('Extractor')) {
            extractorCfg = (await api.extractorGetConfig()) || {};
        } else if (section === 'autoadd' && enabledPlugins.includes('AutoAdd')) {
            autoaddDirs = (await api.autoaddGetWatchdirs()) || {};
            if (enabledPlugins.includes('Label')) {
                labelList = (await api.labelGetLabels().catch(() => [])) || [];
            }
        } else if (section === 'scheduler' && enabledPlugins.includes('Scheduler')) {
            schedulerCfg = (await api.schedulerGetConfig()) || {};
            if (!Array.isArray(schedulerCfg.button_state) || schedulerCfg.button_state.length !== 24) {
                schedulerCfg.button_state = Array.from({ length: 24 }, () => new Array(7).fill(0));
            }
        }
    }

    function render() {
        const sections = [
            { id: 'downloads', label: 'Downloads' },
            { id: 'bandwidth', label: 'Bandwidth' },
            { id: 'queue', label: 'Queue' },
            { id: 'network', label: 'Network & Security' },
            { id: 'proxy', label: 'Proxy' },
            { id: 'plugins', label: 'Plugins' },
            { id: 'label', label: 'Label', plugin: 'Label' },
            { id: 'extractor', label: 'Extractor', plugin: 'Extractor' },
            { id: 'autoadd', label: 'AutoAdd', plugin: 'AutoAdd' },
            { id: 'scheduler', label: 'Scheduler', plugin: 'Scheduler' },
        ];

        backdrop.innerHTML = `
            <div class="modal-card modal-card-xl">
                <div class="modal-header">
                    <div>
                        <h3>Settings</h3>
                        <div class="muted text-xs">Saved directly through Deluge's RPC API — your existing config files stay intact.</div>
                    </div>
                    <button type="button" class="icon-btn" id="settings-close" aria-label="Close settings">✕</button>
                </div>

                <div class="settings-layout">
                    <aside class="settings-nav">
                        <div class="sidebar-heading">Core</div>
                        ${sections
                            .filter((s) => !s.plugin)
                            .map(
                                (s) => `
                                <button type="button" class="settings-nav-item ${activeSection === s.id ? 'active' : ''}" data-sec="${s.id}">
                                    ${escapeHtml(s.label)}
                                </button>`
                            )
                            .join('')}
                        <div class="sidebar-heading" style="margin-top:14px">Plugins</div>
                        ${sections
                            .filter((s) => s.plugin)
                            .map((s) => {
                                const on = enabledPlugins.includes(s.plugin);
                                return `
                                <button type="button" class="settings-nav-item ${activeSection === s.id ? 'active' : ''}" data-sec="${s.id}">
                                    <span>${escapeHtml(s.label)}</span>
                                    <span class="dot ${on ? 'dot-success' : 'dot-muted'}" title="${on ? 'Enabled' : 'Disabled'}"></span>
                                </button>`;
                            })
                            .join('')}
                    </aside>

                    <div class="settings-pane" id="settings-pane">
                        ${renderSectionBody()}
                    </div>
                </div>
            </div>
        `;

        wireEvents();
    }

    function renderSectionBody() {
        const c = coreConfig || {};

        if (activeSection === 'downloads') {
            return `
                <h4 class="settings-title">Downloads</h4>
                <form id="core-settings-form" class="options-form">
                    <div class="form-section">
                        <label class="field-label" for="cfg-dl-loc">Download To</label>
                        <input id="cfg-dl-loc" name="download_location" type="text" class="input mono" value="${escapeHtml(c.download_location || '')}" />
                    </div>
                    <div class="form-section">
                        <label class="inline-check" style="margin-bottom:6px">
                            <input type="checkbox" name="move_completed" ${c.move_completed ? 'checked' : ''} />
                            <span>Move completed downloads to:</span>
                        </label>
                        <input name="move_completed_path" type="text" class="input mono" value="${escapeHtml(c.move_completed_path || '')}" />
                    </div>
                    <div class="form-section">
                        <label class="inline-check" style="margin-bottom:6px">
                            <input type="checkbox" name="copy_torrent_file" ${c.copy_torrent_file ? 'checked' : ''} />
                            <span>Copy .torrent files to:</span>
                        </label>
                        <input name="torrentfiles_location" type="text" class="input mono" value="${escapeHtml(c.torrentfiles_location || '')}" />
                    </div>
                    <div class="checkbox-grid">
                        <label class="inline-check"><input type="checkbox" name="add_paused" ${c.add_paused ? 'checked' : ''} /><span>Add torrents in paused state</span></label>
                        <label class="inline-check"><input type="checkbox" name="prioritize_first_last_pieces" ${c.prioritize_first_last_pieces ? 'checked' : ''} /><span>Prioritize first &amp; last pieces</span></label>
                        <label class="inline-check"><input type="checkbox" name="sequential_download" ${c.sequential_download ? 'checked' : ''} /><span>Sequential download</span></label>
                        <label class="inline-check"><input type="checkbox" name="pre_allocate_storage" ${c.pre_allocate_storage ? 'checked' : ''} /><span>Pre-allocate disk space</span></label>
                    </div>
                    <div class="form-actions"><button type="submit" class="btn btn-primary btn-sm">Save Downloads</button></div>
                </form>
            `;
        }

        if (activeSection === 'bandwidth') {
            return `
                <h4 class="settings-title">Bandwidth</h4>
                <form id="core-settings-form" class="options-form">
                    <div class="form-grid-2">
                        <div>
                            <label class="field-label">Global Max Download (KiB/s, -1 = unlimited)</label>
                            <input name="max_download_speed" data-type="float" type="number" step="1" class="input" value="${c.max_download_speed ?? -1}" />
                        </div>
                        <div>
                            <label class="field-label">Global Max Upload (KiB/s, -1 = unlimited)</label>
                            <input name="max_upload_speed" data-type="float" type="number" step="1" class="input" value="${c.max_upload_speed ?? -1}" />
                        </div>
                        <div>
                            <label class="field-label">Global Max Connections</label>
                            <input name="max_connections_global" data-type="int" type="number" class="input" value="${c.max_connections_global ?? 200}" />
                        </div>
                        <div>
                            <label class="field-label">Global Max Upload Slots</label>
                            <input name="max_upload_slots_global" data-type="int" type="number" class="input" value="${c.max_upload_slots_global ?? 4}" />
                        </div>
                        <div>
                            <label class="field-label">Per-Torrent Max Download (KiB/s)</label>
                            <input name="max_download_speed_per_torrent" data-type="float" type="number" step="1" class="input" value="${c.max_download_speed_per_torrent ?? -1}" />
                        </div>
                        <div>
                            <label class="field-label">Per-Torrent Max Upload (KiB/s)</label>
                            <input name="max_upload_speed_per_torrent" data-type="float" type="number" step="1" class="input" value="${c.max_upload_speed_per_torrent ?? -1}" />
                        </div>
                    </div>
                    <div class="checkbox-grid">
                        <label class="inline-check"><input type="checkbox" name="ignore_limits_on_local_network" ${c.ignore_limits_on_local_network ? 'checked' : ''} /><span>Ignore limits on local network</span></label>
                        <label class="inline-check"><input type="checkbox" name="rate_limit_ip_overhead" ${c.rate_limit_ip_overhead ? 'checked' : ''} /><span>Rate limit IP overhead</span></label>
                    </div>
                    <div class="form-actions"><button type="submit" class="btn btn-primary btn-sm">Save Bandwidth</button></div>
                </form>
            `;
        }

        if (activeSection === 'queue') {
            return `
                <h4 class="settings-title">Queue &amp; Seeding</h4>
                <form id="core-settings-form" class="options-form">
                    <div class="form-grid-2">
                        <div>
                            <label class="field-label">Total Active Torrents</label>
                            <input name="max_active_limit" data-type="int" type="number" class="input" value="${c.max_active_limit ?? 8}" />
                        </div>
                        <div>
                            <label class="field-label">Total Active Downloading</label>
                            <input name="max_active_downloading" data-type="int" type="number" class="input" value="${c.max_active_downloading ?? 3}" />
                        </div>
                        <div>
                            <label class="field-label">Total Active Seeding</label>
                            <input name="max_active_seeding" data-type="int" type="number" class="input" value="${c.max_active_seeding ?? 5}" />
                        </div>
                        <div>
                            <label class="field-label">Stop Seed Ratio</label>
                            <input name="stop_seed_ratio" data-type="float" type="number" step="0.1" class="input" value="${c.stop_seed_ratio ?? 2.0}" />
                        </div>
                    </div>
                    <div class="checkbox-grid">
                        <label class="inline-check"><input type="checkbox" name="queue_new_to_top" ${c.queue_new_to_top ? 'checked' : ''} /><span>Queue new torrents to top</span></label>
                        <label class="inline-check"><input type="checkbox" name="dont_count_slow_torrents" ${c.dont_count_slow_torrents ? 'checked' : ''} /><span>Do not count slow torrents</span></label>
                        <label class="inline-check"><input type="checkbox" name="stop_seed_at_ratio" ${c.stop_seed_at_ratio ? 'checked' : ''} /><span>Stop seeding when share ratio reaches limit</span></label>
                        <label class="inline-check"><input type="checkbox" name="remove_seed_at_ratio" ${c.remove_seed_at_ratio ? 'checked' : ''} /><span>Remove torrent when share ratio reached</span></label>
                    </div>
                    <div class="form-actions"><button type="submit" class="btn btn-primary btn-sm">Save Queue</button></div>
                </form>
            `;
        }

        if (activeSection === 'network') {
            const ports = Array.isArray(c.listen_ports) ? c.listen_ports : [6881, 6881];
            const encIn = c.enc_in_policy ?? 1;
            const encOut = c.enc_out_policy ?? 1;
            const encLvl = c.enc_level ?? 2;
            return `
                <h4 class="settings-title">Network &amp; Security</h4>
                <form id="core-settings-form" class="options-form">
                    <div class="form-grid-2">
                        <div>
                            <label class="field-label">Incoming Port From</label>
                            <input name="listen_port_from" data-skip="1" type="number" class="input" value="${ports[0] ?? 6881}" />
                        </div>
                        <div>
                            <label class="field-label">Incoming Port To</label>
                            <input name="listen_port_to" data-skip="1" type="number" class="input" value="${ports[1] ?? 6881}" />
                        </div>
                        <div>
                            <label class="field-label">Listen Interface (IP or interface name, blank = all)</label>
                            <input name="listen_interface" type="text" class="input mono" value="${escapeHtml(c.listen_interface || '')}" placeholder="0.0.0.0 or wg0" />
                        </div>
                        <div>
                            <label class="field-label">Outgoing Interface (blank = default route)</label>
                            <input name="outgoing_interface" type="text" class="input mono" value="${escapeHtml(c.outgoing_interface || '')}" placeholder="wg0 / tun0" />
                        </div>
                    </div>

                    <div class="panel-divider"></div>
                    <h5 class="settings-subtitle">Peer Encryption</h5>
                    <div class="form-grid-3">
                        <div>
                            <label class="field-label">Incoming Policy</label>
                            <select name="enc_in_policy" data-type="int" class="select select-full">
                                <option value="0" ${encIn === 0 ? 'selected' : ''}>Forced</option>
                                <option value="1" ${encIn === 1 ? 'selected' : ''}>Enabled</option>
                                <option value="2" ${encIn === 2 ? 'selected' : ''}>Disabled</option>
                            </select>
                        </div>
                        <div>
                            <label class="field-label">Outgoing Policy</label>
                            <select name="enc_out_policy" data-type="int" class="select select-full">
                                <option value="0" ${encOut === 0 ? 'selected' : ''}>Forced</option>
                                <option value="1" ${encOut === 1 ? 'selected' : ''}>Enabled</option>
                                <option value="2" ${encOut === 2 ? 'selected' : ''}>Disabled</option>
                            </select>
                        </div>
                        <div>
                            <label class="field-label">Encryption Level</label>
                            <select name="enc_level" data-type="int" class="select select-full">
                                <option value="0" ${encLvl === 0 ? 'selected' : ''}>Handshake</option>
                                <option value="1" ${encLvl === 1 ? 'selected' : ''}>Full Stream</option>
                                <option value="2" ${encLvl === 2 ? 'selected' : ''}>Either</option>
                            </select>
                        </div>
                    </div>

                    <div class="checkbox-grid">
                        <label class="inline-check"><input type="checkbox" name="random_port" ${c.random_port ? 'checked' : ''} /><span>Use random ports</span></label>
                        <label class="inline-check"><input type="checkbox" name="dht" ${c.dht ? 'checked' : ''} /><span>DHT</span></label>
                        <label class="inline-check"><input type="checkbox" name="upnp" ${c.upnp ? 'checked' : ''} /><span>UPnP</span></label>
                        <label class="inline-check"><input type="checkbox" name="natpmp" ${c.natpmp ? 'checked' : ''} /><span>NAT-PMP</span></label>
                        <label class="inline-check"><input type="checkbox" name="utpex" ${c.utpex ? 'checked' : ''} /><span>Peer Exchange (PeX)</span></label>
                        <label class="inline-check"><input type="checkbox" name="lsd" ${c.lsd ? 'checked' : ''} /><span>Local Peer Discovery (LSD)</span></label>
                        <label class="inline-check"><input type="checkbox" name="ssl_torrents" ${c.ssl_torrents ? 'checked' : ''} /><span>SSL Torrents</span></label>
                        <label class="inline-check"><input type="checkbox" name="allow_remote" ${c.allow_remote ? 'checked' : ''} /><span>Allow Remote RPC (thin clients)</span></label>
                    </div>
                    <div class="form-actions"><button type="submit" class="btn btn-primary btn-sm">Save Network &amp; Security</button></div>
                </form>
            `;
        }

        if (activeSection === 'proxy') {
            const p = c.proxy || {};
            const pType = Number(p.type ?? 0);
            return `
                <h4 class="settings-title">Proxy Setup</h4>
                <p class="muted text-xs" style="margin:0 0 12px">Configure how Deluge routes peer, tracker, and DNS traffic through a proxy.</p>
                <form id="proxy-settings-form" class="options-form">
                    <div class="form-grid-2">
                        <div>
                            <label class="field-label" for="px-type">Proxy Type</label>
                            <select id="px-type" class="select select-full">
                                <option value="0" ${pType === 0 ? 'selected' : ''}>None</option>
                                <option value="1" ${pType === 1 ? 'selected' : ''}>SOCKS4</option>
                                <option value="2" ${pType === 2 ? 'selected' : ''}>SOCKS5</option>
                                <option value="3" ${pType === 3 ? 'selected' : ''}>SOCKS5 with Auth</option>
                                <option value="4" ${pType === 4 ? 'selected' : ''}>HTTP</option>
                                <option value="5" ${pType === 5 ? 'selected' : ''}>HTTP with Auth</option>
                                <option value="6" ${pType === 6 ? 'selected' : ''}>I2P</option>
                            </select>
                        </div>
                        <div>
                            <label class="field-label" for="px-port">Port</label>
                            <input id="px-port" type="number" min="0" max="65535" class="input" value="${p.port ?? 8080}" />
                        </div>
                        <div>
                            <label class="field-label" for="px-host">Hostname / IP</label>
                            <input id="px-host" type="text" class="input mono" value="${escapeHtml(p.hostname || '')}" placeholder="proxy.example.com" />
                        </div>
                        <div>
                            <label class="field-label" for="px-user">Username</label>
                            <input id="px-user" type="text" class="input" value="${escapeHtml(p.username || '')}" autocomplete="off" />
                        </div>
                    </div>
                    <div class="form-section">
                        <label class="field-label" for="px-pass">Password (leave blank to keep existing password)</label>
                        <input id="px-pass" type="password" class="input" placeholder="${p.password ? '•••••••• (unchanged)' : 'Optional'}" autocomplete="new-password" />
                    </div>
                    <div class="checkbox-grid">
                        <label class="inline-check"><input type="checkbox" id="px-hostnames" ${p.proxy_hostnames ? 'checked' : ''} /><span>Proxy hostnames (DNS)</span></label>
                        <label class="inline-check"><input type="checkbox" id="px-peers" ${p.proxy_peer_connections ? 'checked' : ''} /><span>Proxy peer connections</span></label>
                        <label class="inline-check"><input type="checkbox" id="px-trackers" ${p.proxy_tracker_connections ? 'checked' : ''} /><span>Proxy tracker connections</span></label>
                        <label class="inline-check"><input type="checkbox" id="px-force" ${p.force_proxy ? 'checked' : ''} /><span>Force proxy (block direct fallback)</span></label>
                        <label class="inline-check"><input type="checkbox" id="px-anon" ${p.anonymous_mode ? 'checked' : ''} /><span>Anonymous mode</span></label>
                    </div>
                    <div class="form-actions"><button type="submit" class="btn btn-primary btn-sm">Save Proxy</button></div>
                </form>
            `;
        }

        if (activeSection === 'plugins') {
            const all = [...new Set([...availablePlugins, ...enabledPlugins])].sort();
            return `
                <h4 class="settings-title">Plugins</h4>
                <p class="muted text-xs" style="margin:0 0 14px">Enable or disable Deluge plugins. Dedicated configuration tabs for Label, Extractor, AutoAdd, and Scheduler are available on the left.</p>
                <div class="plugin-list">
                    ${all
                        .map((name) => {
                            const on = enabledPlugins.includes(name);
                            return `
                            <label class="plugin-row">
                                <div>
                                    <strong>${escapeHtml(name)}</strong>
                                </div>
                                <input type="checkbox" data-toggle-plugin="${escapeHtml(name)}" ${on ? 'checked' : ''} />
                            </label>`;
                        })
                        .join('')}
                </div>
            `;
        }

        if (activeSection === 'label') return renderLabelSection();
        if (activeSection === 'extractor') return renderExtractorSection();
        if (activeSection === 'autoadd') return renderAutoAddSection();
        if (activeSection === 'scheduler') return renderSchedulerSection();
        return '';
    }

    function renderDisabledPluginNotice(name) {
        return `
            <h4 class="settings-title">${escapeHtml(name)}</h4>
            <div class="empty-state" style="padding:36px 20px">
                <h3>${escapeHtml(name)} plugin is currently disabled</h3>
                <p class="muted">Enable it to configure ${escapeHtml(name)} settings here.</p>
                <button type="button" class="btn btn-primary btn-sm" data-enable-plugin-now="${escapeHtml(name)}">Enable ${escapeHtml(name)}</button>
            </div>
        `;
    }

    function renderLabelSection() {
        if (!enabledPlugins.includes('Label')) return renderDisabledPluginNotice('Label');
        const opts = labelOptions || {};

        return `
            <h4 class="settings-title">Label Plugin</h4>
            <div class="row gap-sm" style="margin-bottom:14px">
                <input id="new-label-name" type="text" class="input" placeholder="New label name (a-z, 0-9, -, _)" />
                <button type="button" id="create-label-btn" class="btn btn-primary btn-sm" style="white-space:nowrap">+ Add Label</button>
            </div>

            ${
                labelList.length === 0
                    ? '<div class="empty-muted">No labels yet. Create one above.</div>'
                    : `
                    <div class="label-pills-row">
                        ${labelList
                            .map(
                                (lbl) => `
                                <button type="button" class="chip ${selectedLabel === lbl ? 'chip-accent' : 'chip-neutral'}" data-select-label="${escapeHtml(lbl)}">
                                    ${escapeHtml(lbl)}
                                </button>`
                            )
                            .join('')}
                    </div>

                    ${
                        selectedLabel
                            ? `
                            <form id="label-options-form" class="options-form" style="margin-top:14px">
                                <div class="row" style="justify-content:space-between;margin-bottom:6px">
                                    <strong>Options for "${escapeHtml(selectedLabel)}"</strong>
                                    <button type="button" class="btn btn-danger btn-sm" id="delete-label-btn">Delete Label</button>
                                </div>

                                <div class="form-section">
                                    <label class="inline-check" style="margin-bottom:6px">
                                        <input type="checkbox" id="lbl-apply-move" ${opts.apply_move_completed ? 'checked' : ''} />
                                        <span>Apply Move Completed settings</span>
                                    </label>
                                    <label class="inline-check" style="margin-bottom:6px">
                                        <input type="checkbox" id="lbl-move-completed" ${opts.move_completed ? 'checked' : ''} />
                                        <span>Move completed torrents to:</span>
                                    </label>
                                    <input id="lbl-move-path" type="text" class="input mono" value="${escapeHtml(opts.move_completed_path || '')}" placeholder="/movies" />
                                </div>

                                <div class="form-section">
                                    <label class="inline-check" style="margin-bottom:6px">
                                        <input type="checkbox" id="lbl-apply-max" ${opts.apply_max ? 'checked' : ''} />
                                        <span>Apply Bandwidth limits</span>
                                    </label>
                                    <div class="form-grid-2">
                                        <div>
                                            <label class="field-label">Max Download (KiB/s)</label>
                                            <input id="lbl-max-down" type="number" step="1" class="input" value="${opts.max_download_speed ?? -1}" />
                                        </div>
                                        <div>
                                            <label class="field-label">Max Upload (KiB/s)</label>
                                            <input id="lbl-max-up" type="number" step="1" class="input" value="${opts.max_upload_speed ?? -1}" />
                                        </div>
                                    </div>
                                </div>

                                <div class="form-section">
                                    <label class="inline-check" style="margin-bottom:6px">
                                        <input type="checkbox" id="lbl-auto-add" ${opts.auto_add ? 'checked' : ''} />
                                        <span>Auto-label torrents matching tracker URLs (one substring per line)</span>
                                    </label>
                                    <textarea id="lbl-trackers" class="input textarea mono" rows="3" placeholder="tracker.example.org">${escapeHtml((opts.auto_add_trackers || []).join('\n'))}</textarea>
                                </div>

                                <div class="form-actions">
                                    <button type="submit" class="btn btn-primary btn-sm">Save Label Options</button>
                                </div>
                            </form>`
                            : ''
                    }`
            }
        `;
    }

    function renderExtractorSection() {
        if (!enabledPlugins.includes('Extractor')) return renderDisabledPluginNotice('Extractor');
        const cfg = extractorCfg || {};
        return `
            <h4 class="settings-title">Extractor Plugin</h4>
            <p class="muted text-xs" style="margin:0 0 14px">Automatically extract archives (<code>.rar</code>, <code>.zip</code>, <code>.7z</code>, <code>.tar.*</code>) when a torrent finishes downloading.</p>
            <form id="extractor-form" class="options-form">
                <div class="form-section">
                    <label class="field-label" for="ext-path">Extract To Folder</label>
                    <input id="ext-path" type="text" class="input mono" value="${escapeHtml(cfg.extract_path || '')}" placeholder="/downloads" />
                </div>
                <label class="inline-check">
                    <input type="checkbox" id="ext-use-name" ${cfg.use_name_folder ? 'checked' : ''} />
                    <span>Create torrent name sub-folder inside destination</span>
                </label>
                <div class="form-actions">
                    <button type="submit" class="btn btn-primary btn-sm">Save Extractor</button>
                </div>
            </form>
        `;
    }

    function renderAutoAddSection() {
        if (!enabledPlugins.includes('AutoAdd')) return renderDisabledPluginNotice('AutoAdd');
        const entries = Object.entries(autoaddDirs || {});
        return `
            <h4 class="settings-title">AutoAdd Watch Folders</h4>
            <div class="watchdir-list">
                ${
                    entries.length === 0
                        ? '<div class="empty-muted">No watch folders configured yet.</div>'
                        : entries
                              .map(
                                  ([id, wd]) => `
                                  <div class="watchdir-row">
                                      <div class="watchdir-info">
                                          <div class="mono" style="font-weight:600">${escapeHtml(wd.path || wd.abspath || '')}</div>
                                          <div class="muted text-xs">
                                              ${wd.download_location ? `Download → ${escapeHtml(wd.download_location)}` : 'Default download folder'}
                                              ${wd.label ? ` · Label: ${escapeHtml(wd.label)}` : ''}
                                              ${wd.move_completed && wd.move_completed_path ? ` · Move → ${escapeHtml(wd.move_completed_path)}` : ''}
                                          </div>
                                      </div>
                                      <div class="row gap-sm">
                                          <button type="button" class="btn btn-secondary btn-sm" data-wd-toggle="${escapeHtml(id)}" data-wd-enabled="${wd.enabled ? '1' : '0'}">
                                              ${wd.enabled ? 'Enabled' : 'Disabled'}
                                          </button>
                                          <button type="button" class="icon-btn icon-btn-danger" data-wd-remove="${escapeHtml(id)}" title="Remove watch folder">🗑</button>
                                      </div>
                                  </div>`
                              )
                              .join('')
                }
            </div>

            <div class="panel-divider"></div>
            <h5 class="settings-subtitle">Add Watch Folder</h5>
            <form id="autoadd-new-form" class="options-form">
                <div class="form-grid-2">
                    <div>
                        <label class="field-label">Watch Folder Path (must exist in container)</label>
                        <input id="aa-path" type="text" class="input mono" placeholder="/downloads/watch" required />
                    </div>
                    <div>
                        <label class="field-label">Download Location (optional)</label>
                        <input id="aa-dl-loc" type="text" class="input mono" placeholder="/movies" />
                    </div>
                    <div>
                        <label class="field-label">Move Completed To (optional)</label>
                        <input id="aa-move-loc" type="text" class="input mono" placeholder="/movies" />
                    </div>
                    <div>
                        <label class="field-label">Label (optional)</label>
                        <select id="aa-label" class="select select-full">
                            <option value="">None</option>
                            ${labelList.map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div class="checkbox-grid">
                    <label class="inline-check"><input type="checkbox" id="aa-enabled" checked /><span>Enable immediately</span></label>
                    <label class="inline-check"><input type="checkbox" id="aa-paused" /><span>Add torrents paused</span></label>
                </div>
                <div class="form-actions">
                    <button type="submit" class="btn btn-primary btn-sm">+ Add Watch Folder</button>
                </div>
            </form>
        `;
    }

    function renderSchedulerSection() {
        if (!enabledPlugins.includes('Scheduler')) return renderDisabledPluginNotice('Scheduler');
        const cfg = schedulerCfg || {};
        const grid = cfg.button_state || Array.from({ length: 24 }, () => new Array(7).fill(0));

        return `
            <h4 class="settings-title">Scheduler Plugin</h4>
            <p class="muted text-xs" style="margin:0 0 12px">Choose a paint state below, then click or drag across hours to set your weekly speed schedule.</p>

            <div class="sched-toolbar">
                ${[0, 1, 2]
                    .map(
                        (lvl) => `
                        <button type="button" class="sched-brush ${schedBrush === lvl ? 'active' : ''} sched-lvl-${lvl}" data-sched-brush="${lvl}">
                            ${SCHED_NAMES[lvl]}
                        </button>`
                    )
                    .join('')}
            </div>

            <div class="sched-grid-wrap">
                <div class="sched-grid" id="sched-grid">
                    <div class="sched-corner"></div>
                    ${Array.from({ length: 24 }, (_, h) => `<div class="sched-hour">${String(h).padStart(2, '0')}</div>`).join('')}
                    ${DAYS.map(
                        (day, dIdx) => `
                        <div class="sched-day">${day}</div>
                        ${Array.from({ length: 24 }, (_, hIdx) => {
                            const lvl = grid[hIdx]?.[dIdx] ?? 0;
                            return `<button type="button" class="sched-cell sched-lvl-${lvl}" data-h="${hIdx}" data-d="${dIdx}" title="${day} ${String(hIdx).padStart(2, '0')}:00 — ${SCHED_NAMES[lvl]}"></button>`;
                        }).join('')}`
                    ).join('')}
                </div>
            </div>

            <form id="scheduler-form" class="options-form" style="margin-top:16px">
                <h5 class="settings-subtitle">Slow (Yellow) Mode Limits (-1 = unlimited)</h5>
                <div class="form-grid-3">
                    <div>
                        <label class="field-label">Max Download (KiB/s)</label>
                        <input id="sch-down" type="number" step="1" class="input" value="${cfg.low_down ?? -1}" />
                    </div>
                    <div>
                        <label class="field-label">Max Upload (KiB/s)</label>
                        <input id="sch-up" type="number" step="1" class="input" value="${cfg.low_up ?? -1}" />
                    </div>
                    <div>
                        <label class="field-label">Max Active Total</label>
                        <input id="sch-active" type="number" step="1" class="input" value="${cfg.low_active ?? -1}" />
                    </div>
                    <div>
                        <label class="field-label">Max Active Downloading</label>
                        <input id="sch-active-down" type="number" step="1" class="input" value="${cfg.low_active_down ?? -1}" />
                    </div>
                    <div>
                        <label class="field-label">Max Active Seeding</label>
                        <input id="sch-active-up" type="number" step="1" class="input" value="${cfg.low_active_up ?? -1}" />
                    </div>
                </div>
                <div class="form-actions">
                    <button type="submit" class="btn btn-primary btn-sm">Save Scheduler</button>
                </div>
            </form>
        `;
    }

    function wireEvents() {
        backdrop.querySelector('#settings-close')?.addEventListener('click', close);

        backdrop.querySelectorAll('[data-sec]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                activeSection = btn.dataset.sec;
                await loadSectionData(activeSection);
                render();
            });
        });

        // Core settings save
        const coreForm = backdrop.querySelector('#core-settings-form');
        if (coreForm) {
            coreForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const payload = {};
                coreForm.querySelectorAll('input[name], select[name]').forEach((input) => {
                    if (input.dataset.skip) return;
                    if (input.type === 'checkbox') {
                        payload[input.name] = input.checked;
                    } else if (input.dataset.type === 'int') {
                        payload[input.name] = parseInt(input.value, 10);
                    } else if (input.dataset.type === 'float') {
                        payload[input.name] = parseFloat(input.value);
                    } else {
                        payload[input.name] = input.value.trim();
                    }
                });
                const pFrom = coreForm.querySelector('input[name="listen_port_from"]');
                const pTo = coreForm.querySelector('input[name="listen_port_to"]');
                if (pFrom && pTo) {
                    payload.listen_ports = [parseInt(pFrom.value, 10), parseInt(pTo.value, 10)];
                }
                try {
                    await api.setConfig(payload);
                    coreConfig = { ...coreConfig, ...payload };
                    showToast('Settings saved', 'success');
                    await onConfigChanged();
                } catch (err) {
                    showToast(`Failed to save: ${err.message}`, 'danger');
                }
            });
        }

        // Proxy settings save
        const proxyForm = backdrop.querySelector('#proxy-settings-form');
        if (proxyForm) {
            proxyForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const prev = (coreConfig && coreConfig.proxy) || {};
                const newPass = backdrop.querySelector('#px-pass').value;
                const proxy = {
                    type: parseInt(backdrop.querySelector('#px-type').value, 10),
                    hostname: backdrop.querySelector('#px-host').value.trim(),
                    port: parseInt(backdrop.querySelector('#px-port').value, 10) || 0,
                    username: backdrop.querySelector('#px-user').value.trim(),
                    password: newPass !== '' ? newPass : (prev.password || ''),
                    proxy_hostnames: backdrop.querySelector('#px-hostnames').checked,
                    proxy_peer_connections: backdrop.querySelector('#px-peers').checked,
                    proxy_tracker_connections: backdrop.querySelector('#px-trackers').checked,
                    force_proxy: backdrop.querySelector('#px-force').checked,
                    anonymous_mode: backdrop.querySelector('#px-anon').checked,
                };
                try {
                    await api.setConfig({ proxy });
                    coreConfig = { ...coreConfig, proxy };
                    showToast('Proxy settings saved', 'success');
                    await onConfigChanged();
                } catch (err) {
                    showToast(`Failed to save proxy: ${err.message}`, 'danger');
                }
            });
        }

        // Plugin enable/disable toggles
        backdrop.querySelectorAll('[data-toggle-plugin]').forEach((chk) => {
            chk.addEventListener('change', async () => {
                const name = chk.dataset.togglePlugin;
                try {
                    if (chk.checked) {
                        await api.enablePlugin(name);
                        showToast(`Enabled ${name} plugin`, 'success');
                    } else {
                        await api.disablePlugin(name);
                        showToast(`Disabled ${name} plugin`, 'info');
                    }
                    await loadCore();
                    await onConfigChanged();
                    render();
                } catch (err) {
                    chk.checked = !chk.checked;
                    showToast(`Plugin toggle failed: ${err.message}`, 'danger');
                }
            });
        });

        backdrop.querySelectorAll('[data-enable-plugin-now]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const name = btn.dataset.enablePluginNow;
                try {
                    await api.enablePlugin(name);
                    await loadCore();
                    await loadSectionData(activeSection);
                    await onConfigChanged();
                    showToast(`Enabled ${name}`, 'success');
                    render();
                } catch (err) {
                    showToast(`Failed to enable ${name}: ${err.message}`, 'danger');
                }
            });
        });

        // Label plugin events
        backdrop.querySelector('#create-label-btn')?.addEventListener('click', async () => {
            const input = backdrop.querySelector('#new-label-name');
            const name = (input?.value || '').trim().toLowerCase();
            if (!name) return;
            try {
                await api.labelAdd(name);
                selectedLabel = name;
                await loadSectionData('label');
                await onConfigChanged();
                showToast(`Created label "${name}"`, 'success');
                render();
            } catch (err) {
                showToast(err.message, 'danger');
            }
        });

        backdrop.querySelectorAll('[data-select-label]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                selectedLabel = btn.dataset.selectLabel;
                labelOptions = await api.labelGetOptions(selectedLabel);
                render();
            });
        });

        backdrop.querySelector('#delete-label-btn')?.addEventListener('click', async () => {
            if (!selectedLabel) return;
            try {
                await api.labelRemove(selectedLabel);
                showToast(`Deleted label "${selectedLabel}"`, 'info');
                selectedLabel = null;
                labelOptions = null;
                await loadSectionData('label');
                await onConfigChanged();
                render();
            } catch (err) {
                showToast(err.message, 'danger');
            }
        });

        backdrop.querySelector('#label-options-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!selectedLabel) return;
            const trackers = backdrop
                .querySelector('#lbl-trackers')
                .value.split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean);
            const opts = {
                apply_move_completed: backdrop.querySelector('#lbl-apply-move').checked,
                move_completed: backdrop.querySelector('#lbl-move-completed').checked,
                move_completed_path: backdrop.querySelector('#lbl-move-path').value.trim(),
                apply_max: backdrop.querySelector('#lbl-apply-max').checked,
                max_download_speed: parseFloat(backdrop.querySelector('#lbl-max-down').value),
                max_upload_speed: parseFloat(backdrop.querySelector('#lbl-max-up').value),
                auto_add: backdrop.querySelector('#lbl-auto-add').checked,
                auto_add_trackers: trackers,
            };
            try {
                await api.labelSetOptions(selectedLabel, opts);
                labelOptions = { ...labelOptions, ...opts };
                showToast(`Saved options for "${selectedLabel}"`, 'success');
            } catch (err) {
                showToast(err.message, 'danger');
            }
        });

        // Extractor plugin events
        backdrop.querySelector('#extractor-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const cfg = {
                extract_path: backdrop.querySelector('#ext-path').value.trim(),
                use_name_folder: backdrop.querySelector('#ext-use-name').checked,
            };
            try {
                await api.extractorSetConfig(cfg);
                extractorCfg = cfg;
                showToast('Extractor settings saved', 'success');
            } catch (err) {
                showToast(err.message, 'danger');
            }
        });

        // AutoAdd plugin events
        backdrop.querySelectorAll('[data-wd-toggle]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.wdToggle;
                const isEnabled = btn.dataset.wdEnabled === '1';
                try {
                    if (isEnabled) await api.autoaddDisableWatchdir(id);
                    else await api.autoaddEnableWatchdir(id);
                    await loadSectionData('autoadd');
                    showToast(isEnabled ? 'Watch folder disabled' : 'Watch folder enabled', 'info');
                    render();
                } catch (err) {
                    showToast(err.message, 'danger');
                }
            });
        });

        backdrop.querySelectorAll('[data-wd-remove]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                try {
                    await api.autoaddRemove(btn.dataset.wdRemove);
                    await loadSectionData('autoadd');
                    showToast('Watch folder removed', 'info');
                    render();
                } catch (err) {
                    showToast(err.message, 'danger');
                }
            });
        });

        backdrop.querySelector('#autoadd-new-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const path = backdrop.querySelector('#aa-path').value.trim();
            const dlLoc = backdrop.querySelector('#aa-dl-loc').value.trim();
            const moveLoc = backdrop.querySelector('#aa-move-loc').value.trim();
            const label = backdrop.querySelector('#aa-label').value;
            const opts = {
                path,
                enabled: backdrop.querySelector('#aa-enabled').checked,
                add_paused: backdrop.querySelector('#aa-paused').checked,
                add_paused_toggle: backdrop.querySelector('#aa-paused').checked,
            };
            if (dlLoc) {
                opts.download_location = dlLoc;
                opts.download_location_toggle = true;
            }
            if (moveLoc) {
                opts.move_completed = true;
                opts.move_completed_toggle = true;
                opts.move_completed_path = moveLoc;
            }
            if (label) {
                opts.label = label;
                opts.label_toggle = true;
            }
            try {
                await api.autoaddAdd(opts);
                await loadSectionData('autoadd');
                showToast('Watch folder added', 'success');
                render();
            } catch (err) {
                showToast(err.message, 'danger');
            }
        });

        // Scheduler grid painting + save
        backdrop.querySelectorAll('[data-sched-brush]').forEach((btn) => {
            btn.addEventListener('click', () => {
                schedBrush = Number(btn.dataset.schedBrush);
                backdrop.querySelectorAll('[data-sched-brush]').forEach((b) =>
                    b.classList.toggle('active', Number(b.dataset.schedBrush) === schedBrush)
                );
            });
        });

        const paintCell = (cell) => {
            if (!cell || !cell.dataset.h) return;
            const h = Number(cell.dataset.h);
            const d = Number(cell.dataset.d);
            schedulerCfg.button_state[h][d] = schedBrush;
            cell.className = `sched-cell sched-lvl-${schedBrush}`;
            cell.title = `${DAYS[d]} ${String(h).padStart(2, '0')}:00 — ${SCHED_NAMES[schedBrush]}`;
        };

        const schedGrid = backdrop.querySelector('#sched-grid');
        if (schedGrid) {
            schedGrid.addEventListener('mousedown', (e) => {
                const cell = e.target.closest('.sched-cell');
                if (!cell) return;
                e.preventDefault();
                schedPainting = true;
                paintCell(cell);
            });
            schedGrid.addEventListener('mouseover', (e) => {
                if (!schedPainting) return;
                const cell = e.target.closest('.sched-cell');
                if (cell) paintCell(cell);
            });
        }

        backdrop.querySelector('#scheduler-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const cfg = {
                low_down: parseFloat(backdrop.querySelector('#sch-down').value),
                low_up: parseFloat(backdrop.querySelector('#sch-up').value),
                low_active: parseInt(backdrop.querySelector('#sch-active').value, 10),
                low_active_down: parseInt(backdrop.querySelector('#sch-active-down').value, 10),
                low_active_up: parseInt(backdrop.querySelector('#sch-active-up').value, 10),
                button_state: schedulerCfg.button_state,
            };
            try {
                await api.schedulerSetConfig(cfg);
                await onConfigChanged();
                showToast('Scheduler saved', 'success');
            } catch (err) {
                showToast(err.message, 'danger');
            }
        });
    }

    window.addEventListener('mouseup', () => {
        schedPainting = false;
    });

    backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) close();
    });

    async function open(section = 'downloads') {
        activeSection = section;
        backdrop.classList.remove('hidden');
        backdrop.innerHTML = `<div class="modal-card"><div class="modal-body">Loading settings…</div></div>`;
        try {
            await loadCore();
            await loadSectionData(activeSection);
            render();
        } catch (err) {
            showToast(`Could not load settings: ${err.message}`, 'danger');
            close();
        }
    }

    function close() {
        backdrop.classList.add('hidden');
    }

    function isOpen() {
        return !backdrop.classList.contains('hidden');
    }

    return { open, close, isOpen };
}
