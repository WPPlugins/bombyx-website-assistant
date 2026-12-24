/*
 * Shows the assistant's answer as it is written.
 *
 * Shared by the hosted widget frame and the WordPress plugin. frontend.js sends
 * the message; this draws a streamed reply into the waiting bubble, then hands
 * back the finished reply as ordinary JSON.
 */
(function () {
    'use strict';

    if (!window.crypto || !crypto.randomUUID) {
        return;
    }

    // An unanswered question keeps its id, so trying again continues the same message.
    // An upload always gets a new one: two photos can arrive with the same words.
    var unanswered = new WeakMap();

    window.BombyxAssistantStream = {
        messageId: function (root, question, isUpload) {
            var last = unanswered.get(root);
            if (isUpload || !last || last.question !== question) {
                last = {question: question, id: crypto.randomUUID()};
                unanswered.set(root, last);
            }
            return last.id;
        },
        read: function (root, response) {
            var type = response.headers.get('Content-Type') || '';
            var reply = type.indexOf('text/event-stream') === 0 && response.body
                ? readStream(root, response.body)
                : Promise.resolve(response);

            return reply.then(function (finished) {
                return finished.clone().json().then(function (data) {
                    if (data.assistant_reply_created) {
                        unanswered.delete(root);
                    }
                    return finished;
                }, function () {
                    return finished;
                });
            });
        }
    };

    function readStream(root, body) {
        var reader = body.getReader();
        var decoder = new TextDecoder();
        var draft = createDraft(root);
        var buffer = '';

        function next() {
            return reader.read().then(function (chunk) {
                buffer += decoder.decode(chunk.value || new Uint8Array(), {stream: !chunk.done});
                var events = buffer.split('\n\n');
                buffer = events.pop();
                for (var index = 0; index < events.length; index += 1) {
                    var event = parseEvent(events[index]);
                    if (event.name === 'delta') {
                        draft.add(event.data.t);
                    } else if (event.name === 'done') {
                        draft.stop();
                        return new Response(JSON.stringify(event.data), {
                            status: 200,
                            headers: {'Content-Type': 'application/json'}
                        });
                    }
                }
                if (chunk.done) {
                    throw new Error('The answer stopped before it was finished.');
                }
                return next();
            });
        }

        return next().catch(function (error) {
            draft.stop();
            throw error;
        });
    }

    function parseEvent(source) {
        var name = '';
        var data = '';
        source.split('\n').forEach(function (line) {
            if (line.indexOf('event: ') === 0) {
                name = line.slice(7);
            } else if (line.indexOf('data: ') === 0) {
                data += line.slice(6);
            }
        });
        return {name: name, data: data ? JSON.parse(data) : {}};
    }

    function createDraft(root) {
        var text = '';
        var frame = 0;
        var content = null;
        var messages = null;

        function draw() {
            frame = 0;
            if (!content) {
                var waiting = root.querySelectorAll('.bombyx-assistant__working-bubble');
                var bubble = waiting[waiting.length - 1];
                if (!bubble) {
                    return;
                }
                messages = bubble.closest('.bombyx-assistant__messages');
                content = document.createElement('div');
                content.className = 'bombyx-assistant__answer';
                // Screen readers hear the finished answer once, not every partial version.
                bubble.setAttribute('aria-live', 'off');
                bubble.classList.remove('bombyx-assistant__working-bubble');
                bubble.replaceChildren(content);
            }
            var followed = !messages || messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
            content.replaceChildren(renderDraft(text));
            if (messages && followed) {
                messages.scrollTop = messages.scrollHeight;
            }
        }

        return {
            add: function (value) {
                text += value;
                frame = frame || window.requestAnimationFrame(draw);
            },
            stop: function () {
                window.cancelAnimationFrame(frame);
            }
        };
    }

    // The same paragraphs, lists and bold that frontend.js draws for the finished answer.
    function renderDraft(text) {
        var fragment = document.createDocumentFragment();
        text.split(/\n{2,}/).forEach(function (block) {
            var list = null;
            block.split('\n').forEach(function (raw) {
                var line = raw.trim();
                if (!line) {
                    return;
                }
                var item = line.replace(/^(?:[-*]|\d+[.)])\s+/, '');
                if (item !== line) {
                    list = list || fragment.appendChild(document.createElement('ul'));
                    appendInline(list.appendChild(document.createElement('li')), item);
                    return;
                }
                list = null;
                appendInline(fragment.appendChild(document.createElement('p')), line);
            });
        });
        return fragment;
    }

    function appendInline(container, line) {
        line.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g).forEach(function (part) {
            var link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
            if (link) {
                var anchor = container.appendChild(document.createElement('a'));
                anchor.href = link[2];
                anchor.target = '_top';
                anchor.rel = 'noopener noreferrer';
                anchor.textContent = link[1];
            } else if (/^\*\*[^*]+\*\*$/.test(part)) {
                container.appendChild(document.createElement('strong')).textContent = part.slice(2, -2);
            } else {
                // A bold mark that has not been closed yet.
                container.appendChild(document.createTextNode(part.replace('**', '')));
            }
        });
    }
}());
