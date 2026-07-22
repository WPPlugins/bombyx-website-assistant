(function () {
    var workingStageTemplates = [
        { delay: 0, status: 'Understanding your request', subline: '' },
        { delay: 1400, status: 'Checking trusted information', subline: '' },
        { delay: 3500, status: 'Reviewing relevant details', subline: '' },
        { delay: 6000, status: 'Preparing a response', subline: '' },
        { delay: 10000, status: 'Still working', subline: 'This is taking a little longer than usual.' },
        { delay: 16000, status: 'Almost ready', subline: 'The answer will appear here.' }
    ];

    function text(value) {
        return value == null ? '' : String(value);
    }

    function prepareSourceLinkAnchor(anchor) {
        anchor.target = '_top';
        anchor.rel = 'noopener noreferrer';
        return anchor;
    }

    var assistantTriggerSelector = '[data-bombyx-open-assistant], [data-bombyx-launcher], .bombyx-open-assistant, a[href="#bombyx-assistant"], a[href="#ask-bombyx"]';
    var BOMBYX_SIDECAR_MIN_WIDTH = 860;
    var BOMBYX_FULLSCREEN_MAX_WIDTH = 767;
    var BOMBYX_SIDECAR_WIDTH = 'clamp(420px, 32vw, 560px)';
    var BOMBYX_FEEDBACK_MIN_DETAIL_LENGTH = 8;
    var feedbackIssueChoices = [
        {key: 'did_not_know', label: "You didn't know the answer."},
        {key: 'not_factually_correct', label: 'Not factually correct.'},
        {key: 'did_not_follow_instructions', label: "You didn't follow instructions."}
    ];
    var assistantUnavailableMessage = 'Oops, this bot is struggling right now. Please wait a few moments and try again.';

    function assistantTriggerFromEvent(event) {
        if (!event || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
            return null;
        }

        var target = event.target;
        if (!target || !target.closest) {
            return null;
        }

        return target.closest(assistantTriggerSelector);
    }

    function triggerAllowsWidget(trigger, widgetKey) {
        if (!trigger) {
            return false;
        }

        var triggerWidgetKey = trigger.getAttribute('data-bombyx-widget-key') || '';
        return !triggerWidgetKey || triggerWidgetKey === widgetKey;
    }

    function triggerWantsFocus(trigger) {
        if (!programmaticInputFocusAllowed()) {
            return false;
        }

        return !trigger || trigger.getAttribute('data-bombyx-focus') !== '0';
    }

    function workingStages(message) {
        void message;

        return workingStageTemplates.map(function (stage) {
            return {
                delay: stage.delay,
                status: stage.status,
                subline: stage.subline
            };
        });
    }

    function renderBubbleAttachmentPreviews(container, attachments) {
        if (!Array.isArray(attachments) || attachments.length === 0) {
            return null;
        }

        var wrap = document.createElement('div');
        wrap.className = 'bombyx-assistant__bubble-attachments';

        attachments.forEach(function (item) {
            var card = document.createElement('div');
            card.className = 'bombyx-assistant__attachment-preview bombyx-assistant__attachment-preview--bubble';
            card.dataset.attachmentId = item.id || '';
            card.dataset.status = item.status || 'sending';
            card.title = text(item.name || 'Image') + (item.sizeLabel ? ' (' + item.sizeLabel + ')' : '');

            var image = document.createElement('img');
            image.className = 'bombyx-assistant__attachment-preview-image';
            image.src = item.previewUrl || '';
            image.alt = '';
            card.appendChild(image);

            var spinner = document.createElement('span');
            spinner.className = 'bombyx-assistant__attachment-preview-spinner';
            spinner.setAttribute('aria-hidden', 'true');
            card.appendChild(spinner);

            var status = document.createElement('span');
            status.className = 'bombyx-assistant__attachment-preview-status';
            status.textContent = item.status === 'error' ? 'Failed' : (item.status === 'sent' ? 'Sent' : 'Sending');
            card.appendChild(status);

            wrap.appendChild(card);
        });

        container.appendChild(wrap);
        return wrap;
    }

    function createAvatarImage(url) {
        var image = document.createElement('img');
        image.src = url;
        image.alt = '';
        image.draggable = false;
        image.setAttribute('aria-hidden', 'true');
        image.onerror = function () {
            image.hidden = true;
            if (image.parentNode && image.parentNode.classList) {
                image.parentNode.classList.add('bombyx-assistant__avatar--fallback');
            }
        };

        return image;
    }

    function createAssistantAvatar(messages, sizeClass) {
        var avatar = document.createElement('span');
        avatar.className = 'bombyx-assistant__avatar ' + sizeClass;
        avatar.setAttribute('aria-hidden', 'true');
        avatar.textContent = 'B';

        var url = messages && messages.__assistantAvatarUrl ? messages.__assistantAvatarUrl : '';
        if (url) {
            var image = createAvatarImage(url);
            image.onerror = function () {
                image.hidden = true;
                avatar.classList.add('bombyx-assistant__avatar--fallback');
                avatar.textContent = 'B';
            };
            avatar.textContent = '';
            avatar.appendChild(image);
        } else {
            avatar.classList.add('bombyx-assistant__avatar--fallback');
        }

        return avatar;
    }

    function wrapBubbleForRole(messages, bubble, role) {
        var wrapper = document.createElement('div');
        wrapper.className = 'bombyx-assistant__message bombyx-assistant__message--' + (role === 'user' ? 'user' : 'assistant');

        if (role === 'assistant') {
            wrapper.appendChild(createAssistantAvatar(messages, 'bombyx-assistant__message-avatar'));
        }

        wrapper.appendChild(bubble);
        bubble.__messageWrapper = wrapper;

        return wrapper;
    }

    function setBubbleAttachmentStatus(bubble, status) {
        if (!bubble || !bubble.querySelectorAll) {
            return;
        }

        bubble.querySelectorAll('.bombyx-assistant__attachment-preview--bubble').forEach(function (card) {
            card.dataset.status = status;
            var statusNode = card.querySelector('.bombyx-assistant__attachment-preview-status');
            if (statusNode) {
                statusNode.textContent = status === 'error' ? 'Failed' : (status === 'sent' ? 'Sent' : 'Sending');
            }
        });
    }

    function addBubble(messages, value, role, meta) {
        var bubble = document.createElement('div');
        bubble.className = 'bombyx-assistant__bubble' + (role === 'user' ? ' bombyx-assistant__bubble--user' : '');

        var content = document.createElement('div');
        if (role === 'assistant') {
            content.className = 'bombyx-assistant__answer';
            renderFormattedAnswer(content, value, meta && meta.sourceLinks ? meta.sourceLinks : []);
        } else {
            content.textContent = value;
        }
        bubble.appendChild(content);

        if (role === 'user' && meta && Array.isArray(meta.attachments) && meta.attachments.length) {
            renderBubbleAttachmentPreviews(bubble, meta.attachments);
        }

        if (role === 'assistant' && meta) {
            var actions = document.createElement('div');
            actions.className = 'bombyx-assistant__message-actions';

            if (meta.showFeedback && meta.messageId && meta.feedbackToken) {
                actions.appendChild(feedbackControls(meta));
            }

            var sources = Array.isArray(meta.sourceLinks) && meta.sourceLinks.length
                && (!answerHasInlineSourceLink(value, meta.sourceLinks) || hasRichSourceMetadata(meta.sourceLinks))
                ? sourceLinks(meta.sourceLinks)
                : null;
            if (sources) {
                actions.appendChild(sources);
            }

            if (meta.retryLabel && typeof meta.onRetry === 'function') {
                var retry = document.createElement('button');
                retry.type = 'button';
                retry.className = 'bombyx-assistant__retry-button';
                retry.textContent = meta.retryLabel;
                retry.addEventListener('click', function () {
                    if (retry.disabled) {
                        return;
                    }
                    retry.disabled = true;
                    retry.setAttribute('aria-disabled', 'true');
                    meta.onRetry();
                });
                actions.appendChild(retry);
            }

            if (actions.childNodes.length) {
                bubble.appendChild(actions);
            }
        }

        messages.appendChild(wrapBubbleForRole(messages, bubble, role));
        if (role === 'assistant' && meta && meta.forcePanelOpen && typeof messages.closest === 'function') {
            var ownerPanel = messages.closest('.bombyx-assistant__panel');
            if (ownerPanel) {
                ownerPanel.hidden = false;
                if (typeof ownerPanel.removeAttribute === 'function') {
                    ownerPanel.removeAttribute('hidden');
                }
                ownerPanel.style.display = 'flex';
            }
        }
        scrollMessagesToBottom(messages);
        return bubble;
    }

    function publicAssistantFailureMessage() {
        return assistantUnavailableMessage;
    }

    function isPublicTokenFailure(data) {
        var code = text(data && data.code);
        var diagnostic = text(data && (data.token_diagnostic || (data.data && data.data.token_diagnostic)));
        var message = text(data && data.message);

        return /^bombyx_(widget_token|invalid_token)/.test(code)
            || diagnostic.indexOf('mismatch') !== -1
            || diagnostic === 'missing_token'
            || diagnostic === 'missing_transient'
            || diagnostic === 'use_limit_exceeded'
            || /assistant page token|current page token/i.test(message);
    }

    function systemStatusMessage(code, status) {
        var providedMessage = text(status && status.message).trim();
        if (providedMessage) {
            return providedMessage;
        }

        if (code === 'knowledge_compiling') {
            return 'This assistant\'s knowledge is still compiling. Try again shortly.';
        }

        return 'The assistant is temporarily unavailable. Try again in a moment.';
    }

    function addSystemStatus(messages, status, onRetry) {
        var panel = document.createElement('div');
        var code = text(status && status.code);
        panel.className = 'bombyx-assistant__system-status';
        panel.setAttribute('role', 'status');
        panel.setAttribute('aria-live', 'polite');
        panel.setAttribute('data-status-code', code || 'ai_temporarily_unavailable');

        var copy = document.createElement('p');
        copy.className = 'bombyx-assistant__system-status-copy';
        copy.textContent = systemStatusMessage(code, status);
        panel.appendChild(copy);

        if (status && status.retryable !== false && typeof onRetry === 'function') {
            var retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'bombyx-assistant__retry-button';
            retry.textContent = 'Retry';
            retry.addEventListener('click', function () {
                if (retry.disabled) {
                    return;
                }
                retry.disabled = true;
                retry.setAttribute('aria-disabled', 'true');
                onRetry();
            });
            panel.appendChild(retry);
        }

        messages.appendChild(panel);
        scrollMessagesToBottom(messages);

        return panel;
    }

    function publicFailureStatus(error) {
        var data = error && error.data && typeof error.data === 'object' ? error.data : null;
        var message = text(data && (data.message || data.answer)).trim();

        if (!error || error.publicFailure !== true || !data || data.disabled !== true || !message) {
            return null;
        }

        return {
            code: 'request_blocked',
            message: message,
            retryable: false
        };
    }

    function addWorkingBubble(messages, message) {
        var stages = workingStages(message);
        var bubble = document.createElement('div');
        bubble.className = 'bombyx-assistant__bubble bombyx-assistant__working-bubble';
        bubble.setAttribute('role', 'status');
        bubble.setAttribute('aria-live', 'polite');
        bubble.setAttribute('aria-atomic', 'true');

        var row = document.createElement('div');
        row.className = 'bombyx-assistant__working-row';

        var indicator = document.createElement('div');
        indicator.className = 'bombyx-assistant__working-indicator';
        indicator.setAttribute('aria-hidden', 'true');

        for (var dotIndex = 0; dotIndex < 3; dotIndex += 1) {
            var dot = document.createElement('span');
            dot.className = 'bombyx-assistant__working-dot';
            indicator.appendChild(dot);
        }

        var copy = document.createElement('div');
        copy.className = 'bombyx-assistant__working-copy';

        var status = document.createElement('div');
        status.className = 'bombyx-assistant__working-status';

        var subline = document.createElement('div');
        subline.className = 'bombyx-assistant__working-subline';

        copy.appendChild(status);
        copy.appendChild(subline);
        row.appendChild(indicator);
        row.appendChild(copy);
        bubble.appendChild(row);

        bubble.__workingStatus = status;
        bubble.__workingSubline = subline;
        bubble.__workingStageIndex = -1;
        bubble.__workingTimerIds = [];

        messages.appendChild(wrapBubbleForRole(messages, bubble, 'assistant'));
        bubble.__workingStages = stages;
        updateWorkingBubble(bubble, 0);

        stages.slice(1).forEach(function (stage, index) {
            var timerId = window.setTimeout(function () {
                updateWorkingBubble(bubble, index + 1);
            }, stage.delay);
            bubble.__workingTimerIds.push(timerId);
        });

        scrollMessagesToBottom(messages);
        return bubble;
    }

    function updateWorkingBubble(bubble, index) {
        if (!bubble || !bubble.__workingStatus || !bubble.__workingSubline) {
            return;
        }

        var stages = Array.isArray(bubble.__workingStages) && bubble.__workingStages.length
            ? bubble.__workingStages
            : workingStages();
        var stage = stages[index] || stages[stages.length - 1];
        bubble.__workingStageIndex = index;
        bubble.__workingStatus.textContent = stage.status;
        bubble.__workingSubline.textContent = stage.subline;
        bubble.__workingSubline.hidden = !stage.subline;

        var scrollContainer = bubble.__messageWrapper && bubble.__messageWrapper.parentNode
            ? bubble.__messageWrapper.parentNode
            : bubble.parentNode;

        if (scrollContainer) {
            scrollMessagesToBottom(scrollContainer);
        }
    }

    function removeWorkingBubble(bubble) {
        if (!bubble) {
            return;
        }

        if (Array.isArray(bubble.__workingTimerIds)) {
            bubble.__workingTimerIds.forEach(function (timerId) {
                window.clearTimeout(timerId);
            });
            bubble.__workingTimerIds = [];
        }

        var wrapper = bubble.__messageWrapper;
        if (wrapper && wrapper.parentNode) {
            wrapper.parentNode.removeChild(wrapper);
            return;
        }

        if (bubble.parentNode) {
            bubble.parentNode.removeChild(bubble);
        }
    }

    function scrollMessagesToBottom(messages) {
        if (!messages) {
            return;
        }

        var scroll = function () {
            messages.scrollTop = messages.scrollHeight;
        };

        scroll();
        if (window.requestAnimationFrame) {
            window.requestAnimationFrame(scroll);
        }
        window.setTimeout(scroll, 0);
    }

    function renderFormattedAnswer(container, value, sourceLinks) {
        var normalized = text(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
        var answerSourceLinks = normalizedSourceLinks(sourceLinks);

        if (!normalized) {
            container.textContent = '';
            return;
        }

        var blocks = normalized.split(/\n{2,}/);
        blocks.forEach(function (block) {
            var lines = block.split('\n').map(function (line) {
                return line.trim();
            }).filter(Boolean);

            if (!lines.length) {
                return;
            }

            var list = null;
            var flushList = function () {
                if (list) {
                    container.appendChild(list);
                    list = null;
                }
            };

            lines.forEach(function (line) {
                if (/^[-*]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
                    if (!list) {
                        list = document.createElement('ul');
                    }
                    var item = document.createElement('li');
                    appendInlineFormattedText(item, line.replace(/^[-*]\s+/, '').replace(/^\d+[.)]\s+/, ''), true, answerSourceLinks);
                    list.appendChild(item);
                    return;
                }

                flushList();
                var paragraph = document.createElement('p');
                appendInlineFormattedText(paragraph, line, true, answerSourceLinks);
                container.appendChild(paragraph);
            });

            flushList();
        });
    }

    function appendInlineFormattedText(container, value, allowStrong, sourceLinks) {
        var source = text(value);
        var strongEnabled = allowStrong !== false;
        var pattern = strongEnabled
            ? /\*\*([^*\n][^*\n]*(?:\n[^*\n]+)?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)/gi
            : /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)/gi;
        var cursor = 0;
        var match;

        while ((match = pattern.exec(source)) !== null) {
            if (match.index > cursor) {
                appendTextWithSourceLinks(container, source.slice(cursor, match.index), sourceLinks);
            }

            if (strongEnabled && match[1]) {
                var strongText = match[1].trim();
                var strong = document.createElement('strong');
                appendInlineFormattedText(strong, strongText, false, sourceLinks);
                container.appendChild(strong);
                cursor = match.index + match[0].length;
                continue;
            }

            var label = strongEnabled ? (match[2] || match[4]) : (match[1] || match[3]);
            var url = strongEnabled ? (match[3] || match[4]) : (match[2] || match[3]);
            var trailing = '';

            if (!(strongEnabled ? match[3] : match[2])) {
                while (/[.,!?;:]$/.test(url)) {
                    trailing = url.slice(-1) + trailing;
                    url = url.slice(0, -1);
                }
            }

            if (/^https?:\/\//i.test(url)) {
                var anchor = document.createElement('a');
                anchor.href = url;
                anchor.textContent = label;
                prepareSourceLinkAnchor(anchor);
                container.appendChild(anchor);
            } else {
                container.appendChild(document.createTextNode(match[0]));
            }

            if (trailing) {
                container.appendChild(document.createTextNode(trailing));
            }

            cursor = match.index + match[0].length;
        }

        if (cursor < source.length) {
            appendTextWithSourceLinks(container, source.slice(cursor), sourceLinks);
        }
    }

    function appendTextWithSourceLinks(container, value, links) {
        var source = text(value);
        var candidates = sourceLinkMentionCandidates(links);
        var cursor = 0;

        if (!source || !candidates.length) {
            container.appendChild(document.createTextNode(source));
            return;
        }

        while (cursor < source.length) {
            var match = nextSourceLinkMention(source, candidates, cursor);

            if (!match) {
                container.appendChild(document.createTextNode(source.slice(cursor)));
                break;
            }

            if (match.index > cursor) {
                container.appendChild(document.createTextNode(source.slice(cursor, match.index)));
            }

            var anchor = document.createElement('a');
            anchor.href = match.link.url;
            anchor.textContent = source.slice(match.index, match.index + match.length);
            prepareSourceLinkAnchor(anchor);
            container.appendChild(anchor);

            cursor = match.index + match.length;
        }
    }

    function sourceLinkMentionCandidates(links) {
        return normalizedSourceLinks(links).map(function (link) {
            if (!link.clickable || !link.url) {
                return null;
            }

            var label = text(link.label).replace(/\s+/g, ' ').trim();
            if (label.length < 4 || label === link.url) {
                return null;
            }

            return {
                label: label,
                labelLower: label.toLowerCase(),
                url: link.url
            };
        }).filter(Boolean).sort(function (a, b) {
            return b.label.length - a.label.length;
        });
    }

    function nextSourceLinkMention(source, candidates, start) {
        var sourceLower = source.toLowerCase();
        var best = null;

        candidates.forEach(function (link) {
            var index = sourceLower.indexOf(link.labelLower, start);

            while (index !== -1 && !sourceLinkMentionHasBoundary(source, index, link.label.length)) {
                index = sourceLower.indexOf(link.labelLower, index + 1);
            }

            if (index === -1) {
                return;
            }

            if (!best || index < best.index || (index === best.index && link.label.length > best.link.label.length)) {
                best = {index: index, length: sourceLinkMentionLength(source, index, link.label.length), link: link};
            }
        });

        return best;
    }

    function sourceLinkMentionLength(source, index, length) {
        var quoteStart = Math.max(source.lastIndexOf('"', index), source.lastIndexOf('“', index));
        var doubleQuoteEnd = source.indexOf('"', index + length);
        var curlyQuoteEnd = source.indexOf('”', index + length);
        var quoteEnd = doubleQuoteEnd === -1 ? curlyQuoteEnd : (curlyQuoteEnd === -1 ? doubleQuoteEnd : Math.min(doubleQuoteEnd, curlyQuoteEnd));

        if (quoteStart === -1 || quoteEnd === -1 || !/^\s*$/.test(source.slice(quoteStart + 1, index))) {
            return length;
        }

        var quoted = source.slice(index, quoteEnd).replace(/\.$/, '');
        return quoted.length > length ? quoted.length : length;
    }

    function sourceLinkMentionHasBoundary(source, index, length) {
        var before = index > 0 ? source.charAt(index - 1) : '';
        var after = index + length < source.length ? source.charAt(index + length) : '';

        return !/[A-Za-z0-9_]/.test(before) && !/[A-Za-z0-9_]/.test(after);
    }

    function hasSourceTitleMention(value, links) {
        var source = text(value);
        var candidates = sourceLinkMentionCandidates(links);

        if (!source || !candidates.length) {
            return false;
        }

        return nextSourceLinkMention(source, candidates, 0) !== null;
    }

    function sourceLinks(links) {
        var validLinks = normalizedSourceLinks(links);
        if (!validLinks.length) {
            return null;
        }

        var wrap = document.createElement('details');
        wrap.className = 'bombyx-assistant__source-links';

        var summary = document.createElement('summary');
        summary.className = 'bombyx-assistant__source-links-label';
        summary.textContent = 'Sources';
        wrap.appendChild(summary);

        var list = document.createElement('div');
        list.className = 'bombyx-assistant__source-links-menu';

        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'bombyx-assistant__source-links-close';
        close.setAttribute('aria-label', 'Close sources');
        close.textContent = '\u00d7';
        close.addEventListener('click', function () {
            wrap.open = false;
            summary.focus();
        });
        list.appendChild(close);

        function placeSourceMenu() {
            var messages = wrap.closest('.bombyx-assistant__messages');
            var summaryRect = summary.getBoundingClientRect();
            var bounds = messages
                ? messages.getBoundingClientRect()
                : { top: 0, right: window.innerWidth, bottom: window.innerHeight, left: 0, height: window.innerHeight };
            var gutter = 12;
            var maxHeight = Math.min(420, Math.max(220, bounds.height - (gutter * 2)));
            list.style.maxHeight = maxHeight + 'px';
            list.style.top = gutter + 'px';
            list.style.left = gutter + 'px';

            var menuRect = list.getBoundingClientRect();
            var menuHeight = Math.min(menuRect.height, maxHeight);
            var menuWidth = menuRect.width;
            var availableAbove = Math.max(0, summaryRect.top - bounds.top);
            var availableBelow = Math.max(0, bounds.bottom - summaryRect.bottom);
            var openBelow = availableBelow >= Math.min(menuHeight, 220) || availableBelow > availableAbove;
            var desiredTop = openBelow
                ? summaryRect.bottom + 8
                : summaryRect.top - menuHeight - 8;
            var top = Math.min(
                Math.max(desiredTop, bounds.top + gutter),
                bounds.bottom - menuHeight - gutter
            );
            var desiredLeft = summaryRect.right - menuWidth;
            var left = Math.min(
                Math.max(desiredLeft, bounds.left + gutter),
                bounds.right - menuWidth - gutter
            );
            list.style.top = Math.max(gutter, top) + 'px';
            list.style.left = Math.max(gutter, left) + 'px';
        }

        wrap.addEventListener('toggle', function () {
            if (!wrap.open) {
                list.style.removeProperty('max-height');
                list.style.removeProperty('top');
                list.style.removeProperty('left');
                return;
            }
            window.requestAnimationFrame(placeSourceMenu);
        });

        validLinks.forEach(function (link) {
            var card = link.clickable && link.url ? document.createElement('a') : document.createElement('div');
            card.className = 'bombyx-assistant__source-card' + (link.clickable && link.url ? '' : ' bombyx-assistant__source-card--static');
            if (link.clickable && link.url) {
                var anchor = card;
                anchor.href = link.url;
                prepareSourceLinkAnchor(anchor);
            }
            var title = document.createElement('strong');
            title.textContent = link.title || link.label;
            card.appendChild(title);
            var details = [];
            if (link.sourceType) details.push(link.sourceType);
            if (link.page) details.push('Page ' + link.page + (link.pageEnd && link.pageEnd !== link.page ? '-' + link.pageEnd : ''));
            if (link.section) details.push(link.section);
            if (link.sourceDate) details.push('Source ' + link.sourceDate);
            if (link.effectiveDate) details.push('Effective ' + link.effectiveDate);
            if (details.length) {
                var meta = document.createElement('span');
                meta.textContent = details.join(' · ');
                card.appendChild(meta);
            }
            [link.freshness, link.limitation, link.conflict].filter(Boolean).forEach(function (value) {
                var note = document.createElement('small');
                note.textContent = value;
                card.appendChild(note);
            });
            if (link.clickable && link.url) {
                list.appendChild(anchor);
            } else {
                list.appendChild(card);
            }
        });

        wrap.appendChild(list);
        return wrap;
    }

    function answerHasInlineSourceLink(value, links) {
        var body = text(value).toLowerCase();
        var validLinks = normalizedSourceLinks(links);

        return validLinks.some(function (link) {
            return link.url && body.indexOf(link.url.toLowerCase()) !== -1;
        }) || hasSourceTitleMention(value, validLinks);
    }

    function hasRichSourceMetadata(links) {
        return normalizedSourceLinks(links).some(function (link) {
            return !link.clickable
                || !!link.sourceType
                || !!link.page
                || !!link.pageEnd
                || !!link.section
                || !!link.sourceDate
                || !!link.effectiveDate
                || !!link.freshness
                || !!link.limitation
                || !!link.conflict;
        });
    }

    function normalizedSourceLinks(links) {
        if (!Array.isArray(links)) {
            return [];
        }

        return links.map(function (link) {
            var url = text(link && link.url);
            if (url && !/^https?:\/\//i.test(url)) {
                return null;
            }
            if (url && sourceUrlExpired(url)) {
                url = '';
            }

            var label = text(link && (link.label || link.title || url)).trim();
            if (!label) {
                return null;
            }

            return {
                label: label,
                title: text(link.title || label),
                url: url,
                clickable: link.clickable !== false && !!url,
                sourceType: text(link.source_type || link.sourceType || ''),
                page: positiveSourcePage(link.page),
                pageEnd: positiveSourcePage(link.page_end || link.pageEnd),
                section: text(link.section || '').trim(),
                sourceDate: text(link.source_date || link.sourceDate || '').trim(),
                effectiveDate: text(link.effective_date || link.effectiveDate || '').trim(),
                freshness: text(link.freshness || '').trim(),
                limitation: text(link.limitation || '').trim(),
                conflict: text(link.conflict || '').trim()
            };
        }).filter(Boolean).slice(0, 5);
    }

    function sourceUrlExpired(value) {
        try {
            var expires = parseInt(new URL(value).searchParams.get('expires'), 10);

            return isFinite(expires) && expires > 0 && expires * 1000 <= Date.now();
        } catch (error) {
            return false;
        }
    }

    function positiveSourcePage(value) {
        var page = parseInt(value, 10);
        return isFinite(page) && page > 0 ? page : 0;
    }

    function contextUrl(value) {
        try {
            var url = new URL(text(value));
            if (url.protocol !== 'http:' && url.protocol !== 'https:') {
                return '';
            }
            if (url.port && !((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443'))) {
                return '';
            }
            if (sensitivePath(url.pathname || '/')) {
                return '';
            }
            url.search = '';
            url.hash = '';
            return url.toString();
        } catch (error) {
            return '';
        }
    }

    function sensitivePath(path) {
        var segments = text(path || '/').split('/').filter(Boolean);
        var privateWords = {reset: true, password: true, checkout: true, account: true, order: true, orders: true, session: true, users: true, user: true, billing: true, payment: true, login: true, register: true, signup: true, admin: true};
        return segments.some(function (segment, index) {
            var decoded = '';
            try {
                decoded = decodeURIComponent(segment).toLowerCase();
            } catch (error) {
                decoded = text(segment).toLowerCase();
            }
            var previous = text(segments[index - 1] || '').toLowerCase();
            var privateToken = decoded.split(/[^a-z0-9]+/).some(function (token) { return !!privateWords[token]; });
            var previousPrivateToken = previous.split(/[^a-z0-9]+/).some(function (token) { return !!privateWords[token]; });
            return privateToken
                || previousPrivateToken
                || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(decoded)
                || /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(decoded)
                || /^[a-z0-9_-]{24,}$/i.test(decoded)
                || /^\d{6,}$/.test(decoded)
                || /^\+?\d[\d .()-]{8,}\d$/.test(decoded);
        });
    }

    function redactTitle(value) {
        return text(value).replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig, '[redacted]')
            .replace(/\+?\d[\d .()-]{8,}\d/g, '[redacted]')
            .replace(/\b[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b/ig, '[redacted]')
            .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[redacted]')
            .replace(/\b(password|reset token|access token|session|secret|credit card|ssn)\b/ig, '[redacted]')
            .slice(0, 255);
    }

    function parseWidgetTokens(value) {
        try {
            var parsed = JSON.parse(text(value || '{}')) || {};
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (error) {
            return {};
        }
    }

    function widgetTokenFrom(tokens, action) {
        return text(tokens && tokens[action]);
    }

    function tokenPageUrl(renderedPageUrl, fallbackUrl) {
        return contextUrl(renderedPageUrl) || contextUrl(fallbackUrl);
    }

    function normalizeFeedbackRating(value) {
        value = text(value).trim();

        return value === 'up' || value === 'down' ? value : 'none';
    }

    function feedbackMetaForStoredMessage(message, config) {
        config = config || {};

        return {
            messageId: message && message.messageId,
            feedbackToken: message && message.feedbackToken,
            feedbackUrl: config.feedbackUrl,
            widgetKey: config.widgetKey,
            widgetToken: widgetTokenFrom(config.widgetTokens || {}, 'feedback'),
            frameAuthToken: config.frameAuthToken || '',
            pageUrl: config.pageUrl,
            showFeedback: config.showFeedback,
            sourceLinks: normalizedSourceLinks(message && message.sourceLinks),
            feedbackRating: normalizeFeedbackRating(message && message.feedbackRating),
            feedbackHasDetail: !!(message && message.feedbackHasDetail),
            onFeedbackOpen: config.onFeedbackOpen,
            onFeedbackClose: config.onFeedbackClose,
            onFeedbackStateChanged: config.onFeedbackStateChanged
        };
    }

    if (window.BOMBYX_TEST_HOOKS) {
        window.__BombyxAssistantTestHooks = {
            contextUrl: contextUrl,
            sensitivePath: sensitivePath,
            redactTitle: redactTitle,
            parseWidgetTokens: parseWidgetTokens,
            widgetTokenFrom: widgetTokenFrom,
            tokenPageUrl: tokenPageUrl,
            normalizedSourceLinks: normalizedSourceLinks,
            normalizeWindowSize: normalizeWindowSize,
            normalizeWindowMode: normalizeWindowMode,
            normalizeBoolean: normalizeBoolean,
            normalizeMobileMode: normalizeMobileMode,
            mobileViewport: mobileViewport,
            sidecarViewport: sidecarViewport,
            fullscreenViewport: fullscreenViewport,
            floatingViewport: floatingViewport,
            programmaticInputFocusAllowed: programmaticInputFocusAllowed,
            shouldFocusInput: shouldFocusInput,
            maybeFocusInput: maybeFocusInput,
            workingStageTemplates: workingStageTemplates,
            workingStages: workingStages,
            addWorkingBubble: addWorkingBubble,
            updateWorkingBubble: updateWorkingBubble,
            removeWorkingBubble: removeWorkingBubble,
            createAssistantAvatar: createAssistantAvatar,
            addBubble: addBubble,
            publicAssistantFailureMessage: publicAssistantFailureMessage,
            isPublicTokenFailure: isPublicTokenFailure,
            systemStatusMessage: systemStatusMessage,
            publicFailureStatus: publicFailureStatus,
            renderFormattedAnswer: renderFormattedAnswer,
            answerHasInlineSourceLink: answerHasInlineSourceLink,
            isPanelOpen: isPanelOpen,
            setPanelOpen: setPanelOpen,
            feedbackMetaForStoredMessage: feedbackMetaForStoredMessage,
            feedbackPayload: feedbackPayload,
            feedbackIssueChoices: feedbackIssueChoices,
            normalizeFeedbackRating: normalizeFeedbackRating,
            assistantTriggerFromEvent: assistantTriggerFromEvent,
            triggerAllowsWidget: triggerAllowsWidget,
            triggerWantsFocus: triggerWantsFocus
        };
    }

    function installAssistantLinkNavigation(root) {
        root.addEventListener('click', function (event) {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                return;
            }

            var anchor = event.target && event.target.closest
                ? event.target.closest('.bombyx-assistant__answer a[href], .bombyx-assistant__source-links-menu a[href]')
                : null;

            if (!anchor || !root.contains(anchor) || !/^https?:\/\//i.test(anchor.href)) {
                return;
            }

            root.dispatchEvent(new CustomEvent('bombyx:source-link-clicked', {
                detail: {
                    href: anchor.href,
                    label: anchor.textContent || ''
                }
            }));
        });
    }

    function feedbackControls(meta) {
        var wrap = document.createElement('div');
        wrap.className = 'bombyx-assistant__feedback';
        var currentRating = normalizeFeedbackRating(meta && meta.feedbackRating);
        var downvoteHasDetail = !!(meta && meta.feedbackHasDetail);
        var busy = false;

        var good = document.createElement('button');
        good.type = 'button';
        good.className = 'bombyx-assistant__feedback-button';
        good.textContent = '👍';
        good.innerHTML = feedbackIcon('up', false);
        good.dataset.selectedIcon = feedbackIcon('up', true);
        good.setAttribute('aria-label', 'Mark this answer as helpful');
        good.setAttribute('aria-pressed', 'false');
        good.title = 'Helpful';

        var weak = document.createElement('button');
        weak.type = 'button';
        weak.className = 'bombyx-assistant__feedback-button';
        weak.textContent = '👎';
        weak.innerHTML = feedbackIcon('down', false);
        weak.dataset.selectedIcon = feedbackIcon('down', true);
        weak.setAttribute('aria-label', 'Suggest an improvement for this answer');
        weak.setAttribute('aria-pressed', 'false');
        weak.title = 'Needs work';

        function syncButtons() {
            good.disabled = busy;
            weak.disabled = busy;
            good.setAttribute('aria-pressed', currentRating === 'up' ? 'true' : 'false');
            weak.setAttribute('aria-pressed', currentRating === 'down' ? 'true' : 'false');
            good.innerHTML = currentRating === 'up' ? good.dataset.selectedIcon : feedbackIcon('up', false);
            weak.innerHTML = currentRating === 'down' ? weak.dataset.selectedIcon : feedbackIcon('down', false);
            wrap.classList.toggle('bombyx-assistant__feedback--saved', currentRating !== 'none');
        }

        function setBusy(value) {
            busy = !!value;
            syncButtons();
        }

        function closeOpenFeedbackCard() {
            var existing = wrap.parentNode ? wrap.parentNode.querySelector('.bombyx-assistant__feedback-card') : null;
            if (!existing) {
                return;
            }
            if (typeof existing.__bombyxReleaseFeedbackScroll === 'function') {
                existing.__bombyxReleaseFeedbackScroll();
            }
            existing.remove();
            if (meta && typeof meta.onFeedbackClose === 'function') {
                meta.onFeedbackClose(existing);
            }
        }

        function setRatingState(rating, hasDetail) {
            currentRating = normalizeFeedbackRating(rating);
            downvoteHasDetail = currentRating === 'down' && !!hasDetail;
            if (meta) {
                meta.feedbackRating = currentRating;
                meta.feedbackHasDetail = downvoteHasDetail;
            }
            if (meta && typeof meta.onFeedbackStateChanged === 'function') {
                meta.onFeedbackStateChanged(currentRating, downvoteHasDetail);
            }
            syncButtons();
        }

        function clearInitialDownvoteState() {
            if (!meta) {
                return;
            }
            meta.__bombyxInitialDownvoteStatus = 'cleared';
            meta.__bombyxInitialDownvotePromise = null;
        }

        function waitForInitialDownvote() {
            return meta && meta.__bombyxInitialDownvotePromise && meta.__bombyxInitialDownvoteStatus === 'pending'
                ? meta.__bombyxInitialDownvotePromise.catch(function () {
                    return null;
                })
                : Promise.resolve(null);
        }

        function sendRating(rating) {
            setBusy(true);
            wrap.classList.remove('bombyx-assistant__feedback--error');

            return waitForInitialDownvote().then(function () {
                return sendFeedback(meta, rating, '', rating === 'down' ? {feedback_kind: 'rating_only'} : {});
            }).then(function (data) {
                var storedRating = data && data.rating ? normalizeFeedbackRating(data.rating) : rating;
                if (storedRating !== 'down') {
                    clearInitialDownvoteState();
                    closeOpenFeedbackCard();
                    clearFeedbackSummaries(wrap.parentNode);
                }
                setRatingState(storedRating, false);
            }).catch(function () {
                wrap.classList.add('bombyx-assistant__feedback--error');
            }).finally(function () {
                setBusy(false);
            });
        }

        if (meta) {
            meta.__bombyxSetFeedbackState = setRatingState;
            meta.__bombyxClearBlankDownvote = function () {
                if (downvoteHasDetail) {
                    return Promise.reject(new Error('Feedback details have already been sent.'));
                }

                return sendRating('none');
            };
        }

        good.addEventListener('click', function () {
            if (busy) {
                return;
            }

            sendRating(currentRating === 'up' ? 'none' : 'up');
        });

        weak.addEventListener('click', function () {
            if (busy) {
                return;
            }

            var existing = wrap.parentNode ? wrap.parentNode.querySelector('.bombyx-assistant__feedback-card') : null;
            if (currentRating === 'down') {
                if (downvoteHasDetail) {
                    if (existing && typeof existing.scrollIntoView === 'function') {
                        existing.scrollIntoView({block: 'nearest'});
                    }
                    return;
                }

                sendRating('none');
                return;
            }

            if (existing) {
                if (typeof existing.scrollIntoView === 'function') {
                    existing.scrollIntoView({block: 'nearest'});
                }
                return;
            }

            var previousRating = currentRating;
            var previousHasDetail = downvoteHasDetail;
            setRatingState('down', false);
            clearFeedbackSummaries(wrap.parentNode);
            ensureDownvoteFlagged(meta, wrap).then(function () {
                setRatingState('down', false);
            }).catch(function () {
                setRatingState(previousRating, previousHasDetail);
            });
            var card = feedbackCard(meta, wrap, good, weak);
            wrap.insertAdjacentElement('afterend', card);
            if (meta && typeof meta.onFeedbackOpen === 'function') {
                meta.onFeedbackOpen(card);
            }
            card.__bombyxReleaseFeedbackScroll = keepFeedbackCardInView(card);
        });

        syncButtons();
        wrap.appendChild(good);
        wrap.appendChild(weak);

        return wrap;
    }

    function clearFeedbackSummaries(container) {
        if (!container || typeof container.querySelectorAll !== 'function') {
            return;
        }

        container.querySelectorAll('.bombyx-assistant__feedback-summary').forEach(function (summary) {
            summary.remove();
        });
    }

    function feedbackCard(meta, feedbackWrap, goodButton, weakButton) {
        var card = document.createElement('div');
        card.className = 'bombyx-assistant__feedback-card';
        card.setAttribute('role', 'group');
        card.setAttribute('aria-label', 'Answer feedback details');

        var header = document.createElement('div');
        header.className = 'bombyx-assistant__feedback-card-header';

        var title = document.createElement('p');
        title.className = 'bombyx-assistant__feedback-card-title';
        title.textContent = 'What did I get wrong?';

        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'bombyx-assistant__feedback-card-close';
        close.appendChild(iconSvg('x'));
        close.setAttribute('aria-label', 'Close feedback options');

        header.appendChild(title);
        header.appendChild(close);

        var description = document.createElement('p');
        description.className = 'bombyx-assistant__feedback-card-description';
        description.textContent = 'Tell the team what needs fixing.';

        var choices = document.createElement('div');
        choices.className = 'bombyx-assistant__feedback-card-options';

        var otherButton = document.createElement('button');
        otherButton.type = 'button';
        otherButton.className = 'bombyx-assistant__feedback-card-option';
        otherButton.textContent = 'Other';

        var field = document.createElement('div');
        field.className = 'bombyx-assistant__feedback-card-other';
        field.hidden = true;

        var labelText = document.createElement('label');
        labelText.className = 'bombyx-assistant__feedback-card-label';
        labelText.textContent = 'Describe the issue';

        var textarea = document.createElement('textarea');
        textarea.className = 'bombyx-assistant__feedback-card-textarea';
        textarea.id = 'bombyx-feedback-other-' + text(meta && meta.messageId ? meta.messageId : Date.now());
        textarea.rows = 3;
        textarea.maxLength = 4000;
        labelText.setAttribute('for', textarea.id);

        var submit = document.createElement('button');
        submit.type = 'button';
        submit.className = 'bombyx-assistant__feedback-card-submit';
        submit.textContent = 'Submit';

        var error = document.createElement('p');
        error.className = 'bombyx-assistant__feedback-card-error';
        error.hidden = true;

        var status = document.createElement('p');
        status.className = 'bombyx-assistant__feedback-card-status';
        status.setAttribute('role', 'status');
        status.hidden = true;
        var closeTimer = null;
        var removeTimer = null;
        var summaryWritten = false;

        function setBusy(busy) {
            card.querySelectorAll('button, textarea').forEach(function (control) {
                control.disabled = !!busy;
            });
        }

        function feedbackIssueLabel(details) {
            return text(details && details.feedback_issue_label).trim() || 'Other';
        }

        function feedbackSummary(details, suggestedAnswer, sent) {
            if (!sent) {
                return 'Feedback closed without sending.';
            }

            if (!details || !details.feedback_issue) {
                return 'Feedback sent. The site owner will review it.';
            }

            var issue = feedbackIssueLabel(details);
            var note = text(suggestedAnswer).trim();
            var selected = issue === 'Other' && note
                ? 'Other: "' + note + '"'
                : issue;
            var separator = /[.!?]$/.test(selected) ? ' ' : '. ';

            return 'Feedback sent: thumbs down - ' + selected + separator + 'The site owner will review it.';
        }

        function appendFeedbackSummary(details, suggestedAnswer, sent) {
            if (summaryWritten || !card.parentNode) {
                return;
            }
            summaryWritten = true;
            clearFeedbackSummaries(card.parentNode);

            var summary = document.createElement('div');
            summary.className = 'bombyx-assistant__feedback-summary';
            summary.textContent = feedbackSummary(details, suggestedAnswer, sent);
            card.insertAdjacentElement('afterend', summary);
            if (typeof summary.scrollIntoView === 'function') {
                summary.scrollIntoView({block: 'end'});
            }
        }

        function clearFeedbackTimers() {
            if (closeTimer) {
                window.clearTimeout(closeTimer);
                closeTimer = null;
            }
            if (removeTimer) {
                window.clearTimeout(removeTimer);
                removeTimer = null;
            }
        }

        function dismissCard() {
            clearFeedbackTimers();
            if (!card.isConnected) {
                return;
            }

            if (typeof card.__bombyxReleaseFeedbackScroll === 'function') {
                card.__bombyxReleaseFeedbackScroll();
            }

            card.classList.add('bombyx-assistant__feedback-card--dismissing');
            removeTimer = window.setTimeout(function () {
                card.remove();
                if (meta && typeof meta.onFeedbackClose === 'function') {
                    meta.onFeedbackClose(card);
                }
            }, 240);
        }

        function scheduleAutoDismiss() {
            clearFeedbackTimers();
            closeTimer = window.setTimeout(dismissCard, 5000);
        }

        function showError(message) {
            error.textContent = message || 'Feedback could not be saved right now.';
            error.hidden = false;
            status.hidden = true;
            textarea.setAttribute('aria-invalid', 'true');
            scrollFeedbackCardIntoView(card);
        }

        function showSuccess(message, details, suggestedAnswer) {
            error.hidden = true;
            status.textContent = message || 'Thanks. The team can review this feedback.';
            status.hidden = false;
            card.classList.add('bombyx-assistant__feedback-card--saved');
            if (feedbackWrap) {
                feedbackWrap.classList.add('bombyx-assistant__feedback--saved');
            }
            if (meta) {
                meta.__bombyxInitialDownvoteStatus = 'saved';
                if (typeof meta.__bombyxSetFeedbackState === 'function') {
                    meta.__bombyxSetFeedbackState('down', true);
                }
            }
            setBusy(true);
            close.disabled = false;
            appendFeedbackSummary(details, suggestedAnswer, true);
            scheduleAutoDismiss();
            scrollFeedbackCardIntoView(card);
        }

        function submitIssue(details, suggestedAnswer) {
            setBusy(true);
            error.hidden = true;
            textarea.removeAttribute('aria-invalid');

            var initialDownvote = meta && meta.__bombyxInitialDownvotePromise
                ? meta.__bombyxInitialDownvotePromise.catch(function () {
                    return null;
                })
                : Promise.resolve(null);

            initialDownvote.then(function () {
                return sendFeedback(meta, 'down', suggestedAnswer || '', details);
            }).then(function () {
                showSuccess(details && details.feedback_issue === 'other'
                    ? 'Thanks. The site owner can review your suggestion.'
                    : 'Thanks. The team can review this feedback.', details, suggestedAnswer);
            }).catch(function (requestError) {
                setBusy(false);
                showError(requestError && requestError.message ? requestError.message : null);
            });
        }

        feedbackIssueChoices.forEach(function (choice) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'bombyx-assistant__feedback-card-option';
            button.textContent = choice.label;
            button.addEventListener('click', function () {
                submitIssue({
                    feedback_issue: choice.key,
                    feedback_issue_label: choice.label
                }, '');
            });
            choices.appendChild(button);
        });

        otherButton.addEventListener('click', function () {
            field.hidden = false;
            otherButton.setAttribute('aria-expanded', 'true');
            textarea.focus();
            scrollFeedbackCardIntoView(card);
        });

        submit.addEventListener('click', function () {
            var suggestedAnswer = textarea.value.trim();
            if (!suggestedAnswer) {
                showError('Please describe what needs fixing.');
                return;
            }
            if (suggestedAnswer.length < BOMBYX_FEEDBACK_MIN_DETAIL_LENGTH) {
                showError('Please describe the better answer in at least ' + BOMBYX_FEEDBACK_MIN_DETAIL_LENGTH + ' characters.');
                return;
            }
            submitIssue({
                feedback_issue: 'other',
                feedback_issue_label: 'Other'
            }, suggestedAnswer);
        });

        close.addEventListener('click', function () {
            if (!card.classList.contains('bombyx-assistant__feedback-card--saved')) {
                var initialDownvoteStatus = meta && meta.__bombyxInitialDownvoteStatus;
                if (initialDownvoteStatus === 'pending' || initialDownvoteStatus === 'saved') {
                    if (meta && typeof meta.__bombyxClearBlankDownvote === 'function') {
                        setBusy(true);
                        meta.__bombyxClearBlankDownvote().finally(function () {
                            dismissCard();
                        });
                        return;
                    }
                }

                if (goodButton) {
                    goodButton.disabled = false;
                }
                if (weakButton) {
                    weakButton.disabled = false;
                    weakButton.setAttribute('aria-pressed', 'false');
                    weakButton.innerHTML = feedbackIcon('down', false);
                }
            }
            dismissCard();
        });

        choices.appendChild(otherButton);
        field.appendChild(labelText);
        field.appendChild(textarea);
        field.appendChild(submit);

        card.appendChild(header);
        card.appendChild(description);
        card.appendChild(choices);
        card.appendChild(field);
        card.appendChild(error);
        card.appendChild(status);

        return card;
    }

    function scrollFeedbackCardIntoView(card) {
        if (!card || typeof card.scrollIntoView !== 'function' || !card.isConnected) {
            return;
        }
        card.scrollIntoView({block: 'end'});
    }

    function keepFeedbackCardInView(card) {
        if (!card || typeof card.scrollIntoView !== 'function') {
            return function () {};
        }

        var frame = null;
        var schedule = function () {
            if (frame || !card.isConnected) {
                return;
            }
            frame = window.requestAnimationFrame(function () {
                frame = null;
                scrollFeedbackCardIntoView(card);
            });
        };
        var release = function () {
            if (frame) {
                window.cancelAnimationFrame(frame);
                frame = null;
            }
            window.removeEventListener('resize', schedule);
            window.removeEventListener('orientationchange', schedule);
        };

        window.addEventListener('resize', schedule);
        window.addEventListener('orientationchange', schedule);
        schedule();

        return release;
    }

    function ensureDownvoteFlagged(meta, feedbackWrap) {
        if (!meta) {
            return Promise.reject(new Error('Feedback metadata is missing.'));
        }

        if (meta.__bombyxInitialDownvotePromise && meta.__bombyxInitialDownvoteStatus !== 'failed') {
            return meta.__bombyxInitialDownvotePromise;
        }

        meta.__bombyxInitialDownvoteStatus = 'pending';
        meta.__bombyxInitialDownvotePromise = sendFeedback(meta, 'down', '', {
            feedback_kind: 'rating_only'
        }).then(function (data) {
            meta.__bombyxInitialDownvoteStatus = 'saved';
            if (feedbackWrap) {
                feedbackWrap.classList.remove('bombyx-assistant__feedback--error');
                feedbackWrap.classList.add('bombyx-assistant__feedback--saved');
            }
            return data;
        }).catch(function (error) {
            meta.__bombyxInitialDownvoteStatus = 'failed';
            if (feedbackWrap) {
                feedbackWrap.classList.add('bombyx-assistant__feedback--error');
            }
            throw error;
        });

        return meta.__bombyxInitialDownvotePromise;
    }

    function sendFeedback(meta, rating, suggestedAnswer, details) {
        var payload = feedbackPayload(meta, rating, suggestedAnswer, details);

        return fetch(meta.feedbackUrl, {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload)
        }).then(function (response) {
            return response.json().catch(function () {
                return {};
            }).then(function (data) {
                if (!response.ok) {
                    throw new Error(data && data.message ? data.message : 'Feedback request failed.');
                }
                if (typeof meta.onFeedbackSent === 'function') {
                    meta.onFeedbackSent(rating, suggestedAnswer, details || {});
                }
                return data;
            });
        });
    }

    function feedbackPayload(meta, rating, suggestedAnswer, details) {
        meta = meta || {};

        var payload = {
            widget_key: meta.widgetKey,
            widget_token: meta.widgetToken || '',
            frame_auth_token: meta.frameAuthToken || '',
            page_url: contextUrl(meta.pageUrl || window.location.href),
            message_id: meta.messageId,
            feedback_token: meta.feedbackToken,
            rating: rating,
            suggested_answer: suggestedAnswer
        };

        if (details && details.feedback_issue) {
            payload.feedback_issue = details.feedback_issue;
        }
        if (details && details.feedback_issue_label) {
            payload.feedback_issue_label = details.feedback_issue_label;
        }
        if (details && details.feedback_kind) {
            payload.feedback_kind = details.feedback_kind;
        }

        return payload;
    }

    function panelRoot(panel) {
        if (!panel || typeof panel.closest !== 'function') {
            return null;
        }

        return panel.closest('.bombyx-assistant');
    }

    function isPanelOpen(panel) {
        var root = panelRoot(panel);

        return !!(root && root.classList && root.classList.contains('bombyx-assistant--open'));
    }

    function clearPanelCloseTimer(panel) {
        if (!panel || !panel.__bombyxCloseTimer) {
            return;
        }

        window.clearTimeout(panel.__bombyxCloseTimer);
        panel.__bombyxCloseTimer = null;
    }

    function setPanelOpen(panel, launcher, input, open, options) {
        options = options || {};
        var root = panelRoot(panel);
        var floatingPanel = root && root.classList
            && !root.classList.contains('bombyx-assistant--inline')
            && !root.classList.contains('bombyx-assistant--frame');
        function setVisualStyle(element, property, value) {
            if (!element || !element.style) {
                return;
            }
            if (typeof element.style.setProperty === 'function') {
                element.style.setProperty(property, value, 'important');
                return;
            }
            element.style[property] = value;
        }

        clearPanelCloseTimer(panel);

        if (open) {
            panel.hidden = false;
            if (typeof panel.removeAttribute === 'function') {
                panel.removeAttribute('hidden');
            }
            if (typeof panel.getBoundingClientRect === 'function') {
                panel.getBoundingClientRect();
            }
            if (root && root.classList) {
                root.classList.add('bombyx-assistant--open');
            }
            if (floatingPanel && panel.style) {
                setVisualStyle(panel, 'opacity', '1');
                setVisualStyle(panel, 'pointer-events', 'auto');
                setVisualStyle(
                    panel,
                    'transform',
                    root.dataset && root.dataset.windowMode === 'sidecar' ? 'translateX(0)' : 'translateY(0) scale(1)'
                );
            }
        } else {
            if (root && root.classList) {
                root.classList.remove('bombyx-assistant--open');
            }
            if (floatingPanel && panel.style) {
                setVisualStyle(panel, 'opacity', '0');
                setVisualStyle(panel, 'pointer-events', 'none');
                setVisualStyle(
                    panel,
                    'transform',
                    root.dataset && root.dataset.windowMode === 'sidecar' ? 'translateX(18px)' : 'translateY(14px) scale(.98)'
                );
            }
            panel.__bombyxCloseTimer = window.setTimeout(function () {
                if (!isPanelOpen(panel)) {
                    panel.hidden = true;
                }
                panel.__bombyxCloseTimer = null;
            }, 240);
        }
        if (launcher) {
            if (open && document.activeElement === launcher && typeof launcher.blur === 'function') {
                launcher.blur();
            }
            launcher.setAttribute('aria-expanded', open ? 'true' : 'false');
            launcher.setAttribute('aria-hidden', open ? 'true' : 'false');
            launcher.tabIndex = open ? -1 : 0;
            if (launcher.style) {
                setVisualStyle(launcher, 'opacity', open ? '0' : '1');
                setVisualStyle(launcher, 'pointer-events', open ? 'none' : 'auto');
                setVisualStyle(launcher, 'transform', open ? 'translateY(8px) scale(.92)' : 'translateY(0) scale(1)');
            }
        }
        if (open) {
            scrollMessagesToBottom(panel.querySelector('.bombyx-assistant__messages'));
            maybeFocusInput(input, options);
        } else if (launcher) {
            if (options.focus !== false) {
                launcher.focus();
            }
        }
    }

    function resizeQuestionField(field) {
        if (!field) {
            return;
        }

        field.style.height = 'auto';
        field.style.height = Math.min(field.scrollHeight, 132) + 'px';
        field.style.overflowY = field.scrollHeight > 132 ? 'auto' : 'hidden';
    }

    function boundedNumber(value, fallback, min, max) {
        var number = parseInt(value, 10);
        if (!isFinite(number)) {
            number = fallback;
        }
        return Math.max(min, Math.min(max, number));
    }

    function cssLength(value, fallback) {
        var normalized = text(value).trim();
        return /^(\d+|\d*\.\d+)(px|%|rem|em|vw|ch)$/i.test(normalized) ? normalized : fallback;
    }

    function normalizeWindowSize(value) {
        value = text(value).toLowerCase();

        return value === 'compact' || value === 'expanded'
            ? value
            : 'comfortable';
    }

    function normalizeWindowMode(value) {
        value = text(value).toLowerCase();

        return value === 'fullscreen' || value === 'sidecar' || value === 'half'
            ? value
            : normalizeWindowSize(value);
    }

    function normalizeBoolean(value, fallback) {
        if (value === undefined || value === null || value === '') {
            return !!fallback;
        }

        value = text(value).toLowerCase();

        if (value === '1' || value === 'true' || value === 'yes' || value === 'on') {
            return true;
        }

        if (value === '0' || value === 'false' || value === 'no' || value === 'off') {
            return false;
        }

        return !!fallback;
    }

    function normalizeMobileMode(value) {
        value = text(value).toLowerCase();

        return value === 'default' || value === 'fullscreen' || value === 'half'
            ? value
            : 'fullscreen';
    }

    function mobileViewport() {
        return fullscreenViewport();
    }

    function sidecarViewport() {
        return !!(window.innerWidth && window.innerWidth >= BOMBYX_SIDECAR_MIN_WIDTH);
    }

    function fullscreenViewport() {
        if (window.matchMedia) {
            try {
                if (window.matchMedia('(max-width: 767px)').matches) {
                    return true;
                }
            } catch (error) {}
        }

        return !!(window.innerWidth && window.innerWidth <= BOMBYX_FULLSCREEN_MAX_WIDTH);
    }

    function floatingViewport() {
        return !sidecarViewport() && !fullscreenViewport();
    }

    function programmaticInputFocusAllowed() {
        return !mobileViewport();
    }

    function shouldFocusInput(options) {
        options = options || {};
        return options.focus !== false && programmaticInputFocusAllowed();
    }

    function maybeFocusInput(input, options) {
        if (input && shouldFocusInput(options)) {
            input.focus();
        }
    }

    function isInlineMode(displayMode) {
        return displayMode === 'inline';
    }

    function isFrameMode(displayMode) {
        return displayMode === 'frame';
    }

    function isBubbleMode(displayMode) {
        return displayMode === 'bubble';
    }

    function expandedInlineMaxWidth(value) {
        var match = /^(\d+(?:\.\d+)?)px$/i.exec(text(value).trim());

        if (match) {
            return Math.max(parseFloat(match[1]), 960) + 'px';
        }

        return '100%';
    }

    function iconSvg(kind) {
        var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('focusable', 'false');

        function path(d) {
            var node = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            node.setAttribute('d', d);
            svg.appendChild(node);
        }

        if (kind === 'expand') {
            path('M8 3H3v5');
            path('M3 3l6 6');
            path('M16 3h5v5');
            path('M21 3l-6 6');
            path('M3 21l6-6');
            path('M3 16v5h5');
            path('M21 21l-6-6');
            path('M16 21h5v-5');
            return svg;
        }

        if (kind === 'restore') {
            path('M9 9H4V4');
            path('M4 4l6 6');
            path('M15 9h5V4');
            path('M20 4l-6 6');
            path('M9 15H4v5');
            path('M4 20l6-6');
            path('M15 15h5v5');
            path('M20 20l-6-6');
            return svg;
        }

        if (kind === 'mic') {
            path('M12 14a4 4 0 0 0 4-4V6a4 4 0 1 0-8 0v4a4 4 0 0 0 4 4Z');
            path('M19 10a7 7 0 0 1-14 0');
            path('M12 17v4');
            path('M8 21h8');
            return svg;
        }

        if (kind === 'check') {
            path('M20 6 9 17l-5-5');
            return svg;
        }

        if (kind === 'x') {
            path('M18 6 6 18');
            path('m6 6 12 12');
            return svg;
        }

        if (kind === 'attach') {
            path('M21.44 11.05 12 20.5a6 6 0 0 1-8.49-8.43l9.2-9.2a4 4 0 0 1 5.66 5.66l-9.2 9.2a2 2 0 0 1-2.83-2.83l8.48-8.49');
            return svg;
        }

        if (kind === 'new-chat') {
            path('M12 20h9');
            path('M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z');
            return svg;
        }

        path('M5 12h14');
        return svg;
    }

    function createIconButton(kind, label, svgFactory) {
        var button = document.createElement('button');

        button.type = 'button';
        button.className = 'bombyx-assistant__icon-button';
        button.setAttribute('aria-label', label);
        button.title = label;
        button.setAttribute('data-control-kind', kind);
        button.appendChild(svgFactory(kind));

        return button;
    }

    function useSendIcon(button) {
        var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');

        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('focusable', 'false');
        path.setAttribute('d', 'M12 19V5m0 0-6 6m6-6 6 6');
        svg.appendChild(path);

        button.textContent = '';
        button.setAttribute('aria-label', 'Send message');
        button.title = 'Send';
        button.appendChild(svg);
    }

    function feedbackIcon(kind, filled) {
        var fill = filled ? 'currentColor' : 'none';

        if (kind === 'up') {
            return '<svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path fill="' + fill + '" d="M7 10v10H4a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2h3Zm4.6-7.2c.8.1 1.4.8 1.4 1.6V9h5.1a2.4 2.4 0 0 1 2.3 3l-1.4 5.6A3.1 3.1 0 0 1 16 20h-6V9.2l.4-.4c1.1-1.2 1.9-3 2.2-4.6.1-.8.9-1.5 1.8-1.4Z"/></svg>';
        }

        return '<svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path fill="' + fill + '" d="M7 14V4H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h3Zm4.6 7.2c.8-.1 1.4-.8 1.4-1.6V15h5.1a2.4 2.4 0 0 0 2.3-3L19 6.4A3.1 3.1 0 0 0 16 4h-6v10.8l.4.4c1.1 1.2 1.9 3 2.2 4.6.1.8.9 1.5 1.8 1.4Z"/></svg>';
    }

    function storedMessages(key) {
        if (!window.localStorage) {
            return [];
        }

        try {
            var parsed = JSON.parse(localStorage.getItem(key) || '{}');
            if (!parsed || !Array.isArray(parsed.messages)) {
                return [];
            }

            return parsed.messages.filter(function (message) {
                return message
                    && (message.role === 'assistant' || message.role === 'user')
                    && text(message.content).trim() !== '';
            }).map(function (message) {
                var item = {
                    role: message.role,
                    content: text(message.content).trim()
                };

                if (item.role === 'assistant') {
                    item.messageId = text(message.messageId || '');
                    item.feedbackToken = text(message.feedbackToken || '');
                    item.sourceLinks = normalizedSourceLinks(message.sourceLinks);
                    item.feedbackRating = normalizeFeedbackRating(message.feedbackRating);
                    item.feedbackHasDetail = !!message.feedbackHasDetail;
                }

                return item;
            }).slice(-40);
        } catch (error) {
            return [];
        }
    }

    function saveStoredMessages(key, messages) {
        if (!window.localStorage) {
            return;
        }

        try {
            localStorage.setItem(key, JSON.stringify({
                version: 1,
                updatedAt: Date.now(),
                messages: messages.slice(-40)
            }));
        } catch (error) {}
    }

    function clearStoredMessages(historyKey, visitorKey, tokenKey) {
        if (!window.localStorage) {
            return;
        }

        try {
            localStorage.removeItem(historyKey);
            localStorage.removeItem(visitorKey);
            if (tokenKey) {
                localStorage.removeItem(tokenKey);
            }
        } catch (error) {}
    }

    function rememberMessage(key, history, role, content, meta) {
        var item = {
            role: role,
            content: text(content).trim()
        };

        if (!item.content) {
            return;
        }

        if (role === 'assistant' && meta) {
            item.messageId = meta.messageId || '';
            item.feedbackToken = meta.feedbackToken || '';
            item.sourceLinks = normalizedSourceLinks(meta.sourceLinks);
            item.feedbackRating = normalizeFeedbackRating(meta.feedbackRating);
            item.feedbackHasDetail = !!meta.feedbackHasDetail;
        }

        history.push(item);
        if (history.length > 40) {
            history.splice(0, history.length - 40);
        }
        saveStoredMessages(key, history);
    }

    function rememberFeedbackState(key, history, messageId, rating, hasDetail) {
        if (!messageId || !Array.isArray(history)) {
            return;
        }

        for (var index = history.length - 1; index >= 0; index -= 1) {
            if (history[index] && text(history[index].messageId) === text(messageId)) {
                history[index].feedbackRating = normalizeFeedbackRating(rating);
                history[index].feedbackHasDetail = !!hasDetail;
                saveStoredMessages(key, history);
                return;
            }
        }
    }

    function afterStableInitialRender(callback) {
        if (typeof callback !== 'function') {
            return;
        }

        if (typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(function () {
                window.requestAnimationFrame(callback);
            });
            return;
        }

        window.setTimeout(callback, 0);
    }

    function finishInitialRender(root) {
        afterStableInitialRender(function () {
            if (!root) {
                return;
            }

            if (root.classList) {
                root.classList.remove('bombyx-assistant--initializing');
            }
            if (root.dataset) {
                delete root.dataset.bombyxInitializing;
                root.dataset.bombyxReady = '1';
            }
            if (
                root.classList
                && root.dataset
                && root.classList.contains('bombyx-assistant--open')
                && root.dataset.windowMode === 'sidecar'
                && document.body
                && document.body.classList.contains('bombyx-assistant-sidecar-open')
                && !document.body.style.transition
            ) {
                document.body.style.transition = 'margin-right .22s cubic-bezier(.2, .8, .2, 1)';
            }
        });
    }

    function init(root) {
        if (root.dataset.bombyxReady === '1') {
            return;
        }
        if (root.dataset.bombyxInitializing === '1') {
            return;
        }

        var widgetKey = root.dataset.widgetKey || '';
        var statusUrl = root.dataset.restStatus || '';
        var tokensUrl = root.dataset.restTokens || '';
        var widgetTokens = parseWidgetTokens(root.dataset.widgetTokens || '{}');
        var renderedPageUrl = tokenPageUrl(root.dataset.pageUrl || '', window.location.href);
        var messageUrl = root.dataset.restMessage || '';
        var dictationUrl = root.dataset.restDictation || '';
        var leadUrl = root.dataset.restLead || '';
        var leadDismissUrl = root.dataset.restLeadDismiss || '';
        var feedbackUrl = root.dataset.restFeedback || '';
        var eventsUrl = root.dataset.restEvents || '';
        var proactiveUrl = root.dataset.restProactive || '';
        var proactiveShownUrl = root.dataset.restProactiveShown || '';
        var proactiveDismissedUrl = root.dataset.restProactiveDismissed || '';
        var parentOrigin = text(root.dataset.parentOrigin || '');
        var frameAuthToken = text(root.dataset.frameAuthToken || '');
        var framePageContext = {};
        var accent = root.dataset.accentColor || '#0e756b';
        var accentText = root.dataset.accentTextColor || '#ffffff';
        var background = root.dataset.backgroundColor || '#ffffff';
        var textColor = root.dataset.textColor || '#111827';
        var cornerStyle = root.dataset.cornerStyle || 'rounded';
        var displayMode = root.dataset.displayMode === 'inline'
            ? 'inline'
            : (root.dataset.displayMode === 'frame' ? 'frame' : 'bubble');
        var windowSize = normalizeWindowSize(root.dataset.windowSize || 'comfortable');
        var allowExpand = normalizeBoolean(root.dataset.allowExpand, true);
        var mobileMode = normalizeMobileMode(root.dataset.mobileMode || 'fullscreen');
        var openByDefault = normalizeBoolean(root.dataset.openByDefault, false);
        var showFeedback = root.dataset.showFeedback !== '0';
        var proactiveUsePageHistory = root.dataset.proactiveUsePageHistory !== '0';
        var sharedDeviceMode = root.dataset.sharedDeviceMode === '1' || root.dataset.sharedDeviceMode === 'true';
        var propertyPublic = root.dataset.propertyPublic === '1' || root.dataset.propertyPublic === 'true';
        var hostFullscreenViewport = normalizeBoolean(root.dataset.hostFullscreenViewport, fullscreenViewport());
        var hostWindowMode = '';
        var windowControlsSignature = '';
        var lastNewChatControlIntentAt = 0;
        var proactiveExcludedPaths = [];
        try {
            proactiveExcludedPaths = JSON.parse(root.dataset.proactiveExcludedPaths || '[]');
        } catch (error) {
            proactiveExcludedPaths = [];
        }
        var radius = cornerStyle === 'square' ? '0px' : (cornerStyle === 'soft' ? '8px' : '16px');
        var launcherLabel = text(root.dataset.launcherLabel || 'Ask').trim() || 'Ask';
        var assistantTitle = text(root.dataset.assistantTitle || 'Website assistant').trim() || 'Website assistant';
        var assistantAvatar = text(root.dataset.assistantAvatar || 'bombyx-face').trim() || 'bombyx-face';
        var assistantAvatarUrl = text(root.dataset.assistantAvatarUrl || '').trim();
        var assistantAvatarAlt = text(root.dataset.assistantAvatarAlt || 'Assistant avatar').trim() || 'Assistant avatar';
        var welcomeMessage = text(root.dataset.welcomeMessage || 'Hi, I can help answer questions about this website.').trim() || 'Hi, I can help answer questions about this website.';
        var questionPlaceholder = text(root.dataset.questionPlaceholder || 'Ask a question').trim() || 'Ask a question';
        var launcherFontSize = boundedNumber(root.dataset.launcherFontSize, 14, 10, 28);
        var launcherPaddingY = boundedNumber(root.dataset.launcherPaddingY, 13, 6, 28);
        var launcherPaddingX = boundedNumber(root.dataset.launcherPaddingX, 18, 8, 40);
        var inlineMaxWidth = cssLength(root.dataset.inlineMaxWidth, '840px');
        var inlinePadding = boundedNumber(root.dataset.inlinePadding, 0, 0, 48);
        var inlineMinHeight = boundedNumber(root.dataset.inlineMinHeight, 0, 0, 720);
        var inlineAlign = root.dataset.inlineAlign === 'left' || root.dataset.inlineAlign === 'right'
            ? root.dataset.inlineAlign
            : 'center';
        var visitorStorageKey = 'bombyx_visitor_id_' + widgetKey;
        var historyStorageKey = 'bombyx_chat_history_' + widgetKey;
        var conversationTokenKey = 'bombyx_conversation_token_' + widgetKey;
        var sessionInteractionKey = 'bombyx_session_interaction_' + widgetKey;
        var proactiveStorageKey = 'bombyx_proactive_state_' + widgetKey;
        var pageTrailStorageKey = 'bombyx_page_trail_' + widgetKey;
        var analyticsSessionKey = 'bombyx_analytics_session_' + widgetKey;
        var history = storedMessages(historyStorageKey);
        var selectedAttachments = [];
        var sentAttachmentPreviewUrls = [];
        var attachmentErrors = [];
        var maxAttachmentCount = 4;
        var maxAttachmentBytes = 6 * 1024 * 1024;
        var allowedAttachmentMimeTypes = {'image/png': true, 'image/jpeg': true, 'image/webp': true};
        var sessionInteraction = sessionInteractionState();
        var visitorSentMessage = !!sessionInteraction.visitorSentMessage;
        var manuallyOpened = !!sessionInteraction.manuallyOpened;
        var assistantShouldReopen = !!sessionInteraction.assistantOpen;
        var defaultOpenSuppressed = !!sessionInteraction.defaultOpenSuppressed;
        var proactiveShown = false;
        var pendingProactiveEventId = '';
        var pendingProactiveEventToken = '';
        var pendingProactivePromptText = '';
        var pendingPresenceMoment = null;
        var presenceRuntime = null;
        var parentPresenceHandoff = null;
        var lastPresenceHandoffSignatureSent = '';
        var presenceLearnMoreContext = '';
        var presenceLearnMoreSubmitting = false;
        var visibleStartedAt = document.visibilityState === 'hidden' ? 0 : Date.now();
        var activeVisibleMs = 0;
        var maxScrollDepth = 0;
        var frameMode = displayMode === 'frame';
        var sharedDeviceInactivityMs = 15 * 60 * 1000;
        var lastWidgetInteractionAt = Date.now();
        var activeLeadCard = null;
        var activeFeedbackCard = null;
        var analyticsSent = {};

        if (!widgetKey || !messageUrl || !feedbackUrl) {
            return;
        }

        root.dataset.bombyxInitializing = '1';
        root.classList.add('bombyx-assistant--initializing');

        function analyticsSessionId() {
            var fallback = 'session-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
            if (!window.sessionStorage) {
                return fallback;
            }
            try {
                var existing = sessionStorage.getItem(analyticsSessionKey);
                if (existing) {
                    return existing;
                }
                sessionStorage.setItem(analyticsSessionKey, fallback);
            } catch (error) {}
            return fallback;
        }

        function analyticsEventId(name) {
            if (window.crypto && window.crypto.randomUUID) {
                return window.crypto.randomUUID();
            }
            return 'event-' + text(name) + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
        }

        function currentConversationToken() {
            if (!window.localStorage) {
                return '';
            }
            try {
                return localStorage.getItem(conversationTokenKey) || '';
            } catch (error) {
                return '';
            }
        }

        function analyticsPositiveId(value) {
            var id = parseInt(value, 10);
            if (!isFinite(id) || id < 1) {
                return '';
            }
            return id;
        }

        function emitAssistantEvent(name, metadata, options) {
            try {
                options = options || {};
                if (!eventsUrl) {
                    return;
                }
                if (options.once && analyticsSent[name]) {
                    return;
                }
                if (options.once) {
                    analyticsSent[name] = true;
                }
                var proactivePromptEventId = analyticsPositiveId(options.proactivePromptEventId || pendingProactiveEventId);
                var messageId = analyticsPositiveId(options.messageId);
                var eventPayload = {
                    widget_key: widgetKey,
                    widget_token: widgetTokenFor('events'),
                    event_id: options.eventId || analyticsEventId(name),
                    event_name: name,
                    event_source: frameMode ? 'widget_frame' : 'wordpress_plugin',
                    visitor_id: getVisitorId(),
                    session_id: analyticsSessionId(),
                    conversation_token: currentConversationToken(),
                    page_context: options.pageContext || proactivePageContext(),
                    metadata: metadata || {},
                    occurred_at: new Date().toISOString()
                };
                if (proactivePromptEventId) {
                    eventPayload.proactive_prompt_event_id = proactivePromptEventId;
                }
                if (messageId) {
                    eventPayload.message_id = messageId;
                }
                var payload = withFrameAuth(eventPayload);
                var body = JSON.stringify(payload);
                if (options.beacon && navigator.sendBeacon) {
                    try {
                        if (navigator.sendBeacon(eventsUrl, new Blob([body], {type: 'application/json'}))) {
                            return;
                        }
                    } catch (error) {}
                }
                fetch(eventsUrl, {
                    method: 'POST',
                    credentials: 'same-origin',
                    keepalive: !!options.keepalive,
                    headers: {
                        'Accept': 'application/json',
                        'Content-Type': 'application/json'
                    },
                    body: body
                }).catch(function () {});
            } catch (error) {}
        }

        root.addEventListener('bombyx:source-link-clicked', function (event) {
            emitAssistantEvent('source_link_clicked', {
                link_url: event.detail && event.detail.href ? event.detail.href : '',
                link_label: event.detail && event.detail.label ? event.detail.label : ''
            });
        });

        root.dataset.windowSize = windowSize;
        root.dataset.windowMode = normalizeWindowMode(root.dataset.windowMode || windowSize);
        root.dataset.allowExpand = allowExpand ? '1' : '0';
        root.dataset.mobileMode = mobileMode;
        var assistantViewportSyncQueued = false;
        var stableAssistantViewportHeight = 0;
        var stableAssistantViewportWidth = 0;

        function roundedViewportValue(value) {
            return value && isFinite(value) ? Math.max(1, Math.round(value)) : 0;
        }

        function layoutViewportHeightValue() {
            return roundedViewportValue(window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0);
        }

        function layoutViewportWidthValue() {
            return roundedViewportValue(window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 0);
        }

        function visualViewportHeightValue() {
            var viewport = window.visualViewport;
            return roundedViewportValue(viewport && viewport.height ? viewport.height : 0);
        }

        function stableFrameFullscreenViewportHeightValue(layoutHeight, visualHeight) {
            var layoutWidth = layoutViewportWidthValue();

            if (!layoutHeight) {
                return visualHeight || 0;
            }

            if (!stableAssistantViewportHeight
                || Math.abs(layoutHeight - stableAssistantViewportHeight) > 160
                || Math.abs(layoutWidth - stableAssistantViewportWidth) > 48) {
                stableAssistantViewportHeight = layoutHeight;
                stableAssistantViewportWidth = layoutWidth;
            }

            if (document.activeElement === input && visualHeight && stableAssistantViewportHeight - visualHeight > 160) {
                return visualHeight;
            }

            return stableAssistantViewportHeight;
        }

        function assistantViewportHeightValue() {
            var layoutHeight = layoutViewportHeightValue();
            var visualHeight = visualViewportHeightValue();
            var height = frameMode && currentWindowMode() === 'fullscreen'
                ? stableFrameFullscreenViewportHeightValue(layoutHeight, visualHeight)
                : (visualHeight || layoutHeight);

            return height ? height + 'px' : '';
        }

        function syncAssistantViewportHeight() {
            var value = assistantViewportHeightValue();

            if (!value) {
                return;
            }

            root.style.setProperty('--bombyx-assistant-viewport-height', value);

            if (frameMode && document.body && document.body.style) {
                document.body.style.setProperty('--bombyx-assistant-viewport-height', value);
            }

            if (document.documentElement && document.documentElement.style) {
                document.documentElement.style.setProperty('--bombyx-assistant-viewport-height', value);
            }
        }

        function scheduleAssistantViewportSync() {
            if (assistantViewportSyncQueued) {
                return;
            }

            assistantViewportSyncQueued = true;

            var run = function () {
                assistantViewportSyncQueued = false;
                syncAssistantViewportHeight();
            };

            if (window.requestAnimationFrame) {
                window.requestAnimationFrame(run);
            } else {
                window.setTimeout(run, 0);
            }
        }

        function postParentMessage(type, payload) {
            if (!frameMode || !parentOrigin || !window.parent || window.parent === window) {
                return;
            }

            try {
                var message = payload && typeof payload === 'object'
                    ? payload
                    : {};
                message.type = type;
                window.parent.postMessage(message, parentOrigin);
            } catch (error) {}
        }

        function postResizeModeToParent(mode, autoFullscreen) {
            postParentMessage('bombyx:resize-mode', {
                mode: normalizeWindowMode(mode),
                auto_viewport: autoFullscreen === undefined
                    ? root.dataset.autoFullscreen === '1'
                    : !!autoFullscreen
            });
        }

        function configuredDefaultMode() {
            return windowSize;
        }

        function defaultOpenMode() {
            if (frameMode && hostWindowMode) {
                return hostWindowMode;
            }

            if (mobileMode === 'half' && !isInlineMode(displayMode) && (frameMode ? hostWindowMode === 'half' : fullscreenViewport())) {
                return 'half';
            }

            if (autoFullscreenViewport() && !isInlineMode(displayMode)) {
                return 'fullscreen';
            }

            if (sidecarViewport() && isBubbleMode(displayMode) && !frameMode) {
                return 'sidecar';
            }

            return configuredDefaultMode();
        }

        function restoredFrameMode() {
            if (!frameMode) {
                return defaultOpenMode();
            }

            if (hostWindowMode && hostWindowMode !== 'fullscreen') {
                return hostWindowMode;
            }

            if (sidecarViewport() && isBubbleMode(displayMode)) {
                return 'sidecar';
            }

            return configuredDefaultMode();
        }

        function currentWindowMode() {
            return normalizeWindowMode(root.dataset.windowMode || configuredDefaultMode());
        }

        function mobileFullscreenActive() {
            return mobileMode === 'fullscreen'
                && !isInlineMode(displayMode)
                && autoFullscreenViewport();
        }

        function autoFullscreenViewport() {
            return mobileMode === 'fullscreen' && (frameMode ? hostFullscreenViewport : fullscreenViewport());
        }

        function canShowExpandControl() {
            return allowExpand
                && !isInlineMode(displayMode)
                && (!autoFullscreenViewport()
                    || (currentWindowMode() === 'fullscreen' && root.dataset.autoFullscreen !== '1'));
        }

        function shouldShowMinimizeControl(displayMode, frameMode, mode, defaultMode) {
            if (isInlineMode(displayMode)) {
                return mode !== defaultMode;
            }

            if (frameMode) {
                return mode === 'sidecar' || mode === 'fullscreen' || mode === 'half';
            }

            return true;
        }

        function applyDocumentSidecarOffset(active) {
            if (!isBubbleMode(displayMode) || frameMode || isInlineMode(displayMode)) {
                return;
            }

            var body = document.body;
            if (!body) {
                return;
            }

            if (active) {
                if (!body.hasAttribute('data-bombyx-sidecar-previous-padding-right')) {
                    body.setAttribute('data-bombyx-sidecar-previous-padding-right', body.style.paddingRight || '');
                }

                if (!body.hasAttribute('data-bombyx-sidecar-previous-margin-right')) {
                    body.setAttribute('data-bombyx-sidecar-previous-margin-right', body.style.marginRight || '');
                }

                if (!body.hasAttribute('data-bombyx-sidecar-previous-transition')) {
                    body.setAttribute('data-bombyx-sidecar-previous-transition', body.style.transition || '');
                }

                body.classList.add('bombyx-assistant-sidecar-open');
                body.style.setProperty('--bombyx-assistant-sidecar-width', BOMBYX_SIDECAR_WIDTH);
                body.style.marginRight = BOMBYX_SIDECAR_WIDTH;

                if (!body.style.transition && !(root.classList && root.classList.contains('bombyx-assistant--initializing'))) {
                    body.style.transition = 'margin-right .22s cubic-bezier(.2, .8, .2, 1)';
                }

                return;
            }

            if (body.hasAttribute('data-bombyx-sidecar-previous-padding-right')) {
                body.style.paddingRight = body.getAttribute('data-bombyx-sidecar-previous-padding-right') || '';
                body.removeAttribute('data-bombyx-sidecar-previous-padding-right');
            }

            if (body.hasAttribute('data-bombyx-sidecar-previous-margin-right')) {
                body.style.marginRight = body.getAttribute('data-bombyx-sidecar-previous-margin-right') || '';
                body.removeAttribute('data-bombyx-sidecar-previous-margin-right');
            }

            if (body.hasAttribute('data-bombyx-sidecar-previous-transition')) {
                body.style.transition = body.getAttribute('data-bombyx-sidecar-previous-transition') || '';
                body.removeAttribute('data-bombyx-sidecar-previous-transition');
            }

            body.classList.remove('bombyx-assistant-sidecar-open');
        }

        function openAssistantPanel(options) {
            options = options || {};
            var wasOpen = isPanelOpen(panel);
            setWindowMode(defaultOpenMode(), {notifyParent: false, autoViewport: autoFullscreenViewport() && !isInlineMode(displayMode)});
            setPanelOpen(panel, launcher, input, true, options);
            applyDocumentSidecarOffset(currentWindowMode() === 'sidecar');
            markAssistantOpen();
            if (wasOpen) {
                return;
            }
            emitAssistantEvent('assistant_opened', {
                open_reason: options.openReason || (pendingProactiveEventId ? 'proactive' : 'launcher'),
                window_mode: currentWindowMode(),
                mobile_mode: mobileMode
            });
        }

        function closeAssistantPanel(reason, options) {
            options = options || {};
            if (!isPanelOpen(panel)) {
                return;
            }
            applyDocumentSidecarOffset(false);
            markAssistantClosed();
            if (options.suppressDefaultOpen !== false) {
                markDefaultOpenSuppressed();
            }
            emitAssistantEvent('assistant_closed', {
                close_reason: reason || 'close',
                window_mode: currentWindowMode(),
                mobile_mode: mobileMode
            });
            setPanelOpen(panel, launcher, input, false, options);
        }

        function withFrameAuth(payload) {
            payload = payload || {};
            if (frameAuthToken) {
                payload.frame_auth_token = frameAuthToken;
            }

            return payload;
        }

        function leadClientErrors(values, fields) {
            var errors = {};
            fields.forEach(function (field) {
                var key = field.key || '';
                var value = text(values[key] || '').trim();
                if (field.required && !value) {
                    errors[key] = key === 'name' ? 'Enter your name.' : 'Enter a valid email address.';
                }
                if (key === 'email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
                    errors[key] = 'Enter a valid email address.';
                }
                if (key === 'phone' && value && value.replace(/\D+/g, '').length < 7) {
                    errors[key] = 'Enter a valid phone number, or leave it blank.';
                }
            });
            return errors;
        }

        function showLeadErrors(card, errors) {
            card.querySelectorAll('.bombyx-assistant__lead-error').forEach(function (node) {
                node.textContent = '';
            });
            card.querySelectorAll('.bombyx-assistant__lead-input').forEach(function (input) {
                input.removeAttribute('aria-invalid');
            });
            Object.keys(errors || {}).forEach(function (key) {
                key = String(key || '').replace(/^lead\./, '');
                var input = card.querySelector('[name="lead[' + key + ']"]');
                var error = card.querySelector('[data-lead-error="' + key + '"]');
                if (input) {
                    input.setAttribute('aria-invalid', 'true');
                }
                if (error) {
                    error.textContent = Array.isArray(errors[key]) ? text(errors[key][0]) : text(errors[key]);
                }
            });
        }

        function renderLeadCard(config) {
            if (!leadUrl || !config || !config.show_card) {
                return;
            }
            var fields = Array.isArray(config.fields) ? config.fields : [];
            if (!fields.length) {
                return;
            }
            removeActiveLeadCard({focusInput: false});

            var card = document.createElement('form');
            card.className = 'bombyx-assistant__lead-card';
            card.noValidate = true;
            emitAssistantEvent('lead_card_shown', {lead_mode: 'structured_card'});

            var header = document.createElement('div');
            header.className = 'bombyx-assistant__lead-card-header';

            var title = document.createElement('div');
            title.className = 'bombyx-assistant__lead-card-title';
            title.textContent = text(config.title || 'Send your details');
            header.appendChild(title);

            var dismissButton = document.createElement('button');
            dismissButton.className = 'bombyx-assistant__lead-dismiss';
            dismissButton.type = 'button';
            dismissButton.setAttribute('aria-label', 'Dismiss contact form');
            dismissButton.title = 'Not right now';
            dismissButton.appendChild(iconSvg('x'));
            header.appendChild(dismissButton);
            card.appendChild(header);

            var description = document.createElement('p');
            description.className = 'bombyx-assistant__lead-card-description';
            description.textContent = text(config.description || "We'll include this chat so you don't have to repeat yourself.");
            card.appendChild(description);

            fields.forEach(function (field) {
                var key = text(field.key || '').trim();
                if (!key) {
                    return;
                }
                var wrap = document.createElement('label');
                wrap.className = 'bombyx-assistant__lead-field';
                var label = document.createElement('span');
                label.className = 'bombyx-assistant__lead-label';
                label.textContent = text(field.label || key) + (field.required ? '' : ' (optional)');
                var input = document.createElement('input');
                input.className = 'bombyx-assistant__lead-input';
                input.name = 'lead[' + key + ']';
                input.type = field.type || 'text';
                input.autocomplete = field.autocomplete || '';
                input.placeholder = field.placeholder || '';
                input.required = !!field.required;
                var error = document.createElement('span');
                error.className = 'bombyx-assistant__lead-error';
                error.setAttribute('data-lead-error', key);
                wrap.appendChild(label);
                wrap.appendChild(input);
                wrap.appendChild(error);
                card.appendChild(wrap);
            });

            var submitButton = document.createElement('button');
            submitButton.className = 'bombyx-assistant__lead-submit';
            submitButton.type = 'submit';
            submitButton.textContent = text(config.submit_label || 'Send details');
            card.appendChild(submitButton);

            dismissButton.addEventListener('click', function (event) {
                event.preventDefault();
                removeActiveLeadCard({focusInput: false});
                if (!leadDismissUrl) {
                    return;
                }
                var sendDismiss = function () {
                    var visitorId = getVisitorId();
                    var conversationToken = window.localStorage ? localStorage.getItem(conversationTokenKey) || '' : '';
                    return fetch(leadDismissUrl, {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: {
                            'Accept': 'application/json',
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify(withFrameAuth({
                            widget_key: widgetKey,
                            widget_token: widgetTokenFor('lead'),
                            visitor_id: visitorId,
                            conversation_token: conversationToken,
                            page_url: renderedPageUrl
                        }))
                    }).then(function (response) {
                        if (response.status >= 400) {
                            throw new Error('lead_dismiss_failed');
                        }
                    });
                };
                refreshWidgetTokens()
                    .then(sendDismiss)
                    .catch(function () {
                        return refreshWidgetTokens().then(sendDismiss).catch(function () {});
                    });
            });

            card.addEventListener('submit', function (event) {
                event.preventDefault();
                var values = {};
                fields.forEach(function (field) {
                    values[field.key] = text((card.querySelector('[name="lead[' + field.key + ']"]') || {}).value || '').trim();
                });
                var errors = leadClientErrors(values, fields);
                showLeadErrors(card, errors);
                if (Object.keys(errors).length) {
                    return;
                }

                submitButton.disabled = true;
                submitButton.textContent = 'Sending...';
                refreshWidgetTokens().then(function () {
                    var visitorId = getVisitorId();
                    var conversationToken = window.localStorage ? localStorage.getItem(conversationTokenKey) || '' : '';
                    return fetch(leadUrl, {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: {
                            'Accept': 'application/json',
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify(withFrameAuth({
                            widget_key: widgetKey,
                            widget_token: widgetTokenFor('lead'),
                            visitor_id: visitorId,
                            conversation_token: conversationToken,
                            page_url: renderedPageUrl,
                            lead: values
                        }))
                    });
                }).then(function (response) {
                    return response.json().catch(function () {
                        return {};
                    }).then(function (data) {
                        data.__status = response.status;
                        return data;
                    });
                }).then(function (data) {
                    if (data.__status === 422) {
                        showLeadErrors(card, data.errors || {});
                        return;
                    }
                    if (data.__status >= 400) {
                        showLeadErrors(card, {email: data.message || 'Please check the highlighted fields.'});
                        return;
                    }
                    if (data.visitor_id && window.localStorage) {
                        localStorage.setItem(visitorStorageKey, data.visitor_id);
                    }
                    if (data.conversation_token && window.localStorage) {
                        localStorage.setItem(conversationTokenKey, data.conversation_token);
                    }
                    emitAssistantEvent('lead_submitted', {lead_mode: 'structured_card'});
                    removeActiveLeadCard({focusInput: false});
                    var answer = text(data.answer || 'Thank you, we received your contact information and will follow up.');
                    addBubble(messages, answer, 'assistant', {
                        messageId: data.message_id,
                        feedbackToken: data.feedback_token,
                        feedbackUrl: feedbackUrl,
                        widgetKey: widgetKey,
                        widgetToken: widgetTokenFor('feedback'),
                        frameAuthToken: frameAuthToken,
                        pageUrl: renderedPageUrl,
                        showFeedback: false,
                        sourceLinks: []
                    });
                    rememberMessage(historyStorageKey, history, 'assistant', answer);
                }).catch(function () {
                    showLeadErrors(card, {email: 'Please try again.'});
                }).finally(function () {
                    if (card.isConnected) {
                        submitButton.disabled = false;
                        submitButton.textContent = text(config.submit_label || 'Send details');
                    }
                });
            });

            messages.appendChild(card);
            activeLeadCard = card;
            setLeadCaptureActive(true);
            scrollMessagesToBottom(messages);
        }

        function isLeadCaptureOnlyAnswer(answer, config) {
            if (!config || !config.show_card) {
                return false;
            }

            var normalized = text(answer).trim().replace(/\s+/g, ' ').toLowerCase();

            return normalized === 'sure, share your details below and the team will follow up.'
                || normalized === 'i can send this to the right person.';
        }

        function frameStatusQuery() {
            var query = '?widget_key=' + encodeURIComponent(widgetKey)
                + '&widget_token=' + encodeURIComponent(widgetTokenFor('status'))
                + '&page_url=' + encodeURIComponent(renderedPageUrl);

            if (frameAuthToken) {
                query += '&frame_auth_token=' + encodeURIComponent(frameAuthToken);
            }

            return query;
        }

        function applyFramePageContext(data) {
            if (!frameMode || !data || typeof data !== 'object') {
                return;
            }

            var context = data.page_context && typeof data.page_context === 'object'
                ? data.page_context
                : {};
            var pageUrl = contextUrl(context.page_url || '');

            framePageContext = {
                page_url: pageUrl,
                page_title: redactTitle(context.page_title || ''),
                referrer: contextUrl(context.referrer || ''),
                active_ms: boundedNumber(context.active_ms, 0, 0, 86400000),
                max_scroll_depth: boundedNumber(context.max_scroll_depth, 0, 0, 100),
                page_trail: Array.isArray(context.page_trail) ? context.page_trail.slice(0, 10) : []
            };

            if (pageUrl) {
                renderedPageUrl = pageUrl;
            }
            if (data.visitor_id && window.localStorage) {
                try {
                    localStorage.setItem(visitorStorageKey, text(data.visitor_id).slice(0, 100));
                } catch (error) {}
            }
        }

        installAssistantLinkNavigation(root);
        root.style.setProperty('--bombyx-assistant-accent', accent);
        root.style.setProperty('--bombyx-assistant-accent-text', accentText);
        root.style.setProperty('--bombyx-assistant-background', background);
        root.style.setProperty('--bombyx-assistant-text', textColor);
        root.style.setProperty('--bombyx-assistant-radius', radius);
        root.style.setProperty('--bombyx-assistant-launcher-font-size', launcherFontSize + 'px');
        root.style.setProperty('--bombyx-assistant-launcher-padding-y', launcherPaddingY + 'px');
        root.style.setProperty('--bombyx-assistant-launcher-padding-x', launcherPaddingX + 'px');
        root.style.setProperty('--bombyx-assistant-inline-max-width', inlineMaxWidth);
        root.style.setProperty('--bombyx-assistant-inline-padding', inlinePadding + 'px');
        root.style.setProperty('--bombyx-assistant-inline-min-height', inlineMinHeight ? inlineMinHeight + 'px' : '0px');
        root.style.setProperty('--bombyx-assistant-inline-expanded-max-width', expandedInlineMaxWidth(inlineMaxWidth));
        root.style.setProperty('--bombyx-assistant-inline-expanded-min-height', Math.max(inlineMinHeight, 640) + 'px');
        if (displayMode === 'inline') {
            root.style.alignItems = inlineAlign === 'left'
                ? 'flex-start'
                : (inlineAlign === 'right' ? 'flex-end' : 'center');
            root.style.boxSizing = 'border-box';
            root.style.display = 'flex';
            root.style.flexDirection = 'column';
            root.style.maxWidth = 'none';
            root.style.margin = '24px 0';
            root.style.padding = inlinePadding + 'px';
            root.style.width = '100%';
        } else if (frameMode) {
            root.style.boxSizing = 'border-box';
            root.style.display = 'flex';
            root.style.height = '100%';
            root.style.margin = '0';
            root.style.padding = '0';
            root.style.width = '100%';
        }
        syncAssistantViewportHeight();

        var pendingParentWindowModeKey = '';

        function applyWindowMode(nextMode, nextAutoFullscreen) {
            pendingParentWindowModeKey = '';
            root.dataset.windowMode = nextMode;
            root.dataset.autoFullscreen = nextAutoFullscreen;
            updateHeaderControls();
        }

        function afterParentShellModeFrame(callback) {
            if (typeof callback !== 'function') {
                return;
            }

            if (window.requestAnimationFrame) {
                window.requestAnimationFrame(function () {
                    window.requestAnimationFrame(callback);
                });
                return;
            }

            window.setTimeout(callback, 0);
        }

        function setWindowMode(mode, options) {
            options = options || {};

            var nextMode = normalizeWindowMode(mode);

            if (isInlineMode(displayMode) && (nextMode === 'fullscreen' || nextMode === 'sidecar' || nextMode === 'half')) {
                nextMode = configuredDefaultMode();
            }

            var nextAutoFullscreen = nextMode === 'fullscreen' && options.autoViewport ? '1' : '0';
            if (currentWindowMode() === nextMode && root.dataset.autoFullscreen === nextAutoFullscreen) {
                return;
            }

            if (frameMode && options.notifyParent !== false) {
                var parentWindowModeKey = nextMode + ':' + nextAutoFullscreen;
                pendingParentWindowModeKey = parentWindowModeKey;
                postResizeModeToParent(nextMode, nextAutoFullscreen === '1');
                afterParentShellModeFrame(function () {
                    if (pendingParentWindowModeKey !== parentWindowModeKey) {
                        return;
                    }

                    if (currentWindowMode() === nextMode && root.dataset.autoFullscreen === nextAutoFullscreen) {
                        pendingParentWindowModeKey = '';
                        return;
                    }

                    applyWindowMode(nextMode, nextAutoFullscreen);
                });
                return;
            }

            applyWindowMode(nextMode, nextAutoFullscreen);
        }

        function restoreWindowMode(options) {
            setWindowMode(restoredFrameMode(), options);
        }

        function expandWindowMode() {
            setWindowMode('fullscreen');
        }

        function minimizeAssistant() {
            if (pendingProactiveEventId) {
                markProactiveDismissed();
                clearProactiveState();
            }

            if (isInlineMode(displayMode)) {
                restoreWindowMode({notifyParent: false});
                maybeFocusInput(input);
                return;
            }

            closeAssistantPanel('minimize', {focus: false});
            if (frameMode) {
                restoreWindowMode({notifyParent: false});
            } else {
                setWindowMode(defaultOpenMode(), {notifyParent: false});
            }

            if (frameMode) {
                postParentMessage('bombyx:minimize');
                return;
            }

            setPanelOpen(panel, launcher, input, false);
        }

        function markNewChatControlIntent() {
            lastNewChatControlIntentAt = Date.now();
        }

        function shouldAcceptNewChatClick(event) {
            if (event && event.detail === 0) {
                return true;
            }

            return Date.now() - lastNewChatControlIntentAt <= 1500;
        }

        function updateHeaderControls() {
            if (!windowControls) {
                return;
            }

            var mode = currentWindowMode();
            var showExpandControl = canShowExpandControl();
            var showMinimizeControl = shouldShowMinimizeControl(displayMode, frameMode, mode, configuredDefaultMode());
            var signature = [
                mode,
                showExpandControl ? 'expand' : 'no-expand',
                showMinimizeControl ? 'minimize' : 'no-minimize',
                root.dataset.autoFullscreen || '0',
                hostFullscreenViewport ? 'host-fullscreen-viewport' : 'host-contained-viewport'
            ].join('|');
            if (signature === windowControlsSignature) {
                return;
            }

            windowControlsSignature = signature;
            windowControls.textContent = '';

            var newChatButton = createIconButton('new-chat', 'New chat', iconSvg);
            newChatButton.addEventListener('pointerdown', markNewChatControlIntent, {passive: true});
            newChatButton.addEventListener('touchstart', markNewChatControlIntent, {passive: true});
            newChatButton.addEventListener('click', function (event) {
                if (!shouldAcceptNewChatClick(event)) {
                    event.preventDefault();
                    return;
                }

                setNewChatConfirmOpen(true);
            });
            newChatButton.addEventListener('keydown', function (event) {
                if (event.key !== 'Enter' && event.key !== ' ') {
                    return;
                }

                event.preventDefault();
                setNewChatConfirmOpen(true);
            });
            windowControls.appendChild(newChatButton);

            if (showExpandControl) {
                var expandLabel = mode === 'fullscreen'
                    ? 'Restore chat size'
                    : 'Expand chat';
                var expandButton = createIconButton(mode === 'fullscreen' ? 'restore' : 'expand', expandLabel, iconSvg);
                var lastPointerExpandAt = 0;
                var activateExpandButton = function () {
                    if (currentWindowMode() === 'fullscreen') {
                        restoreWindowMode();
                        return;
                    }

                    expandWindowMode();
                };
                expandButton.addEventListener('pointerup', function (event) {
                    if (event.button && event.button !== 0) {
                        return;
                    }

                    lastPointerExpandAt = Date.now();
                    activateExpandButton();
                });
                expandButton.addEventListener('click', function (event) {
                    if (lastPointerExpandAt && Date.now() - lastPointerExpandAt < 500) {
                        event.preventDefault();
                        return;
                    }

                    activateExpandButton();
                });
                windowControls.appendChild(expandButton);
            }

            if (showMinimizeControl) {
                var minimizeLabel = isInlineMode(displayMode)
                    ? 'Restore original chat size'
                    : 'Minimize chat';
                var minimizeButton = createIconButton('minimize', minimizeLabel, iconSvg);
                minimizeButton.addEventListener('click', function () {
                    minimizeAssistant();
                });
                windowControls.appendChild(minimizeButton);
            }
        }

        function handleViewportModeChange(options) {
            options = options || {};
            var shouldAutoFullscreen = autoFullscreenViewport();

            if (!isInlineMode(displayMode) && isPanelOpen(panel)) {
                var mode = currentWindowMode();

                if (mode !== 'fullscreen' || shouldAutoFullscreen || root.dataset.autoFullscreen === '1') {
                    setWindowMode(defaultOpenMode(), {autoViewport: shouldAutoFullscreen});
                }

                applyDocumentSidecarOffset(currentWindowMode() === 'sidecar');
            }

            if (!isPanelOpen(panel)) {
                applyDocumentSidecarOffset(false);
            }

            if (shouldAutoFullscreen && currentWindowMode() !== 'fullscreen' && !isInlineMode(displayMode)) {
                setWindowMode('fullscreen', {autoViewport: true});
            }

            updateHeaderControls();

            if (frameMode) {
                return;
            }
        }

        var launcher = null;

        if (isBubbleMode(displayMode)) {
            launcher = document.createElement('button');
            launcher.type = 'button';
            launcher.className = 'bombyx-assistant__launcher';
            launcher.dataset.assistantAvatar = assistantAvatar;
            launcher.appendChild(createAssistantAvatar({
                __assistantAvatarUrl: assistantAvatarUrl,
                __assistantAvatarAlt: assistantAvatarAlt
            }, 'bombyx-assistant__launcher-avatar'));
            var launcherLabelNode = document.createElement('span');
            launcherLabelNode.className = 'bombyx-assistant__launcher-label';
            launcherLabelNode.textContent = launcherLabel;
            launcher.appendChild(launcherLabelNode);
            launcher.setAttribute('aria-expanded', 'false');
        }

        var panel = document.createElement('section');
        panel.className = 'bombyx-assistant__panel';
        panel.setAttribute('aria-label', assistantTitle);
        panel.hidden = isBubbleMode(displayMode);
        if (isInlineMode(displayMode)) {
            panel.style.width = '100%';
        }

        var header = document.createElement('div');
        header.className = 'bombyx-assistant__header';
        var title = document.createElement('span');
        title.className = 'bombyx-assistant__title';
        title.textContent = assistantTitle;
        var windowControls = document.createElement('div');
        windowControls.className = 'bombyx-assistant__window-controls';
        header.appendChild(title);
        header.appendChild(windowControls);

        var messages = document.createElement('div');
        messages.className = 'bombyx-assistant__messages';
        messages.setAttribute('aria-live', 'polite');
        messages.__assistantAvatarKey = assistantAvatar;
        messages.__assistantAvatarUrl = assistantAvatarUrl;
        messages.__assistantAvatarAlt = assistantAvatarAlt;
        if (history.length) {
            history.forEach(function (message) {
                addBubble(messages, message.content, message.role, message.role === 'assistant'
                    ? feedbackMetaForStoredMessage(message, {
                        feedbackUrl: feedbackUrl,
                        widgetKey: widgetKey,
                        widgetTokens: widgetTokens,
                        frameAuthToken: frameAuthToken,
                        pageUrl: renderedPageUrl,
                        showFeedback: showFeedback,
                        onFeedbackOpen: setFeedbackCaptureActive,
                        onFeedbackClose: clearFeedbackCaptureActive,
                        onFeedbackStateChanged: function (rating, hasDetail) {
                            rememberFeedbackState(historyStorageKey, history, message.messageId, rating, hasDetail);
                        }
                    })
                    : null);
            });
        } else {
            addBubble(messages, welcomeMessage, 'assistant');
        }

        var form = document.createElement('form');
        form.className = 'bombyx-assistant__form';
        var attachmentTray = document.createElement('div');
        attachmentTray.className = 'bombyx-assistant__attachment-tray';
        attachmentTray.hidden = true;
        var formRow = document.createElement('div');
        formRow.className = 'bombyx-assistant__input-row';
        var input = document.createElement('textarea');
        input.rows = propertyPublic ? 1 : 2;
        input.required = false;
        input.autocomplete = 'off';
        input.placeholder = questionPlaceholder;
        input.setAttribute('aria-label', propertyPublic ? 'Ask a question about this home' : 'Ask a question');
        var attachmentInput = document.createElement('input');
        attachmentInput.type = 'file';
        attachmentInput.accept = 'image/png,image/jpeg,image/webp';
        attachmentInput.multiple = true;
        attachmentInput.hidden = true;
        var attachButton = document.createElement('button');
        attachButton.type = 'button';
        attachButton.className = 'bombyx-assistant__attach-button';
        attachButton.setAttribute('aria-label', 'Attach image');
        attachButton.title = 'Attach image';
        attachButton.textContent = '+';
        var submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'bombyx-assistant__send-button';
        useSendIcon(submit);
        submit.hidden = true;
        var disclosure = document.createElement('div');
        disclosure.className = 'bombyx-assistant__disclosure';
        disclosure.setAttribute('role', 'note');
        var disclosureText = document.createElement('span');
        disclosureText.textContent = 'I do my best, but I can get things wrong.';
        var disclosureTooltipWrap = document.createElement('span');
        disclosureTooltipWrap.className = 'bombyx-assistant__disclosure-tooltip-wrap';
        var disclosureButton = document.createElement('button');
        disclosureButton.type = 'button';
        disclosureButton.className = 'bombyx-assistant__disclosure-info';
        disclosureButton.setAttribute('aria-label', 'More about AI answers');
        var disclosureTooltip = document.createElement('span');
        disclosureTooltip.id = 'bombyx-assistant-disclosure-tooltip-' + text(widgetKey || displayMode || 'widget').replace(/[^a-z0-9_-]/ig, '');
        disclosureButton.setAttribute('aria-describedby', disclosureTooltip.id);
        disclosureButton.textContent = 'i';
        disclosureTooltip.className = 'bombyx-assistant__disclosure-tooltip';
        disclosureTooltip.setAttribute('role', 'tooltip');
        disclosureTooltip.textContent = propertyPublic
            ? 'I use records the owner shared, but I may misread or miss a detail. Check the linked records and ask the right professional before making an important decision.'
            : 'I answer from information this organization shared, but I may misunderstand a question or miss a detail. For anything important, check with the organization.';
        disclosureTooltipWrap.appendChild(disclosureButton);
        disclosureTooltipWrap.appendChild(disclosureTooltip);
        disclosure.appendChild(disclosureText);
        disclosure.appendChild(disclosureTooltipWrap);
        var footerMeta = document.createElement('div');
        footerMeta.className = 'bombyx-assistant__footer-meta';
        footerMeta.appendChild(disclosure);

        var newChatOverlay = document.createElement('div');
        newChatOverlay.className = 'bombyx-assistant__new-chat-overlay';
        newChatOverlay.hidden = true;
        var newChatDialog = document.createElement('div');
        newChatDialog.className = 'bombyx-assistant__new-chat-dialog';
        newChatDialog.setAttribute('role', 'dialog');
        newChatDialog.setAttribute('aria-modal', 'true');
        newChatDialog.setAttribute('aria-labelledby', 'bombyx-assistant-new-chat-title-' + text(widgetKey || displayMode || 'widget').replace(/[^a-z0-9_-]/ig, ''));
        var newChatTitle = document.createElement('h2');
        newChatTitle.id = newChatDialog.getAttribute('aria-labelledby');
        newChatTitle.textContent = 'Start a new chat?';
        var newChatBody = document.createElement('p');
        newChatBody.textContent = 'This clears this conversation on this device.';
        var newChatActions = document.createElement('div');
        newChatActions.className = 'bombyx-assistant__new-chat-actions';
        var newChatCancel = document.createElement('button');
        newChatCancel.type = 'button';
        newChatCancel.className = 'bombyx-assistant__new-chat-cancel';
        newChatCancel.textContent = 'Cancel';
        var newChatConfirmButton = document.createElement('button');
        newChatConfirmButton.type = 'button';
        newChatConfirmButton.className = 'bombyx-assistant__new-chat-confirm';
        newChatConfirmButton.textContent = 'New chat';
        newChatActions.appendChild(newChatCancel);
        newChatActions.appendChild(newChatConfirmButton);
        newChatDialog.appendChild(newChatTitle);
        newChatDialog.appendChild(newChatBody);
        newChatDialog.appendChild(newChatActions);
        newChatOverlay.appendChild(newChatDialog);

        function appendPayload(formData, payload) {
            Object.keys(payload || {}).forEach(function (key) {
                var value = payload[key];
                if (value === undefined || value === null) {
                    return;
                }
                if (typeof value === 'object') {
                    formData.append(key, JSON.stringify(value));
                    return;
                }
                formData.append(key, String(value));
            });
        }

        function hasAllowedAttachment(file) {
            return !!(file && allowedAttachmentMimeTypes[text(file.type).toLowerCase()]);
        }

        function attachmentKey(file) {
            return [text(file.name), String(file.size || 0), String(file.lastModified || 0)].join('::');
        }

        function newAttachmentId() {
            return 'attachment-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
        }

        function createAttachmentItem(file) {
            return {
                id: newAttachmentId(),
                file: file,
                previewUrl: URL.createObjectURL(file),
                status: 'ready'
            };
        }

        function attachmentFile(item) {
            return item && item.file ? item.file : item;
        }

        function revokeAttachmentItem(item) {
            if (item && item.previewUrl) {
                try {
                    URL.revokeObjectURL(item.previewUrl);
                } catch (error) {}
                item.previewUrl = '';
            }
        }

        function revokeSentAttachmentPreviewUrls() {
            sentAttachmentPreviewUrls.forEach(function (url) {
                try {
                    URL.revokeObjectURL(url);
                } catch (error) {}
            });
            sentAttachmentPreviewUrls = [];
        }

        function formatAttachmentSize(file) {
            var size = Math.max(0, Number(file && file.size || 0));
            if (size >= 1024 * 1024) {
                return (size / (1024 * 1024)).toFixed(size >= 10 * 1024 * 1024 ? 0 : 1) + ' MB';
            }
            return Math.max(1, Math.round(size / 1024)) + ' KB';
        }

        function attachmentTotalBytes(files) {
            return (Array.isArray(files) ? files : []).reduce(function (total, item) {
                var file = attachmentFile(item);
                return total + Math.max(0, Number(file && file.size || 0));
            }, 0);
        }

        function syncAttachmentInput() {
            if (!attachmentInput) {
                return;
            }

            if (typeof DataTransfer !== 'function') {
                return;
            }

            try {
                var dt = new DataTransfer();
                selectedAttachments.forEach(function (item) { dt.items.add(item.file); });
                attachmentInput.files = dt.files;
            } catch (error) {
                // Form submission uses selectedAttachments directly. File input sync is best effort only.
            }
        }

        function clearAttachments(options) {
            options = options || {};
            if (!options.preservePreviewUrls) {
                selectedAttachments.forEach(revokeAttachmentItem);
            }
            selectedAttachments = [];
            attachmentErrors = [];
            attachmentInput.value = '';
            syncAttachmentInput();
            renderAttachmentTray();
            updateSubmitVisibility();
        }

        function removeAttachmentAt(index) {
            var item = selectedAttachments[index];
            revokeAttachmentItem(item);
            selectedAttachments.splice(index, 1);
            syncAttachmentInput();
            renderAttachmentTray();
            updateSubmitVisibility();
        }

        function renderAttachmentTray() {
            attachmentTray.innerHTML = '';
            var hasItems = selectedAttachments.length > 0;
            var hasErrors = attachmentErrors.length > 0;
            attachmentTray.hidden = !hasItems && !hasErrors;

            if (hasErrors) {
                attachmentErrors.forEach(function (errorText) {
                    var errorNode = document.createElement('div');
                    errorNode.className = 'bombyx-assistant__attachment-error';
                    errorNode.textContent = errorText;
                    attachmentTray.appendChild(errorNode);
                });
            }

            selectedAttachments.forEach(function (item, index) {
                var file = item.file;
                var card = document.createElement('div');
                card.className = 'bombyx-assistant__attachment-preview';
                card.dataset.status = item.status || 'ready';
                card.title = text(file.name || 'Image') + ' (' + formatAttachmentSize(file) + ')';

                var image = document.createElement('img');
                image.className = 'bombyx-assistant__attachment-preview-image';
                image.src = item.previewUrl;
                image.alt = '';
                image.loading = 'eager';
                card.appendChild(image);

                var remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'bombyx-assistant__attachment-preview-remove';
                remove.setAttribute('aria-label', 'Remove image');
                remove.textContent = 'x';
                remove.addEventListener('click', function () {
                    removeAttachmentAt(index);
                });
                card.appendChild(remove);

                var spinner = document.createElement('span');
                spinner.className = 'bombyx-assistant__attachment-preview-spinner';
                spinner.setAttribute('aria-hidden', 'true');
                card.appendChild(spinner);

                var label = document.createElement('span');
                label.className = 'bombyx-assistant__attachment-preview-status';
                label.textContent = 'Ready';
                card.appendChild(label);

                attachmentTray.appendChild(card);
            });
        }

        function addAttachmentFiles(files) {
            attachmentErrors = [];
            var list = Array.isArray(files) ? files : Array.from(files || []);
            if (!list.length) {
                renderAttachmentTray();
                updateSubmitVisibility();
                return;
            }

            var seen = {};
            selectedAttachments.forEach(function (item) { seen[attachmentKey(item.file)] = true; });

            list.forEach(function (file) {
                if (!hasAllowedAttachment(file)) {
                    attachmentErrors.push('Unsupported image type skipped.');
                    return;
                }
                if ((file.size || 0) > maxAttachmentBytes) {
                    attachmentErrors.push('Images over 6 MB were skipped.');
                    return;
                }
                if (selectedAttachments.length >= maxAttachmentCount) {
                    attachmentErrors.push('You can attach up to 4 images.');
                    return;
                }
                var key = attachmentKey(file);
                if (seen[key]) {
                    return;
                }
                seen[key] = true;
                selectedAttachments.push(createAttachmentItem(file));
            });

            syncAttachmentInput();
            renderAttachmentTray();
            updateSubmitVisibility();
        }

        function inputHasContent() {
            return input.value.trim().length > 0;
        }

        function composerHasContent() {
            return inputHasContent() || selectedAttachments.length > 0;
        }

        function updateSubmitVisibility() {
            var hasContent = composerHasContent();
            submit.hidden = !hasContent;
            if (dictationControl) {
                dictationControl.hidden = false;
                dictationControl.classList.toggle('bombyx-assistant__dictation--with-submit', hasContent);
            }
        }

        function isLeadCaptureActive() {
            return !!activeLeadCard;
        }

        function isFeedbackCaptureActive() {
            return !!(activeFeedbackCard && activeFeedbackCard.isConnected);
        }

        function setComposerDisabled(disabled) {
            [input, submit, attachButton, attachmentInput].forEach(function (control) {
                if (control) {
                    control.disabled = !!disabled;
                }
            });
        }

        function setLeadCaptureActive(active, options) {
            options = options || {};
            root.classList.toggle('bombyx-assistant--lead-capture-active', !!active);
            form.hidden = !!active || isFeedbackCaptureActive();
            form.setAttribute('aria-hidden', form.hidden ? 'true' : 'false');
            setComposerDisabled(form.hidden);
            if (!active) {
                updateSubmitVisibility();
                if (options.focusInput) {
                    maybeFocusInput(input);
                }
            }
        }

        function removeActiveLeadCard(options) {
            options = options || {};
            if (activeLeadCard && activeLeadCard.isConnected) {
                activeLeadCard.remove();
            }
            activeLeadCard = null;
            setLeadCaptureActive(false, options);
        }

        function setFeedbackCaptureActive(card) {
            activeFeedbackCard = card || null;
            root.classList.toggle('bombyx-assistant--feedback-active', isFeedbackCaptureActive());
            form.hidden = isFeedbackCaptureActive() || isLeadCaptureActive();
            form.setAttribute('aria-hidden', form.hidden ? 'true' : 'false');
            setComposerDisabled(form.hidden);
        }

        function clearFeedbackCaptureActive(card) {
            if (card && activeFeedbackCard && card !== activeFeedbackCard) {
                return;
            }

            activeFeedbackCard = null;
            root.classList.remove('bombyx-assistant--feedback-active');
            if (!isLeadCaptureActive()) {
                form.hidden = false;
                form.setAttribute('aria-hidden', 'false');
                setComposerDisabled(false);
                updateSubmitVisibility();
            }
        }

        function widgetSupportedDictationMimeType() {
            var candidates = [
                'audio/webm;codecs=opus',
                'audio/webm',
                'audio/mp4',
                'audio/ogg;codecs=opus'
            ];

            if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) {
                return '';
            }

            for (var index = 0; index < candidates.length; index += 1) {
                if (MediaRecorder.isTypeSupported(candidates[index])) {
                    return candidates[index];
                }
            }

            return '';
        }

        function widgetDictationExtension(type) {
            type = text(type).toLowerCase();
            if (type.indexOf('mp4') !== -1) return 'm4a';
            if (type.indexOf('ogg') !== -1) return 'ogg';
            if (type.indexOf('mpeg') !== -1 || type.indexOf('mp3') !== -1) return 'mp3';
            if (type.indexOf('wav') !== -1) return 'wav';
            return 'webm';
        }

        function createDictationControl() {
            if (!dictationUrl || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
                return null;
            }

            var wrap = document.createElement('span');
            wrap.className = 'bombyx-assistant__dictation';
            wrap.dataset.state = 'idle';

            var mic = document.createElement('button');
            mic.type = 'button';
            mic.className = 'bombyx-assistant__dictation-button';
            mic.setAttribute('aria-label', 'Dictate');
            mic.title = 'Dictate';
            mic.appendChild(iconSvg('mic'));

            var recorder = document.createElement('span');
            recorder.className = 'bombyx-assistant__dictation-recorder';
            recorder.hidden = true;

            var bars = document.createElement('span');
            bars.className = 'bombyx-assistant__dictation-bars';
            bars.setAttribute('aria-hidden', 'true');
            var barHeights = [14, 20, 28, 18, 34, 42, 24, 16, 38, 30, 22, 46, 26, 18, 36, 44];
            var barCount = 48;
            for (var i = 0; i < barCount; i += 1) {
                var bar = document.createElement('span');
                bar.style.setProperty('--bombyx-dictation-bar-height', barHeights[i % barHeights.length] + 'px');
                bar.style.setProperty('--bombyx-dictation-bar-delay', ((barCount - i) * 0.028).toFixed(3) + 's');
                bars.appendChild(bar);
            }

            var timer = document.createElement('span');
            timer.className = 'bombyx-assistant__dictation-timer';
            timer.textContent = '0:00';

            var spinner = document.createElement('span');
            spinner.className = 'bombyx-assistant__dictation-spinner';
            spinner.setAttribute('aria-hidden', 'true');
            spinner.hidden = true;

            var accept = document.createElement('button');
            accept.type = 'button';
            accept.className = 'bombyx-assistant__dictation-accept';
            accept.setAttribute('aria-label', 'Finish recording');
            accept.title = 'Finish recording';
            accept.appendChild(iconSvg('check'));

            var cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.className = 'bombyx-assistant__dictation-cancel';
            cancel.setAttribute('aria-label', 'Cancel dictation');
            cancel.title = 'Cancel dictation';
            cancel.appendChild(iconSvg('x'));

            var status = document.createElement('span');
            status.className = 'bombyx-assistant__dictation-status';
            status.setAttribute('role', 'status');
            status.setAttribute('aria-live', 'polite');

            recorder.appendChild(bars);
            recorder.appendChild(timer);
            recorder.appendChild(cancel);
            recorder.appendChild(accept);
            recorder.appendChild(spinner);
            wrap.appendChild(mic);
            wrap.appendChild(recorder);
            wrap.appendChild(status);

            var stream = null;
            var mediaRecorder = null;
            var chunks = [];
            var startedAt = 0;
            var timerId = null;
            var autoStopId = null;
            var cancelled = false;
            var maxSeconds = 60;
            var pendingDictationBlob = null;
            var pendingDictationSeconds = 0;
            var transcriptionInFlight = false;
            var activeAbortController = null;
            var retryTimerId = null;
            var recorderStopFallbackId = null;
            var recorderStopHandled = false;
            var maxTranscriptionAttempts = 4;
            var attemptTimeoutMs = 75000;

            function stopTracks() {
                if (recorderStopFallbackId) {
                    window.clearTimeout(recorderStopFallbackId);
                    recorderStopFallbackId = null;
                }
                if (timerId) {
                    window.clearInterval(timerId);
                    timerId = null;
                }
                if (autoStopId) {
                    window.clearTimeout(autoStopId);
                    autoStopId = null;
                }
                if (stream) {
                    stream.getTracks().forEach(function (track) { track.stop(); });
                }
                stream = null;
            }

            function setState(state, message) {
                var dictationActive = state === 'recording' || state === 'transcribing' || state === 'starting' || state === 'retry';
                wrap.dataset.state = state;
                wrap.classList.toggle('bombyx-assistant__dictation--has-status', !!message);
                formRow.classList.toggle('bombyx-assistant__input-row--dictation-active', dictationActive);
                input.hidden = dictationActive;
                submit.hidden = dictationActive || !composerHasContent();
                attachButton.disabled = dictationActive;
                mic.hidden = state === 'recording' || state === 'transcribing' || state === 'starting' || state === 'retry';
                recorder.hidden = !(state === 'recording' || state === 'transcribing' || state === 'starting' || state === 'retry');
                accept.hidden = !(state === 'recording' || state === 'retry');
                cancel.hidden = !(state === 'recording' || state === 'transcribing' || state === 'retry');
                accept.disabled = state === 'transcribing' || transcriptionInFlight;
                spinner.hidden = state !== 'transcribing';
                status.textContent = message || '';
            }

            function requestRecorderData() {
                if (!mediaRecorder || mediaRecorder.state === 'inactive' || !mediaRecorder.requestData) {
                    return;
                }

                try {
                    mediaRecorder.requestData();
                } catch (error) {
                    void error;
                }
            }

            function updateTimer() {
                var elapsed = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
                timer.textContent = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0');
            }

            function insertTranscript(value) {
                var clean = text(value).trim();
                if (!clean) return;

                input.value = input.value.trim()
                    ? input.value.trim() + ' ' + clean
                    : clean;

                input.dispatchEvent(new Event('input', {bubbles: true}));
                resizeQuestionField(input);
                maybeFocusInput(input);
            }

            function discardPendingDictation() {
                if (retryTimerId) {
                    window.clearTimeout(retryTimerId);
                    retryTimerId = null;
                }
                pendingDictationBlob = null;
                pendingDictationSeconds = 0;
            }

            function dictationRetryDelay(attempt, retryAfter) {
                if (retryAfter > 0) {
                    return Math.min(retryAfter, 8) * 1000;
                }

                var delays = [750, 1600, 3200];
                return (delays[Math.max(0, attempt - 1)] || 3200) + Math.floor(Math.random() * 251);
            }

            function dictationRetryMetadata(data) {
                var nested = data && data.data && typeof data.data === 'object' ? data.data : {};
                var retryable = null;
                var retryAfter = data && data.retry_after !== undefined ? data.retry_after : nested.retry_after;

                if ((data && data.retryable === true) || (data && data.retryable === false)) {
                    retryable = data.retryable;
                } else if (nested.retryable === true || nested.retryable === false) {
                    retryable = nested.retryable;
                }

                return {
                    retryable: retryable,
                    retryAfter: retryAfter
                };
            }

            function dictationRetryAfterSeconds(response, data) {
                var metadata = dictationRetryMetadata(data);
                var value = metadata.retryAfter ? Number(metadata.retryAfter) : 0;
                if (!value && response && response.headers && response.headers.get) {
                    value = Number(response.headers.get('Retry-After') || 0);
                }

                return value > 0 ? Math.min(value, 8) : 0;
            }

            function dictationRetryableStatus(status, retryAfter) {
                return status === 408
                    || status === 425
                    || status === 500
                    || status === 502
                    || status === 503
                    || status === 504
                    || (status === 429 && retryAfter > 0);
            }

            function buildDictationBody(blob, seconds, attempt) {
                var body = new FormData();
                body.set('widget_key', widgetKey);
                body.set('widget_token', widgetTokenFor('dictation'));
                body.set('frame_auth_token', frameAuthToken || '');
                body.set('visitor_id', getVisitorId());
                body.set('page_url', renderedPageUrl);
                body.set('duration_seconds', String(Math.min(seconds, maxSeconds)));
                body.set('client_attempt', String(attempt));
                body.append('audio', blob, 'dictation.' + widgetDictationExtension(blob.type));

                return body;
            }

            function fetchDictationAttempt(blob, seconds, attempt) {
                return refreshWidgetTokens().then(function () {
                    var options = {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: {Accept: 'application/json'},
                        body: buildDictationBody(blob, seconds, attempt)
                    };

                    if (window.AbortController) {
                        activeAbortController = new AbortController();
                        options.signal = activeAbortController.signal;
                    }

                    var timeoutId = window.setTimeout(function () {
                        if (activeAbortController) {
                            activeAbortController.abort();
                        }
                    }, attemptTimeoutMs);

                    return fetch(dictationUrl, options).finally(function () {
                        window.clearTimeout(timeoutId);
                        activeAbortController = null;
                    });
                });
            }

            function dictationRetryableResponseStatus(response, retryAfter, metadata) {
                return metadata.retryable === false
                    ? false
                    : metadata.retryable === true
                        ? dictationRetryableStatus(response.status, retryAfter)
                        : dictationRetryableStatus(response.status, retryAfter);
            }

            function parseDictationAttemptResponse(response) {
                var parsedJson = true;

                return response.json().then(function (data) {
                    return data && typeof data === 'object' ? data : {};
                }).catch(function () {
                    parsedJson = false;
                    return {};
                }).then(function (data) {
                    var metadata = dictationRetryMetadata(data);
                    var retryAfter = dictationRetryAfterSeconds(response, data);
                    if (!response.ok) {
                        var error = new Error(data.message || 'Dictation failed.');
                        error.retryable = dictationRetryableResponseStatus(response, retryAfter, metadata);
                        error.retryAfter = retryAfter;
                        error.status = response.status;
                        throw error;
                    }

                    var transcript = text(data.text).trim();
                    if (!parsedJson || !transcript) {
                        var successError = new Error('Dictation returned an unexpected response.');
                        successError.retryable = true;
                        successError.status = response.status;
                        throw successError;
                    }

                    data.text = transcript;
                    return data;
                });
            }

            function transcribePendingDictation() {
                var blob = pendingDictationBlob;
                var seconds = pendingDictationSeconds;

                if (!blob || blob.size < 1) {
                    discardPendingDictation();
                    setState('idle', 'No audio recorded.');
                    return;
                }

                if (transcriptionInFlight) {
                    return;
                }

                transcriptionInFlight = true;
                var startedMs = Date.now();
                var lastError = null;

                function attemptTranscription(currentAttempt) {
                    setState('transcribing', currentAttempt === 1
                        ? 'Transcribing...'
                        : 'Still working, retrying transcription (' + currentAttempt + '/' + maxTranscriptionAttempts + ')...');

                    if (!pendingDictationBlob || cancelled) {
                        var cancelledError = new Error('Dictation canceled.');
                        cancelledError.cancelled = true;
                        return Promise.reject(cancelledError);
                    }

                    return fetchDictationAttempt(blob, seconds, currentAttempt)
                        .then(parseDictationAttemptResponse)
                        .catch(function (error) {
                            lastError = error;
                            if (!pendingDictationBlob || cancelled) {
                                error.cancelled = true;
                                throw error;
                            }
                            var retryable = error && (error.retryable === true || error.name === 'AbortError' || !error.status);
                            if (!retryable || currentAttempt >= maxTranscriptionAttempts) {
                                throw error;
                            }

                            emitAssistantEvent('dictation_transcription_retry', {
                                attempt_count: currentAttempt,
                                duration_ms: Date.now() - startedMs,
                                error_kind: error.name === 'AbortError' ? 'timeout' : (error.status ? 'http_' + error.status : 'network')
                            });

                            return new Promise(function (resolve) {
                                retryTimerId = window.setTimeout(function () {
                                    retryTimerId = null;
                                    resolve();
                                }, dictationRetryDelay(currentAttempt, error.retryAfter || 0));
                            }).then(function () {
                                if (!pendingDictationBlob || cancelled) {
                                    var cancelledError = new Error('Dictation canceled.');
                                    cancelledError.cancelled = true;
                                    throw cancelledError;
                                }

                                return attemptTranscription(currentAttempt + 1);
                            });
                        });
                }

                attemptTranscription(1).then(function (data) {
                    var transcript = text(data.text).trim();
                    insertTranscript(transcript);
                    discardPendingDictation();
                    emitAssistantEvent('dictation_transcribed', {
                        duration_ms: Math.min(seconds, maxSeconds) * 1000
                    });
                    setState('idle', '');
                }).catch(function (error) {
                    if ((error && error.cancelled) || !pendingDictationBlob || cancelled) {
                        setState('idle', '');
                        return;
                    }
                    var finalStatus = error && error.status ? 'http_' + error.status : (error && error.name === 'AbortError' ? 'timeout' : 'network');
                    emitAssistantEvent('dictation_transcription_failed', {
                        attempt_count: maxTranscriptionAttempts,
                        final_status: finalStatus,
                        duration_ms: Date.now() - startedMs,
                        error_kind: finalStatus
                    });

                    var message = 'I couldn\'t transcribe that. Tap the check to try again or X to discard.';
                    if (lastError && lastError.status === 422) {
                        message = lastError.message || message;
                    } else if (error && error.status === 422) {
                        message = error.message || message;
                    }
                    setState('retry', message);
                }).finally(function () {
                    transcriptionInFlight = false;
                    accept.disabled = false;
                    input.disabled = false;
                    submit.disabled = false;
                });
            }

            function handleRecorderStop(mimeType) {
                if (recorderStopHandled) {
                    return;
                }

                recorderStopHandled = true;
                var type = mimeType || (mediaRecorder && mediaRecorder.mimeType) || 'audio/webm';
                var blob = new Blob(chunks, {type: type});
                var seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
                stopTracks();

                if (cancelled) {
                    discardPendingDictation();
                    input.disabled = false;
                    submit.disabled = false;
                    setState('idle', '');
                    return;
                }

                pendingDictationBlob = blob;
                pendingDictationSeconds = seconds;
                transcribePendingDictation();
            }

            function armRecorderStopFallback(mimeType) {
                if (recorderStopFallbackId) {
                    window.clearTimeout(recorderStopFallbackId);
                }

                recorderStopFallbackId = window.setTimeout(function () {
                    recorderStopFallbackId = null;
                    emitAssistantEvent('dictation_stop_timeout', {});
                    handleRecorderStop(mimeType);
                }, 2200);
            }

            function stopAndTranscribe() {
                if (transcriptionInFlight) {
                    return;
                }
                if (pendingDictationBlob) {
                    transcribePendingDictation();
                    return;
                }
                if (mediaRecorder && mediaRecorder.state !== 'inactive') {
                    var type = mediaRecorder.mimeType || 'audio/webm';
                    setState('transcribing', 'Preparing audio...');
                    requestRecorderData();
                    armRecorderStopFallback(type);
                    mediaRecorder.stop();
                }
            }

            function cancelRecording() {
                discardPendingDictation();
                if (activeAbortController) {
                    activeAbortController.abort();
                }
                cancelled = true;
                if (mediaRecorder && mediaRecorder.state !== 'inactive') {
                    armRecorderStopFallback(mediaRecorder.mimeType || 'audio/webm');
                    mediaRecorder.stop();
                } else {
                    stopTracks();
                    transcriptionInFlight = false;
                    input.disabled = false;
                    submit.disabled = false;
                    setState('idle', '');
                }
            }

            function start() {
                cancelled = false;
                chunks = [];
                discardPendingDictation();
                setState('starting', 'Starting...');
                input.disabled = true;
                submit.disabled = true;

                navigator.mediaDevices.getUserMedia({audio: true}).then(function (nextStream) {
                    stream = nextStream;
                    var mimeType = widgetSupportedDictationMimeType();
                    mediaRecorder = mimeType ? new MediaRecorder(stream, {mimeType: mimeType}) : new MediaRecorder(stream);
                    recorderStopHandled = false;

                    mediaRecorder.addEventListener('dataavailable', function (event) {
                        if (event.data && event.data.size > 0) chunks.push(event.data);
                    });

                    mediaRecorder.addEventListener('stop', function () {
                        handleRecorderStop(mediaRecorder.mimeType || mimeType || 'audio/webm');
                    }, {once: true});

                    startedAt = Date.now();
                    mediaRecorder.start(1000);
                    updateTimer();
                    timerId = window.setInterval(updateTimer, 250);
                    autoStopId = window.setTimeout(stopAndTranscribe, maxSeconds * 1000);
                    setState('recording', '');
                    emitAssistantEvent('dictation_started', {});
                }).catch(function () {
                    stopTracks();
                    input.disabled = false;
                    submit.disabled = false;
                    setState('idle', 'Microphone unavailable.');
                });
            }

            mic.addEventListener('click', start);
            accept.addEventListener('click', stopAndTranscribe);
            cancel.addEventListener('click', cancelRecording);

            return wrap;
        }

        attachButton.addEventListener('click', function () {
            if (window.stopAssistantPresence) window.stopAssistantPresence('attachment_interaction');
            attachmentInput.click();
        });
        attachmentInput.addEventListener('change', function () {
            if (window.stopAssistantPresence) window.stopAssistantPresence('attachment_interaction');
            addAttachmentFiles(Array.from(attachmentInput.files || []));
            attachmentInput.value = '';
        });

        formRow.appendChild(input);
        if (!propertyPublic) {
            formRow.appendChild(attachmentInput);
            formRow.appendChild(attachButton);
        }
        var dictationControl = createDictationControl();
        if (dictationControl) {
            formRow.appendChild(dictationControl);
        }
        formRow.appendChild(submit);
        form.appendChild(attachmentTray);
        form.appendChild(formRow);
        form.appendChild(footerMeta);

        panel.appendChild(header);
        panel.appendChild(messages);
        panel.appendChild(form);
        panel.appendChild(newChatOverlay);
        root.appendChild(panel);
        if (launcher) {
            root.appendChild(launcher);
        }

        if (launcher) {
            launcher.addEventListener('click', function () {
                if (window.stopAssistantPresence) window.stopAssistantPresence('launcher_interaction');
                markManualOpen();
                if (isPanelOpen(panel)) {
                    closeAssistantPanel('launcher_toggle');
                    return;
                }

                openAssistantPanel();
            });
        }

        if (launcher && isBubbleMode(displayMode)) {
            document.addEventListener('click', function (event) {
                var trigger = assistantTriggerFromEvent(event);
                if (!trigger || !triggerAllowsWidget(trigger, widgetKey)) {
                    return;
                }

                event.preventDefault();
                if (window.stopAssistantPresence) window.stopAssistantPresence('external_open');
                markManualOpen();
                openAssistantPanel({
                    focus: triggerWantsFocus(trigger)
                });
            });
        }

        function recordWidgetInteraction(event) {
            lastWidgetInteractionAt = Date.now();
            var target = event && event.target;
            if (target && target.closest && target.closest('.bombyx-presence')) {
                return;
            }
            if (window.stopAssistantPresence) window.stopAssistantPresence('widget_interaction');
        }

        function currentNewChatButton() {
            return windowControls ? windowControls.querySelector('[data-control-kind="new-chat"]') : null;
        }

        function resetLocalConversation(options) {
            options = options || {};
            if (window.stopAssistantPresence) window.stopAssistantPresence('new_chat');
            revokeSentAttachmentPreviewUrls();
            clearStoredMessages(historyStorageKey, visitorStorageKey, conversationTokenKey);
            if (window.localStorage) {
            }
            clearProactiveState();
            clearSessionInteraction();
            if (isPanelOpen(panel)) {
                markAssistantOpen();
            }
            history = [];
            messages.textContent = '';
            clearFeedbackCaptureActive();
            removeActiveLeadCard({focusInput: false});
            addBubble(messages, welcomeMessage, 'assistant');
            input.value = '';
            clearAttachments();
            resizeQuestionField(input);
            updateSubmitVisibility();
            postParentMessage('bombyx:clear-chat');
            recordWidgetInteraction();
            if (options.focusInput !== false) {
                maybeFocusInput(input);
            }
        }

        function setNewChatConfirmOpen(open) {
            newChatOverlay.hidden = !open;
            var trigger = currentNewChatButton();
            if (trigger) {
                trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
            }
            if (open) {
                newChatCancel.focus();
            }
        }

        newChatCancel.addEventListener('click', function () {
            setNewChatConfirmOpen(false);
            var trigger = currentNewChatButton();
            if (trigger) {
                trigger.focus();
            }
        });

        newChatConfirmButton.addEventListener('click', function () {
            setNewChatConfirmOpen(false);
            resetLocalConversation();
        });

        document.addEventListener('keydown', function (event) {
            if (event.key !== 'Escape') {
                return;
            }

            if (!newChatOverlay.hidden) {
                setNewChatConfirmOpen(false);
                var trigger = currentNewChatButton();
                if (trigger) {
                    trigger.focus();
                }
                return;
            }

            if (event.target === input) {
                return;
            }

            if ((currentWindowMode() === 'fullscreen' || currentWindowMode() === 'sidecar') && !isInlineMode(displayMode)) {
                minimizeAssistant();
                return;
            }

            if (currentWindowMode() !== configuredDefaultMode()) {
                restoreWindowMode();
            }
        });

        newChatOverlay.addEventListener('click', function (event) {
            if (event.target === newChatOverlay) {
                setNewChatConfirmOpen(false);
                var trigger = currentNewChatButton();
                if (trigger) {
                    trigger.focus();
                }
            }
        });

        ['click', 'input', 'focusin', 'keydown', 'pointerdown', 'touchstart'].forEach(function (eventName) {
            root.addEventListener(eventName, recordWidgetInteraction, {passive: true});
        });

        if (sharedDeviceMode) {
            window.setInterval(function () {
                if (Date.now() - lastWidgetInteractionAt >= sharedDeviceInactivityMs) {
                    resetLocalConversation({focusInput: false});
                }
            }, 60 * 1000);
        }

        function syncFocusedComposerViewport() {
            if (document.activeElement !== input) {
                return;
            }

            syncAssistantViewportHeight();
            resizeQuestionField(input);
            scrollMessagesToBottom(messages);

            if (form && typeof form.scrollIntoView === 'function') {
                try {
                    form.scrollIntoView({block: 'nearest', inline: 'nearest'});
                } catch (error) {}
            }
        }

        function scheduleFocusedComposerViewportSync() {
            syncFocusedComposerViewport();

            if (window.requestAnimationFrame) {
                window.requestAnimationFrame(syncFocusedComposerViewport);
            } else {
                window.setTimeout(syncFocusedComposerViewport, 0);
            }

            window.setTimeout(syncFocusedComposerViewport, 90);
            window.setTimeout(syncFocusedComposerViewport, 260);
            window.setTimeout(syncFocusedComposerViewport, 520);
        }

        window.addEventListener('resize', function () {
            scheduleAssistantViewportSync();
            handleViewportModeChange();
            if (document.activeElement === input) {
                scheduleFocusedComposerViewportSync();
            }
        });
        if (window.visualViewport && window.visualViewport.addEventListener) {
            window.visualViewport.addEventListener('resize', function () {
                scheduleAssistantViewportSync();
                if (document.activeElement === input) {
                    scheduleFocusedComposerViewportSync();
                }
            });
            window.visualViewport.addEventListener('scroll', function () {
                scheduleAssistantViewportSync();
                if (document.activeElement === input) {
                    scheduleFocusedComposerViewportSync();
                }
            });
        }
        window.addEventListener('orientationchange', function () {
            window.setTimeout(function () {
                syncAssistantViewportHeight();
                handleViewportModeChange();
                scheduleFocusedComposerViewportSync();
            }, 50);
        });
        updateHeaderControls();
        handleViewportModeChange();

        var tokenRefreshPromise = null;

        function applyWidgetTokenResponse(data) {
            if (data && data.tokens && typeof data.tokens === 'object') {
                widgetTokens = data.tokens;
                root.dataset.widgetTokens = JSON.stringify(widgetTokens);
            }

            return widgetTokens;
        }

        function tokenRefreshRequest(payload) {
            return fetch(tokensUrl, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    'Accept': 'application/json',
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            }).then(function (response) {
                return response ? response.json().catch(function () {
                    return {};
                }).then(function (data) {
                    if (!response.ok) {
                        var error = new Error(publicAssistantFailureMessage());
                        error.publicFailure = true;
                        error.tokenFailure = isPublicTokenFailure(data);
                        error.status = response.status;
                        error.data = data;
                        throw error;
                    }
                    return data;
                }) : null;
            }).then(applyWidgetTokenResponse);
        }

        function bootstrapWidgetTokens() {
            return tokenRefreshRequest({
                widget_key: widgetKey,
                page_url: renderedPageUrl,
                bootstrap: true
            });
        }

        function refreshWidgetTokens(options) {
            options = options || {};
            if (!tokensUrl || !widgetKey) {
                return Promise.resolve(widgetTokens);
            }
            if (tokenRefreshPromise) {
                return tokenRefreshPromise;
            }

            var token = widgetTokenFor('tokens');
            var request = token
                ? tokenRefreshRequest({
                    widget_key: widgetKey,
                    page_url: renderedPageUrl,
                    widget_token: token
                })
                : Promise.reject({tokenFailure: true});

            tokenRefreshPromise = request.catch(function (error) {
                if (options.bootstrap === false) {
                    throw error;
                }

                return bootstrapWidgetTokens();
            }).finally(function () {
                tokenRefreshPromise = null;
            });

            return tokenRefreshPromise;
        }

        function currentActiveMs() {
            if (visibleStartedAt) {
                return activeVisibleMs + Math.max(0, Date.now() - visibleStartedAt);
            }

            return activeVisibleMs;
        }

        function updateScrollDepth() {
            var documentElement = document.documentElement;
            var body = document.body;
            var scrollTop = window.scrollY || documentElement.scrollTop || body.scrollTop || 0;
            var scrollable = Math.max(
                0,
                (documentElement.scrollHeight || body.scrollHeight || 0) - window.innerHeight
            );
            var depth = scrollable > 0 ? Math.round((scrollTop / scrollable) * 100) : 0;
            maxScrollDepth = Math.max(maxScrollDepth, Math.max(0, Math.min(100, depth)));
        }

        function loadJson(key, fallback) {
            if (!window.localStorage) {
                return fallback;
            }
            try {
                var parsed = JSON.parse(localStorage.getItem(key) || '');
                return parsed && typeof parsed === 'object' ? parsed : fallback;
            } catch (error) {
                return fallback;
            }
        }

        function saveJson(key, value) {
            if (!window.localStorage) {
                return;
            }
            try {
                localStorage.setItem(key, JSON.stringify(value));
            } catch (error) {}
        }

        function loadSessionJson(key, fallback) {
            if (!window.sessionStorage) {
                return fallback;
            }
            try {
                var parsed = JSON.parse(sessionStorage.getItem(key) || '');
                return parsed && typeof parsed === 'object' ? parsed : fallback;
            } catch (error) {
                return fallback;
            }
        }

        function saveSessionJson(key, value) {
            if (!window.sessionStorage) {
                return;
            }
            try {
                sessionStorage.setItem(key, JSON.stringify(value));
            } catch (error) {}
        }

        function proactiveState() {
            var state = loadJson(proactiveStorageKey, {});
            state.promptCountThisSession = parseInt(state.promptCountThisSession, 10) || 0;
            state.lastShownAt = parseInt(state.lastShownAt, 10) || 0;
            return state;
        }

        function sessionInteractionState() {
            if (!window.sessionStorage) {
                return {};
            }

            try {
                var state = JSON.parse(sessionStorage.getItem(sessionInteractionKey) || '{}');
                return state && typeof state === 'object' ? state : {};
            } catch (error) {
                return {};
            }
        }

        function saveSessionInteraction(updates) {
            if (!window.sessionStorage) {
                return;
            }

            try {
                var state = sessionInteractionState();
                Object.keys(updates || {}).forEach(function (key) {
                    state[key] = updates[key];
                });
                sessionStorage.setItem(sessionInteractionKey, JSON.stringify(state));
            } catch (error) {}
        }

        function clearSessionInteraction() {
            if (window.sessionStorage) {
                try {
                    sessionStorage.removeItem(sessionInteractionKey);
                } catch (error) {}
            }

            visitorSentMessage = false;
            manuallyOpened = false;
            assistantShouldReopen = false;
            defaultOpenSuppressed = false;
        }

        function markManualOpen() {
            manuallyOpened = true;
            defaultOpenSuppressed = false;
            saveSessionInteraction({manuallyOpened: true, defaultOpenSuppressed: false});
        }

        function markAssistantOpen() {
            assistantShouldReopen = true;
            saveSessionInteraction({assistantOpen: true});
        }

        function markAssistantClosed() {
            assistantShouldReopen = false;
            saveSessionInteraction({assistantOpen: false});
        }

        function markDefaultOpenSuppressed() {
            defaultOpenSuppressed = true;
            saveSessionInteraction({defaultOpenSuppressed: true});
        }

        function markVisitorSentMessage() {
            visitorSentMessage = true;
            saveSessionInteraction({visitorSentMessage: true});
        }

        function newVisitorId() {
            return 'visitor-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
        }

        function getVisitorId() {
            if (!window.localStorage) {
                return newVisitorId();
            }

            try {
                var existing = localStorage.getItem(visitorStorageKey);
                if (existing) {
                    return existing;
                }

                var id = newVisitorId();
                localStorage.setItem(visitorStorageKey, id);
                return id;
            } catch (error) {
                return newVisitorId();
            }
        }

        function widgetTokenFor(action) {
            return widgetTokenFrom(widgetTokens, action);
        }

        function saveProactiveState(state) {
            saveJson(proactiveStorageKey, state || {});
        }

        function clearProactiveState() {
            if (window.localStorage) {
                localStorage.removeItem(proactiveStorageKey);
            }
            pendingProactiveEventId = '';
            pendingProactiveEventToken = '';
            pendingProactivePromptText = '';
            proactiveShown = false;
        }

        function markProactiveDismissed() {
            var state = proactiveState();
            state.dismissedAt = Date.now();
            saveProactiveState(state);
            emitAssistantEvent('proactive_prompt_dismissed', {
                dismiss_reason: 'closed'
            }, {proactivePromptEventId: pendingProactiveEventId});
            if (pendingProactiveEventToken && proactiveDismissedUrl) {
                fetch(proactiveDismissedUrl, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {'Accept': 'application/json', 'Content-Type': 'application/json'},
                    body: JSON.stringify(withFrameAuth({
                        widget_key: widgetKey,
                        widget_token: widgetTokenFor('proactive-opening/dismissed'),
                        visitor_id: getVisitorId(),
                        event_token: pendingProactiveEventToken,
                        page_context: proactivePageContext()
                    }))
                }).catch(function () {});
            }
        }

        function pageTrail() {
            var trail = loadSessionJson(pageTrailStorageKey, {items: []});
            var items = Array.isArray(trail.items) ? trail.items : [];
            var currentUrl = renderedPageUrl;
            var filtered = items.filter(function (item) {
                try {
                    return item && item.url && new URL(item.url).hostname === window.location.hostname && contextUrl(item.url) !== currentUrl;
                } catch (error) {
                    return false;
                }
            }).slice(-9);

            filtered.push({
                url: currentUrl,
                title: redactTitle(document.title || ''),
                active_ms: currentActiveMs()
            });
            saveSessionJson(pageTrailStorageKey, {items: filtered.slice(-10)});

            return proactiveUsePageHistory ? filtered.slice(0, -1) : [];
        }

        function proactivePageContext() {
            if (frameMode && framePageContext.page_url) {
                return framePageContext;
            }

            updateScrollDepth();
            return {
                page_url: renderedPageUrl,
                page_title: redactTitle(document.title || ''),
                referrer: contextUrl(document.referrer || ''),
                active_ms: currentActiveMs(),
                max_scroll_depth: maxScrollDepth,
                page_trail: pageTrail()
            };
        }

        function syncPageIdentity() {
            if (frameMode) {
                return;
            }
            var current = tokenPageUrl(window.location.href, renderedPageUrl);
            if (!current || current === renderedPageUrl) {
                return;
            }
            renderedPageUrl = current;
            widgetTokens = {};
            refreshWidgetTokens().catch(function () {});
        }

        function showFrameProactivePrompt(data) {
            var prompt = text(data && data.prompt || '').trim();
            if (!frameMode || !prompt) {
                return;
            }

            applyFramePageContext(data);
            pendingProactiveEventId = data.event_id || '';
            pendingProactiveEventToken = text(data.event_token || '');
            pendingProactivePromptText = prompt;
            proactiveShown = true;
            emitAssistantEvent('proactive_prompt_shown', {
                trigger_reason: data.trigger_reason || ''
            }, {proactivePromptEventId: pendingProactiveEventId});
            addBubble(messages, prompt, 'assistant');
            rememberMessage(historyStorageKey, history, 'assistant', prompt);
        }

        function presenceMomentStatement(moment) {
            return text(moment && (moment.statement || moment.text) || '').replace(/\s+/g, ' ').trim().slice(0, 260);
        }

        function addPresenceLearnMoreContext(statement) {
            statement = text(statement || '').replace(/\s+/g, ' ').trim();
            if (!statement) {
                return null;
            }

            messages.querySelectorAll('.bombyx-assistant__presence-context').forEach(function (node) {
                node.remove();
            });

            var panel = document.createElement('div');
            panel.className = 'bombyx-assistant__presence-context';
            panel.setAttribute('role', 'note');

            var label = document.createElement('div');
            label.className = 'bombyx-assistant__presence-context-label';
            label.textContent = 'You asked about this';
            panel.appendChild(label);

            var copy = document.createElement('p');
            copy.className = 'bombyx-assistant__presence-context-copy';
            copy.textContent = statement;
            panel.appendChild(copy);

            messages.appendChild(panel);
            scrollMessagesToBottom(messages);

            return panel;
        }

        function submitPresenceLearnMore(moment, handoff) {
            var statement = presenceMomentStatement(moment);
            if (!statement || presenceLearnMoreSubmitting) {
                return;
            }

            presenceLearnMoreSubmitting = true;
            presenceLearnMoreContext = statement;
            pendingPresenceMoment = moment || null;
            parentPresenceHandoff = handoff || parentPresenceHandoff;
            lastPresenceHandoffSignatureSent = '';

            addPresenceLearnMoreContext(statement);
            input.value = 'Tell me more about this.';
            resizeQuestionField(input);
            updateSubmitVisibility();

            window.setTimeout(function () {
                if (input.disabled) {
                    presenceLearnMoreSubmitting = false;
                    return;
                }
                if (typeof form.requestSubmit === 'function') {
                    form.requestSubmit();
                } else {
                    submit.click();
                }
            }, 0);
        }

        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'hidden') {
                if (visibleStartedAt) {
                    activeVisibleMs += Math.max(0, Date.now() - visibleStartedAt);
                    visibleStartedAt = 0;
                }
                pageTrail();
            } else {
                visibleStartedAt = Date.now();
            }
        });

        window.addEventListener('scroll', function () {
            updateScrollDepth();
        }, {passive: true});
        window.addEventListener('message', function (event) {
            if (!frameMode) {
                return;
            }
            if (parentOrigin && event.origin !== parentOrigin) {
                return;
            }
            if (event.source && event.source !== window.parent) {
                return;
            }

            var data = event.data || {};
            if (!data || typeof data !== 'object') {
                return;
            }

            if (data.type === 'bombyx:page-context') {
                applyFramePageContext(data);
            }
            if (data.type === 'bombyx:host-viewport') {
                hostFullscreenViewport = normalizeBoolean(data.fullscreen_viewport, hostFullscreenViewport);
                root.dataset.hostFullscreenViewport = hostFullscreenViewport ? '1' : '0';
                if (data.window_mode) {
                    hostWindowMode = normalizeWindowMode(data.window_mode);
                    setWindowMode(hostWindowMode, {
                        notifyParent: false,
                        autoViewport: hostWindowMode === 'fullscreen' && hostFullscreenViewport
                    });
                }
                handleViewportModeChange({notifyParent: false});
            }
            if (data.type === 'bombyx:open') {
                if (window.stopAssistantPresence) window.stopAssistantPresence('parent_open');
                applyFramePageContext(data);
                openAssistantPanel({
                    focus: data.focus === true && programmaticInputFocusAllowed(),
                    openReason: 'launcher',
                    suppressDefaultOpen: false
                });
                scrollMessagesToBottom(messages);
            }
            if (data.type === 'bombyx:proactive-opening') {
                showFrameProactivePrompt(data);
            }
            if (data.type === 'bombyx:presence-handoff') {
                pendingPresenceMoment = data.moment || null;
                parentPresenceHandoff = data.handoff || null;
                applyFramePageContext(data);
                openAssistantPanel({focus: false, openReason: 'presence', suppressDefaultOpen: true});
                submitPresenceLearnMore(pendingPresenceMoment, parentPresenceHandoff);
            }
            if (data.type === 'bombyx:visitor-message' || data.type === 'bombyx:presence-stop') {
                if (window.stopAssistantPresence) window.stopAssistantPresence('parent_interaction');
            }
        });
        window.addEventListener('pagehide', pageTrail);
        window.addEventListener('pagehide', function () {
            revokeSentAttachmentPreviewUrls();
        });
        window.addEventListener('bombyx:presence-pagechange', syncPageIdentity);
        window.addEventListener('popstate', syncPageIdentity);
        window.addEventListener('hashchange', syncPageIdentity);
        if (window.BombyxAssistantPresence && typeof window.BombyxAssistantPresence.init === 'function') {
            var defaultPresenceInsidePanel = displayMode === 'inline'
                || frameMode
                || (isBubbleMode(displayMode) && (
                    isPanelOpen(panel)
                    || assistantShouldReopen
                    || (openByDefault && !defaultOpenSuppressed && !manuallyOpened && !visitorSentMessage)
                ));
            presenceRuntime = window.BombyxAssistantPresence.init({
                root: defaultPresenceInsidePanel ? messages : root,
                launcher: launcher,
                widgetKey: widgetKey,
                assistantTitle: assistantTitle,
                avatarUrl: root.dataset.assistantAvatarUrl || '',
                displayMode: defaultPresenceInsidePanel ? 'inline' : 'card',
                bootstrapUrl: root.dataset.restPresenceBootstrap || '',
                eventsUrl: root.dataset.restPresenceEvents || '',
                frameAuthToken: frameAuthToken || '',
                firstDelayMs: boundedNumber(root.dataset.presenceFirstDelayMs, 2000, 0, 300000),
                tokenFor: widgetTokenFor,
                visitorId: getVisitorId,
                conversationToken: currentConversationToken,
                pageUrl: function () { return frameMode && framePageContext.page_url ? framePageContext.page_url : renderedPageUrl; },
                pageHistory: function () { return proactivePageContext().page_trail || []; },
                onSelect: function (moment, handoff) {
                    pendingPresenceMoment = moment || null;
                    parentPresenceHandoff = handoff || parentPresenceHandoff;
                    openAssistantPanel({focus: programmaticInputFocusAllowed(), openReason: 'presence', suppressDefaultOpen: true});
                    submitPresenceLearnMore(pendingPresenceMoment, parentPresenceHandoff);
                }
            });
        }

        form.addEventListener('submit', function (event) {
            event.preventDefault();
            if (window.stopAssistantPresence) window.stopAssistantPresence('message_sent');
            var retryingLastFailure = form.dataset.bombyxRetryingLastFailure === '1';
            delete form.dataset.bombyxRetryingLastFailure;
            var question = input.value.trim();
            var hasAttachments = selectedAttachments.length > 0;
            if (!question && !hasAttachments) {
                return;
            }
            postParentMessage('bombyx:visitor-message');

            var retryAfter = 0;
            var proactiveEventId = pendingProactiveEventId;
            var proactiveEventToken = pendingProactiveEventToken;
            var proactivePromptText = pendingProactivePromptText;
            var pageContext = proactivePageContext();
            var questionForRequest = question || 'Please help with the attached image.';
            var userBubbleText = hasAttachments
                ? questionForRequest + '\n(Attached image' + (selectedAttachments.length > 1 ? 's' : '') + ')'
                : questionForRequest;
            input.value = '';
            var outgoingAttachments = selectedAttachments.slice();
            var attachmentIntentCount = outgoingAttachments.length;
            var attachmentIntentBytes = attachmentTotalBytes(outgoingAttachments);
            var outgoingAttachmentPreviews = outgoingAttachments.map(function (item) {
                if (item.previewUrl) {
                    sentAttachmentPreviewUrls.push(item.previewUrl);
                }
                return {
                    id: item.id,
                    name: item.file && item.file.name ? item.file.name : 'Image',
                    sizeLabel: formatAttachmentSize(item.file),
                    previewUrl: item.previewUrl,
                    status: 'sending'
                };
            });
            clearAttachments({preservePreviewUrls: true});
            resizeQuestionField(input);
            updateSubmitVisibility();
            input.disabled = true;
            submit.disabled = true;
            var userBubble = addBubble(messages, userBubbleText, 'user', {
                attachments: outgoingAttachmentPreviews
            });
            rememberMessage(historyStorageKey, history, 'user', userBubbleText);
            markVisitorSentMessage();
            var working = addWorkingBubble(messages, question);

            var visitorId = getVisitorId();
            var conversationToken = window.localStorage ? localStorage.getItem(conversationTokenKey) || '' : '';
            emitAssistantEvent('message_sent', {}, {
                pageContext: pageContext,
                proactivePromptEventId: proactiveEventId
            });
            if (attachmentIntentCount > 0) {
                emitAssistantEvent('attachment_added', {
                    attachment_count: attachmentIntentCount,
                    attachment_bytes: attachmentIntentBytes,
                    attachment_kind: 'image'
                }, {pageContext: pageContext});
            }

            refreshWidgetTokens().then(function () {
                var requestPayload = withFrameAuth({
                    widget_key: widgetKey,
                    widget_token: widgetTokenFor('message'),
                    question: questionForRequest,
                    visitor_id: visitorId,
                    conversation_token: conversationToken,
                    page_url: renderedPageUrl,
                    page_context: pageContext,
                    proactive_prompt_event_id: proactiveEventId,
                    proactive_prompt_event_token: proactiveEventToken,
                    attachment_intent_count: attachmentIntentCount,
                    attachment_intent_bytes: attachmentIntentBytes
                });
                if (pendingPresenceMoment) {
                    requestPayload.presence_moment_id = pendingPresenceMoment.id || null;
                    requestPayload.presence_event_token = pendingPresenceMoment.event_token || '';
                }
                if (parentPresenceHandoff || (presenceRuntime && typeof presenceRuntime.handoff === 'function')) {
                    var presenceHandoff = parentPresenceHandoff || presenceRuntime.handoff();
                    var presenceSelectedToken = presenceHandoff.selected_event_token || (pendingPresenceMoment ? pendingPresenceMoment.event_token : '');
                    var presenceShownTokens = (presenceHandoff.shown_event_tokens || []).slice(-8);
                    var presenceHandoffSignature = [
                        presenceHandoff.session_id || '',
                        presenceSelectedToken || '',
                        presenceShownTokens.join(',')
                    ].join('|');
                    if ((pendingPresenceMoment || presenceHandoffSignature !== lastPresenceHandoffSignatureSent)
                        && (presenceHandoff.session_id || presenceSelectedToken || presenceShownTokens.length)) {
                        requestPayload.presence_session_id = presenceHandoff.session_id || '';
                        requestPayload.presence_shown_event_tokens = presenceShownTokens;
                        requestPayload.presence_selected_event_token = presenceSelectedToken || '';
                        lastPresenceHandoffSignatureSent = presenceHandoffSignature;
                    }
                }

                if (outgoingAttachments.length > 0) {
                    var body = new FormData();
                    appendPayload(body, requestPayload);
                    outgoingAttachments.forEach(function (item) {
                        var file = item.file;
                        body.append('attachments[]', file, text(file.name || 'image'));
                    });

                    return fetch(messageUrl, {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: {
                            'Accept': 'application/json'
                        },
                        body: body
                    });
                }

                return fetch(messageUrl, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        'Accept': 'application/json',
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(requestPayload)
                });
            }).then(function (response) {
                return response.json().catch(function () {
                    return {};
                }).then(function (data) {
                    data.__status = response.status;
                    if (data.__status >= 400) {
                        var responseError = new Error(publicAssistantFailureMessage());
                        responseError.publicFailure = true;
                        responseError.status = data.__status;
                        responseError.data = data;
                        throw responseError;
                    }
                    return data;
                });
            }).then(function (data) {
                if (data.visitor_id && window.localStorage) {
                    localStorage.setItem(visitorStorageKey, data.visitor_id);
                }
                pendingPresenceMoment = null;
                if (data.conversation_token && window.localStorage) {
                    localStorage.setItem(conversationTokenKey, data.conversation_token);
                }
                removeWorkingBubble(working);

                if (data.__status === 429) {
                    retryAfter = parseInt(data.retry_after, 10) || 0;
                }

                if (data.new_conversation_started) {
                    history = [];
                    removeWorkingBubble(working);
                    messages.textContent = '';
                    clearFeedbackCaptureActive();
                    addBubble(messages, welcomeMessage, 'assistant');
                    if (presenceLearnMoreContext) {
                        addPresenceLearnMoreContext(presenceLearnMoreContext);
                    }
                    if (proactivePromptText) {
                        addBubble(messages, proactivePromptText, 'assistant');
                        rememberMessage(historyStorageKey, history, 'assistant', proactivePromptText);
                    }
                    userBubble = addBubble(messages, userBubbleText, 'user', {
                        attachments: outgoingAttachmentPreviews
                    });
                    rememberMessage(historyStorageKey, history, 'user', userBubbleText);
                }

                if (attachmentIntentCount > 0) {
                    if (data.attachment_upload_failed || data.__status >= 400) {
                        setBubbleAttachmentStatus(userBubble, 'error');
                    } else if (Number(data.attachment_count || 0) >= attachmentIntentCount) {
                        setBubbleAttachmentStatus(userBubble, 'sent');
                    } else {
                        setBubbleAttachmentStatus(userBubble, 'error');
                    }
                }

                var retryLastRequest = function () {
                    form.dataset.bombyxRetryingLastFailure = '1';
                    input.value = question;
                    resizeQuestionField(input);
                    updateSubmitVisibility();
                    if (typeof form.requestSubmit === 'function') {
                        form.requestSubmit();
                    } else {
                        submit.click();
                    }
                };

                if (data.outcome === 'system_status') {
                    var status = data.system_status && typeof data.system_status === 'object'
                        ? data.system_status
                        : {code: 'ai_temporarily_unavailable', retryable: true};
                    var retryAllowed = status.retryable !== false
                        && !retryingLastFailure
                        && question !== ''
                        && attachmentIntentCount === 0;
                    var retryAfterMs = Number(status.retry_after_ms || 0);
                    if (retryAfterMs > 0) {
                        retryAfter = Math.ceil(retryAfterMs / 1000);
                    }
                    addSystemStatus(messages, status, retryAllowed ? retryLastRequest : null);

                    return;
                }

                var answer = text(data.assistant_message || data.answer || data.message || '');
                if (!answer) {
                    throw new Error('The assistant response did not include a reviewed message.');
                }
                var suppressLeadOnlyAnswer = isLeadCaptureOnlyAnswer(answer, data.lead_capture);
                if (!suppressLeadOnlyAnswer) {
                    var answerMeta = {
                        messageId: data.message_id,
                        feedbackToken: data.feedback_token,
                        feedbackUrl: feedbackUrl,
                        widgetKey: widgetKey,
                        widgetToken: widgetTokenFor('feedback'),
                        frameAuthToken: frameAuthToken,
                        pageUrl: renderedPageUrl,
                        showFeedback: showFeedback,
                        sourceLinks: Array.isArray(data.source_links) ? data.source_links : [],
                        onFeedbackOpen: setFeedbackCaptureActive,
                        onFeedbackClose: clearFeedbackCaptureActive,
                        onFeedbackSent: function (rating, suggestedAnswer, details) {
                            if (rating === 'none') {
                                return;
                            }
                            emitAssistantEvent(rating === 'up' ? 'feedback_positive' : 'feedback_negative', {
                                feedback_issue: details && details.feedback_issue ? details.feedback_issue : ''
                            }, {messageId: data.message_id, pageContext: pageContext});
                            if (rating === 'down' && text(suggestedAnswer).trim()) {
                                emitAssistantEvent('improvement_suggested', {
                                    feedback_issue: details && details.feedback_issue ? details.feedback_issue : ''
                                }, {messageId: data.message_id, pageContext: pageContext});
                            }
                        },
                        onFeedbackStateChanged: function (rating, hasDetail) {
                            rememberFeedbackState(historyStorageKey, history, data.message_id, rating, hasDetail);
                        }
                    };
                    addBubble(messages, answer, 'assistant', answerMeta);
                    rememberMessage(historyStorageKey, history, 'assistant', answer, answerMeta);
                    emitAssistantEvent('answer_shown', {
                        source_count: Array.isArray(data.source_links) ? data.source_links.length : 0
                    }, {messageId: data.message_id, pageContext: pageContext});
                }
                renderLeadCard(data.lead_capture);
                if (proactiveEventId) {
                    emitAssistantEvent('proactive_prompt_responded', {
                        response_source: 'message'
                    }, {proactivePromptEventId: proactiveEventId, pageContext: pageContext});
                    pendingProactiveEventId = '';
                    pendingProactiveEventToken = '';
                    pendingProactivePromptText = '';
                    var state = proactiveState();
                    state.pendingEventId = '';
                    state.pendingEventToken = '';
                    state.pendingPromptText = '';
                    saveProactiveState(state);
                }
            }).catch(function (error) {
                removeWorkingBubble(working);
                if (attachmentIntentCount > 0) {
                    setBubbleAttachmentStatus(userBubble, 'error');
                }
                var failureStatus = publicFailureStatus(error);
                if (failureStatus) {
                    addSystemStatus(messages, failureStatus, null);
                    return;
                }
                var retryAllowed = !retryingLastFailure && question !== '' && attachmentIntentCount === 0;
                addSystemStatus(messages, {
                    code: 'ai_temporarily_unavailable',
                    retryable: retryAllowed
                }, retryAllowed ? function () {
                    form.dataset.bombyxRetryingLastFailure = '1';
                    input.value = question;
                    resizeQuestionField(input);
                    updateSubmitVisibility();
                    if (typeof form.requestSubmit === 'function') {
                        form.requestSubmit();
                    } else {
                        submit.click();
                    }
                } : null);
            }).finally(function () {
                removeWorkingBubble(working);
                presenceLearnMoreSubmitting = false;
                var enableInput = function () {
                    if (isLeadCaptureActive()) {
                        return;
                    }
                    input.disabled = false;
                    submit.disabled = false;
                    if (displayMode === 'inline' || frameMode || isPanelOpen(panel)) {
                        maybeFocusInput(input);
                    }
                };

                if (retryAfter > 0) {
                    window.setTimeout(enableInput, retryAfter * 1000);
                } else {
                    enableInput();
                }
            });
        });

        input.addEventListener('input', function () {
            if (window.stopAssistantPresence) window.stopAssistantPresence('typing');
        });
        input.addEventListener('input', function () {
            resizeQuestionField(input);
            updateSubmitVisibility();
        });
        ['change', 'keyup', 'cut'].forEach(function (eventName) {
            input.addEventListener(eventName, function () {
                window.setTimeout(function () {
                    resizeQuestionField(input);
                    updateSubmitVisibility();
                }, 0);
            });
        });
        input.addEventListener('focus', scheduleFocusedComposerViewportSync);
        input.addEventListener('blur', function () {
            updateSubmitVisibility();
            window.setTimeout(syncAssistantViewportHeight, 120);
        });

        input.addEventListener('keydown', function (event) {
            if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                if (typeof form.requestSubmit === 'function') {
                    form.requestSubmit();
                } else {
                    submit.click();
                }
            }
        });

        input.addEventListener('paste', function (event) {
            var files = Array.from(event.clipboardData && event.clipboardData.files ? event.clipboardData.files : []);
            var imageFiles = files.filter(hasAllowedAttachment);
            if (imageFiles.length > 0) {
                event.preventDefault();
                addAttachmentFiles(imageFiles);
                updateSubmitVisibility();
                return;
            }
            window.setTimeout(function () {
                resizeQuestionField(input);
                updateSubmitVisibility();
            }, 0);
        });

        form.addEventListener('dragover', function (event) {
            event.preventDefault();
            form.classList.add('bombyx-assistant__form--dragover');
        });
        form.addEventListener('dragleave', function () {
            form.classList.remove('bombyx-assistant__form--dragover');
        });
        form.addEventListener('drop', function (event) {
            event.preventDefault();
            if (window.stopAssistantPresence) window.stopAssistantPresence('attachment_interaction');
            form.classList.remove('bombyx-assistant__form--dragover');
            addAttachmentFiles(Array.from(event.dataTransfer && event.dataTransfer.files ? event.dataTransfer.files : []));
        });

        resizeQuestionField(input);
        renderAttachmentTray();
        updateSubmitVisibility();
        scrollMessagesToBottom(messages);
        emitAssistantEvent('assistant_impression', {}, {once: true});
        window.addEventListener('pagehide', function () {
            emitAssistantEvent('assistant_engaged', {
                active_ms: currentActiveMs(),
                max_scroll_depth: maxScrollDepth
            }, {beacon: true, keepalive: true});
        });

        if (assistantShouldReopen && launcher && isBubbleMode(displayMode) && !isPanelOpen(panel)) {
            openAssistantPanel({focus: false});
        } else if (openByDefault && launcher && isBubbleMode(displayMode) && !isPanelOpen(panel) && !defaultOpenSuppressed && !manuallyOpened && !visitorSentMessage) {
            openAssistantPanel({focus: false, openReason: 'default_open', suppressDefaultOpen: false});
        }

        if (statusUrl && window.fetch) {
            window.fetch(statusUrl + frameStatusQuery(), {
                method: 'GET',
                credentials: 'same-origin',
                headers: {'Accept': 'application/json'}
            }).then(function (response) {
                return response.ok ? response.json() : null;
            }).then(function (status) {
                if (status && presenceRuntime && typeof presenceRuntime.configure === 'function' && status.assistant_presence) {
                    presenceRuntime.configure({
                        firstDelayMs: boundedNumber(status.assistant_presence.first_delay_seconds, 300, 0, 300) * 1000
                    });
                }

                if (!status || typeof status.property_public === 'undefined') {
                    return;
                }

                var currentPropertyPublic = !!status.property_public;
                var reloadKey = 'bombyx_property_mode_reload_' + widgetKey;
                if (currentPropertyPublic !== propertyPublic && window.sessionStorage) {
                    if (sessionStorage.getItem(reloadKey) !== (currentPropertyPublic ? '1' : '0')) {
                        sessionStorage.setItem(reloadKey, currentPropertyPublic ? '1' : '0');
                        window.location.reload();
                    }
                    return;
                }

                if (window.sessionStorage) {
                    sessionStorage.removeItem(reloadKey);
                }
            }).catch(function () {});
        }

        finishInitialRender(root);
    }

    function boot() {
        document.querySelectorAll('.bombyx-assistant[data-widget-key]').forEach(init);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
