(function (blocks, element, blockEditor, components) {
    var el = element.createElement;
    var InspectorControls = blockEditor.InspectorControls;
    var useBlockProps = blockEditor.useBlockProps;
    var PanelBody = components.PanelBody;

    var WIDTHS = {
        default: '840px',
        narrow: '620px',
        wide: '1040px',
        full: '100%'
    };

    function setting(key, fallback) {
        var config = window.bombyxWebsiteAssistantBlock || {};
        var value = config[key];
        return value == null || String(value).trim() === '' ? fallback : String(value);
    }

    function attr(attributes, key, fallback) {
        var value = attributes[key];
        return value == null || String(value).trim() === '' ? fallback : value;
    }

    function colorAttr(attributes, key, fallback) {
        var value = String(attr(attributes, key, '')).trim();
        return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
    }

    function numericAttr(attributes, key, fallback, min, max) {
        var number = parseInt(attributes[key], 10);
        if (!isFinite(number)) {
            return fallback;
        }
        return Math.max(min, Math.min(max, number));
    }

    function widthValue(attributes) {
        var preset = String(attr(attributes, 'widthPreset', 'default'));
        var custom = String(attr(attributes, 'customWidth', '')).trim();
        if (preset === 'custom' && /^(\d+|\d*\.\d+)(px|%|rem|em|vw|ch)$/i.test(custom)) {
            return custom;
        }
        return WIDTHS[preset] || WIDTHS.default;
    }

    function alignItemsFor(attributes) {
        var align = String(attr(attributes, 'align', 'center'));
        if (align === 'left') {
            return 'flex-start';
        }
        if (align === 'right') {
            return 'flex-end';
        }
        return 'center';
    }

    function radius(attributes) {
        var corner = String(attr(attributes, 'cornerStyle', '')).trim() || setting('cornerStyle', 'rounded');
        if (corner === 'square') {
            return '0px';
        }
        if (corner === 'soft') {
            return '8px';
        }
        return '16px';
    }

    function sendIcon() {
        return el(
            'svg',
            { 'aria-hidden': 'true', viewBox: '0 0 24 24', focusable: 'false' },
            el('path', { d: 'M12 19V5m0 0-6 6m6-6 6 6' })
        );
    }

    function assistantAvatar(className) {
        var url = setting('assistantAvatarUrl', '');

        return el(
            'span',
            { className: 'bombyx-assistant__avatar ' + className, 'aria-hidden': 'true' },
            url
                ? el('img', { src: url, alt: '', draggable: false })
                : 'B'
        );
    }

    function resetColor(setAttributes, key) {
        var update = {};
        update[key] = '';
        setAttributes(update);
    }

    function field(label, control, help) {
        return el(
            'div',
            { style: { marginBottom: '16px' } },
            el('label', {
                className: 'components-base-control__label',
                style: { display: 'block', marginBottom: '8px' }
            }, label),
            control,
            help ? el('p', {
                className: 'components-base-control__help',
                style: { marginTop: '6px' }
            }, help) : null
        );
    }

    function selectField(label, value, onChange, options, help) {
        return field(
            label,
            el(
                'select',
                {
                    className: 'components-select-control__input',
                    value: value,
                    onChange: function (event) { onChange(event.target.value); },
                    style: { width: '100%' }
                },
                options.map(function (option) {
                    return el('option', { key: option.value, value: option.value }, option.label);
                })
            ),
            help
        );
    }

    function rangeField(label, value, suffix, min, max, step, onChange, emptyLabel) {
        var displayValue = value === 0 && emptyLabel != null ? emptyLabel : String(value) + suffix;

        return el(
            'div',
            { style: { marginBottom: '16px' } },
            el(
                'div',
                {
                    style: {
                        alignItems: 'center',
                        display: 'flex',
                        justifyContent: 'space-between',
                        marginBottom: '8px'
                    }
                },
                el('label', { className: 'components-base-control__label' }, label),
                el('span', {
                    style: {
                        color: '#50575e',
                        fontSize: '12px',
                        fontVariantNumeric: 'tabular-nums'
                    }
                }, displayValue)
            ),
            el('input', {
                type: 'range',
                min: min,
                max: max,
                step: step,
                value: value,
                onChange: function (event) { onChange(parseInt(event.target.value, 10) || 0); },
                style: { width: '100%' }
            })
        );
    }

    function colorControl(label, key, attributes, setAttributes, fallback) {
        var value = colorAttr(attributes, key, fallback);
        var setValue = function (next) {
            var update = {};
            update[key] = next || '';
            setAttributes(update);
        };

        return el(
            'div',
            { className: 'bombyx-block-color-control', style: { marginBottom: '18px' } },
            el('label', {
                className: 'components-base-control__label',
                style: { display: 'block', marginBottom: '8px' }
            }, label),
            el(
                'div',
                { style: { alignItems: 'center', display: 'flex', gap: '8px', marginBottom: '8px' } },
                el('input', {
                    type: 'color',
                    value: value,
                    onChange: function (event) { setValue(event.target.value); },
                    style: { height: '32px', padding: '2px', width: '44px' }
                }),
                el('input', {
                    type: 'text',
                    className: 'components-text-control__input',
                    value: attr(attributes, key, ''),
                    placeholder: fallback,
                    onChange: function (event) { setValue(event.target.value); },
                    style: { flex: '1 1 auto', minWidth: 0 }
                })
            ),
            el(
                'button',
                {
                    type: 'button',
                    className: 'button button-secondary',
                    onClick: function () { resetColor(setAttributes, key); }
                },
                'Use global'
            )
        );
    }

    blocks.registerBlockType('bombyx/website-assistant', {
        edit: function (props) {
            var attributes = props.attributes || {};
            var setAttributes = props.setAttributes;
            var settingsUrl = setting('settingsUrl', '/wp-admin/admin.php?page=bombyx-website-assistant');
            var title = setting('assistantTitle', 'Website assistant');
            var welcome = setting('welcomeMessage', 'Hi, I can help answer questions about this website.');
            var placeholder = setting('questionPlaceholder', 'Ask a question');
            var accent = colorAttr(attributes, 'accentColor', setting('accentColor', '#0e756b'));
            var accentText = colorAttr(attributes, 'accentTextColor', setting('accentTextColor', '#ffffff'));
            var background = colorAttr(attributes, 'backgroundColor', setting('backgroundColor', '#ffffff'));
            var textColor = colorAttr(attributes, 'textColor', setting('textColor', '#111827'));
            var padding = numericAttr(attributes, 'padding', 0, 0, 48);
            var minHeight = numericAttr(attributes, 'minHeight', 0, 0, 720);
            var blockProps = useBlockProps({
                className: 'bombyx-assistant bombyx-assistant--inline bombyx-assistant-editor-preview',
                style: {
                    '--bombyx-assistant-accent': accent,
                    '--bombyx-assistant-accent-text': accentText,
                    '--bombyx-assistant-background': background,
                    '--bombyx-assistant-text': textColor,
                    '--bombyx-assistant-radius': radius(attributes),
                    '--bombyx-assistant-inline-max-width': widthValue(attributes),
                    '--bombyx-assistant-inline-padding': padding + 'px',
                    '--bombyx-assistant-inline-min-height': minHeight ? minHeight + 'px' : '0px',
                    alignItems: alignItemsFor(attributes),
                    boxSizing: 'border-box',
                    display: 'flex',
                    flexDirection: 'column',
                    maxWidth: 'none',
                    margin: '24px 0',
                    padding: padding + 'px',
                    width: '100%'
                }
            });

            return [
                el(
                    InspectorControls,
                    { key: 'settings' },
                    el(
                        PanelBody,
                        { title: 'Bombyx layout', initialOpen: true },
                        selectField(
                            'Width',
                            attr(attributes, 'widthPreset', 'default'),
                            function (value) { setAttributes({ widthPreset: value }); },
                            [
                                { label: 'Default', value: 'default' },
                                { label: 'Narrow', value: 'narrow' },
                                { label: 'Wide', value: 'wide' },
                                { label: 'Full width', value: 'full' },
                                { label: 'Custom', value: 'custom' }
                            ]
                        ),
                        attr(attributes, 'widthPreset', 'default') === 'custom' && field(
                            'Custom width',
                            el('input', {
                                type: 'text',
                                className: 'components-text-control__input',
                                value: attr(attributes, 'customWidth', ''),
                                onChange: function (event) { setAttributes({ customWidth: event.target.value }); },
                                style: { width: '100%' }
                            }),
                            'Use px, %, rem, em, vw, or ch.'
                        ),
                        selectField(
                            'Alignment',
                            attr(attributes, 'align', 'center'),
                            function (value) { setAttributes({ align: value }); },
                            [
                                { label: 'Left', value: 'left' },
                                { label: 'Center', value: 'center' },
                                { label: 'Right', value: 'right' }
                            ]
                        ),
                        rangeField('Padding', padding, 'px', 0, 48, 1, function (value) {
                            setAttributes({ padding: value });
                        }),
                        rangeField('Minimum height', minHeight, 'px', 0, 720, 20, function (value) {
                            setAttributes({ minHeight: value });
                        }, 'Off')
                    ),
                    el(
                        PanelBody,
                        { title: 'Bombyx design overrides', initialOpen: false },
                        selectField(
                            'Corners',
                            attr(attributes, 'cornerStyle', ''),
                            function (value) { setAttributes({ cornerStyle: value }); },
                            [
                                { label: 'Use global setting', value: '' },
                                { label: 'Rounded', value: 'rounded' },
                                { label: 'Soft', value: 'soft' },
                                { label: 'Square', value: 'square' }
                            ]
                        ),
                        colorControl('Accent color', 'accentColor', attributes, setAttributes, setting('accentColor', '#0e756b')),
                        colorControl('Accent text color', 'accentTextColor', attributes, setAttributes, setting('accentTextColor', '#ffffff')),
                        colorControl('Background color', 'backgroundColor', attributes, setAttributes, setting('backgroundColor', '#ffffff')),
                        colorControl('Text color', 'textColor', attributes, setAttributes, setting('textColor', '#111827')),
                        el(
                            'p',
                            {
                                style: {
                                    borderTop: '1px solid #dcdcde',
                                    color: '#50575e',
                                    margin: '16px 0 0',
                                    paddingTop: '12px'
                                }
                            },
                            'Widget key, default text, and site-wide bubble are managed in ',
                            el('a', { href: settingsUrl }, 'Bombyx Assistant settings'),
                            '.'
                        )
                    )
                ),
                el(
                    'div',
                    blockProps,
                    el(
                        'section',
                        {
                            className: 'bombyx-assistant__panel',
                            'aria-label': 'Bombyx Website Assistant preview',
                            style: {
                                maxWidth: widthValue(attributes),
                                width: '100%'
                            }
                        },
                        el(
                            'div',
                            { className: 'bombyx-assistant__header' },
                            el('span', { className: 'bombyx-assistant__title' }, title),
                            el(
                                'div',
                                { className: 'bombyx-assistant__window-controls' },
                                el(
                                    'button',
                                    { type: 'button', className: 'bombyx-assistant__icon-button', tabIndex: -1, 'aria-label': 'New chat', title: 'New chat' },
                                    el(
                                        'svg',
                                        { 'aria-hidden': 'true', viewBox: '0 0 24 24', focusable: 'false' },
                                        el('path', { d: 'M12 20h9' }),
                                        el('path', { d: 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z' })
                                    )
                                ),
                                el(
                                    'button',
                                    { type: 'button', className: 'bombyx-assistant__icon-button', tabIndex: -1, 'aria-label': 'Expand chat', title: 'Expand chat' },
                                    el(
                                        'svg',
                                        { 'aria-hidden': 'true', viewBox: '0 0 24 24', focusable: 'false' },
                                        el('path', { d: 'M8 3H3v5M3 3l6 6M16 3h5v5M21 3l-6 6M3 21l6-6M3 16v5h5M21 21l-6-6M16 21h5v-5' })
                                    )
                                ),
                                el(
                                    'button',
                                    { type: 'button', className: 'bombyx-assistant__icon-button', tabIndex: -1, 'aria-label': 'Restore original chat size', title: 'Restore original chat size' },
                                    el(
                                        'svg',
                                        { 'aria-hidden': 'true', viewBox: '0 0 24 24', focusable: 'false' },
                                        el('path', { d: 'M5 12h14' })
                                    )
                                )
                            )
                        ),
                        el(
                            'div',
                            { className: 'bombyx-assistant__messages' },
                            el(
                                'div',
                                { className: 'bombyx-assistant__message bombyx-assistant__message--assistant' },
                                assistantAvatar('bombyx-assistant__message-avatar'),
                                el(
                                    'div',
                                    { className: 'bombyx-assistant__bubble' },
                                    el(
                                        'div',
                                        { className: 'bombyx-assistant__answer' },
                                        el('p', {}, welcome)
                                    )
                                )
                            )
                        ),
                        el(
                            'div',
                            { className: 'bombyx-assistant__form' },
                            el(
                                'div',
                                { className: 'bombyx-assistant__input-row' },
                                el('textarea', { rows: 2, placeholder: placeholder, readOnly: true, tabIndex: -1 }),
                                el(
                                    'button',
                                    { type: 'button', 'aria-label': 'Send message', tabIndex: -1 },
                                    sendIcon()
                                )
                            ),
                            el(
                                'div',
                                { className: 'bombyx-assistant__footer-meta' },
                                el(
                                    'div',
                                    { className: 'bombyx-assistant__disclosure' },
                                    el('span', {}, 'This is AI. It can make mistakes.')
                                )
                            ),
                            el(
                                'small',
                                { hidden: true }
                            )
                        )
                    )
                )
            ];
        },
        save: function () {
            return null;
        }
    });
})(window.wp.blocks, window.wp.element, window.wp.blockEditor, window.wp.components);
