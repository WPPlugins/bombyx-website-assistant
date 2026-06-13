(function () {
                var adminConfig = window.bombyxWebsiteAssistantAdmin || {};
                var adminText = adminConfig.text || {};
                var optionName = adminConfig.optionName || 'bombyx_website_assistant_settings';
                var preview = document.querySelector('[data-bombyx-settings-preview]');
                var controls = document.querySelectorAll('[data-bombyx-color-control]');
                var copyShortcode = document.querySelector('[data-bombyx-copy-shortcode]');
                var shortcode = document.querySelector('[data-bombyx-shortcode]');
                var previewMessages = preview ? preview.querySelector('[data-bombyx-preview-messages]') : null;
                var previewQuestion = preview ? preview.querySelector('[data-bombyx-preview-question]') : null;
                var previewSend = preview ? preview.querySelector('[data-bombyx-preview-send]') : null;
                var previewTitle = preview ? preview.querySelector('[data-bombyx-preview-title]') : null;
                var previewWelcome = preview ? preview.querySelector('[data-bombyx-preview-welcome]') : null;
                var previewLauncher = preview ? preview.querySelector('[data-bombyx-preview-launcher]') : null;
                var previewLauncherLabel = preview ? preview.querySelector('[data-bombyx-preview-launcher-label]') : null;
                var widgetTokens = parseWidgetTokens(preview ? preview.getAttribute('data-widget-tokens') : '');
                var customAvatarObjectUrl = '';
                var previewWorkingStageTemplates = [
                    {
                        delay: 0,
                        title: adminText.understandingRequest || 'Understanding your request',
                        subline: ''
                    },
                    {
                        delay: 1400,
                        title: adminText.checkingTrustedInformation || 'Checking trusted information',
                        subline: ''
                    },
                    {
                        delay: 3500,
                        title: adminText.reviewingRelevantDetails || 'Reviewing relevant details',
                        subline: ''
                    },
                    {
                        delay: 6000,
                        title: adminText.preparingResponse || 'Preparing a response',
                        subline: ''
                    },
                    {
                        delay: 10000,
                        title: adminText.stillWorking || 'Still working',
                        subline: adminText.takingLonger || 'This is taking a little longer than usual.'
                    },
                    {
                        delay: 16000,
                        title: adminText.almostReady || 'Almost ready',
                        subline: adminText.answerWillAppear || 'The answer will appear here.'
                    }
                ];

                function previewWorkingStages() {
                    return previewWorkingStageTemplates.map(function (stage) {
                        return {
                            delay: stage.delay,
                            title: stage.title,
                            subline: stage.subline
                        };
                    });
                }

                function normalizeHex(value) {
                    value = String(value || '').trim();
                    if (value && value.charAt(0) !== '#') {
                        value = '#' + value;
                    }
                    return /^#[0-9a-fA-F]{6}$/.test(value) ? value : '';
                }

                function inputFor(key) {
                    return document.querySelector('[data-bombyx-color-input="' + key + '"]');
                }

                function pickerFor(key) {
                    return document.querySelector('[data-bombyx-color-picker="' + key + '"]');
                }

                function currentColor(key, fallback) {
                    var input = inputFor(key);
                    return normalizeHex(input ? input.value : '') || fallback;
                }

                function currentCorner() {
                    var corner = document.querySelector('select[name="' + optionName + '[corner_style]"]');
                    return corner ? corner.value : 'rounded';
                }

                function radius() {
                    var corner = currentCorner();
                    if (corner === 'square') {
                        return '0px';
                    }
                    if (corner === 'soft') {
                        return '8px';
                    }
                    return '16px';
                }

                function widgetKey() {
                    var input = document.querySelector('textarea[name="' + optionName + '[widget_key]"]');
                    if (input && input.value.trim()) {
                        return input.value.trim();
                    }
                    return preview ? (preview.getAttribute('data-widget-key') || '').trim() : '';
                }

                function parseWidgetTokens(value) {
                    try {
                        var parsed = JSON.parse(String(value || '{}')) || {};
                        return parsed && typeof parsed === 'object' ? parsed : {};
                    } catch (error) {
                        return {};
                    }
                }

                function widgetTokenFor(action) {
                    return String(widgetTokens && widgetTokens[action] ? widgetTokens[action] : '');
                }

                function textSetting(key, fallback) {
                    var input = document.querySelector('[data-bombyx-text-setting="' + key + '"]');
                    var value = input ? input.value.trim() : '';
                    return value || fallback;
                }

                function avatarSetting() {
                    var input = document.querySelector('[data-bombyx-avatar-setting]:checked');
                    return input && input.getAttribute('data-bombyx-avatar-url')
                        ? input.getAttribute('data-bombyx-avatar-url')
                        : (preview ? preview.getAttribute('data-assistant-avatar-url') || '' : '');
                }

                function previewUploadedAvatar(input) {
                    var file = input && input.files && input.files.length ? input.files[0] : null;
                    var customRadio = document.querySelector('[data-bombyx-custom-avatar-setting]');
                    var imageWrap = document.querySelector('[data-bombyx-custom-avatar-image]');

                    if (!file || !customRadio || !imageWrap || !window.URL || !URL.createObjectURL) {
                        return;
                    }

                    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type || '')) {
                        return;
                    }

                    if (customAvatarObjectUrl) {
                        URL.revokeObjectURL(customAvatarObjectUrl);
                    }

                    customAvatarObjectUrl = URL.createObjectURL(file);
                    customRadio.disabled = false;
                    customRadio.checked = true;
                    customRadio.setAttribute('data-bombyx-avatar-url', customAvatarObjectUrl);
                    imageWrap.textContent = '';

                    var image = document.createElement('img');
                    image.src = customAvatarObjectUrl;
                    image.alt = '';
                    imageWrap.appendChild(image);

                    refreshPreviewAvatars();
                    paintPreview();
                }

                function createPreviewAvatar() {
                    var avatar = document.createElement('span');
                    avatar.className = 'bombyx-settings-preview__avatar bombyx-settings-preview__message-avatar';
                    var url = avatarSetting();
                    if (url) {
                        var image = document.createElement('img');
                        image.src = url;
                        image.alt = '';
                        image.setAttribute('aria-hidden', 'true');
                        image.draggable = false;
                        image.onerror = function () {
                            image.hidden = true;
                            avatar.classList.add('bombyx-settings-preview__avatar--fallback');
                            avatar.textContent = 'B';
                        };
                        avatar.appendChild(image);
                    } else {
                        avatar.classList.add('bombyx-settings-preview__avatar--fallback');
                        avatar.textContent = 'B';
                    }
                    return avatar;
                }

                function wrapPreviewBubble(bubble, role) {
                    var row = document.createElement('div');
                    row.className = 'bombyx-settings-preview__message bombyx-settings-preview__message--' + (role === 'user' ? 'user' : 'assistant');
                    if (role === 'assistant') {
                        row.appendChild(createPreviewAvatar());
                    }
                    row.appendChild(bubble);
                    bubble.__previewMessageRow = row;
                    return row;
                }

                function refreshPreviewAvatars() {
                    var url = avatarSetting();
                    if (preview) {
                        preview.setAttribute('data-assistant-avatar-url', url);
                    }
                    document.querySelectorAll('.bombyx-settings-preview__avatar img').forEach(function (image) {
                        image.src = url;
                    });
                }

                function numberSetting(key, fallback, min, max) {
                    var input = document.querySelector('[data-bombyx-number-setting="' + key + '"]');
                    var value = input ? parseInt(input.value, 10) : fallback;
                    if (!isFinite(value)) {
                        value = fallback;
                    }
                    return Math.max(min, Math.min(max, value));
                }

                function resizeTextArea(field) {
                    if (!field) {
                        return;
                    }
                    field.style.height = 'auto';
                    field.style.height = Math.min(field.scrollHeight, 112) + 'px';
                    field.style.overflowY = field.scrollHeight > 112 ? 'auto' : 'hidden';
                }

                function refreshPreviewText() {
                    if (previewLauncherLabel) {
                        previewLauncherLabel.textContent = textSetting('launcher_label', adminText.ask || 'Ask');
                    }
                    if (previewTitle) {
                        previewTitle.textContent = textSetting('assistant_title', adminText.websiteAssistant || 'Website assistant');
                    }
                    if (previewWelcome) {
                        previewWelcome.textContent = textSetting('welcome_message', adminText.defaultWelcome || 'Hi, I can help answer questions about this website.');
                    }
                    if (previewQuestion) {
                        previewQuestion.placeholder = textSetting('question_placeholder', adminText.askQuestion || 'Ask a question');
                        resizeTextArea(previewQuestion);
                    }
                }

                function renderFormattedAnswer(container, value) {
                    var normalized = String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
                    if (!normalized) {
                        container.textContent = '';
                        return;
                    }

                    normalized.split(/\n{2,}/).forEach(function (block) {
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
                                item.textContent = line.replace(/^[-*]\s+/, '').replace(/^\d+[.)]\s+/, '');
                                list.appendChild(item);
                                return;
                            }

                            flushList();
                            var paragraph = document.createElement('p');
                            paragraph.textContent = line;
                            container.appendChild(paragraph);
                        });

                        flushList();
                    });
                }

                function currentWelcomeMessage() {
                    return textSetting('welcome_message', adminText.defaultWelcome || 'Hi, I can help answer questions about this website.');
                }

                function resetPreviewMessages() {
                    if (!previewMessages) {
                        return;
                    }

                    previewMessages.textContent = '';
                    var row = document.createElement('div');
                    row.className = 'bombyx-settings-preview__message bombyx-settings-preview__message--assistant';
                    row.setAttribute('data-bombyx-preview-welcome-row', '');
                    row.appendChild(createPreviewAvatar());
                    previewWelcome = document.createElement('div');
                    previewWelcome.className = 'bombyx-settings-preview__bubble';
                    previewWelcome.setAttribute('data-bombyx-preview-welcome', '');
                    previewWelcome.textContent = currentWelcomeMessage();
                    row.appendChild(previewWelcome);
                    previewMessages.appendChild(row);
                    previewMessages.scrollTop = 0;
                    paintPreview();
                }

                function addPreviewBubble(value, role, withFeedback) {
                    if (!previewMessages) {
                        return null;
                    }

                    var bubble = document.createElement('div');
                    bubble.className = 'bombyx-settings-preview__bubble' + (role === 'user' ? ' bombyx-settings-preview__bubble--user' : '');

                    if (role === 'assistant') {
                        var answer = document.createElement('div');
                        answer.className = 'bombyx-settings-preview__answer';
                        renderFormattedAnswer(answer, value);
                        bubble.appendChild(answer);

                        var feedbackToggle = document.querySelector('[data-bombyx-feedback-toggle]');
                        if (withFeedback && (!feedbackToggle || feedbackToggle.checked)) {
                            var feedback = document.createElement('div');
                            feedback.className = 'bombyx-settings-preview__feedback';
                            feedback.setAttribute('data-bombyx-preview-feedback', '');
                            var helpful = document.createElement('button');
                            helpful.type = 'button';
                            helpful.textContent = adminText.helpfulIcon || 'Helpful';
                            helpful.setAttribute('aria-label', adminText.markHelpful || 'Mark this answer as helpful');
                            var needsWork = document.createElement('button');
                            needsWork.type = 'button';
                            needsWork.textContent = adminText.needsWorkIcon || 'Needs work';
                            needsWork.setAttribute('aria-label', adminText.suggestImprovement || 'Suggest an improvement for this answer');
                            feedback.appendChild(helpful);
                            feedback.appendChild(needsWork);
                            bubble.appendChild(feedback);
                        }
                    } else {
                        bubble.textContent = value;
                    }

                    previewMessages.appendChild(wrapPreviewBubble(bubble, role));
                    previewMessages.scrollTop = previewMessages.scrollHeight;
                    paintPreview();
                    return bubble;
                }

                function addPreviewWorkingBubble() {
                    if (!previewMessages) {
                        return;
                    }

                    var stages = previewWorkingStages();

                    var bubble = document.createElement('div');
                    bubble.className = 'bombyx-settings-preview__bubble bombyx-settings-preview__working-bubble';
                    bubble.setAttribute('role', 'status');
                    bubble.setAttribute('aria-live', 'polite');
                    bubble.setAttribute('aria-atomic', 'true');

                    var row = document.createElement('div');
                    row.className = 'bombyx-settings-preview__working-row';

                    var indicator = document.createElement('div');
                    indicator.className = 'bombyx-settings-preview__working-indicator';
                    indicator.setAttribute('aria-hidden', 'true');

                    for (var dotIndex = 0; dotIndex < 3; dotIndex += 1) {
                        var dot = document.createElement('span');
                        dot.className = 'bombyx-settings-preview__working-dot';
                        indicator.appendChild(dot);
                    }

                    var copy = document.createElement('div');
                    copy.className = 'bombyx-settings-preview__working-copy';

                    var status = document.createElement('div');
                    status.className = 'bombyx-settings-preview__working-status';

                    var subline = document.createElement('div');
                    subline.className = 'bombyx-settings-preview__working-subline';

                    copy.appendChild(status);
                    copy.appendChild(subline);
                    row.appendChild(indicator);
                    row.appendChild(copy);
                    bubble.appendChild(row);

                    bubble.__workingStatus = status;
                    bubble.__workingSubline = subline;
                    bubble.__workingTimerIds = [];

                    previewMessages.appendChild(wrapPreviewBubble(bubble, 'assistant'));
                    bubble.__workingStages = stages;
                    updatePreviewWorkingBubble(bubble, 0);

                    stages.slice(1).forEach(function (stage, index) {
                        var timerId = window.setTimeout(function () {
                            updatePreviewWorkingBubble(bubble, index + 1);
                        }, stage.delay);
                        bubble.__workingTimerIds.push(timerId);
                    });

                    previewMessages.scrollTop = previewMessages.scrollHeight;
                    return bubble;
                }

                function updatePreviewWorkingBubble(bubble, index) {
                    if (!bubble || !bubble.__workingStatus || !bubble.__workingSubline) {
                        return;
                    }

                    var stages = Array.isArray(bubble.__workingStages) && bubble.__workingStages.length
                        ? bubble.__workingStages
                        : previewWorkingStages();
                    var stage = stages[index] || stages[stages.length - 1];
                    bubble.__workingStatus.textContent = stage.title;
                    bubble.__workingSubline.textContent = stage.subline;
                    bubble.__workingSubline.hidden = !stage.subline;

                    var scrollContainer = bubble.__previewMessageRow && bubble.__previewMessageRow.parentNode
                        ? bubble.__previewMessageRow.parentNode
                        : bubble.parentNode;

                    if (scrollContainer) {
                        scrollContainer.scrollTop = scrollContainer.scrollHeight;
                    }
                }

                function removePreviewWorkingBubble(bubble) {
                    if (!bubble) {
                        return;
                    }

                    if (Array.isArray(bubble.__workingTimerIds)) {
                        bubble.__workingTimerIds.forEach(function (timerId) {
                            window.clearTimeout(timerId);
                        });
                        bubble.__workingTimerIds = [];
                    }

                    var row = bubble.__previewMessageRow;
                    if (row && row.parentNode) {
                        row.parentNode.removeChild(row);
                        return;
                    }

                    if (bubble.parentNode) {
                        bubble.parentNode.removeChild(bubble);
                    }
                }

                function askPreviewQuestion() {
                    if (!preview || !previewQuestion || !previewSend) {
                        return;
                    }

                    var question = previewQuestion.value.trim();
                    var key = widgetKey();

                    if (!question) {
                        return;
                    }

                    if (!key) {
                        addPreviewBubble(adminText.addWidgetKey || 'Add a Bombyx widget key above before testing the assistant.', 'assistant', false);
                        previewQuestion.focus();
                        return;
                    }

                    previewQuestion.value = '';
                    resizeTextArea(previewQuestion);
                    previewQuestion.disabled = true;
                    previewSend.disabled = true;
                    addPreviewBubble(question, 'user', false);
                    var loading = addPreviewWorkingBubble();
                    var storageKey = 'bombyx_admin_preview_visitor_' + key;
                    var visitorId = window.localStorage ? localStorage.getItem(storageKey) || '' : '';

                    fetch(preview.getAttribute('data-rest-message'), {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: {
                            'Accept': 'application/json',
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({
                            widget_key: key,
                            widget_token: widgetTokenFor('message'),
                            question: question,
                            visitor_id: visitorId,
                            page_url: preview.getAttribute('data-page-url') || window.location.href
                        })
                    }).then(function (response) {
                        return response.json().then(function (data) {
                            if (!response.ok) {
                                throw new Error(data && data.message ? data.message : adminText.previewUnavailable || 'The assistant preview is unavailable right now.');
                            }
                            return data;
                        });
                    }).then(function (data) {
                        if (data.visitor_id && window.localStorage) {
                            localStorage.setItem(storageKey, data.visitor_id);
                        }
                        removePreviewWorkingBubble(loading);
                        addPreviewBubble(data.answer || data.message || adminText.previewUnavailable || 'The assistant preview is unavailable right now.', 'assistant', !!data.message_id);
                    }).catch(function (error) {
                        removePreviewWorkingBubble(loading);
                        addPreviewBubble(error.message || adminText.previewUnavailable || 'The assistant preview is unavailable right now.', 'assistant', false);
                    }).finally(function () {
                        removePreviewWorkingBubble(loading);
                        previewQuestion.disabled = false;
                        previewSend.disabled = false;
                        previewQuestion.focus();
                    });
                }

                function paintPreview() {
                    if (!preview) {
                        return;
                    }

                    var accent = currentColor('accent_color', '#0e756b');
                    var accentText = currentColor('accent_text_color', '#ffffff');
                    var background = currentColor('background_color', '#ffffff');
                    var textColor = currentColor('text_color', '#111827');
                    var modal = preview.querySelector('.bombyx-settings-preview__modal');
                    var header = preview.querySelector('.bombyx-settings-preview__header');
                    var messages = preview.querySelector('.bombyx-settings-preview__messages');
                    var form = preview.querySelector('.bombyx-settings-preview__form');
                    var userBubble = preview.querySelector('.bombyx-settings-preview__bubble--user');
                    var buttons = preview.querySelectorAll('button');
                    var feedback = preview.querySelector('[data-bombyx-preview-feedback]');
                    var feedbackToggle = document.querySelector('[data-bombyx-feedback-toggle]');
                    var launcherFontSize = numberSetting('launcher_font_size', 14, 10, 28);
                    var launcherPaddingY = numberSetting('launcher_padding_y', 13, 6, 28);
                    var launcherPaddingX = numberSetting('launcher_padding_x', 18, 8, 40);

                    if (modal) {
                        modal.style.backgroundColor = background;
                        modal.style.color = textColor;
                        modal.style.borderRadius = radius();
                    }
                    if (header) {
                        header.style.backgroundColor = accent;
                        header.style.color = accentText;
                    }
                    if (messages) {
                        messages.style.backgroundColor = background;
                    }
                    if (form) {
                        form.style.backgroundColor = background;
                    }
                    if (userBubble) {
                        userBubble.style.backgroundColor = accent;
                        userBubble.style.borderColor = accent;
                        userBubble.style.color = accentText;
                    }
                    if (previewLauncher) {
                        previewLauncher.style.backgroundColor = accent;
                        previewLauncher.style.color = accentText;
                        previewLauncher.style.font = '600 ' + launcherFontSize + 'px/1.2 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
                        previewLauncher.style.padding = launcherPaddingY + 'px ' + launcherPaddingX + 'px';
                    }
                    buttons.forEach(function (button) {
                        if (button === previewLauncher) {
                            return;
                        }
                        if (button.closest('.bombyx-settings-preview__feedback')) {
                            button.style.backgroundColor = 'transparent';
                            button.style.color = textColor;
                            return;
                        }
                        if (button.closest('.bombyx-settings-preview__window-controls')) {
                            button.style.backgroundColor = 'rgba(255, 255, 255, .16)';
                            button.style.color = accentText;
                            button.style.borderColor = 'transparent';
                            return;
                        }
                        button.style.backgroundColor = accent;
                        button.style.color = accentText;
                    });
                    if (feedback) {
                        feedback.hidden = !!feedbackToggle && !feedbackToggle.checked;
                    }
                }

                function setupAdvancedSettingsToggle() {
                    document.querySelectorAll('details.bombyx-settings-section--advanced').forEach(function (details) {
                        var summary = details.querySelector('summary');

                        if (!summary || summary.getAttribute('data-bombyx-advanced-toggle') === '1') {
                            return;
                        }

                        function syncExpandedState() {
                            summary.setAttribute('aria-expanded', details.open ? 'true' : 'false');
                        }

                        summary.setAttribute('data-bombyx-advanced-toggle', '1');
                        summary.setAttribute('role', 'button');
                        summary.setAttribute('tabindex', '0');
                        syncExpandedState();

                        summary.addEventListener('click', function (event) {
                            event.preventDefault();
                            details.open = !details.open;
                            syncExpandedState();
                        });

                        summary.addEventListener('keydown', function (event) {
                            if (event.key !== 'Enter' && event.key !== ' ') {
                                return;
                            }

                            event.preventDefault();
                            details.open = !details.open;
                            syncExpandedState();
                        });
                    });
                }

                controls.forEach(function (control) {
                    var key = control.getAttribute('data-bombyx-color-control');
                    var picker = pickerFor(key);
                    var input = inputFor(key);

                    if (!picker || !input) {
                        return;
                    }

                    picker.addEventListener('input', function () {
                        input.value = picker.value;
                        paintPreview();
                    });

                    input.addEventListener('input', function () {
                        var normalized = normalizeHex(input.value);
                        if (normalized) {
                            picker.value = normalized;
                        }
                        paintPreview();
                    });
                });

                document.querySelectorAll('select, input[type="checkbox"]').forEach(function (field) {
                    field.addEventListener('change', paintPreview);
                });

                if (previewSend) {
                    previewSend.addEventListener('click', askPreviewQuestion);
                }
                if (previewQuestion) {
                    previewQuestion.addEventListener('input', function () {
                        resizeTextArea(previewQuestion);
                    });
                    previewQuestion.addEventListener('keydown', function (event) {
                        if (event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault();
                            askPreviewQuestion();
                        }
                    });
                }
                document.querySelectorAll('[data-bombyx-text-setting]').forEach(function (field) {
                    field.addEventListener('input', refreshPreviewText);
                });

                document.querySelectorAll('[data-bombyx-avatar-setting]').forEach(function (field) {
                    field.addEventListener('change', function () {
                        refreshPreviewAvatars();
                        paintPreview();
                    });
                });

                document.querySelectorAll('[data-bombyx-avatar-upload]').forEach(function (field) {
                    field.addEventListener('change', function () {
                        previewUploadedAvatar(field);
                    });
                });

                document.querySelectorAll('[data-bombyx-number-setting]').forEach(function (field) {
                    field.addEventListener('input', paintPreview);
                });

                document.querySelectorAll('[data-bombyx-show-key]').forEach(function (button) {
                    button.addEventListener('click', function () {
                        var input = button.parentNode ? button.parentNode.querySelector('[data-bombyx-key-input]') : null;
                        if (!input) {
                            return;
                        }
                        if (input.type === 'password') {
                            input.type = 'text';
                            button.textContent = adminText.hide || 'Hide';
                        } else {
                            input.type = 'password';
                            button.textContent = adminText.show || 'Show';
                        }
                    });
                });

                if (copyShortcode && shortcode) {
                    copyShortcode.addEventListener('click', function () {
                        var shortcodeValue = shortcode.value || shortcode.textContent || '';
                        if (navigator.clipboard && navigator.clipboard.writeText) {
                            navigator.clipboard.writeText(shortcodeValue).catch(function () {});
                        } else {
                            var range = document.createRange();
                            range.selectNodeContents(shortcode);
                            window.getSelection().removeAllRanges();
                            window.getSelection().addRange(range);
                            document.execCommand('copy');
                            window.getSelection().removeAllRanges();
                        }
                        copyShortcode.textContent = adminText.copied || 'Copied';
                        window.setTimeout(function () {
                            copyShortcode.textContent = adminText.copyShortcode || 'Copy shortcode';
                        }, 1600);
                    });
                }

                refreshPreviewAvatars();
                refreshPreviewText();
                setupAdvancedSettingsToggle();
                paintPreview();
            })();
