(function (window, document) {
    'use strict';
    var API = window.BombyxAssistantPresence = window.BombyxAssistantPresence || {};
    var instances = {};
    var historyPatched = false;
    function text(value) { return value == null ? '' : String(value); }
    function parse(value, fallback) { try { return JSON.parse(value); } catch (error) { return fallback; } }
    function get(key) { try { return parse(window.sessionStorage.getItem(key), {}); } catch (error) { return {}; } }
    function set(key, value) { try { window.sessionStorage.setItem(key, JSON.stringify(value)); } catch (error) {} }
    function unset(key) { try { window.sessionStorage.removeItem(key); } catch (error) {} }
    function remove(node) { if (node && node.parentNode) { node.parentNode.removeChild(node); } }
    function bounded(value, fallback, min, max) { value = Number(value); return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback; }
    function compactTip(value) { var content = text(value).trim(); if (!content) { return ''; } var match = content.match(/^[\s\S]*?[.!?](?:["')\]]+)?(?=\s+[A-Z0-9]|$)/); var first = text(match ? match[0] : content).trim(); if (first.length <= 180) { return first; } var clipped = first.slice(0, 177).replace(/\s+\S*$/, '').trim(); return (clipped || first.slice(0, 177)) + '…'; }

    function queryAllowsForce(value) { value = text(value).trim().toLowerCase(); return value === '1' || value === 'true' || value === 'show' || value === 'force' || value === 'reset'; }
    function forcedByUrl(options) {
        var candidates = [window.location.href];
        try {
            if (typeof options.pageUrl === 'function') { candidates.push(options.pageUrl()); }
        } catch (error) {}
        return candidates.some(function (candidate) {
            try {
                var url = new URL(candidate, window.location.href);
                return queryAllowsForce(url.searchParams.get('bombyx_presence'));
            } catch (error) {
                return false;
            }
        });
    }

    function init(options) {
        options = options || {};
        if (!options.root || !options.widgetKey || !options.bootstrapUrl || !window.fetch) { return null; }
        var identity = options.widgetKey + ':' + (options.displayMode || 'bubble');
        if (instances[identity]) { return instances[identity]; }
        var storageKey = 'bombyx_presence_session_' + options.widgetKey;
        var forceTriggered = forcedByUrl(options);
        if (forceTriggered) { unset(storageKey); }
        var state = Object.assign({shown: [], shown_count: 0, ignored: 0, sequence_index: 0}, get(storageKey));
        state.shown_count = Math.max(Number(state.shown_count || 0), (state.shown || []).length);
        var timers = [], controller = null, host = null, active = null, stopped = state.terminal === true, paused = state.paused === true;
        var assistantRoot = options.root.closest ? options.root.closest('.bombyx-assistant') : null;
        var launcherPresenceState = null;
        var mobileCard = options.displayMode !== 'inline' && !!(window.matchMedia && window.matchMedia('(max-width: 767px)').matches);
        var minimumFirstDelay = mobileCard ? 10000 : 0;
        var baseDelay = Math.max(minimumFirstDelay, bounded(options.firstDelayMs, 2000, 0, 300000)), scheduled = false;
        if (state.visible_moment) { state.visible_moment = null; }
        function persist() { set(storageKey, state); }
        function clearTimers() { timers.forEach(function (id) { window.clearTimeout(id); }); timers = []; scheduled = false; }
        function clearHideTimer(moment) { if (moment && moment.hideTimer) { window.clearTimeout(moment.hideTimer); moment.hideTimer = null; } }
        function token(action) { return typeof options.tokenFor === 'function' ? options.tokenFor(action) : ''; }
        function pageUrl() { return typeof options.pageUrl === 'function' ? options.pageUrl() : ''; }
        function pageIdentity() { try { var url = new URL(pageUrl(), window.location.href); return url.protocol.toLowerCase() + '//' + url.host.toLowerCase() + (url.pathname || '/').replace(/\/$/, '') || '/'; } catch (error) { return text(pageUrl()).split(/[?#]/)[0]; } }
        function visitorId() { return typeof options.visitorId === 'function' ? options.visitorId() : ''; }
        function setLauncherPresenceActive(value) {
            var launcher = options.launcher;
            if (!launcher || !launcher.style) { return; }
            if (value) {
                if (!launcherPresenceState) {
                    launcherPresenceState = {opacity: launcher.style.opacity, visibility: launcher.style.visibility, pointerEvents: launcher.style.pointerEvents, transform: launcher.style.transform, ariaHidden: launcher.getAttribute('aria-hidden'), tabIndex: launcher.getAttribute('tabindex')};
                }
                launcher.setAttribute('aria-hidden', 'true');
                launcher.tabIndex = -1;
                launcher.style.opacity = '0';
                launcher.style.visibility = 'hidden';
                launcher.style.pointerEvents = 'none';
                launcher.style.transform = 'translateY(8px) scale(.92)';
                return;
            }
            if (!launcherPresenceState) { return; }
            launcher.style.opacity = launcherPresenceState.opacity;
            launcher.style.visibility = launcherPresenceState.visibility;
            launcher.style.pointerEvents = launcherPresenceState.pointerEvents;
            launcher.style.transform = launcherPresenceState.transform;
            if (launcherPresenceState.ariaHidden == null) { launcher.removeAttribute('aria-hidden'); } else { launcher.setAttribute('aria-hidden', launcherPresenceState.ariaHidden); }
            if (launcherPresenceState.tabIndex == null) { launcher.removeAttribute('tabindex'); } else { launcher.setAttribute('tabindex', launcherPresenceState.tabIndex); }
            launcherPresenceState = null;
        }
        function markHostActive(value) { if (assistantRoot) { assistantRoot.classList.toggle('bombyx-assistant--presence-active', !!value); } setLauncherPresenceActive(!!value); }
        var lastPageIdentity = pageIdentity();
        function event(name, moment, extra) {
            if (!options.eventsUrl || !moment || !moment.event_token) { return; }
            var body = Object.assign({widget_key: options.widgetKey, widget_token: token('assistant-presence/events'), frame_auth_token: options.frameAuthToken || '', event: name, event_token: moment.event_token, moment_id: moment.id || null, session_id: state.session_id || '', sequence_index: state.sequence_index || 0, visitor_id: visitorId(), page_url: pageUrl()}, extra || {});
            window.fetch(options.eventsUrl, {method: 'POST', credentials: 'same-origin', headers: {'Accept': 'application/json', 'Content-Type': 'application/json'}, body: JSON.stringify(body), keepalive: true}).catch(function () {});
        }
        function removeCurrent(reason, lifecycle) {
            var moment = active; active = null; clearHideTimer(moment); remove(host); host = null; markHostActive(false);
            state.visible_moment = null; persist();
            if (lifecycle === 'ignored') { state.ignored = Number(state.ignored || 0) + 1; persist(); }
            if (moment && lifecycle) { event(lifecycle, moment, {reason: reason || lifecycle}); }
        }
        function stop(reason) {
            if (stopped) { return; }
            stopped = true; paused = false; state.terminal = true; state.paused = false; state.stop_reason = text(reason || 'visitor_interaction').slice(0, 80); persist();
            clearTimers(); if (controller) { controller.abort(); controller = null; }
            // A selected Moment is already terminally accounted for. Never also dismiss it.
            if (active) { removeCurrent(reason || 'conversation_started', ['typing', 'message_sent', 'attachment_interaction'].indexOf(reason) >= 0 ? null : 'ignored'); }
        }
        function pause() { if (stopped) { return; } var moment = active; active = null; clearHideTimer(moment); remove(host); host = null; markHostActive(false); if (moment) { event('paused', moment, {reason: 'paused'}); } paused = true; state.paused = true; state.visible_moment = null; state.stop_reason = 'paused'; persist(); clearTimers(); if (controller) { controller.abort(); controller = null; state.request_started_at = null; persist(); } }
        function resume() { if (stopped || !paused) { return; } paused = false; state.paused = false; state.stop_reason = ''; persist(); schedule(remainingDelay()); }
        function handoff() { return {session_id: state.session_id || '', shown_event_tokens: (state.shown || []).slice(-8), selected_event_token: state.selected_event_token || ''}; }
        function create(moment) {
            removeCurrent('replaced', 'ignored');
            var card = document.createElement('aside'); card.className = 'bombyx-presence bombyx-presence--' + (options.displayMode === 'inline' ? 'inline' : 'card'); card.setAttribute('aria-live', 'polite'); card.setAttribute('aria-atomic', 'true'); card.setAttribute('aria-label', text(options.assistantTitle || 'Assistant') + ' message');
            function selectMoment() { var selected = active; active = null; remove(host); host = null; markHostActive(false); if (!selected) { return; } state.visible_moment = null; state.selected_event_token = selected.event_token || ''; persist(); event('selected', selected); if (typeof options.onSelect === 'function') { options.onSelect(selected, handoff()); } stop('moment_selected'); }
            function dismissMoment() { state.ignored = 0; persist(); removeCurrent('dismissed', 'dismissed'); schedule(state.last_interval_ms || baseDelay); }
            var close = document.createElement('button'); close.type = 'button'; close.className = 'bombyx-presence__close'; close.setAttribute('aria-label', 'Dismiss tip'); close.title = 'Dismiss tip'; close.textContent = '×'; close.addEventListener('click', function (eventObject) { eventObject.stopPropagation(); dismissMoment(); }); card.appendChild(close);
            var avatar = document.createElement('img'); avatar.className = 'bombyx-presence__avatar'; avatar.alt = ''; avatar.setAttribute('aria-hidden', 'true'); var avatarUrl = text(options.avatarUrl || '').trim(); if (avatarUrl) { avatar.src = avatarUrl; } else { avatar.hidden = true; } card.appendChild(avatar);
            var copy = document.createElement('div'); copy.className = 'bombyx-presence__copy';
            var prefix = 'Did you know that '; var statement = compactTip(text(moment.statement || moment.text).slice(0, 1200)); if (statement.indexOf(prefix) !== 0 || statement.length < 40) { return; } var body = document.createElement('p'); body.className = 'bombyx-presence__body'; var intro = document.createElement('strong'); intro.className = 'bombyx-presence__intro'; intro.textContent = prefix; body.appendChild(intro); body.appendChild(document.createTextNode(statement.slice(prefix.length))); copy.appendChild(body); card.appendChild(copy);
            var actions = document.createElement('div'); actions.className = 'bombyx-presence__actions';
            function button(label, className, handler) { var item = document.createElement('button'); item.type = 'button'; item.className = className; item.textContent = label; item.addEventListener('click', function (eventObject) { eventObject.stopPropagation(); handler(); }); actions.appendChild(item); }
            button('Learn more', 'bombyx-presence__learn', selectMoment);
            card.appendChild(actions);
            card.addEventListener('click', function (eventObject) { if (!eventObject.target.closest('button')) { selectMoment(); } });
            card.addEventListener('mouseenter', function () { clearHideTimer(active); });
            card.addEventListener('focusin', function () { clearHideTimer(active); });
            card.addEventListener('mouseleave', armHide); card.addEventListener('focusout', function () { window.setTimeout(armHide, 0); });
            var parent = options.displayMode === 'inline' ? options.root : (options.launcher && options.launcher.parentNode ? options.launcher.parentNode : options.root); if (options.displayMode === 'inline' && parent.firstChild) { parent.insertBefore(card, parent.firstChild); } else { parent.appendChild(card); } markHostActive(true); host = card; active = moment;
            state.sequence_index = Number(moment.sequence_index || state.sequence_index || 0); state.session_id = text(moment.session_id || state.session_id || ''); state.max_messages = bounded(moment.max_messages, state.max_messages || 0, 0, 100); state.shown = (state.shown || []).concat([moment.event_token]).filter(Boolean).slice(-8); state.shown_count = Number(state.shown_count || 0) + 1; state.last_shown_at = Date.now(); state.visible_moment = {id: moment.id || null, event_token: moment.event_token || ''}; persist(); event('shown', moment); armHide();
        }
        function armHide() { if (!active || !host || host.matches(':hover') || host.contains(document.activeElement)) { return; } if (active.hideTimer) { window.clearTimeout(active.hideTimer); } active.hideTimer = window.setTimeout(function () { removeCurrent('ignored', 'ignored'); schedule(state.last_interval_ms || baseDelay); }, bounded(active.visible_for_seconds, 18, 5, 300) * 1000); }
        function delayFrom(data) { var base = bounded(data && data.next_after_seconds, 45, 1, 3600) * 1000; state.last_interval_ms = base; persist(); var ignores = Number(state.ignored || 0); if (ignores >= 6) { return base * 2; } if (ignores >= 3) { return base * 1.5; } return base; }
        function remainingDelay(fallback) { return state.next_due_at ? Math.max(0, Number(state.next_due_at) - Date.now()) : bounded(fallback, state.last_interval_ms || baseDelay, 0, 3600000); }
        function schedule(delay) { if (stopped || paused || scheduled || document.visibilityState === 'hidden') { return; } delay = Math.max(0, bounded(delay, state.last_interval_ms || baseDelay, 0, 3600000)); state.next_due_at = Date.now() + delay; persist(); scheduled = true; timers.push(window.setTimeout(function () { scheduled = false; state.next_due_at = null; persist(); request(); }, delay)); }
        function request() {
            if (stopped || paused || controller || document.visibilityState === 'hidden') { return; }
            if (active) { schedule(1000); return; }
            controller = new AbortController();
            state.request_started_at = Date.now(); persist();
            var payload = {widget_key: options.widgetKey, widget_token: token('assistant-presence/bootstrap'), frame_auth_token: options.frameAuthToken || '', visitor_id: visitorId(), conversation_token: typeof options.conversationToken === 'function' ? options.conversationToken() : '', page_url: pageUrl(), page_title: text(document.title).slice(0, 255), page_history: typeof options.pageHistory === 'function' ? options.pageHistory() : [], session_id: state.session_id || '', sequence_index: state.sequence_index || 0, shown_event_tokens: (state.shown || []).slice(-8), selected_event_token: state.selected_event_token || '', mobile: !!(window.matchMedia && window.matchMedia('(max-width: 767px)').matches)};
            window.fetch(options.bootstrapUrl, {method: 'POST', credentials: 'same-origin', headers: {'Accept': 'application/json', 'Content-Type': 'application/json'}, body: JSON.stringify(payload), signal: controller.signal}).then(function (response) { return response.ok ? response.json() : null; }).then(function (data) { controller = null; state.request_started_at = null; persist(); if (stopped || paused || !data) { return; } if (data.session_id) { state.session_id = text(data.session_id); } if (data.sequence_index != null && (data.moment || data.reason === 'selection_stale' || data.reason === 'selection_unavailable')) { state.sequence_index = Math.max(Number(state.sequence_index || 0), bounded(data.sequence_index, 0, 0, 100)); } if (data.max_messages != null) { state.max_messages = bounded(data.max_messages, 0, 0, 100); } persist(); var mobile = window.matchMedia && window.matchMedia('(max-width: 767px)').matches; if (data.mobile_mode === 'off' && mobile) { schedule(delayFrom(data)); return; } var moment = data.moment; if (moment && moment.event_token && (!state.max_messages || Number(state.shown_count || 0) < state.max_messages)) { create(Object.assign({}, moment, {visible_for_seconds: moment.visible_for_seconds || data.visible_for_seconds})); } schedule(delayFrom(data)); }).catch(function (error) { controller = null; state.request_started_at = null; persist(); if (error && error.name !== 'AbortError') { schedule(60000); } });
        }
        function pageChanged() { if (stopped) { return; } var currentPageIdentity = pageIdentity(); if (currentPageIdentity === lastPageIdentity) { return; } lastPageIdentity = currentPageIdentity; removeCurrent('page_changed', 'ignored'); state.ignored = 0; persist(); clearTimers(); schedule(state.last_interval_ms || baseDelay); }
        document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') { clearTimers(); clearHideTimer(active); if (controller) { controller.abort(); controller = null; state.request_started_at = null; persist(); } } else if (!stopped && !paused) { if (active) { armHide(); } schedule(remainingDelay()); } });
        window.addEventListener('popstate', pageChanged); window.addEventListener('hashchange', pageChanged);
        if (!historyPatched) { historyPatched = true; ['pushState', 'replaceState'].forEach(function (name) { var original = window.history[name]; window.history[name] = function () { var result = original.apply(this, arguments); window.dispatchEvent(new Event('bombyx:presence-pagechange')); return result; }; }); }
        window.addEventListener('bombyx:presence-pagechange', pageChanged);
        var instance = {stop: stop, pause: pause, resume: resume, configure: function (settings) { var next = Math.max(minimumFirstDelay, bounded(settings && settings.firstDelayMs, baseDelay, 0, 300000)); if (next === baseDelay) { return; } baseDelay = next; if (!stopped && !paused && !controller && Number(state.sequence_index || 0) === 0) { clearTimers(); state.next_due_at = null; persist(); schedule(baseDelay); } }, refresh: function () { pageChanged(); }, handoff: handoff}; instances[identity] = instance;
        window.stopAssistantPresence = function (reason) { Object.keys(instances).forEach(function (id) { instances[id].stop(reason || 'external_interaction'); }); };
        if (!stopped && !paused) { schedule(forceTriggered ? 0 : remainingDelay(baseDelay)); }
        return instance;
    }
    API.init = init;
})(window, document);
