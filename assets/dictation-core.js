/* Canonical dictation runtime. Generated distributions must never be edited by hand. */
(function (global) {
    'use strict';
    const VERSION = '2.0.0';
    const TTL = 86400000;
    const instances = new Set();
    const epochs = new Map();
    const memory = new Map();
    const revokedOwners = new Set();
    const ownerEpochs = new Map();
    let database;
    let active;
    let channel;
    let currentOwner;
    const text = {
        en: { mic: 'Dictate', finish: 'Finish recording', cancel: 'Cancel dictation', starting: 'Waiting for microphone access…', recording: 'Recording', preparing: 'Preparing audio…', transcribing: 'Transcribing…', waiting: 'You are offline. Your recording is saved. We will retry when connected.', retry: 'Connection interrupted. Retrying your saved recording…', saved: 'Unfinished dictation is available on this device.', interrupted: 'Recording was interrupted. Listen before using it.', resume: 'Resume', discard: 'Discard', download: 'Download recording', permission: 'Microphone access did not finish. Check browser permissions, then try again. You can still type.', unavailable: 'Microphone unavailable. Check permission and your microphone. You can still type.', storage: 'Could not save on this device. Keep this page open to keep your recording.', failed: 'Transcription could not finish. Your recording is still here. Try again or download it.', exhausted: 'Three transcription attempts have been used. Your recording is still available to play or download.', empty: 'No audio was captured. You can try again or type.', limit: 'This text is longer than the message limit. Edit it before sending.', restored: 'Your unsent text is restored. Check it before sending.', other: 'Another tab is recording. Finish or cancel there first.' },
        es: { mic: 'Dictar', finish: 'Terminar grabación', cancel: 'Cancelar dictado', starting: 'Esperando permiso del micrófono…', recording: 'Grabando', preparing: 'Preparando audio…', transcribing: 'Transcribiendo…', waiting: 'Sin conexión. La grabación está guardada. Lo intentaremos al volver a conectar.', retry: 'Conexión interrumpida. Reintentando la grabación guardada…', saved: 'Hay un dictado sin terminar en este dispositivo.', interrupted: 'La grabación se interrumpió. Escúchala antes de usarla.', resume: 'Continuar', discard: 'Descartar', download: 'Descargar grabación', permission: 'No se completó el acceso al micrófono. Revisa los permisos. Puedes escribir.', unavailable: 'Micrófono no disponible. Revisa el permiso y el micrófono. Puedes escribir.', storage: 'No se pudo guardar en este dispositivo. Mantén abierta esta página.', failed: 'No se pudo transcribir. La grabación sigue aquí. Reintenta o descárgala.', exhausted: 'Se usaron tres intentos. Puedes escuchar o descargar la grabación.', empty: 'No se grabó audio. Puedes volver a intentarlo o escribir.', limit: 'El texto supera el límite. Edítalo antes de enviarlo.', restored: 'Se restauró tu texto. Revísalo antes de enviarlo.', other: 'Otra pestaña está grabando. Termina o cancela allí primero.' }
    };
    const icons = {
        mic: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 14a4 4 0 0 0 4-4V6a4 4 0 1 0-8 0v4a4 4 0 0 0 4 4ZM5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/></svg>',
        check: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 12 4 4L20 5"/></svg>',
        close: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg>'
    };
    function random(bytes) { const array = new Uint8Array(bytes); global.crypto.getRandomValues(array); return Array.from(array, value => value.toString(16).padStart(2, '0')).join(''); }
    function uuid() { return global.crypto.randomUUID(); }
    async function scopeKey(scope) {
        if (!scope || !global.crypto?.subtle) throw new Error('A private dictation scope is required.');
        const bytes = await global.crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope));
        return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
    }
    function db() {
        if (!global.indexedDB) return Promise.reject(new Error('Storage unavailable'));
        if (!database) database = new Promise((resolve, reject) => {
            const open = global.indexedDB.open('bombyx-dictation-v2', 1);
            open.onupgradeneeded = () => open.result.createObjectStore('recordings');
            open.onsuccess = () => { open.result.onversionchange = () => { open.result.close(); database = null; }; resolve(open.result); };
            open.onerror = () => { database = null; reject(open.error); };
            open.onblocked = () => { database = null; reject(new Error('Storage unavailable')); };
        });
        return database;
    }
    async function operation(mode, callback) {
        const connection = await db();
        return new Promise((resolve, reject) => {
            const transaction = connection.transaction('recordings', mode);
            const request = callback(transaction.objectStore('recordings'));
            transaction.oncomplete = () => resolve(request?.result);
            transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error('Storage unavailable'));
        });
    }
    function createStore(key) {
        let writes = Promise.resolve();
        return {
            get pending() { return writes; },
            async read() {
                let record;
                try { record = await operation('readonly', store => store.get(key)) || memory.get(key); } catch (_) { record = memory.get(key); }
                if (record && Date.now() >= record.createdAt + TTL) { await this.clear(); return null; }
                return record || null;
            },
            write(record) {
                const epoch = epochs.get(key) || 0;
                const copy = { ...record };
                memory.set(key, copy);
                writes = writes.catch(() => {}).then(async () => {
                    if ((epochs.get(key) || 0) !== epoch) return;
                    await operation('readwrite', store => store.put(copy, key));
                    // A reset can arrive while the IndexedDB transaction is in flight.
                    if ((epochs.get(key) || 0) !== epoch) await operation('readwrite', store => store.delete(key));
                });
                return writes;
            },
            async clear() {
                epochs.set(key, (epochs.get(key) || 0) + 1);
                memory.delete(key);
                await writes.catch(() => {});
                await operation('readwrite', store => store.delete(key)).catch(() => {});
            }
        };
    }
    function retryAfter(value, now = Date.now()) {
        if (value == null || value === '') return 0;
        const seconds = Number(value);
        if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
        const date = Date.parse(value);
        return Number.isFinite(date) ? Math.max(0, date - now) : 0;
    }
    async function parse(response) {
        if (response && typeof response.json === 'function') {
            let data;
            try { data = await response.json(); } catch (_) { data = {}; }
            const value = data.data && typeof data.data === 'object' ? { ...data.data, ...data } : data;
            value.retry_after = value.retry_after ?? response.headers?.get('Retry-After');
            if (!response.ok) { const error = new Error(value.message || 'Transcription unavailable.'); Object.assign(error, value, { status: response.status }); throw error; }
            return value;
        }
        return response?.data && typeof response.data === 'object' ? { ...response.data, ...response } : response;
    }
    function createController(options, environment = {}) {
        const platform = { now: () => Date.now(), timeout: (fn, ms) => global.setTimeout(fn, ms), clear: id => global.clearTimeout(id), ...environment };
        const store = options.store;
        const labels = { ...(text[options.locale] || text.en), ...options.labels };
        let state = 'idle', record = null, generation = 0, recorder, stream, chunks = [], startingTimer, limitTimer, tickTimer, stopTimer, retryTimer, abort, stopSettled = false, requestBusy = false, disposed = false;
        let heldByOther = false, stopReason = '', objectUrl, writeWarning = false;
        let cancelWait, captureDone = Promise.resolve(), resolveCapture, releaseLock, remoteTimer, priorRecord, draftHydrated = true;
        const listeners = [];
        const maxSeconds = Math.max(1, Math.min(Number(options.maxSeconds) || 60, 120));
        function view(message = '') {
            options.render?.({ state, record, message, labels, seconds: record ? (state === 'recording' ? Math.max(0, Math.floor((platform.now() - record.createdAt) / 1000)) : Math.floor(record.seconds || 0)) : 0, storageWarning: writeWarning });
            options.onState?.(state);
        }
        function change(next, message = '') { state = next; view(message); }
        async function save() {
            if (!record || !store) return;
            if (options.owner && (revokedOwners.has(String(options.owner)) || (currentOwner && String(options.owner) !== currentOwner))) return;
            const current = record;
            try { await store.write({ ...record, _scope: options.scope, _owner: options.owner ? String(options.owner) : null, _draftStoragePrefix: options.draftStoragePrefix || null }); } catch (_) { if (record === current && !disposed) { writeWarning = true; view(labels.storage); } }
        }
        function release() {
            platform.clear(startingTimer); platform.clear(limitTimer); platform.clear(tickTimer); platform.clear(stopTimer);
            stream?.getTracks().forEach(track => { track.onended = null; track.stop(); }); stream = null;
            if (active === api) { active = null; channel?.postMessage({ type: 'release', key: options.storageKey }); }
            releaseLock?.(); releaseLock = null;
            options.onCaptureEnd?.();
        }
        function cancelRequest() { abort?.abort(); abort = null; platform.clear(retryTimer); cancelWait?.(); cancelWait = null; requestBusy = false; }
        async function clear() {
            const token = ++generation; cancelRequest();
            if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch (_) {} }
            release(); record = null; priorRecord = null; chunks = []; recorder = null;
            resolveCapture?.(); resolveCapture = null;
            if (!disposed) change('idle');
            await store?.clear();
            if (token === generation) options.onDiscard?.();
        }
        async function finishCapture(token, interrupted) {
            if (token !== generation || stopSettled) return;
            stopSettled = true;
            const type = recorder?.mimeType || chunks[0]?.type || 'audio/webm';
            if (record) {
                record.blob = new Blob(chunks, { type });
                record.seconds = Math.max(.1, (platform.now() - record.createdAt) / 1000);
                record.interrupted = !!interrupted;
            }
            release();
            await save();
            resolveCapture?.(); resolveCapture = null;
            if (token !== generation || disposed) return;
            if (!record?.blob?.size) { change('error', labels.empty); return; }
            if (interrupted || stopReason === 'suspend') change('review', labels.interrupted);
            else await transcribe();
        }
        async function start() {
            if (disposed || api.busy || options.field?.disabled || options.canStart?.() === false) return;
            if (options.owner && (revokedOwners.has(String(options.owner)) || (currentOwner && String(options.owner) !== currentOwner))) return;
            if (record && !record.inserted) { change('review', labels.saved); return; }
            if (heldByOther || (active && active !== api)) { change('error', labels.other); return; }
            if (!global.navigator?.mediaDevices?.getUserMedia || !global.MediaRecorder) { change('error', labels.unavailable); return; }
            const token = ++generation;
            priorRecord = record?.inserted ? { ...record } : null;
            draftHydrated = true;
            active = api;
            cancelRequest(); chunks = []; stopSettled = false; stopReason = '';
            record = { recordingId: uuid(), recoveryKey: random(32), createdAt: platform.now(), seconds: 0, interrupted: true, inserted: false, baseDraft: String(options.field?.value || ''), draftText: String(options.field?.value || '') };
            change('starting', labels.starting);
            startingTimer = platform.timeout(() => {
                if (token !== generation || state !== 'starting') return;
                failStart(labels.permission);
            }, 15000);
            await save();
            if (token !== generation || disposed) return;
            if (global.navigator.locks?.request) {
                const acquired = await new Promise(resolve => {
                    global.navigator.locks.request('bombyx-dictation-recording', { ifAvailable: true }, async lock => {
                        if (!lock) { resolve(false); return; }
                        await new Promise(done => { releaseLock = done; resolve(true); });
                    }).catch(() => resolve(false));
                });
                if (token !== generation || disposed) { releaseLock?.(); releaseLock = null; return; }
                if (!acquired) { release(); change('error', labels.other); return; }
            }
            channel?.postMessage({ type: 'claim', key: options.storageKey });
            try {
                const next = await global.navigator.mediaDevices.getUserMedia({ audio: true });
                if (token !== generation || disposed) { next.getTracks().forEach(track => track.stop()); return; }
                platform.clear(startingTimer); stream = next;
                const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find(type => global.MediaRecorder.isTypeSupported?.(type));
                recorder = mime ? new global.MediaRecorder(next, { mimeType: mime }) : new global.MediaRecorder(next);
                captureDone = new Promise(resolve => { resolveCapture = resolve; });
                record.createdAt = platform.now();
                recorder.addEventListener('dataavailable', event => {
                    if (token !== generation || !event.data?.size || stopSettled) return;
                    chunks.push(event.data);
                    record.blob = new Blob(chunks, { type: recorder.mimeType || mime || event.data.type });
                    record.seconds = Math.max(.1, (platform.now() - record.createdAt) / 1000);
                    save();
                });
                recorder.addEventListener('stop', () => finishCapture(token, stopReason !== 'finish'), { once: true });
                recorder.addEventListener('error', () => stop(true));
                next.getTracks().forEach(track => { track.onended = () => stop(true); });
                recorder.start(1000); options.onCaptureStart?.(); change('recording', labels.recording);
                function tick() { if (token !== generation || state !== 'recording') return; view(labels.recording); channel?.postMessage({ type: 'claim', key: options.storageKey }); tickTimer = platform.timeout(tick, 250); }
                tick(); limitTimer = platform.timeout(() => stop(false), maxSeconds * 1000);
            } catch (_) {
                if (token !== generation || disposed) return;
                await failStart(labels.unavailable);
            }
        }
        function stop(interrupted = false) {
            if (state !== 'recording') return captureDone;
            stopReason = interrupted ? 'suspend' : 'finish';
            const token = generation;
            change('preparing', labels.preparing);
            try { recorder.requestData?.(); } catch (_) {}
            stopTimer = platform.timeout(() => finishCapture(token, true), 2200);
            try { recorder.stop(); } catch (_) { finishCapture(token, true); }
            return captureDone;
        }
        function wait(ms, token) {
            return new Promise(resolve => {
                cancelWait = resolve;
                retryTimer = platform.timeout(() => { cancelWait = null; resolve(); }, Math.max(0, ms));
            }).then(() => token === generation && !disposed);
        }
        async function applyResult(value, token) {
            if (token !== generation || !record || disposed) return;
            const clean = String(value.text || '').trim();
            if (!clean) throw Object.assign(new Error(labels.failed), { retryable: true });
            record.text = clean; record.interrupted = false;
            await save();
            if (token !== generation || disposed) return;
            options.onAudio?.(record);
            if (token !== generation || disposed) return;
            hydrateDraft();
            let inserted = false;
            if (options.onText) inserted = await options.onText(clean, record) !== false;
            else if (options.field?.isConnected !== false) {
                const field = options.field;
                const current = String(field.value || '');
                field.value = options.mode === 'replace' ? clean : [current.trim(), clean].filter(Boolean).join(options.separator ?? (field.tagName === 'TEXTAREA' ? '\n' : ' '));
                field.dispatchEvent(new Event('input', { bubbles: true })); field.dispatchEvent(new Event('change', { bubbles: true })); inserted = true;
            }
            if (token !== generation || disposed) return;
            record.inserted = inserted; record.draftText = String(options.field?.value ?? clean);
            if (inserted && !options.retainAudio) delete record.blob;
            await save();
            if (token !== generation || disposed) return;
            const tooLong = options.field?.maxLength > 0 && record.draftText.length > options.field.maxLength;
            change(inserted ? 'idle' : 'review', tooLong ? labels.limit : '');
            if (inserted) options.field?.focus?.({ preventScroll: true });
        }
        async function transcribe() {
            if (disposed || requestBusy || !record) return;
            if (platform.now() >= record.createdAt + TTL) { await clear(); return; }
            hydrateDraft();
            if (record.needsOriginalContext) { change('error', options.locale === 'es' ? 'El acceso cambió. Puedes descargar la grabación.' : 'Access changed. Your recording is available to play or download.'); return; }
            if (record.text) {
                if (record.inserted) {
                    if (options.field && !options.field.value) { options.field.value = record.draftText ?? record.text; options.field.dispatchEvent(new Event('input', { bubbles: true })); options.onAudio?.(record); change('idle', labels.restored); }
                    else change('idle');
                    return;
                }
                return applyResult({ text: record.text }, generation);
            }
            if (!record.blob?.size) { change('error', labels.empty); return; }
            if (platform.now() >= record.createdAt + TTL) { await clear(); return; }
            if (record.exhausted) { change('error', labels.exhausted); return; }
            const token = generation; requestBusy = true;
            let action = record.sent ? 'status' : 'transcribe';
            try {
                for (let attempt = 1; attempt <= 5; attempt++) {
                    if (token !== generation || disposed) return;
                    if (global.navigator?.onLine === false) { change('waiting', labels.waiting); return; }
                    change(attempt === 1 ? 'transcribing' : 'retry', attempt === 1 ? labels.transcribing : labels.retry);
                    abort = new global.AbortController(); const currentAbort = abort;
                    const timeout = platform.timeout(() => currentAbort.abort(), 75000);
                    try {
                        record.sent = true; await save();
                        if (token !== generation || disposed) return;
                        const value = await parse(await options.request({ action, blob: record.blob, seconds: Math.min(maxSeconds, Math.max(1, record.seconds)), recordingId: record.recordingId, recoveryKey: record.recoveryKey, signal: currentAbort.signal, attempt }));
                        if (token !== generation || disposed) return;
                        if (value?.text?.trim()) { await applyResult(value, token); return; }
                        if (value?.state === 'missing' || value?.state === 'ready' || value?.state === 'retryable') action = 'transcribe';
                        else if (value?.state === 'processing') action = 'status';
                        else throw Object.assign(new Error(value?.message || labels.failed), value || {}, { retryable: value?.retryable !== false });
                        if (attempt < 5 && !await wait(Math.max(retryAfter(value.retry_after), [1000, 3000, 8000, 15000][attempt - 1]), token)) return;
                    } catch (error) {
                        if (token !== generation || disposed) return;
                        if (error.attempts_exhausted) { record.exhausted = true; await save(); change('error', labels.exhausted); return; }
                        const permanent = error.retryable === false || (error.retryable !== true && [400, 401, 403, 404, 410, 413, 419, 422].includes(Number(error.status)));
                        if (permanent || attempt === 5) { change('error', error.message || labels.failed); return; }
                        // Resolve ambiguous uploads before paying for another provider call.
                        action = action === 'transcribe' ? 'status' : 'transcribe';
                        if (!await wait(Math.max(retryAfter(error.retry_after ?? error.retryAfter), [1000, 3000, 8000, 15000][attempt - 1]), token)) return;
                    } finally { platform.clear(timeout); if (abort === currentAbort) abort = null; }
                }
                change('error', labels.failed);
            } finally { if (token === generation) requestBusy = false; }
        }
        async function suspend() {
            if (state === 'recording') return stop(true);
            if (state === 'preparing') { stopReason = 'suspend'; return captureDone; }
            generation++; cancelRequest(); release();
            if (record) { await save(); if (!disposed) change('review', labels.saved); }
            else if (!disposed) change('idle');
        }
        async function cancel() {
            const previous = priorRecord;
            const draft = String(options.field?.value ?? previous?.draftText ?? '');
            const clearing = clear();
            const token = generation;
            await clearing;
            if (previous && token === generation && !disposed) {
                record = { ...previous, draftText: draft };
                await save();
                if (token === generation && !disposed) { options.onAudio?.(record); change('idle'); }
            }
        }
        async function failStart(message) {
            const clearing = cancel();
            const token = generation;
            await clearing;
            if (token === generation && !disposed) change('error', message);
        }
        async function restore() {
            const token = generation;
            const saved = await store?.read();
            if (token !== generation || disposed || !saved || (options.owner && (revokedOwners.has(String(options.owner)) || (currentOwner && String(options.owner) !== currentOwner)))) return;
            record = saved;
            draftHydrated = false;
            hydrateDraft();
            change('review', record.interrupted ? labels.interrupted : labels.saved);
        }
        function hydrateDraft() {
            const field = options.field;
            if (draftHydrated || !record || record.inserted || !field || field.isConnected === false || options.canRestore?.() === false) return;
            draftHydrated = true;
            const saved = String(record.draftText ?? record.baseDraft ?? '');
            const present = String(field.value || '');
            const separator = options.separator ?? (field.tagName === 'TEXTAREA' ? '\n' : ' ');
            if (saved && present !== saved && !present.startsWith(saved + separator)) {
                field.value = [saved, present].filter(Boolean).join(separator);
                field.dispatchEvent(new Event('input', { bubbles: true }));
                field.dispatchEvent(new Event('change', { bubbles: true }));
            }
            const accepted = String(field.value || '');
            if (record.draftText !== accepted) { record.draftText = accepted; save(); }
        }
        const api = {
            get state() { return state; }, get record() { return record; }, get busy() { return ['starting', 'recording', 'preparing', 'transcribing', 'retry', 'waiting'].includes(state); }, get pendingWrites() { return store?.pending || Promise.resolve(); },
            start, finish: () => stop(false), cancel, clear, acknowledge: clear, suspend, restore, resume: transcribe,
            updateDraft(value) { if (record) { record.draftText = String(value); save(); } },
            async importRecording(value) { if (record || !value || platform.now() >= value.createdAt + TTL) return; record = { ...value, recordingId: value.recordingId || uuid(), recoveryKey: value.recoveryKey || random(32), inserted: !!value.inserted }; draftHydrated = false; hydrateDraft(); await save(); if (!disposed) change('review', labels.saved); },
            async dispose() { await suspend(); disposed = true; generation++; cancelRequest(); release(); listeners.forEach(remove => remove()); options.unmount?.(); instances.delete(api); },
            invalidate() { generation++; cancelRequest(); if (recorder?.state !== 'inactive') { try { recorder?.stop(); } catch (_) {} } release(); resolveCapture?.(); resolveCapture = null; record = null; if (!disposed) change('idle'); },
            privacyClear() { api.invalidate(); options.onPrivacyClear?.(); },
            otherRecording(claimed) { heldByOther = claimed; platform.clear(remoteTimer); if (claimed) remoteTimer = platform.timeout(() => { heldByOther = false; }, 2000); },
            scope: options.scope,
            owner: options.owner ? String(options.owner) : null,
            storageKey: options.storageKey
        };
        function listen(target, event, callback) { if (!target?.addEventListener) return; target.addEventListener(event, callback); listeners.push(() => target.removeEventListener(event, callback)); }
        listen(global, 'online', () => { if (state === 'waiting') { requestBusy = false; transcribe(); } });
        listen(global, 'offline', () => { if (requestBusy) { generation++; cancelRequest(); change('waiting', labels.waiting); } });
        listen(global, 'pagehide', () => suspend());
        listen(global.document, 'freeze', () => suspend());
        listen(global.document, 'visibilitychange', () => { if (global.document.hidden && state === 'recording') suspend(); });
        listen(options.field, 'input', () => api.updateDraft(options.field.value));
        instances.add(api);
        view();
        return api;
    }
    function renderer(options) {
        const doc = options.field?.ownerDocument || global.document;
        const root = doc.createElement('span'); root.className = 'bx-dictation dictation-control';
        root.innerHTML = '<button type="button" class="bx-dictation__mic">' + icons.mic + '</button><span class="bx-dictation__recorder" hidden><span class="bx-dictation__bars" aria-hidden="true">' + Array.from({ length: 40 }, (_, i) => '<i style="--bar:' + (12 + (i * 17 % 34)) + 'px;--delay:' + (i % 7) / 10 + 's"></i>').join('') + '</span><span class="bx-dictation__timer">0:00</span><button type="button" class="bx-dictation__cancel">' + icons.close + '</button><button type="button" class="bx-dictation__finish">' + icons.check + '</button><span class="bx-dictation__spinner" hidden></span></span><span class="bx-dictation__status" role="status" aria-live="polite"></span><span class="bx-dictation__recovery" hidden><audio controls></audio><button type="button" data-resume></button><button type="button" data-discard></button><a download="dictation.webm"></a><textarea readonly aria-label="Recovered transcript" hidden></textarea></span>';
        if (options.container) options.container.appendChild(root); else options.field.insertAdjacentElement('afterend', root);
        const find = selector => root.querySelector(selector);
        const status = find('.bx-dictation__status');
        if (options.statusContainer) options.statusContainer.appendChild(status);
        let api, url, blob;
        return {
            root,
            bind(controller) { api = controller; find('.bx-dictation__mic').onclick = () => api.start(); find('.bx-dictation__cancel').onclick = () => api.cancel(); find('.bx-dictation__finish').onclick = () => api.finish(); find('[data-resume]').onclick = () => api.resume(); find('[data-discard]').onclick = () => api.clear(); },
            render(value) {
                const { state, record, message, labels } = value;
                root.dataset.dictationState = state;
                const capturing = ['starting', 'recording', 'preparing', 'transcribing', 'retry', 'waiting'].includes(state);
                const review = !!record && (state === 'review' || (state === 'error' && !record.inserted));
                find('.bx-dictation__mic').hidden = capturing || review;
                find('.bx-dictation__recorder').hidden = !capturing;
                find('.bx-dictation__finish').hidden = state !== 'recording';
                find('.bx-dictation__spinner').hidden = state === 'recording';
                find('.bx-dictation__bars').hidden = state !== 'recording';
                find('.bx-dictation__timer').textContent = Math.floor(value.seconds / 60) + ':' + String(value.seconds % 60).padStart(2, '0');
                for (const [selector, label] of [['.bx-dictation__mic', labels.mic], ['.bx-dictation__cancel', labels.cancel], ['.bx-dictation__finish', labels.finish]]) { find(selector).setAttribute('aria-label', label); find(selector).title = label; }
                status.textContent = value.storageWarning ? [message, labels.storage].filter(Boolean).join(' ') : message;
                if (options.statusContainer) options.statusContainer.hidden = !status.textContent;
                find('.bx-dictation__recovery').hidden = !review;
                find('[data-resume]').textContent = labels.resume; find('[data-resume]').hidden = !!record?.exhausted || !!record?.needsOriginalContext;
                find('[data-discard]').textContent = labels.discard;
                if (record?.blob !== blob) { if (url) global.URL.revokeObjectURL(url); blob = record?.blob; url = blob ? global.URL.createObjectURL(blob) : null; }
                const audio = find('audio'); audio.hidden = !url; if (url && audio.getAttribute('src') !== url) audio.src = url;
                const link = find('a'); link.hidden = !url; link.textContent = labels.download; if (url) { link.href = url; link.download = 'dictation.' + (blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'); }
                const recovered = find('textarea'); recovered.hidden = !record?.text; recovered.value = record?.draftText ?? record?.text ?? '';
                root.classList.toggle('bx-dictation--active', capturing || review);
            },
            unmount() { if (url) global.URL.revokeObjectURL(url); status.remove(); root.remove(); }
        };
    }
    function mount(options) {
        const ui = renderer(options);
        let store;
        const ready = scopeKey(options.scope).then(key => {
            store = options.persist === false ? {
                read: async () => memory.get(key) || null,
                write: async record => { memory.set(key, { ...record }); throw new Error('Storage unavailable'); },
                clear: async () => { memory.delete(key); }, pending: Promise.resolve()
            } : createStore(key);
            return store;
        });
        const owner = options.owner ? String(options.owner) : null;
        const lazyStore = { read: () => ready.then(value => value.read()), write(record) {
            const epoch = ownerEpochs.get(owner) || 0;
            return ready.then(value => {
                if (owner && (epoch !== (ownerEpochs.get(owner) || 0) || revokedOwners.has(owner) || (currentOwner && owner !== currentOwner))) return;
                return value.write(record);
            });
        }, clear: () => ready.then(value => value.clear()), get pending() { return ready.then(value => value.pending); } };
        const api = createController({ ...options, store: lazyStore, render: value => ui.render(value), unmount: () => ui.unmount() });
        ui.bind(api); api.element = ui.root; api.ready = ready.then(() => api.restore());
        api.ready.catch(() => { /* Recording still works in memory if persistent storage is unavailable. */ });
        return api;
    }
    async function clearScope(scope, broadcast = true) {
        instances.forEach(instance => { if (instance.scope === scope) instance.invalidate(); });
        const key = await scopeKey(scope);
        await createStore(key).clear();
        if (broadcast) channel?.postMessage({ type: 'clear', key });
    }
    async function transferScope(previous, next) {
        const oldKey = await scopeKey(previous), newKey = await scopeKey(next);
        const source = createStore(oldKey), target = createStore(newKey);
        const record = await source.read();
        if (record && !await target.read()) {
            // Never reset a paid recording's receipt when the calling identity changes.
            // Completed draft text can move; unfinished submitted audio keeps its original proof.
            if (record.sent && !record.text) record.needsOriginalContext = true;
            record.recordingId ||= uuid(); record.recoveryKey ||= random(32);
            record._scope = next;
            await target.write(record).catch(() => {});
        }
        await clearScope(previous);
    }
    async function entries() {
        const result = new Map(memory);
        try {
            const [keys, values] = await Promise.all([operation('readonly', store => store.getAllKeys()), operation('readonly', store => store.getAll())]);
            keys.forEach((key, index) => result.set(key, values[index]));
        } catch (_) {}
        return result;
    }
    async function clearPrefix(prefix, broadcast = true) {
        instances.forEach(instance => { if (instance.scope.startsWith(prefix)) instance.invalidate(); });
        if (broadcast) channel?.postMessage({ type: 'clear-prefix', prefix });
        const records = await entries();
        for (const [key, record] of records) {
            if (record?._scope?.startsWith(prefix)) { await createStore(key).clear(); channel?.postMessage({ type: 'clear', key }); }
        }
    }
    async function transferPrefix(previous, next) {
        const records = await entries();
        for (const record of records.values()) if (record?._scope?.startsWith(previous)) await transferScope(record._scope, next + record._scope.slice(previous.length));
    }
    async function acknowledgeIds(ids) {
        const accepted = new Set((ids || []).filter(id => typeof id === 'string'));
        instances.forEach(instance => { if (accepted.has(instance.record?.recordingId)) instance.invalidate(); });
        const records = await entries();
        for (const [key, record] of records) if (accepted.has(record?.recordingId)) { await createStore(key).clear(); channel?.postMessage({ type: 'clear', key }); }
    }
    async function clearOwner(owner, broadcast = true) {
        if (!owner) return;
        owner = String(owner);
        revokedOwners.add(owner);
        ownerEpochs.set(owner, (ownerEpochs.get(owner) || 0) + 1);
        instances.forEach(instance => { if (instance.owner === owner) instance.privacyClear(); });
        if (broadcast) channel?.postMessage({ type: 'clear-owner', owner });
        const records = await entries();
        for (const [key, record] of records) if (record?._owner === owner) { clearDraftStorage(record._draftStoragePrefix); await createStore(key).clear(); channel?.postMessage({ type: 'clear', key }); }
    }
    async function activateOwner(owner, broadcast = true) {
        if (!owner) return;
        currentOwner = String(owner);
        revokedOwners.delete(currentOwner);
        instances.forEach(instance => { if (instance.owner && instance.owner !== currentOwner) instance.privacyClear(); });
        if (broadcast) channel?.postMessage({ type: 'activate-owner', owner: currentOwner });
        const records = await entries();
        for (const [key, record] of records) if (record?._owner && record._owner !== currentOwner) { clearDraftStorage(record._draftStoragePrefix); await createStore(key).clear(); channel?.postMessage({ type: 'clear', key }); }
    }
    function clearDraftStorage(prefix) {
        if (typeof prefix !== 'string' || !prefix.startsWith('bombyx.') || !prefix.endsWith('.draft.')) return;
        try { Object.keys(global.localStorage).filter(key => key.startsWith(prefix)).forEach(key => global.localStorage.removeItem(key)); } catch (_) {}
    }
    if (global.BroadcastChannel && global.document) {
        channel = new global.BroadcastChannel('bombyx-dictation-v2');
        channel.onmessage = async event => {
            const value = event.data;
            if (value?.type === 'clear') {
                instances.forEach(async instance => { if (await scopeKey(instance.scope) === value.key) instance.invalidate(); });
                await createStore(value.key).clear();
            } else if (value?.type === 'clear-prefix' && typeof value.prefix === 'string') await clearPrefix(value.prefix, false);
            else if (value?.type === 'clear-owner' && typeof value.owner === 'string') await clearOwner(value.owner, false);
            else if (value?.type === 'activate-owner' && typeof value.owner === 'string') await activateOwner(value.owner, false);
            else if (value?.type === 'claim' || value?.type === 'release') instances.forEach(instance => instance.otherRecording(value.type === 'claim'));
        };
    }
    global.BombyxDictationCore = { VERSION, TTL, mount, createController, createStore, scopeKey, clearScope, transferScope, clearPrefix, transferPrefix, clearOwner, activateOwner, acknowledgeIds, retryAfter };
})(typeof window === 'undefined' ? globalThis : window);
