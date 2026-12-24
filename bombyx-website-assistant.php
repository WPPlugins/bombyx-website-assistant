<?php
/**
 * Plugin Name: Bombyx Website Assistant
 * Plugin URI: https://bombyxlabs.com/what-we-do/wordpress-assistant/
 * Description: Add a trained Bombyx Labs assistant to your WordPress site so visitors can get answers on any page.
 * Version: 1.0.201
 * Requires at least: 6.6
 * Requires PHP: 7.4
 * Author: Bombyx Labs
 * Author URI: https://bombyxlabs.com
 * License: GPL-2.0-or-later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain: bombyx-website-assistant
 */
if (! defined('ABSPATH')) {
    exit;
}

final class Bombyx_Website_Assistant
{
    private const VERSION = '1.0.201';

    private const SETTINGS_SCHEMA_VERSION = 11;

    /** Posts whose publish or unpublish notice already went out during this request. */
    private array $status_events_sent = [];

    private const OPTION = 'bombyx_website_assistant_settings';

    private const CUSTOM_ASSISTANT_AVATAR = 'custom-upload';

    private const ASSISTANT_AVATAR_UPLOAD_FIELD = 'bombyx_website_assistant_avatar_upload';

    private const REST_NAMESPACE = 'bombyx/v1';

    private const API_BASE = 'https://bombyxlabs.com/api/widget/';

    private const KEY_PATTERN = '/^[A-Za-z0-9_-]{20,80}$/';

    public function __construct()
    {
        add_action('init', [$this, 'register_block']);
        add_action('init', [$this, 'serve_bootstrap_probe'], 0);
        add_action('init', [$this, 'register_shortcode']);
        add_action('admin_menu', [$this, 'register_settings_page']);
        add_action('admin_init', [$this, 'register_settings']);
        add_action('updated_option', [$this, 'handle_settings_option_updated'], 10, 3);
        add_action('added_option', [$this, 'handle_settings_option_added'], 10, 2);
        add_action('admin_notices', [$this, 'render_activation_notice']);
        add_action('admin_post_bombyx_website_assistant_verify_key', [$this, 'handle_verify_key']);
        add_action('admin_post_bombyx_website_assistant_scan_site', [$this, 'handle_scan_site']);
        add_action('save_post', [$this, 'handle_content_saved'], 20, 3);
        add_action('transition_post_status', [$this, 'handle_post_status_transition'], 20, 3);
        add_action('trashed_post', [$this, 'handle_post_trashed'], 20, 1);
        add_action('before_delete_post', [$this, 'handle_post_deleted'], 20, 1);
        add_action('admin_enqueue_scripts', [$this, 'enqueue_admin_assets']);
        add_action('enqueue_block_editor_assets', [$this, 'enqueue_block_editor_settings']);
        add_filter('plugin_action_links_'.plugin_basename(__FILE__), [$this, 'add_plugin_action_links']);
        add_action('wp_enqueue_scripts', [$this, 'maybe_enqueue_frontend_assets']);
        add_action('wp_footer', [$this, 'render_global_bubble']);
        add_action('rest_api_init', [$this, 'register_rest_routes']);
        add_action('admin_init', [$this, 'register_privacy_policy_content']);
    }

    public function register_block(): void
    {
        register_block_type(__DIR__, [
            'render_callback' => [$this, 'render_block'],
        ]);
    }

    public function serve_bootstrap_probe(): void
    {
        // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- public one-time bootstrap probe; verified by transient token and hash_equals; not an admin state-changing action.
        $token = isset($_GET['bombyx_bootstrap_token']) ? sanitize_text_field((string) wp_unslash($_GET['bombyx_bootstrap_token'])) : '';
        // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- public one-time bootstrap probe; verified by transient token and hash_equals; not an admin state-changing action.
        $key = $this->extract_widget_key(isset($_GET['widget_key']) ? sanitize_text_field((string) wp_unslash($_GET['widget_key'])) : '');
        if ($token === '' || $key === '') {
            return;
        }

        $stored = get_transient('bombyx_bootstrap_'.$key);
        if (! is_string($stored) || ! hash_equals($stored, $token)) {
            status_header(404);
            exit;
        }

        delete_transient('bombyx_bootstrap_'.$key);
        nocache_headers();
        header('Content-Type: text/plain; charset=utf-8');
        echo esc_html('bombyx-bootstrap:'.$key.':'.$token);
        exit;
    }

    public function register_shortcode(): void
    {
        add_shortcode('bombyx_assistant', [$this, 'render_shortcode']);
    }

    public function enqueue_block_editor_settings(): void
    {
        if (! is_admin()) {
            return;
        }

        $settings = $this->settings();
        $data = [
            'settingsUrl' => admin_url('admin.php?page=bombyx-website-assistant'),
            'assistantTitle' => $settings['assistant_title'],
            'assistantAvatar' => $settings['assistant_avatar'],
            'assistantAvatarUrl' => $this->assistant_avatar_url($settings['assistant_avatar'], $settings),
            'assistantAvatarAlt' => $this->assistant_avatar_alt($settings['assistant_avatar'], $settings),
            'assistantAvatarOptions' => $this->assistant_avatar_options($settings),
            'welcomeMessage' => $settings['welcome_message'],
            'questionPlaceholder' => $settings['question_placeholder'],
            'accentColor' => $settings['accent_color'],
            'accentTextColor' => $settings['accent_text_color'],
            'backgroundColor' => $settings['background_color'],
            'textColor' => $settings['text_color'],
            'cornerStyle' => $settings['corner_style'],
        ];

        wp_add_inline_script(
            'bombyx-website-assistant-editor-script',
            'window.bombyxWebsiteAssistantBlock = '.wp_json_encode($data).';',
            'before'
        );
    }

    public function enqueue_admin_assets(string $hook_suffix): void
    {
        if (strpos($hook_suffix, 'bombyx-website-assistant') === false) {
            return;
        }

        wp_enqueue_style(
            'bombyx-website-assistant-admin',
            plugins_url('assets/admin.css', __FILE__),
            [],
            $this->frontend_asset_version('assets/admin.css')
        );

        wp_enqueue_script(
            'bombyx-website-assistant-admin',
            plugins_url('assets/admin.js', __FILE__),
            [],
            $this->frontend_asset_version('assets/admin.js'),
            true
        );

        wp_add_inline_script(
            'bombyx-website-assistant-admin',
            'window.bombyxWebsiteAssistantAdmin = '.wp_json_encode($this->admin_asset_config()).';',
            'before'
        );
    }

    private function admin_asset_config(): array
    {
        return [
            'optionName' => self::OPTION,
            'avatarOptions' => $this->assistant_avatar_options($this->settings()),
            'text' => [
                'understandingRequest' => __('Understanding your request', 'bombyx-website-assistant'),
                'checkingTrustedInformation' => __('Checking trusted information', 'bombyx-website-assistant'),
                'reviewingRelevantDetails' => __('Reviewing relevant details', 'bombyx-website-assistant'),
                'preparingResponse' => __('Preparing a response', 'bombyx-website-assistant'),
                'stillWorking' => __('Still working', 'bombyx-website-assistant'),
                'takingLonger' => __('This is taking a little longer than usual.', 'bombyx-website-assistant'),
                'almostReady' => __('Almost ready', 'bombyx-website-assistant'),
                'answerWillAppear' => __('The answer will appear here.', 'bombyx-website-assistant'),
                'ask' => __('Ask', 'bombyx-website-assistant'),
                'websiteAssistant' => __('Website assistant', 'bombyx-website-assistant'),
                'defaultWelcome' => __('Hi, I can help answer questions about this website.', 'bombyx-website-assistant'),
                'askQuestion' => __('Ask a question', 'bombyx-website-assistant'),
                'helpfulIcon' => __('👍', 'bombyx-website-assistant'),
                'needsWorkIcon' => __('👎', 'bombyx-website-assistant'),
                'markHelpful' => __('Mark this answer as helpful', 'bombyx-website-assistant'),
                'suggestImprovement' => __('Suggest an improvement for this answer', 'bombyx-website-assistant'),
                'addWidgetKey' => __('Add a Bombyx widget key above before testing the assistant.', 'bombyx-website-assistant'),
                'previewUnavailable' => __('The assistant preview is unavailable right now.', 'bombyx-website-assistant'),
                'copied' => __('Copied', 'bombyx-website-assistant'),
                'copyShortcode' => __('Copy shortcode', 'bombyx-website-assistant'),
                'hide' => __('Hide', 'bombyx-website-assistant'),
                'show' => __('Show', 'bombyx-website-assistant'),
            ],
        ];
    }

    private function assistant_avatar_options(?array $settings = null): array
    {
        $options = [
            'bombyx-face' => [
                'key' => 'bombyx-face',
                'label' => __('Default Bombyx avatar', 'bombyx-website-assistant'),
                'filename' => 'bombyx-face.png',
                'extension' => 'png',
                'alt' => __('Assistant avatar', 'bombyx-website-assistant'),
            ],
        ];

        $attachment_id = $this->assistant_avatar_attachment_id($settings);
        $custom_url = $attachment_id > 0 ? wp_get_attachment_image_url($attachment_id, 'thumbnail') : false;

        if ($custom_url) {
            $options[self::CUSTOM_ASSISTANT_AVATAR] = [
                'key' => self::CUSTOM_ASSISTANT_AVATAR,
                'label' => __('Custom uploaded avatar', 'bombyx-website-assistant'),
                'url' => $custom_url,
                'alt' => __('Assistant avatar', 'bombyx-website-assistant'),
            ];
        }

        return $options;
    }

    private function default_assistant_avatar(): string
    {
        return 'bombyx-face';
    }

    private function sanitize_assistant_avatar(string $value, ?array $settings = null): string
    {
        return array_key_exists($value, $this->assistant_avatar_options($settings))
            ? $value
            : $this->default_assistant_avatar();
    }

    private function assistant_avatar_url(string $key, ?array $settings = null): string
    {
        $key = $this->sanitize_assistant_avatar($key, $settings);
        $option = $this->assistant_avatar_options($settings)[$key];

        if ($key === self::CUSTOM_ASSISTANT_AVATAR) {
            return (string) ($option['url'] ?? '');
        }

        return plugin_dir_url(__FILE__).'assets/avatars/'.$option['filename'].'?ver='.self::VERSION;
    }

    private function assistant_avatar_alt(string $key, ?array $settings = null): string
    {
        $key = $this->sanitize_assistant_avatar($key, $settings);

        return (string) $this->assistant_avatar_options($settings)[$key]['alt'];
    }

    private function assistant_avatar_attachment_id(?array $settings = null): int
    {
        $settings = $settings ?? (array) get_option(self::OPTION, []);

        return max(0, absint($settings['assistant_avatar_attachment_id'] ?? 0));
    }

    public function register_settings_page(): void
    {
        add_menu_page(
            __('Bombyx Assistant', 'bombyx-website-assistant'),
            __('Bombyx Assistant', 'bombyx-website-assistant'),
            'manage_options',
            'bombyx-website-assistant',
            [$this, 'render_settings_page'],
            'dashicons-format-chat',
            58
        );

        add_submenu_page(
            'bombyx-website-assistant',
            __('Assistant Settings', 'bombyx-website-assistant'),
            __('Assistant Settings', 'bombyx-website-assistant'),
            'manage_options',
            'bombyx-website-assistant',
            [$this, 'render_settings_page']
        );

        add_submenu_page(
            'bombyx-website-assistant',
            __('Page Scan', 'bombyx-website-assistant'),
            __('Page Scan', 'bombyx-website-assistant'),
            'manage_options',
            'bombyx-website-assistant-scan',
            [$this, 'render_settings_page']
        );

        add_submenu_page(
            'bombyx-website-assistant',
            __('Key Activation', 'bombyx-website-assistant'),
            __('Key Activation', 'bombyx-website-assistant'),
            'manage_options',
            'bombyx-website-assistant-activation',
            [$this, 'render_settings_page']
        );
    }

    public function register_settings(): void
    {
        register_setting(
            'bombyx_website_assistant',
            self::OPTION,
            [
                'type' => 'array',
                'sanitize_callback' => [$this, 'sanitize_settings'],
                'default' => $this->default_settings(),
            ]
        );

        add_settings_section(
            'bombyx_website_assistant_main',
            __('Assistant setup', 'bombyx-website-assistant'),
            [$this, 'render_settings_intro'],
            'bombyx-website-assistant'
        );

        add_settings_field(
            'shortcode',
            __('Shortcode', 'bombyx-website-assistant'),
            [$this, 'render_shortcode_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'launcher_label',
            __('Launcher button text', 'bombyx-website-assistant'),
            [$this, 'render_launcher_label_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'assistant_avatar',
            __('Assistant avatar', 'bombyx-website-assistant'),
            [$this, 'render_assistant_avatar_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'launcher_font_size',
            __('Launcher text size', 'bombyx-website-assistant'),
            [$this, 'render_launcher_font_size_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'launcher_padding_y',
            __('Launcher vertical padding', 'bombyx-website-assistant'),
            [$this, 'render_launcher_padding_y_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'launcher_padding_x',
            __('Launcher horizontal padding', 'bombyx-website-assistant'),
            [$this, 'render_launcher_padding_x_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'assistant_title',
            __('Assistant Name', 'bombyx-website-assistant'),
            [$this, 'render_assistant_title_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'welcome_message',
            __('Welcome message', 'bombyx-website-assistant'),
            [$this, 'render_welcome_message_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'question_placeholder',
            __('Question placeholder', 'bombyx-website-assistant'),
            [$this, 'render_question_placeholder_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'accent_color',
            __('Accent color', 'bombyx-website-assistant'),
            [$this, 'render_accent_color_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'accent_text_color',
            __('Accent text color', 'bombyx-website-assistant'),
            [$this, 'render_accent_text_color_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'background_color',
            __('Background color', 'bombyx-website-assistant'),
            [$this, 'render_background_color_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'text_color',
            __('Text color', 'bombyx-website-assistant'),
            [$this, 'render_text_color_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'corner_style',
            __('Corners', 'bombyx-website-assistant'),
            [$this, 'render_corner_style_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'global_bubble',
            __('Site-wide bubble', 'bombyx-website-assistant'),
            [$this, 'render_global_bubble_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'chat_window_size',
            __('Chat window size', 'bombyx-website-assistant'),
            [$this, 'render_chat_window_size_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'allow_expand',
            __('Expand control', 'bombyx-website-assistant'),
            [$this, 'render_allow_expand_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'shared_device_mode',
            __('Shared device mode', 'bombyx-website-assistant'),
            [$this, 'render_shared_device_mode_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

        add_settings_field(
            'show_feedback',
            __('Answer feedback', 'bombyx-website-assistant'),
            [$this, 'render_show_feedback_field'],
            'bombyx-website-assistant',
            'bombyx_website_assistant_main'
        );

    }

    public function sanitize_settings(array $input): array
    {
        $settings = $this->settings();
        $key = $this->extract_widget_key((string) ($input['widget_key'] ?? ''));
        $avatar_attachment_id = max(0, absint($input['assistant_avatar_attachment_id'] ?? $settings['assistant_avatar_attachment_id'] ?? 0));
        $uploaded_avatar_id = $this->handle_assistant_avatar_upload();
        if ($uploaded_avatar_id > 0) {
            $avatar_attachment_id = $uploaded_avatar_id;
            $input['assistant_avatar'] = self::CUSTOM_ASSISTANT_AVATAR;
        }

        if ((string) ($input['widget_key'] ?? '') !== '' && $key === '') {
            add_settings_error(
                self::OPTION,
                'invalid_widget_key',
                __('Enter a valid Bombyx widget key or Bombyx install code.', 'bombyx-website-assistant')
            );
        }

        $previous_key = $this->extract_widget_key((string) ($settings['widget_key'] ?? ''));
        $key = $key !== '' ? $key : (string) $settings['widget_key'];
        $entitlement = $key !== '' ? $this->fetch_widget_status($key, true) : null;
        $activation_status = $entitlement['valid'] ?? null;
        $key_verified = $entitlement['key_verified'] ?? null;
        $needs_turn_on = $entitlement['needs_turn_on'] ?? null;
        $key_changed = $previous_key !== '' && $key !== '' && ! hash_equals($previous_key, $key);

        if ($key !== '' && $entitlement === null && $key_changed) {
            return $this->apply_widget_status_unavailable($settings, $key, true);
        }

        $mobile_mode = $this->sanitize_mobile_mode_from_input($input, $settings);

        $sanitized = [
            'enabled' => '1',
            'global_bubble' => ! empty($input['global_bubble']) ? '1' : '0',
            'open_by_default' => ! empty($input['open_by_default']) ? '1' : '0',
            'chat_window_size' => $this->sanitize_window_size((string) ($input['chat_window_size'] ?? 'comfortable')),
            'allow_expand' => ! empty($input['allow_expand']) ? '1' : '0',
            'mobile_fullscreen' => $mobile_mode === 'fullscreen' ? '1' : '0',
            'mobile_mode' => $mobile_mode,
            'shared_device_mode' => ! empty($input['shared_device_mode']) ? '1' : '0',
            'show_feedback' => ! empty($input['show_feedback']) ? '1' : '0',
            // Retain legacy values for reversible upgrades, but Presence owns all new proactive behavior.
            'proactive_enabled' => (string) ($settings['proactive_enabled'] ?? '0'),
            'proactive_delay_seconds' => (string) ($settings['proactive_delay_seconds'] ?? '12'),
            'proactive_cooldown_hours' => (string) ($settings['proactive_cooldown_hours'] ?? '24'),
            'proactive_max_prompts_per_session' => (string) ($settings['proactive_max_prompts_per_session'] ?? '1'),
            'proactive_use_page_history' => (string) ($settings['proactive_use_page_history'] ?? '1'),
            'proactive_excluded_paths' => (string) ($settings['proactive_excluded_paths'] ?? ''),
            'proactive_prompt_style' => (string) ($settings['proactive_prompt_style'] ?? 'consultative'),
            'widget_key' => $key,
            'accent_color' => $this->sanitize_hex_input((string) ($input['accent_color'] ?? ''), '#0e756b'),
            'accent_text_color' => $this->sanitize_hex_input((string) ($input['accent_text_color'] ?? ''), '#ffffff'),
            'background_color' => $this->sanitize_hex_input((string) ($input['background_color'] ?? ''), '#ffffff'),
            'text_color' => $this->sanitize_hex_input((string) ($input['text_color'] ?? ''), '#111827'),
            'corner_style' => $this->sanitize_corner_style((string) ($input['corner_style'] ?? 'rounded')),
            'launcher_label' => $this->sanitize_short_text((string) ($input['launcher_label'] ?? ''), 'Ask', 40),
            'assistant_avatar' => $this->sanitize_assistant_avatar(
                (string) ($input['assistant_avatar'] ?? $settings['assistant_avatar'] ?? ''),
                ['assistant_avatar_attachment_id' => $avatar_attachment_id]
            ),
            'assistant_avatar_attachment_id' => (string) $avatar_attachment_id,
            'launcher_font_size' => $this->sanitize_int_setting($input['launcher_font_size'] ?? null, 14, 10, 28),
            'launcher_padding_y' => $this->sanitize_int_setting($input['launcher_padding_y'] ?? null, 13, 6, 28),
            'launcher_padding_x' => $this->sanitize_int_setting($input['launcher_padding_x'] ?? null, 18, 8, 40),
            'assistant_title' => $this->sanitize_short_text((string) ($input['assistant_title'] ?? ''), 'Website assistant', 80),
            'welcome_message' => $this->sanitize_long_text((string) ($input['welcome_message'] ?? ''), 'Hi, I can help answer questions about this website.', 300),
            'question_placeholder' => $this->sanitize_short_text((string) ($input['question_placeholder'] ?? ''), 'Ask a question', 80),
            'activation_status' => $activation_status === null ? (string) $settings['activation_status'] : ($activation_status ? 'active' : 'inactive'),
            'key_verified' => $key_verified === null ? (string) $settings['key_verified'] : ($key_verified ? '1' : '0'),
            'needs_turn_on' => $needs_turn_on === null ? (string) $settings['needs_turn_on'] : ($needs_turn_on ? '1' : '0'),
            'activation_checked_at' => $entitlement ? gmdate('c') : (string) $settings['activation_checked_at'],
            'entitlement_checked_at' => $entitlement ? gmdate('c') : (string) $settings['entitlement_checked_at'],
            'entitlement_message' => sanitize_text_field((string) ($entitlement['message'] ?? $settings['entitlement_message'])),
            'organization_id' => sanitize_text_field((string) ($entitlement['organization_id'] ?? $settings['organization_id'])),
            'organization_name' => sanitize_text_field((string) ($entitlement['organization_name'] ?? $settings['organization_name'])),
            'organization_url' => esc_url_raw((string) ($entitlement['organization_url'] ?? $settings['organization_url'])),
            'assistant_url' => esc_url_raw((string) ($entitlement['assistant_url'] ?? $settings['assistant_url'])),
            'property_public' => is_array($entitlement) && array_key_exists('property_public', $entitlement)
                ? (! empty($entitlement['property_public']) ? '1' : '0')
                : (string) ($settings['property_public'] ?? '0'),
            'site_scan_enabled' => array_key_exists('site_scan_enabled', $input) ? (! empty($input['site_scan_enabled']) ? '1' : '0') : (string) $settings['site_scan_enabled'],
            'site_scan_secret' => array_key_exists('site_scan_secret', $input) ? sanitize_text_field((string) $input['site_scan_secret']) : (string) $settings['site_scan_secret'],
            'site_scan_connection_status' => sanitize_key((string) ($settings['site_scan_connection_status'] ?? '')),
            'site_scan_connection_message' => sanitize_text_field((string) ($settings['site_scan_connection_message'] ?? '')),
            'site_scan_connection_checked_at' => sanitize_text_field((string) ($settings['site_scan_connection_checked_at'] ?? '')),
            'site_scan_include_pages' => array_key_exists('site_scan_include_pages', $input) ? (! empty($input['site_scan_include_pages']) ? '1' : '0') : (string) $settings['site_scan_include_pages'],
            'site_scan_include_posts' => array_key_exists('site_scan_include_posts', $input) ? (! empty($input['site_scan_include_posts']) ? '1' : '0') : (string) $settings['site_scan_include_posts'],
            'site_scan_max_items' => array_key_exists('site_scan_max_items', $input) ? (string) $this->sanitize_int_setting($input['site_scan_max_items'] ?? null, 10, 1, 50) : (string) $settings['site_scan_max_items'],
            'last_site_scan_status' => array_key_exists('last_site_scan_status', $input) ? sanitize_key((string) $input['last_site_scan_status']) : (string) $settings['last_site_scan_status'],
            'last_site_scan_at' => array_key_exists('last_site_scan_at', $input) ? sanitize_text_field((string) $input['last_site_scan_at']) : (string) $settings['last_site_scan_at'],
            'last_site_scan_run_id' => array_key_exists('last_site_scan_run_id', $input) ? sanitize_text_field((string) $input['last_site_scan_run_id']) : (string) $settings['last_site_scan_run_id'],
            'settings_schema_version' => (string) self::SETTINGS_SCHEMA_VERSION,
        ];

        if ($key !== '' && $entitlement === null) {
            return $this->apply_widget_status_unavailable($sanitized, $key, false);
        }

        if ($key !== '' && $entitlement) {
            $sanitized = $this->apply_widget_status_to_settings($sanitized, $entitlement, $key);
        }

        return $sanitized;
    }

    public function handle_settings_option_updated(string $option, $old_value, $value): void
    {
        if ($option !== self::OPTION || ! is_array($value)) {
            return;
        }

        if (! is_array($old_value) || $this->public_settings_changed($old_value, $value)) {
            $this->flush_public_page_cache();
        }
    }

    public function handle_settings_option_added(string $option, $value): void
    {
        if ($option === self::OPTION && is_array($value)) {
            $this->flush_public_page_cache();
        }
    }

    private function public_settings_changed(array $old_value, array $value): bool
    {
        foreach ($this->public_settings_cache_keys() as $key) {
            if ((string) ($old_value[$key] ?? '') !== (string) ($value[$key] ?? '')) {
                return true;
            }
        }

        return false;
    }

    private function public_settings_cache_keys(): array
    {
        return [
            'enabled',
            'global_bubble',
            'open_by_default',
            'chat_window_size',
            'allow_expand',
            'mobile_fullscreen',
            'mobile_mode',
            'shared_device_mode',
            'show_feedback',
            'proactive_enabled',
            'proactive_delay_seconds',
            'proactive_cooldown_hours',
            'proactive_max_prompts_per_session',
            'proactive_use_page_history',
            'proactive_excluded_paths',
            'proactive_prompt_style',
            'widget_key',
            'accent_color',
            'accent_text_color',
            'background_color',
            'text_color',
            'corner_style',
            'launcher_label',
            'assistant_avatar',
            'assistant_avatar_attachment_id',
            'launcher_font_size',
            'launcher_padding_y',
            'launcher_padding_x',
            'assistant_title',
            'welcome_message',
            'question_placeholder',
        ];
    }

    private function flush_public_page_cache(): void
    {
        if (function_exists('wpo_cache_flush')) {
            wpo_cache_flush();
        }

        if (function_exists('wp_cache_flush')) {
            wp_cache_flush();
        }
    }

    private function handle_assistant_avatar_upload(): int
    {
        // phpcs:ignore WordPress.Security.NonceVerification.Missing -- options.php verifies the settings nonce before calling the sanitizer.
        if (! isset($_FILES[self::ASSISTANT_AVATAR_UPLOAD_FIELD]) || ! is_array($_FILES[self::ASSISTANT_AVATAR_UPLOAD_FIELD])) {
            return 0;
        }

        // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- file upload arrays are validated below and handled by WordPress media APIs.
        $file = $_FILES[self::ASSISTANT_AVATAR_UPLOAD_FIELD];
        $error = (int) ($file['error'] ?? UPLOAD_ERR_NO_FILE);

        if ($error === UPLOAD_ERR_NO_FILE) {
            return 0;
        }

        if (! current_user_can('upload_files')) {
            add_settings_error(
                self::OPTION,
                'avatar_upload_permission',
                __('You need permission to upload media before saving a custom assistant avatar.', 'bombyx-website-assistant')
            );

            return 0;
        }

        if ($error !== UPLOAD_ERR_OK) {
            add_settings_error(
                self::OPTION,
                'avatar_upload_failed',
                __('The custom assistant avatar could not be uploaded. Please try a PNG, JPG, GIF, or WebP image.', 'bombyx-website-assistant')
            );

            return 0;
        }

        $max_size = 2 * 1024 * 1024;
        if ((int) ($file['size'] ?? 0) > $max_size) {
            add_settings_error(
                self::OPTION,
                'avatar_upload_too_large',
                __('Custom assistant avatars must be 2 MB or smaller.', 'bombyx-website-assistant')
            );

            return 0;
        }

        require_once ABSPATH.'wp-admin/includes/file.php';
        require_once ABSPATH.'wp-admin/includes/image.php';
        require_once ABSPATH.'wp-admin/includes/media.php';

        $attachment_id = media_handle_upload(
            self::ASSISTANT_AVATAR_UPLOAD_FIELD,
            0,
            [
                'post_title' => __('Bombyx assistant avatar', 'bombyx-website-assistant'),
            ],
            [
                'test_form' => false,
                'mimes' => [
                    'jpg|jpeg|jpe' => 'image/jpeg',
                    'png' => 'image/png',
                    'gif' => 'image/gif',
                    'webp' => 'image/webp',
                ],
            ]
        );

        if (is_wp_error($attachment_id)) {
            add_settings_error(
                self::OPTION,
                'avatar_upload_invalid',
                $attachment_id->get_error_message()
            );

            return 0;
        }

        return (int) $attachment_id;
    }

    public function render_settings_page(): void
    {
        if (! current_user_can('manage_options')) {
            return;
        }

        $settings = $this->settings();
        // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only admin navigation/status parameter; no state change.
        $page = isset($_GET['page']) ? sanitize_key((string) wp_unslash($_GET['page'])) : '';
        // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only admin navigation/status parameter; no state change.
        $tab = isset($_GET['tab']) ? sanitize_key((string) wp_unslash($_GET['tab'])) : '';
        if (in_array($tab, ['activation', 'settings', 'scan'], true)) {
            $active_tab = $tab;
        } elseif ($page === 'bombyx-website-assistant-scan') {
            $active_tab = 'scan';
        } elseif ($page === 'bombyx-website-assistant-activation') {
            $active_tab = 'activation';
        } else {
            $active_tab = $this->has_verified_key($settings) ? 'settings' : 'activation';
        }

        ?>
        <div class="wrap">
            <h1><?php echo esc_html__('Bombyx Website Assistant', 'bombyx-website-assistant'); ?></h1>
            <p><?php echo esc_html__('Help visitors get answers and take the next step without leaving your website.', 'bombyx-website-assistant'); ?></p>
            <?php $this->render_settings_tabs($active_tab); ?>
            <?php if ($active_tab === 'activation') { ?>
                <?php $this->render_activation_tab(); ?>
            <?php } elseif ($active_tab === 'scan') { ?>
                <?php $this->render_site_scan_tab(); ?>
            <?php } else { ?>
                <form action="options.php" method="post" enctype="multipart/form-data">
                    <?php
                    settings_fields('bombyx_website_assistant');
                ?>
                    <div class="bombyx-settings-layout">
                        <div class="bombyx-settings-layout__fields">
                            <?php
                        $this->render_assistant_settings_fields();
                submit_button();
                ?>
                        </div>
                        <div class="bombyx-settings-layout__preview">
                            <?php $this->render_settings_preview(); ?>
                        </div>
                    </div>
                    <?php
                    $this->render_service_disclosure();
                ?>
                </form>
            <?php } ?>
        </div>
        <?php
    }

    private function render_assistant_settings_fields(): void
    {
        ?>
        <section class="bombyx-settings-section">
            <h2><?php echo esc_html__('Assistant setup', 'bombyx-website-assistant'); ?></h2>
            <?php $this->render_settings_intro(); ?>
            <h3 class="bombyx-settings-subsection-title"><?php echo esc_html__('Launch button', 'bombyx-website-assistant'); ?></h3>
            <p><?php echo esc_html__('Choose how visitors start a conversation from your site.', 'bombyx-website-assistant'); ?></p>
            <table class="form-table" role="presentation">
                <tbody>
                    <?php
                    $this->render_settings_row(__('Site-wide button', 'bombyx-website-assistant'), [$this, 'render_global_bubble_field']);
        $this->render_settings_row(__('Launcher button text', 'bombyx-website-assistant'), [$this, 'render_launcher_label_field']);
        $this->render_settings_row(__('Open by default', 'bombyx-website-assistant'), [$this, 'render_open_by_default_field']);
        $this->render_settings_row(__('Assistant avatar', 'bombyx-website-assistant'), [$this, 'render_assistant_avatar_field']);
        ?>
                </tbody>
            </table>
        </section>

        <section class="bombyx-settings-section">
            <h2><?php echo esc_html__('Chat copy', 'bombyx-website-assistant'); ?></h2>
            <p><?php echo esc_html__('Set the words visitors see when the assistant opens.', 'bombyx-website-assistant'); ?></p>
            <table class="form-table" role="presentation">
                <tbody>
                    <?php
                    $this->render_settings_row(__('Assistant Name', 'bombyx-website-assistant'), [$this, 'render_assistant_title_field']);
        $this->render_settings_row(__('Welcome message', 'bombyx-website-assistant'), [$this, 'render_welcome_message_field']);
        $this->render_settings_row(__('Question placeholder', 'bombyx-website-assistant'), [$this, 'render_question_placeholder_field']);
        ?>
                </tbody>
            </table>
        </section>

        <section class="bombyx-settings-section">
            <h2><?php echo esc_html__('Look and feel', 'bombyx-website-assistant'); ?></h2>
            <p><?php echo esc_html__('Match the assistant to the site design.', 'bombyx-website-assistant'); ?></p>
            <table class="form-table" role="presentation">
                <tbody>
                    <?php
                    $this->render_settings_row(__('Accent color', 'bombyx-website-assistant'), [$this, 'render_accent_color_field']);
        $this->render_settings_row(__('Accent text color', 'bombyx-website-assistant'), [$this, 'render_accent_text_color_field']);
        $this->render_settings_row(__('Background color', 'bombyx-website-assistant'), [$this, 'render_background_color_field']);
        $this->render_settings_row(__('Text color', 'bombyx-website-assistant'), [$this, 'render_text_color_field']);
        $this->render_settings_row(__('Launcher text size', 'bombyx-website-assistant'), [$this, 'render_launcher_font_size_field']);
        $this->render_settings_row(__('Launcher vertical padding', 'bombyx-website-assistant'), [$this, 'render_launcher_padding_y_field']);
        $this->render_settings_row(__('Launcher horizontal padding', 'bombyx-website-assistant'), [$this, 'render_launcher_padding_x_field']);
        $this->render_settings_row(__('Corners', 'bombyx-website-assistant'), [$this, 'render_corner_style_field']);
        ?>
                </tbody>
            </table>
        </section>

        <section class="bombyx-settings-section">
            <h2><?php echo esc_html__('Add it to a page', 'bombyx-website-assistant'); ?></h2>
            <p><?php echo esc_html__('Use this when you want the assistant embedded inside page content.', 'bombyx-website-assistant'); ?></p>
            <table class="form-table" role="presentation">
                <tbody>
                    <?php $this->render_settings_row(__('Shortcode', 'bombyx-website-assistant'), [$this, 'render_shortcode_field']); ?>
                </tbody>
            </table>
        </section>

        <details class="bombyx-settings-section bombyx-settings-section--advanced">
            <summary>
                <span class="bombyx-settings-section__summary-copy">
                    <span><?php echo esc_html__('Advanced settings', 'bombyx-website-assistant'); ?></span>
                    <small><?php echo esc_html__('Fine-tune window behavior, shared devices, and feedback.', 'bombyx-website-assistant'); ?></small>
                </span>
                <span class="bombyx-settings-section__summary-indicator" aria-hidden="true"></span>
            </summary>
            <table class="form-table" role="presentation">
                <tbody>
                    <?php
                    $this->render_settings_row(__('Chat window size', 'bombyx-website-assistant'), [$this, 'render_chat_window_size_field']);
        $this->render_settings_row(__('Expand control', 'bombyx-website-assistant'), [$this, 'render_allow_expand_field']);
        $this->render_settings_row(__('Mobile chat height', 'bombyx-website-assistant'), [$this, 'render_mobile_mode_field']);
        $this->render_settings_row(__('Shared device mode', 'bombyx-website-assistant'), [$this, 'render_shared_device_mode_field']);
        $this->render_settings_row(__('Answer feedback', 'bombyx-website-assistant'), [$this, 'render_show_feedback_field']);
        ?>
                </tbody>
            </table>
        </details>
        <?php
    }

    private function render_settings_row(string $label, callable $callback): void
    {
        ?>
        <tr>
            <th scope="row"><?php echo esc_html($label); ?></th>
            <td><?php call_user_func($callback); ?></td>
        </tr>
        <?php
    }

    public function render_activation_notice(): void
    {
        if (! current_user_can('manage_options')) {
            return;
        }

        $screen = function_exists('get_current_screen') ? get_current_screen() : null;
        if (! $screen || strpos((string) $screen->id, 'bombyx-website-assistant') === false) {
            return;
        }

        if ($this->has_verified_key($this->settings())) {
            return;
        }

        $activation_url = add_query_arg(
            ['page' => 'bombyx-website-assistant-activation'],
            admin_url('admin.php')
        );
        ?>
        <div class="notice notice-warning">
            <p>
                <a href="<?php echo esc_url($activation_url); ?>"><?php echo esc_html__('Activate your Bombyx Website Assistant key', 'bombyx-website-assistant'); ?></a>
                <?php echo esc_html__('to show the assistant on your site and receive service status updates.', 'bombyx-website-assistant'); ?>
                <?php echo esc_html__('Need a key?', 'bombyx-website-assistant'); ?>
                <a href="https://bombyxlabs.com/app" target="_blank" rel="noopener"><?php echo esc_html__('Open Bombyx Labs.', 'bombyx-website-assistant'); ?></a>
            </p>
        </div>
        <?php
    }

    public function handle_verify_key(): void
    {
        if (! current_user_can('manage_options')) {
            wp_die(esc_html__('You do not have permission to manage Bombyx Assistant settings.', 'bombyx-website-assistant'));
        }

        check_admin_referer('bombyx_website_assistant_verify_key');

        $settings = $this->settings();
        // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- raw admin input is not stored or output; only a known Bombyx widget URL/key is extracted and the returned key must pass KEY_PATTERN.
        $raw_key = isset($_POST['widget_key']) ? (string) wp_unslash($_POST['widget_key']) : '';
        $key = $this->extract_widget_key($raw_key);
        $previous_active = $this->has_verified_key($settings);

        if ($raw_key === '' && $previous_active) {
            $settings['entitlement_message'] = __('No new key was entered. Existing assistant settings were not changed.', 'bombyx-website-assistant');
            $settings['activation_checked_at'] = gmdate('c');
            $settings['entitlement_checked_at'] = gmdate('c');
            update_option(self::OPTION, $settings);
            $this->redirect_after_verify('active');
        }

        if ($raw_key !== '' && $key === '') {
            if ($previous_active) {
                $settings['entitlement_message'] = __('Could not verify the new key. Existing assistant settings were not changed.', 'bombyx-website-assistant');
                $settings['activation_checked_at'] = gmdate('c');
                $settings['entitlement_checked_at'] = gmdate('c');
                update_option(self::OPTION, $settings);
                $this->redirect_after_verify('active');
            }

            $settings['widget_key'] = '';
            $settings['activation_status'] = 'inactive';
            $settings['key_verified'] = '0';
            $settings['needs_turn_on'] = '0';
            $settings['activation_checked_at'] = gmdate('c');
            $settings['entitlement_checked_at'] = gmdate('c');
            $settings['entitlement_message'] = __('Enter a valid Bombyx widget key or Bombyx install code.', 'bombyx-website-assistant');
            $settings['organization_id'] = '';
            $settings['organization_name'] = '';
            $settings['organization_url'] = '';
            $settings['assistant_url'] = '';
            $settings['site_scan_secret'] = '';
            $settings['site_scan_connection_status'] = '';
            $settings['site_scan_connection_message'] = '';
            $settings['site_scan_connection_checked_at'] = '';
            update_option(self::OPTION, $settings);
            $this->redirect_after_verify('invalid');
        }

        if ($key === '') {
            $settings['widget_key'] = '';
            $settings['activation_status'] = 'inactive';
            $settings['key_verified'] = '0';
            $settings['needs_turn_on'] = '0';
            $settings['activation_checked_at'] = gmdate('c');
            $settings['entitlement_checked_at'] = gmdate('c');
            $settings['entitlement_message'] = __('Paste a Bombyx widget key to activate this plugin.', 'bombyx-website-assistant');
            $settings['organization_id'] = '';
            $settings['organization_name'] = '';
            $settings['organization_url'] = '';
            $settings['assistant_url'] = '';
            $settings['site_scan_secret'] = '';
            $settings['site_scan_connection_status'] = '';
            $settings['site_scan_connection_message'] = '';
            $settings['site_scan_connection_checked_at'] = '';
            update_option(self::OPTION, $settings);
            $this->redirect_after_verify('missing');
        }

        $previous_key = $this->extract_widget_key((string) ($settings['widget_key'] ?? ''));
        $key_changed = $previous_key !== '' && ! hash_equals($previous_key, $key);
        $status = $this->fetch_widget_status($key, true);

        if ($status === null) {
            $settings = $this->apply_widget_status_unavailable($settings, $key, $key_changed);
            update_option(self::OPTION, $settings);
            $this->redirect_after_verify($settings['activation_status'] === 'active' ? 'active' : 'invalid');
        }

        if ($key_changed && $previous_active && empty($status['valid'])) {
            $settings['entitlement_message'] = __('Could not activate the new key. Existing assistant settings were not changed.', 'bombyx-website-assistant');
            $settings['activation_checked_at'] = gmdate('c');
            $settings['entitlement_checked_at'] = gmdate('c');
            update_option(self::OPTION, $settings);
            $this->redirect_after_verify('active');
        }

        if ($key_changed && ! empty($status['valid'])) {
            $this->clear_site_scan_sources_cache($previous_key);
            $settings['site_scan_secret'] = '';
            $settings['site_scan_connection_status'] = '';
            $settings['site_scan_connection_message'] = '';
            $settings['site_scan_connection_checked_at'] = '';
        }

        $settings = $this->apply_widget_status_to_settings($settings, $status, $key);

        update_option(self::OPTION, $settings);
        $this->redirect_after_verify($settings['activation_status'] === 'active' ? 'active' : ($settings['needs_turn_on'] === '1' ? 'needs_activation' : ($settings['key_verified'] === '1' ? 'needs_settings' : 'invalid')));
    }

    public function handle_scan_site(): void
    {
        if (! current_user_can('manage_options')) {
            wp_die(esc_html__('You do not have permission to scan this WordPress site.', 'bombyx-website-assistant'));
        }

        check_admin_referer('bombyx_website_assistant_scan_site');

        $settings = $this->settings();
        $key = $this->extract_widget_key((string) $settings['widget_key']);

        if ($key === '' || ! $this->has_verified_key($settings)) {
            $this->redirect_after_scan('missing');
        }

        $settings = $this->maybe_refresh_site_scan_connection($settings, true);

        if ((string) $settings['site_scan_secret'] === '') {
            $this->redirect_after_scan('missing');
        }

        $settings['site_scan_enabled'] = '1';
        $this->clear_site_scan_sources_cache($key);
        update_option(self::OPTION, $settings);

        $body = wp_json_encode([
            'site_url' => home_url('/'),
            'index_url' => rest_url(self::REST_NAMESPACE.'/site-index'),
            'content_url' => rest_url(self::REST_NAMESPACE.'/site-content'),
            'requested_limit' => 0,
        ]);

        if (! is_string($body)) {
            $this->redirect_after_scan('failed');
        }

        $timestamp = (string) time();
        $nonce = wp_generate_uuid4();
        $signature = hash_hmac('sha256', implode("\n", [
            $timestamp,
            $nonce,
            'POST',
            '/api/widget/'.$key.'/site-scans',
            $body,
            $key,
            home_url('/'),
        ]), (string) $settings['site_scan_secret']);

        $response = wp_remote_post(
            self::API_BASE.rawurlencode($key).'/site-scans',
            [
                'timeout' => 20,
                'headers' => [
                    'Accept' => 'application/json',
                    'Content-Type' => 'application/json',
                    'X-Bombyx-Timestamp' => $timestamp,
                    'X-Bombyx-Nonce' => $nonce,
                    'X-Bombyx-Signature' => $signature,
                    'User-Agent' => 'Bombyx Website Assistant WordPress Plugin/'.self::VERSION.'; '.home_url('/'),
                ],
                'body' => $body,
            ]
        );

        $settings['last_site_scan_at'] = gmdate('c');

        if (is_wp_error($response)) {
            $settings['last_site_scan_status'] = 'failed';
            update_option(self::OPTION, $settings);
            $this->redirect_after_scan('failed');
        }

        $status = (int) wp_remote_retrieve_response_code($response);
        $body = json_decode((string) wp_remote_retrieve_body($response), true);

        if ($status >= 200 && $status < 300 && is_array($body) && ! empty($body['ok'])) {
            $settings['last_site_scan_status'] = sanitize_text_field((string) ($body['scan']['status'] ?? 'started'));
            $settings['last_site_scan_run_id'] = sanitize_text_field((string) ($body['scan']['id'] ?? ''));
            $this->clear_site_scan_sources_cache($key);
            update_option(self::OPTION, $settings);
            $this->redirect_after_scan('started');
        }

        $settings['last_site_scan_status'] = 'failed';
        update_option(self::OPTION, $settings);
        $this->redirect_after_scan('failed');
    }

    public function handle_content_saved(int $post_id, WP_Post $post, bool $update): void
    {
        if (wp_is_post_revision($post_id) || wp_is_post_autosave($post_id)) {
            return;
        }

        if (isset($this->status_events_sent[$post_id])) {
            return;
        }

        if ($post->post_status !== 'publish') {
            return;
        }

        $this->send_source_event_for_post($post, $update ? 'updated' : 'created');
    }

    public function handle_post_status_transition(string $new_status, string $old_status, WP_Post $post): void
    {
        if ($new_status === $old_status) {
            return;
        }

        if ($new_status === 'publish') {
            $this->status_events_sent[$post->ID] = true;
            $this->send_source_event_for_post($post, $old_status === 'publish' ? 'updated' : 'published');

            return;
        }

        if ($old_status === 'publish') {
            $this->status_events_sent[$post->ID] = true;
            $this->send_source_event_for_post($post, 'unpublished');
        }
    }

    public function handle_post_trashed(int $post_id): void
    {
        $post = get_post($post_id);
        if ($post instanceof WP_Post) {
            $this->send_source_event_for_post($post, 'trashed');
        }
    }

    public function handle_post_deleted(int $post_id): void
    {
        $post = get_post($post_id);
        if ($post instanceof WP_Post) {
            $this->send_source_event_for_post($post, 'deleted');
        }
    }

    public function add_plugin_action_links(array $links): array
    {
        $settings_url = add_query_arg(
            ['page' => 'bombyx-website-assistant'],
            admin_url('admin.php')
        );

        array_unshift(
            $links,
            sprintf(
                '<a href="%s">%s</a>',
                esc_url($settings_url),
                esc_html__('Settings', 'bombyx-website-assistant')
            )
        );

        return $links;
    }

    public function render_settings_intro(): void
    {
        ?>
        <p class="bombyx-settings-intro-copy">
            <?php echo esc_html__('Use these settings to control how the assistant looks and speaks on your website.', 'bombyx-website-assistant'); ?>
        </p>
        <?php if (! $this->has_verified_key($this->settings())) { ?>
            <p class="bombyx-settings-intro-copy">
                <?php echo esc_html__('First, connect your Bombyx key so visitors can get answers.', 'bombyx-website-assistant'); ?>
                <a href="<?php echo esc_url(add_query_arg(['page' => 'bombyx-website-assistant-activation'], admin_url('admin.php'))); ?>"><?php echo esc_html__('Go to Key Activation.', 'bombyx-website-assistant'); ?></a>
            </p>
        <?php } ?>
        <?php
    }

    private function render_settings_tabs(string $active_tab): void
    {
        $activation_url = add_query_arg(
            ['page' => 'bombyx-website-assistant-activation'],
            admin_url('admin.php')
        );
        $scan_url = add_query_arg(
            ['page' => 'bombyx-website-assistant-scan'],
            admin_url('admin.php')
        );
        $settings_url = add_query_arg(
            ['page' => 'bombyx-website-assistant'],
            admin_url('admin.php')
        );
        ?>
        <h2 class="nav-tab-wrapper bombyx-settings-tabs">
            <a class="nav-tab <?php echo $active_tab === 'settings' ? 'nav-tab-active' : ''; ?>" href="<?php echo esc_url($settings_url); ?>"><?php echo esc_html__('Assistant Settings', 'bombyx-website-assistant'); ?></a>
            <a class="nav-tab <?php echo $active_tab === 'scan' ? 'nav-tab-active' : ''; ?>" href="<?php echo esc_url($scan_url); ?>"><?php echo esc_html__('Page Scan', 'bombyx-website-assistant'); ?></a>
            <a class="nav-tab <?php echo $active_tab === 'activation' ? 'nav-tab-active' : ''; ?>" href="<?php echo esc_url($activation_url); ?>"><?php echo esc_html__('Key Activation', 'bombyx-website-assistant'); ?></a>
        </h2>
        <?php
    }

    private function render_site_scan_tab(): void
    {
        $settings = $this->settings();
        $settings = $this->maybe_refresh_site_scan_connection($settings, false);
        $is_active = $this->has_verified_key($settings);
        // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only admin navigation/status parameter; no state change.
        $scan = isset($_GET['bombyx_scan']) ? sanitize_key((string) wp_unslash($_GET['bombyx_scan'])) : '';
        $sources = $this->fetch_site_scan_sources($settings);
        ?>
        <?php if ($scan === 'started') { ?>
            <div class="notice notice-success inline"><p><?php echo esc_html__('Bombyx is checking public WordPress pages and posts for updates.', 'bombyx-website-assistant'); ?></p></div>
        <?php } elseif ($scan === 'failed') { ?>
            <div class="notice notice-error inline"><p><?php echo esc_html__('Bombyx could not start the WordPress page scan. Check the verified key and try again.', 'bombyx-website-assistant'); ?></p></div>
        <?php } elseif ($scan === 'missing') { ?>
            <div class="notice notice-warning inline"><p><?php echo esc_html__('Verify a Bombyx widget key before scanning public WordPress pages and posts.', 'bombyx-website-assistant'); ?></p></div>
        <?php } ?>
        <?php $this->render_site_scan_panel($settings, $is_active); ?>
        <?php $this->render_site_scan_sources_panel($sources, $is_active); ?>
        <?php
    }

    private function render_activation_tab(): void
    {
        $settings = $this->settings();
        $is_active = $this->has_verified_key($settings);
        $key_is_verified = (string) $settings['key_verified'] === '1';
        $needs_turn_on = (string) $settings['needs_turn_on'] === '1';
        // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only admin navigation/status parameter; no state change.
        $verify = isset($_GET['bombyx_verify']) ? sanitize_key((string) wp_unslash($_GET['bombyx_verify'])) : '';
        $assistant_url = $settings['assistant_url'] !== '' ? $settings['assistant_url'] : 'https://bombyxlabs.com/app/integrations#turn-on-assistant';
        $organization_name = $settings['organization_name'] !== '' ? $settings['organization_name'] : __('this organization', 'bombyx-website-assistant');
        $organization_url = $settings['organization_url'] !== '' ? $settings['organization_url'] : $assistant_url;
        ?>
        <?php if ($verify === 'active' && $is_active) { ?>
            <div class="notice notice-success inline"><p><?php echo esc_html__('Bombyx Assistant is activated and ready.', 'bombyx-website-assistant'); ?></p></div>
        <?php } elseif ($verify === 'needs_activation') { ?>
            <div class="notice notice-warning inline"><p><?php echo esc_html__('Your Bombyx widget key is verified. Turn on the Website Assistant in Bombyx Labs before it appears for visitors.', 'bombyx-website-assistant'); ?></p></div>
        <?php } elseif ($verify === 'needs_settings') { ?>
            <div class="notice notice-warning inline"><p><?php echo esc_html__('Your Bombyx widget key is verified, but this site is not ready for visitors yet. Review the message below and update the Website Assistant setup in Bombyx Labs.', 'bombyx-website-assistant'); ?></p></div>
        <?php } elseif (in_array($verify, ['invalid', 'missing'], true)) { ?>
            <div class="notice notice-error inline"><p><?php echo esc_html__('That Bombyx widget key could not be verified. Check the key in Bombyx Labs and try again.', 'bombyx-website-assistant'); ?></p></div>
        <?php } ?>
        <div class="bombyx-activation-card">
            <div class="bombyx-activation-card__copy">
                <h2><?php echo esc_html__('Bombyx Widget Key', 'bombyx-website-assistant'); ?></h2>
                <?php if (! $is_active && $key_is_verified && $needs_turn_on) { ?>
                    <p><?php echo esc_html__('This WordPress site has a verified Bombyx widget key. The assistant will not appear for visitors until it is turned on in Bombyx Labs.', 'bombyx-website-assistant'); ?></p>
                    <p>
                        <a href="<?php echo esc_url($assistant_url); ?>" target="_blank" rel="noopener"><?php echo esc_html__('Open the Website Assistant turn-on section in Bombyx Labs.', 'bombyx-website-assistant'); ?></a>
                    </p>
                <?php } elseif (! $is_active && $key_is_verified) { ?>
                    <p><?php echo esc_html__('This WordPress site has a verified Bombyx widget key, but Bombyx Labs says it is not ready for visitors on this site yet.', 'bombyx-website-assistant'); ?></p>
                    <p>
                        <a href="<?php echo esc_url($assistant_url); ?>" target="_blank" rel="noopener"><?php echo esc_html__('Open the Website Assistant setup in Bombyx Labs.', 'bombyx-website-assistant'); ?></a>
                    </p>
                <?php } elseif (! $is_active) { ?>
                    <p><?php echo esc_html__('Paste and verify a Bombyx widget key to show the configured assistant on this WordPress site.', 'bombyx-website-assistant'); ?></p>
                    <p>
                        <?php echo esc_html__('Already have a Bombyx assistant?', 'bombyx-website-assistant'); ?>
                        <a href="<?php echo esc_url($assistant_url); ?>" target="_blank" rel="noopener"><?php echo esc_html__('Open the Website Assistant screen in Bombyx Labs to copy its widget key.', 'bombyx-website-assistant'); ?></a>
                    </p>
                    <p>
                        <?php echo esc_html__("Don't have one yet?", 'bombyx-website-assistant'); ?>
                        <a href="<?php echo esc_url($assistant_url); ?>" target="_blank" rel="noopener"><?php echo esc_html__('Create and publish a Website Assistant in Bombyx Labs.', 'bombyx-website-assistant'); ?></a>
                    </p>
                <?php } else { ?>
                    <p><?php echo esc_html__('This WordPress site is connected to a verified Bombyx Website Assistant key.', 'bombyx-website-assistant'); ?></p>
                    <p>
                        <?php echo esc_html__('Need a different assistant?', 'bombyx-website-assistant'); ?>
                        <a href="<?php echo esc_url($assistant_url); ?>" target="_blank" rel="noopener"><?php echo esc_html__('Open Website Assistant in Bombyx Labs to copy another key.', 'bombyx-website-assistant'); ?></a>
                    </p>
                <?php } ?>
            </div>
            <div class="bombyx-activation-card__form">
                <form action="<?php echo esc_url(admin_url('admin-post.php')); ?>" method="post">
                    <?php wp_nonce_field('bombyx_website_assistant_verify_key'); ?>
                    <input type="hidden" name="action" value="bombyx_website_assistant_verify_key">
                    <div class="bombyx-key-control">
                        <input
                            class="regular-text code"
                            type="password"
                            name="widget_key"
                            value="<?php echo esc_attr($settings['widget_key']); ?>"
                            placeholder="JrGXrKnUZRQc0FzqXAsBk6wBon1Y6Cy3RbSIb0hE"
                            autocomplete="off"
                            spellcheck="false"
                            data-bombyx-key-input
                        >
                        <button type="button" class="button" data-bombyx-show-key><?php echo esc_html__('Show', 'bombyx-website-assistant'); ?></button>
                        <button type="submit" id="bombyx-verify-key" class="button button-primary"><?php echo esc_html__('Verify', 'bombyx-website-assistant'); ?></button>
                    </div>
                </form>
                <div class="bombyx-activation-status <?php echo $is_active ? 'bombyx-activation-status--active' : 'bombyx-activation-status--inactive'; ?>">
                    <p>
                        <strong>
                            <?php if ($is_active) { ?>
                                <?php
                                printf(
                                    /* translators: %s is the linked Bombyx organization name. */
                                    wp_kses_post(__('Bombyx Assistant is activated for %s.', 'bombyx-website-assistant')),
                                    '<a href="'.esc_url($organization_url).'" target="_blank" rel="noopener">'.esc_html($organization_name).'</a>'
                                );
                                ?>
                            <?php } elseif ($key_is_verified && $needs_turn_on) { ?>
                                <?php echo esc_html__('Bombyx Assistant key is verified. Turn the assistant on in Bombyx Labs.', 'bombyx-website-assistant'); ?>
                            <?php } elseif ($key_is_verified) { ?>
                                <?php echo esc_html__('Bombyx Assistant key is verified. Review the Bombyx Labs website setup.', 'bombyx-website-assistant'); ?>
                            <?php } else { ?>
                                <?php echo esc_html__('Bombyx Assistant is not activated yet.', 'bombyx-website-assistant'); ?>
                            <?php } ?>
                        </strong>
                    </p>
                    <?php if ($settings['entitlement_message'] !== '') { ?>
                        <p><?php echo esc_html($settings['entitlement_message']); ?></p>
                    <?php } ?>
                    <?php if ($is_active && (string) ($settings['site_scan_connection_status'] ?? '') === 'warning') { ?>
                        <p class="notice notice-warning inline bombyx-inline-notice"><?php echo esc_html($settings['site_scan_connection_message']); ?></p>
                    <?php } ?>
                    <?php if ($settings['activation_checked_at'] !== '') { ?>
                        <p class="description">
                            <?php
                            printf(
                                /* translators: %s is the timestamp when the key was last checked. */
                                esc_html__('Last checked: %s', 'bombyx-website-assistant'),
                                esc_html($settings['activation_checked_at'])
                            );
                        ?>
                        </p>
                    <?php } ?>
                    <?php if (! $is_active) { ?>
                        <?php if ($key_is_verified && $needs_turn_on) { ?>
                            <p><a href="<?php echo esc_url($assistant_url); ?>" target="_blank" rel="noopener"><?php echo esc_html__('Open Bombyx Labs to turn on this Website Assistant.', 'bombyx-website-assistant'); ?></a></p>
                        <?php } elseif ($key_is_verified) { ?>
                            <p><a href="<?php echo esc_url($assistant_url); ?>" target="_blank" rel="noopener"><?php echo esc_html__('Open Bombyx Labs to review this Website Assistant setup.', 'bombyx-website-assistant'); ?></a></p>
                        <?php } else { ?>
                            <p><a href="<?php echo esc_url($assistant_url); ?>" target="_blank" rel="noopener"><?php echo esc_html__('Open Bombyx Labs to get your widget key.', 'bombyx-website-assistant'); ?></a></p>
                        <?php } ?>
                    <?php } ?>
                </div>
            </div>
        </div>
        <?php
    }

    private function render_site_scan_panel(array $settings, bool $is_active): void
    {
        ?>
        <div class="bombyx-activation-card bombyx-site-scan-card">
            <div class="bombyx-activation-card__copy">
                <h2><?php echo esc_html__('Keep WordPress pages and posts current', 'bombyx-website-assistant'); ?></h2>
                <p><?php echo esc_html__('Bombyx automatically refreshes changed public pages and posts. Use this button when you want an immediate safety check.', 'bombyx-website-assistant'); ?></p>
                <p class="description"><?php echo esc_html__('Drafts, private content, password-protected content, revisions, autosaves, comments, users, media files, and admin-only data are not included.', 'bombyx-website-assistant'); ?></p>
            </div>
            <div class="bombyx-activation-card__form">
                <form action="<?php echo esc_url(admin_url('admin-post.php')); ?>" method="post">
                    <?php wp_nonce_field('bombyx_website_assistant_scan_site'); ?>
                    <input type="hidden" name="action" value="bombyx_website_assistant_scan_site">
                    <button type="submit" class="button button-primary" <?php disabled(! $is_active); ?>>
                        <?php echo esc_html__('Check for updates now', 'bombyx-website-assistant'); ?>
                    </button>
                </form>
                <p class="description"><?php echo esc_html($settings['site_scan_enabled'] === '1' ? __('Auto-refresh: on', 'bombyx-website-assistant') : __('Auto-refresh: off until the first check runs', 'bombyx-website-assistant')); ?></p>
                <?php if ($settings['last_site_scan_status'] !== '') { ?>
                    <p class="description"><?php echo esc_html($this->site_scan_status_sentence($settings)); ?></p>
                <?php } ?>
                <?php if (! $is_active) { ?>
                    <p class="description"><?php echo esc_html__('Verify your Bombyx widget key before scanning.', 'bombyx-website-assistant'); ?></p>
                <?php } elseif ((string) ($settings['site_scan_connection_status'] ?? '') === 'warning') { ?>
                    <p class="notice notice-warning inline bombyx-inline-notice"><?php echo esc_html($settings['site_scan_connection_message']); ?></p>
                <?php } ?>
            </div>
        </div>
        <?php
    }

    private function site_scan_status_sentence(array $settings): string
    {
        $time = $this->admin_time_sentence((string) ($settings['last_site_scan_at'] ?? ''));
        $status = sanitize_key((string) ($settings['last_site_scan_status'] ?? ''));

        if ($status === 'refresh_event_sent') {
            return sprintf(
                /* translators: %s is a formatted date and time. */
                __('Last refresh request sent %s.', 'bombyx-website-assistant'),
                $time
            );
        }

        if (in_array($status, ['failed', 'refresh_event_failed', 'event_failed'], true)) {
            return sprintf(
                /* translators: %s is a formatted date and time. */
                __('Last refresh attempt failed %s.', 'bombyx-website-assistant'),
                $time
            );
        }

        return sprintf(
            /* translators: %s is a formatted date and time. */
            __('Last refresh activity %s.', 'bombyx-website-assistant'),
            $time
        );
    }

    private function admin_time_sentence(string $timestamp): string
    {
        $time = $timestamp !== '' ? strtotime($timestamp) : false;

        if (! $time) {
            return __('recently', 'bombyx-website-assistant');
        }

        $format = trim((string) get_option('date_format').' '.(string) get_option('time_format'));

        return wp_date($format !== '' ? $format : 'F j, Y g:i a', $time);
    }

    private function render_site_scan_sources_panel(array $sources, bool $is_active): void
    {
        $items = $sources['items'] ?? [];
        $error = (string) ($sources['error'] ?? '');
        $detail = (string) ($sources['detail'] ?? '');
        $cached = ! empty($sources['cached']);
        ?>
        <div class="bombyx-training-source-card">
            <div class="bombyx-training-source-card__header">
                <div>
                    <h2><?php echo esc_html__('Scanned Training materials', 'bombyx-website-assistant'); ?></h2>
                    <p><?php echo esc_html__('Changed public pages and posts refresh automatically. Open a material in Bombyx Labs to exclude or include it.', 'bombyx-website-assistant'); ?></p>
                </div>
            </div>
            <?php if (! $is_active) { ?>
                <p class="description"><?php echo esc_html__('Verify your Bombyx widget key before viewing scanned Training materials.', 'bombyx-website-assistant'); ?></p>
            <?php } elseif ($error !== '') { ?>
                <p class="notice notice-warning inline bombyx-inline-notice"><?php echo esc_html($error); ?></p>
                <?php if ($detail !== '') { ?>
                    <p class="description"><?php echo esc_html($detail); ?></p>
                <?php } ?>
                <?php if ($cached) { ?>
                    <p class="description"><?php echo esc_html__('Showing the last loaded list. Live refresh failed.', 'bombyx-website-assistant'); ?></p>
                <?php } ?>
            <?php } ?>
            <?php if ($is_active && $error === '' && empty($items)) { ?>
                <p class="description"><?php echo esc_html__('No scanned WordPress pages or posts are in Training yet. Run an update check to add public pages and posts Bombyx can use.', 'bombyx-website-assistant'); ?></p>
            <?php } elseif ($is_active && ! empty($items)) { ?>
                <table class="widefat striped bombyx-training-source-table">
                    <thead>
                        <tr>
                            <th scope="col"><?php echo esc_html__('Page', 'bombyx-website-assistant'); ?></th>
                            <th scope="col"><?php echo esc_html__('Status', 'bombyx-website-assistant'); ?></th>
                            <th scope="col"><?php echo esc_html__('Manage', 'bombyx-website-assistant'); ?></th>
                        </tr>
                    </thead>
                    <tbody>
                        <?php foreach ($items as $item) { ?>
                            <?php
                            $title = (string) ($item['title'] ?? __('Untitled page', 'bombyx-website-assistant'));
                            $page_url = (string) ($item['page_url'] ?? '');
                            $manage_url = (string) ($item['manage_url'] ?? '');
                            $excluded = ! empty($item['excluded']);
                            $status_label = $excluded ? __('Excluded', 'bombyx-website-assistant') : ((string) ($item['status_label'] ?? __('Ready', 'bombyx-website-assistant')));
                            ?>
                            <tr>
                                <td>
                                    <?php if ($page_url !== '') { ?>
                                        <strong><a href="<?php echo esc_url($page_url); ?>" target="_blank" rel="noopener noreferrer"><?php echo esc_html($title); ?></a></strong>
                                    <?php } else { ?>
                                        <strong><?php echo esc_html($title); ?></strong>
                                    <?php } ?>
                                </td>
                                <td>
                                    <span class="bombyx-training-source-status <?php echo $excluded ? 'bombyx-training-source-status--excluded' : 'bombyx-training-source-status--ready'; ?>">
                                        <?php echo esc_html($status_label); ?>
                                    </span>
                                    <?php if ($excluded) { ?>
                                        <br><span class="description"><?php echo esc_html__('Not used by the Brain or tools.', 'bombyx-website-assistant'); ?></span>
                                    <?php } ?>
                                </td>
                                <td>
                                    <?php if ($manage_url !== '') { ?>
                                        <a class="button button-secondary" href="<?php echo esc_url($manage_url); ?>" target="_blank" rel="noopener noreferrer"><?php echo esc_html__('Open in Bombyx Labs', 'bombyx-website-assistant'); ?></a>
                                    <?php } ?>
                                </td>
                            </tr>
                        <?php } ?>
                    </tbody>
                </table>
            <?php } ?>
        </div>
        <?php
    }

    public function render_shortcode_field(): void
    {
        ?>
        <div class="bombyx-shortcode-control">
            <code class="bombyx-shortcode-display" data-bombyx-shortcode>[bombyx_assistant display="inline"]</code>
            <button type="button" class="button" data-bombyx-copy-shortcode><?php echo esc_html__('Copy shortcode', 'bombyx-website-assistant'); ?></button>
        </div>
        <p class="description"><?php echo esc_html__('Use this shortcode when you want the assistant inside a page. Use the site-wide bubble setting for the lower-right button across the site.', 'bombyx-website-assistant'); ?></p>
        <p class="description">
            <?php echo esc_html__('You can also open the floating assistant from any page link or button:', 'bombyx-website-assistant'); ?>
            <code><?php echo esc_html('<a href="#bombyx-assistant">Ask a question</a>'); ?></code>
            <?php echo esc_html__('or', 'bombyx-website-assistant'); ?>
            <code><?php echo esc_html('<button type="button" data-bombyx-open-assistant>Ask a question</button>'); ?></code>.
        </p>
        <?php
    }

    private function render_service_disclosure(): void
    {
        ?>
        <p class="description bombyx-service-disclosure">
            <?php echo esc_html__('Service note: visitor questions are sent securely to Bombyx Labs so the assistant can answer.', 'bombyx-website-assistant'); ?>
        </p>
        <?php
    }

    public function render_global_bubble_field(): void
    {
        $settings = $this->settings();
        ?>
        <label>
            <input type="checkbox" name="<?php echo esc_attr(self::OPTION); ?>[global_bubble]" value="1" <?php checked($settings['global_bubble'], '1'); ?>>
            <?php echo esc_html__('Show the floating assistant button across the public site.', 'bombyx-website-assistant'); ?>
        </label>
        <p class="description"><?php echo esc_html__('Turn this on when visitors should be able to ask questions from any page.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_chat_window_size_field(): void
    {
        $settings = $this->settings();
        ?>
        <select name="<?php echo esc_attr(self::OPTION); ?>[chat_window_size]">
            <option value="compact" <?php selected($settings['chat_window_size'], 'compact'); ?>><?php echo esc_html__('Compact', 'bombyx-website-assistant'); ?></option>
            <option value="comfortable" <?php selected($settings['chat_window_size'], 'comfortable'); ?>><?php echo esc_html__('Comfortable (recommended)', 'bombyx-website-assistant'); ?></option>
            <option value="expanded" <?php selected($settings['chat_window_size'], 'expanded'); ?>><?php echo esc_html__('Expanded', 'bombyx-website-assistant'); ?></option>
        </select>
        <p class="description"><?php echo esc_html__('Controls the floating chat size on tablet and desktop.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_open_by_default_field(): void
    {
        $settings = $this->settings();
        ?>
        <label>
            <input type="checkbox" name="<?php echo esc_attr(self::OPTION); ?>[open_by_default]" value="1" <?php checked($settings['open_by_default'], '1'); ?>>
            <?php echo esc_html__('Open assistant automatically when the website loads.', 'bombyx-website-assistant'); ?>
        </label>
        <p class="description"><?php echo esc_html__('If a visitor minimizes it, Bombyx keeps it closed for that tab session.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_allow_expand_field(): void
    {
        $settings = $this->settings();
        ?>
        <label>
            <input type="checkbox" name="<?php echo esc_attr(self::OPTION); ?>[allow_expand]" value="1" <?php checked($settings['allow_expand'], '1'); ?>>
            <?php echo esc_html__('Show the expand/restore control in the chat header.', 'bombyx-website-assistant'); ?>
        </label>
        <p class="description"><?php echo esc_html__('When off, visitors only see the minimize control and the configured default size.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_mobile_mode_field(): void
    {
        $settings = $this->settings();
        $mobile_mode = $this->settings_mobile_mode($settings);
        ?>
        <select name="<?php echo esc_attr(self::OPTION); ?>[mobile_mode]">
            <option value="fullscreen" <?php selected($mobile_mode, 'fullscreen'); ?>><?php echo esc_html__('Full screen on mobile', 'bombyx-website-assistant'); ?></option>
            <option value="half" <?php selected($mobile_mode, 'half'); ?>><?php echo esc_html__('Half-height sheet on mobile', 'bombyx-website-assistant'); ?></option>
        </select>
        <p class="description"><?php echo esc_html__('Full screen preserves the current phone behavior. Half-height opens as a bottom sheet.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_shared_device_mode_field(): void
    {
        $settings = $this->settings();
        ?>
        <label>
            <input type="checkbox" name="<?php echo esc_attr(self::OPTION); ?>[shared_device_mode]" value="1" <?php checked($settings['shared_device_mode'], '1'); ?>>
            <?php echo esc_html__('Clear the visible chat after 15 minutes of inactivity.', 'bombyx-website-assistant'); ?>
        </label>
        <p class="description"><?php echo esc_html__('Use this for kiosks, public computers, or shared front-desk devices. Saved transcripts, leads, and analytics remain available.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_show_feedback_field(): void
    {
        $settings = $this->settings();
        ?>
        <label>
            <input type="checkbox" name="<?php echo esc_attr(self::OPTION); ?>[show_feedback]" value="1" <?php checked($settings['show_feedback'], '1'); ?> data-bombyx-feedback-toggle>
            <?php echo esc_html__('Ask visitors if each answer was helpful.', 'bombyx-website-assistant'); ?>
        </label>
        <p class="description"><?php echo esc_html__('This helps you spot answers that should be improved.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_widget_key_field(): void
    {
        $settings = $this->settings();
        ?>
        <input class="regular-text code" type="password" readonly value="<?php echo esc_attr($settings['widget_key']); ?>" data-bombyx-key-input>
        <button type="button" class="button" data-bombyx-show-key><?php echo esc_html__('Show', 'bombyx-website-assistant'); ?></button>
        <p class="description"><?php echo esc_html__('Use the Key Activation tab to change or verify this key.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_launcher_label_field(): void
    {
        $settings = $this->settings();
        ?>
        <input class="regular-text" type="text" maxlength="40" name="<?php echo esc_attr(self::OPTION); ?>[launcher_label]" value="<?php echo esc_attr($settings['launcher_label']); ?>" data-bombyx-text-setting="launcher_label">
        <p class="description"><?php echo esc_html__('Text on the floating button visitors click.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_assistant_avatar_field(): void
    {
        $settings = $this->settings();
        $selected = $this->sanitize_assistant_avatar((string) $settings['assistant_avatar'], $settings);
        $attachment_id = $this->assistant_avatar_attachment_id($settings);
        $custom_url = $attachment_id > 0 ? wp_get_attachment_image_url($attachment_id, 'thumbnail') : '';
        ?>
        <div class="bombyx-avatar-options">
            <?php foreach ($this->assistant_avatar_options($settings) as $key => $option) {
                if ($key === self::CUSTOM_ASSISTANT_AVATAR) {
                    continue;
                }
                ?>
                <label class="bombyx-avatar-option">
                    <input type="radio" name="<?php echo esc_attr(self::OPTION); ?>[assistant_avatar]" value="<?php echo esc_attr($key); ?>" data-bombyx-avatar-setting data-bombyx-avatar-url="<?php echo esc_url($this->assistant_avatar_url($key, $settings)); ?>" <?php checked($selected, $key); ?>>
                    <span class="bombyx-avatar-option__image"><img src="<?php echo esc_url($this->assistant_avatar_url($key, $settings)); ?>" alt=""></span>
                    <span><?php echo esc_html($option['label']); ?></span>
                </label>
            <?php } ?>
            <label class="bombyx-avatar-option bombyx-avatar-option--upload">
                <input type="radio" name="<?php echo esc_attr(self::OPTION); ?>[assistant_avatar]" value="<?php echo esc_attr(self::CUSTOM_ASSISTANT_AVATAR); ?>" data-bombyx-avatar-setting data-bombyx-custom-avatar-setting data-bombyx-avatar-url="<?php echo esc_url((string) $custom_url); ?>" <?php checked($selected, self::CUSTOM_ASSISTANT_AVATAR); ?> <?php disabled($custom_url === ''); ?>>
                <span class="bombyx-avatar-option__image" data-bombyx-custom-avatar-image>
                    <?php if ($custom_url) { ?>
                        <img src="<?php echo esc_url((string) $custom_url); ?>" alt="">
                    <?php } else { ?>
                        B
                    <?php } ?>
                </span>
                <span><?php echo esc_html__('Custom uploaded avatar', 'bombyx-website-assistant'); ?></span>
            </label>
        </div>
        <input type="hidden" name="<?php echo esc_attr(self::OPTION); ?>[assistant_avatar_attachment_id]" value="<?php echo esc_attr((string) $attachment_id); ?>">
        <p class="bombyx-avatar-upload-control">
            <input type="file" name="<?php echo esc_attr(self::ASSISTANT_AVATAR_UPLOAD_FIELD); ?>" accept="image/png,image/jpeg,image/gif,image/webp" data-bombyx-avatar-upload>
        </p>
        <p class="description"><?php echo esc_html__('Upload a square PNG, JPG, GIF, or WebP image up to 2 MB. Saving a new upload selects it for the launcher, assistant messages, and preview.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_launcher_font_size_field(): void
    {
        $settings = $this->settings();
        ?>
        <input class="small-text" type="number" min="10" max="28" step="1" name="<?php echo esc_attr(self::OPTION); ?>[launcher_font_size]" value="<?php echo esc_attr($settings['launcher_font_size']); ?>" data-bombyx-number-setting="launcher_font_size"> px
        <p class="description"><?php echo esc_html__('How large the floating button text appears.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_launcher_padding_y_field(): void
    {
        $settings = $this->settings();
        ?>
        <input class="small-text" type="number" min="6" max="28" step="1" name="<?php echo esc_attr(self::OPTION); ?>[launcher_padding_y]" value="<?php echo esc_attr($settings['launcher_padding_y']); ?>" data-bombyx-number-setting="launcher_padding_y"> px
        <p class="description"><?php echo esc_html__('More padding makes the floating button taller.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_launcher_padding_x_field(): void
    {
        $settings = $this->settings();
        ?>
        <input class="small-text" type="number" min="8" max="40" step="1" name="<?php echo esc_attr(self::OPTION); ?>[launcher_padding_x]" value="<?php echo esc_attr($settings['launcher_padding_x']); ?>" data-bombyx-number-setting="launcher_padding_x"> px
        <p class="description"><?php echo esc_html__('More padding makes the floating button wider.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_assistant_title_field(): void
    {
        $settings = $this->settings();
        ?>
        <input class="regular-text" type="text" maxlength="80" name="<?php echo esc_attr(self::OPTION); ?>[assistant_title]" value="<?php echo esc_attr($settings['assistant_title']); ?>" data-bombyx-text-setting="assistant_title">
        <p class="description"><?php echo esc_html__('Name at the top of chat window.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_welcome_message_field(): void
    {
        $settings = $this->settings();
        ?>
        <textarea class="large-text" rows="3" maxlength="300" name="<?php echo esc_attr(self::OPTION); ?>[welcome_message]" data-bombyx-text-setting="welcome_message"><?php echo esc_textarea($settings['welcome_message']); ?></textarea>
        <p class="description"><?php echo esc_html__('The first message visitors see. Use it to welcome them and set expectations.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_question_placeholder_field(): void
    {
        $settings = $this->settings();
        ?>
        <input class="regular-text" type="text" maxlength="80" name="<?php echo esc_attr(self::OPTION); ?>[question_placeholder]" value="<?php echo esc_attr($settings['question_placeholder']); ?>" data-bombyx-text-setting="question_placeholder">
        <p class="description"><?php echo esc_html__('Hint text inside the question box.', 'bombyx-website-assistant'); ?></p>
        <?php
    }

    public function render_accent_color_field(): void
    {
        $settings = $this->settings();
        $this->render_color_field('accent_color', (string) $settings['accent_color'], __('Main brand color for the header, buttons, launcher, and visitor messages.', 'bombyx-website-assistant'));
    }

    public function render_accent_text_color_field(): void
    {
        $settings = $this->settings();
        $this->render_color_field('accent_text_color', (string) $settings['accent_text_color'], __('Text color used on top of the main brand color.', 'bombyx-website-assistant'));
    }

    public function render_background_color_field(): void
    {
        $settings = $this->settings();
        $this->render_color_field('background_color', (string) $settings['background_color'], __('Background color for the chat window.', 'bombyx-website-assistant'));
    }

    public function render_text_color_field(): void
    {
        $settings = $this->settings();
        $this->render_color_field('text_color', (string) $settings['text_color'], __('Main text color inside the chat window.', 'bombyx-website-assistant'));
    }

    public function render_corner_style_field(): void
    {
        $settings = $this->settings();
        $options = [
            'rounded' => __('Rounded', 'bombyx-website-assistant'),
            'soft' => __('Soft', 'bombyx-website-assistant'),
            'square' => __('Square', 'bombyx-website-assistant'),
        ];
        ?>
        <select name="<?php echo esc_attr(self::OPTION); ?>[corner_style]">
            <?php foreach ($options as $value => $label) { ?>
                <option value="<?php echo esc_attr($value); ?>" <?php selected($settings['corner_style'], $value); ?>><?php echo esc_html($label); ?></option>
            <?php } ?>
        </select>
        <?php
    }

    private function render_color_field(string $key, string $value, string $description): void
    {
        $input_id = 'bombyx_website_assistant_'.$key;
        ?>
        <div class="bombyx-color-control" data-bombyx-color-control="<?php echo esc_attr($key); ?>">
            <input
                type="color"
                value="<?php echo esc_attr($value); ?>"
                aria-label="<?php
                /* translators: %s is the setting name for a color picker. */
                echo esc_attr(sprintf(__('Choose %s', 'bombyx-website-assistant'), str_replace('_', ' ', $key)));
        ?>"
                data-bombyx-color-picker="<?php echo esc_attr($key); ?>"
            >
            <input
                id="<?php echo esc_attr($input_id); ?>"
                class="regular-text code bombyx-color-control__hex"
                type="text"
                name="<?php echo esc_attr(self::OPTION); ?>[<?php echo esc_attr($key); ?>]"
                value="<?php echo esc_attr($value); ?>"
                maxlength="7"
                pattern="#?[A-Fa-f0-9]{6}"
                placeholder="ffffff"
                data-bombyx-color-input="<?php echo esc_attr($key); ?>"
            >
        </div>
        <p class="description"><?php echo esc_html($description); ?></p>
        <?php
    }

    private function render_settings_preview(): void
    {
        $settings = $this->settings();
        $preview_page_url = home_url('/');
        $preview_tokens = $settings['widget_key'] !== ''
            ? $this->create_rendered_widget_tokens((string) $settings['widget_key'], $preview_page_url)
            : [];
        ?>
        <div
            class="bombyx-settings-preview"
            data-bombyx-settings-preview
            data-rest-status="<?php echo esc_url(rest_url(self::REST_NAMESPACE.'/status')); ?>"
            data-rest-message="<?php echo esc_url(rest_url(self::REST_NAMESPACE.'/message')); ?>"
            data-rest-lead="<?php echo esc_url(rest_url(self::REST_NAMESPACE.'/lead')); ?>"
            data-rest-lead-dismiss="<?php echo esc_url(rest_url(self::REST_NAMESPACE.'/lead/dismiss')); ?>"
            data-rest-dictation="<?php echo esc_url(rest_url(self::REST_NAMESPACE.'/dictation')); ?>"
            data-page-url="<?php echo esc_url($preview_page_url); ?>"
            data-widget-key="<?php echo esc_attr($settings['widget_key']); ?>"
            data-widget-tokens="<?php echo esc_attr(wp_json_encode($preview_tokens)); ?>"
            data-default-launcher-label="<?php echo esc_attr($settings['launcher_label']); ?>"
            data-assistant-avatar-url="<?php echo esc_url($this->assistant_avatar_url((string) $settings['assistant_avatar'], $settings)); ?>"
        >
            <h2><?php echo esc_html__('Live assistant preview', 'bombyx-website-assistant'); ?></h2>
            <p class="description"><?php echo esc_html__('Try the assistant here. Save changes when the preview looks right.', 'bombyx-website-assistant'); ?></p>
            <div class="bombyx-settings-preview__stage">
                <div class="bombyx-settings-preview__launcher-wrap">
                    <span><?php echo esc_html__('Floating launcher', 'bombyx-website-assistant'); ?></span>
                    <button type="button" class="bombyx-settings-preview__launcher" data-bombyx-preview-launcher>
                        <span class="bombyx-settings-preview__avatar bombyx-settings-preview__launcher-avatar"><img src="<?php echo esc_url($this->assistant_avatar_url((string) $settings['assistant_avatar'], $settings)); ?>" alt=""></span>
                        <span data-bombyx-preview-launcher-label><?php echo esc_html($settings['launcher_label']); ?></span>
                    </button>
                </div>
                <div class="bombyx-settings-preview__assistant-label"><?php echo esc_html__('Your Assistant', 'bombyx-website-assistant'); ?></div>
                <div class="bombyx-settings-preview__modal" aria-label="<?php echo esc_attr__('Interactive preview of the Bombyx website assistant.', 'bombyx-website-assistant'); ?>">
                    <div class="bombyx-settings-preview__header">
                        <strong data-bombyx-preview-title><?php echo esc_html($settings['assistant_title']); ?></strong>
                        <div class="bombyx-settings-preview__window-controls" aria-hidden="true">
                            <button
                                type="button"
                                class="bombyx-settings-preview__icon-button"
                                tabindex="-1"
                                aria-label="<?php echo esc_attr__('New chat', 'bombyx-website-assistant'); ?>"
                            >
                                <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
                                    <path d="M12 20h9"></path>
                                    <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path>
                                </svg>
                            </button>
                            <button
                                type="button"
                                class="bombyx-settings-preview__icon-button"
                                tabindex="-1"
                                aria-label="<?php echo esc_attr__('Expand chat', 'bombyx-website-assistant'); ?>"
                            >
                                <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
                                    <path d="M8 3H3v5M3 3l6 6M16 3h5v5M21 3l-6 6M3 21l6-6M3 16v5h5M21 21l-6-6M16 21h5v-5"></path>
                                </svg>
                            </button>
                            <button
                                type="button"
                                class="bombyx-settings-preview__icon-button"
                                tabindex="-1"
                                aria-label="<?php echo esc_attr__('Minimize chat', 'bombyx-website-assistant'); ?>"
                            >
                                <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
                                    <path d="M5 12h14"></path>
                                </svg>
                            </button>
                        </div>
                    </div>
                    <div class="bombyx-settings-preview__messages" data-bombyx-preview-messages aria-live="polite">
                        <div class="bombyx-settings-preview__message bombyx-settings-preview__message--assistant" data-bombyx-preview-welcome-row>
                            <span class="bombyx-settings-preview__avatar bombyx-settings-preview__message-avatar"><img src="<?php echo esc_url($this->assistant_avatar_url((string) $settings['assistant_avatar'], $settings)); ?>" alt=""></span>
                            <div class="bombyx-settings-preview__bubble" data-bombyx-preview-welcome><?php echo esc_html($settings['welcome_message']); ?></div>
                        </div>
                    </div>
                    <div class="bombyx-settings-preview__form">
                        <textarea rows="2" placeholder="<?php echo esc_attr($settings['question_placeholder']); ?>" data-bombyx-preview-question></textarea>
                        <button type="button" data-bombyx-preview-send aria-label="<?php echo esc_attr__('Send message', 'bombyx-website-assistant'); ?>">
                            <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
                                <path d="M12 19V5m0 0-6 6m6-6 6 6"></path>
                            </svg>
                        </button>
                        <div class="bombyx-settings-preview__footer-meta">
                            <div class="bombyx-settings-preview__disclosure">
                                <span><?php echo esc_html__('This is AI. It can make mistakes.', 'bombyx-website-assistant'); ?></span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
        <?php
    }

    public function register_rest_routes(): void
    {
        register_rest_route(self::REST_NAMESPACE, '/status', [
            'methods' => 'GET',
            'callback' => [$this, 'rest_status'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::REST_NAMESPACE, '/tokens', [
            'methods' => 'POST',
            'callback' => [$this, 'rest_tokens'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::REST_NAMESPACE, '/message', [
            'methods' => 'POST',
            'callback' => [$this, 'rest_message'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::REST_NAMESPACE, '/lead', [
            'methods' => 'POST',
            'callback' => [$this, 'rest_lead'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::REST_NAMESPACE, '/lead/dismiss', [
            'methods' => 'POST',
            'callback' => [$this, 'rest_lead_dismiss'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::REST_NAMESPACE, '/dictation', [
            'methods' => 'POST',
            'callback' => [$this, 'rest_dictation'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::REST_NAMESPACE, '/proactive-opening', [
            'methods' => 'POST',
            'callback' => [$this, 'rest_proactive_opening'],
            'permission_callback' => '__return_true',
        ]);
        register_rest_route(self::REST_NAMESPACE, '/proactive-opening/shown', [
            'methods' => 'POST',
            'callback' => [$this, 'rest_proactive_opening_shown'],
            'permission_callback' => '__return_true',
        ]);
        register_rest_route(self::REST_NAMESPACE, '/proactive-opening/dismissed', [
            'methods' => 'POST',
            'callback' => [$this, 'rest_proactive_opening_dismissed'],
            'permission_callback' => '__return_true',
        ]);
        register_rest_route(self::REST_NAMESPACE, '/presence/bootstrap', [
            'methods' => WP_REST_Server::CREATABLE,
            'callback' => [$this, 'rest_presence_bootstrap'],
            'permission_callback' => '__return_true',
        ]);
        register_rest_route(self::REST_NAMESPACE, '/presence/events', [
            'methods' => WP_REST_Server::CREATABLE,
            'callback' => [$this, 'rest_presence_events'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::REST_NAMESPACE, '/feedback', [
            'methods' => 'POST',
            'callback' => [$this, 'rest_feedback'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::REST_NAMESPACE, '/events', [
            'methods' => 'POST',
            'callback' => [$this, 'rest_events'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::REST_NAMESPACE, '/site-index', [
            'methods' => 'GET',
            'callback' => [$this, 'rest_site_index'],
            'permission_callback' => '__return_true',
        ]);

        register_rest_route(self::REST_NAMESPACE, '/site-content', [
            'methods' => 'GET',
            'callback' => [$this, 'rest_site_content'],
            'permission_callback' => '__return_true',
        ]);
    }

    public function rest_status(WP_REST_Request $request)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));

        if ($key === '') {
            return new WP_Error('bombyx_invalid_request', __('A valid widget key is required.', 'bombyx-website-assistant'), ['status' => 400]);
        }

        $verified = $this->verify_rendered_widget_token($request, 'status');
        if (is_wp_error($verified)) {
            return $verified;
        }
        if ($this->rate_limited('status:'.$key, 120, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before checking assistant status again.', 'bombyx-website-assistant'), ['status' => 429]);
        }

        return $this->proxy_status($key, [
            'site_url' => home_url('/'),
            'page_url' => $this->sanitize_context_url((string) $request->get_param('page_url')),
        ]);
    }

    public function rest_tokens(WP_REST_Request $request): WP_REST_Response
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        $page_url = $this->sanitize_context_url((string) $request->get_param('page_url'));
        $bootstrap = $this->truthy_request_value($request->get_param('bootstrap'));

        if ($key === '') {
            return $this->token_response(['message' => __('A valid widget key is required.', 'bombyx-website-assistant')], 400);
        }

        if ($bootstrap) {
            $bootstrap_error = $this->verify_token_bootstrap_request($request, $key, $page_url);
            if (is_wp_error($bootstrap_error)) {
                return $this->token_response([
                    'message' => $bootstrap_error->get_error_message(),
                    'code' => $bootstrap_error->get_error_code(),
                    'token_diagnostic' => $bootstrap_error->get_error_data()['token_diagnostic'] ?? null,
                ], (int) ($bootstrap_error->get_error_data()['status'] ?? 403));
            }

            return $this->token_response([
                'tokens' => $this->create_rendered_widget_tokens($key, $page_url),
                'bootstrap' => true,
            ], 200);
        }

        if ($this->rate_limited('tokens:'.$key, 120, MINUTE_IN_SECONDS)) {
            return $this->token_response(['message' => __('Please wait a moment before refreshing assistant tokens again.', 'bombyx-website-assistant')], 429);
        }

        $verified = $this->verify_rendered_widget_token($request, 'tokens', true, true);
        if (is_wp_error($verified)) {
            return $this->token_response([
                'message' => $verified->get_error_message(),
                'code' => $verified->get_error_code(),
                'reload_required' => true,
                'bootstrap_available' => true,
                'token_diagnostic' => $verified->get_error_data()['token_diagnostic'] ?? null,
            ], (int) ($verified->get_error_data()['status'] ?? 403));
        }

        if ($page_url === '') {
            $page_url = $this->current_page_url();
        }

        return $this->token_response([
            'tokens' => $this->create_rendered_widget_tokens($key, $page_url),
        ], 200);
    }

    public function rest_message(WP_REST_Request $request)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        $question = sanitize_textarea_field((string) $request->get_param('question'));
        $attachment_intent_count = min(4, max(0, absint($request->get_param('attachment_intent_count'))));
        $attachment_intent_bytes = max(0, absint($request->get_param('attachment_intent_bytes')));
        $raw_attachments = $this->normalize_uploaded_files($request->get_file_params()['attachments'] ?? []);

        if ($attachment_intent_count > 0 && $raw_attachments === []) {
            return new WP_Error(
                'bombyx_attachment_upload_missing',
                __('The image upload did not reach the assistant. Please attach the image again and try once more.', 'bombyx-website-assistant'),
                [
                    'status' => 422,
                    'attachment_upload_failed' => true,
                    'attachment_count' => 0,
                    'attachment_expected_count' => $attachment_intent_count,
                ]
            );
        }

        $attachments = $this->validated_message_attachments($raw_attachments);
        if (is_wp_error($attachments)) {
            return $attachments;
        }

        if ($key === '' || ($question === '' && $attachments === [])) {
            return new WP_Error('bombyx_invalid_request', __('A valid widget key and question are required.', 'bombyx-website-assistant'), ['status' => 400]);
        }

        $verified = $this->verify_rendered_widget_token($request, 'message');
        if (is_wp_error($verified)) {
            return $verified;
        }
        if ($this->rate_limited('message:'.$key, 30, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before asking another question.', 'bombyx-website-assistant'), ['status' => 429]);
        }

        $payload = [
            'question' => $question,
            'visitor_id' => sanitize_text_field((string) $request->get_param('visitor_id')),
            'conversation_token' => sanitize_text_field((string) $request->get_param('conversation_token')),
            'site_url' => home_url('/'),
            'page_url' => $this->sanitize_context_url((string) $request->get_param('page_url')),
            'proactive_prompt_event_token' => sanitize_text_field((string) $request->get_param('proactive_prompt_event_token')),
            'presence_event_token' => sanitize_text_field((string) $request->get_param('presence_event_token')),
            'presence_session_id' => sanitize_text_field((string) $request->get_param('presence_session_id')),
            'presence_shown_event_tokens' => array_slice(array_values(array_filter(array_map('sanitize_text_field', (array) $request->get_param('presence_shown_event_tokens')))), -8),
            'presence_selected_event_token' => sanitize_text_field((string) $request->get_param('presence_selected_event_token')),
            'page_context' => $this->sanitize_page_context($request->get_param('page_context')),
            'attachment_intent_count' => $attachment_intent_count,
            'attachment_intent_bytes' => $attachment_intent_bytes,
            'share_with_organization' => $this->truthy_request_value($request->get_param('share_with_organization')),
        ];
        $proactive_prompt_event_id = absint($request->get_param('proactive_prompt_event_id'));
        if ($proactive_prompt_event_id > 0) {
            $payload['proactive_prompt_event_id'] = $proactive_prompt_event_id;
        }
        $presence_moment_id = absint($request->get_param('presence_moment_id'));
        if ($presence_moment_id > 0) {
            $payload['presence_moment_id'] = $presence_moment_id;
        }

        // Lets Bombyx recognize a question it already accepted over the direct route.
        $client_message_id = sanitize_text_field((string) $request->get_param('client_message_id'));
        if (wp_is_uuid($client_message_id)) {
            $payload['client_message_id'] = $client_message_id;
        }

        if ($payload['question'] === '' && $attachments !== []) {
            $payload['question'] = __('Please help with the attached image.', 'bombyx-website-assistant');
        }

        if ($attachments === []) {
            return $this->proxy_json($key, 'message', $payload);
        }

        return $this->proxy_multipart_message($key, $payload, $attachments);
    }

    public function rest_lead(WP_REST_Request $request)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        if ($key === '') {
            return new WP_Error('bombyx_invalid_request', __('A valid widget key is required.', 'bombyx-website-assistant'), ['status' => 400]);
        }

        $verified = $this->verify_rendered_widget_token($request, 'lead');
        if (is_wp_error($verified)) {
            return $verified;
        }
        if ($this->rate_limited('lead:'.$key, 20, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before sending details again.', 'bombyx-website-assistant'), ['status' => 429]);
        }

        $lead = $request->get_param('lead');
        $lead = is_array($lead) ? $lead : [];

        return $this->proxy_json($key, 'lead', [
            'visitor_id' => sanitize_text_field((string) $request->get_param('visitor_id')),
            'conversation_token' => sanitize_text_field((string) $request->get_param('conversation_token')),
            'site_url' => home_url('/'),
            'lead' => [
                'name' => sanitize_text_field((string) ($lead['name'] ?? '')),
                'email' => sanitize_email((string) ($lead['email'] ?? '')),
                'phone' => sanitize_text_field((string) ($lead['phone'] ?? '')),
            ],
        ]);
    }

    public function rest_lead_dismiss(WP_REST_Request $request)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        if ($key === '') {
            return new WP_Error('bombyx_invalid_request', __('A valid widget key is required.', 'bombyx-website-assistant'), ['status' => 400]);
        }

        $verified = $this->verify_rendered_widget_token($request, 'lead');
        if (is_wp_error($verified)) {
            return $verified;
        }
        if ($this->rate_limited('lead-dismiss:'.$key, 30, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before dismissing this form again.', 'bombyx-website-assistant'), ['status' => 429]);
        }

        return $this->proxy_json($key, 'lead/dismiss', [
            'visitor_id' => sanitize_text_field((string) $request->get_param('visitor_id')),
            'conversation_token' => sanitize_text_field((string) $request->get_param('conversation_token')),
            'site_url' => home_url('/'),
            'page_url' => $this->sanitize_context_url((string) $request->get_param('page_url')),
        ]);
    }

    public function rest_dictation(WP_REST_Request $request)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));

        if ($key === '') {
            return new WP_Error('bombyx_invalid_request', __('A valid widget key is required.', 'bombyx-website-assistant'), ['status' => 400, 'retryable' => false]);
        }

        $verified = $this->verify_rendered_widget_token($request, 'dictation');
        if (is_wp_error($verified)) {
            return $verified;
        }

        $protocol = (string) $request->get_param('dictation_protocol');
        $status_only = $protocol === '2' && $request->get_param('dictation_action') === 'status';
        if ($this->rate_limited(($protocol === '2' ? 'dictation-recovery:' : 'dictation:').$key, $protocol === '2' ? 120 : 20, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before using dictation again.', 'bombyx-website-assistant'), ['status' => 429, 'retryable' => false]);
        }

        $files = $request->get_file_params();
        $audio = isset($files['audio']) && is_array($files['audio']) ? $files['audio'] : null;

        if (! $status_only && (! $audio || empty($audio['tmp_name']) || ! is_uploaded_file($audio['tmp_name']))) {
            return new WP_Error('bombyx_invalid_audio', __('A recorded audio file is required.', 'bombyx-website-assistant'), ['status' => 400, 'retryable' => false]);
        }

        if (! empty($audio['size']) && (int) $audio['size'] > 25 * 1024 * 1024) {
            return new WP_Error('bombyx_audio_too_large', __('That recording is too long. Please try a shorter dictation.', 'bombyx-website-assistant'), ['status' => 413, 'retryable' => false]);
        }

        $duration = $status_only ? '' : (string) max(1, min(60, absint($request->get_param('duration_seconds'))));
        $visitor_id = sanitize_text_field((string) $request->get_param('visitor_id'));
        $page_url = $this->sanitize_context_url((string) $request->get_param('page_url'));
        $site_url = home_url('/');
        $file_hash = $status_only ? '' : hash_file('sha256', (string) $audio['tmp_name']);
        if ($status_only) { $audio = []; }

        $fields = [
            'widget_key' => $key,
            'widget_token' => sanitize_text_field((string) $request->get_param('widget_token')),
            'visitor_id' => $visitor_id,
            'duration_seconds' => (string) $duration,
            'client_attempt' => (string) max(1, min(4, absint($request->get_param('client_attempt')) ?: 1)),
            'site_url' => $site_url,
            'page_url' => $page_url,
            '_bombyx_file_sha256' => $file_hash,
        ];
        if ($protocol === '2') {
            $fields['dictation_protocol'] = '2';
            $fields['request_id'] = (string) $request->get_param('request_id');
            $fields['recovery_key'] = (string) $request->get_param('recovery_key');
            $fields['dictation_action'] = (string) $request->get_param('dictation_action');
            if (! preg_match('/\A[a-f0-9]{64}\z/D', $fields['recovery_key']) || ! preg_match('/\A[0-9a-fA-F-]{36}\z/D', $fields['request_id']) || ! in_array($fields['dictation_action'], ['status', 'transcribe'], true)) {
                return new WP_Error('bombyx_invalid_dictation', __('Please make another recording.', 'bombyx-website-assistant'), ['status' => 422, 'retryable' => false]);
            }
            if ($status_only) { unset($fields['duration_seconds']); }
        }
        return $this->proxy_multipart_dictation($key, $fields, $audio);
    }

    public function rest_proactive_opening(WP_REST_Request $request)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));

        if ($key === '') {
            return new WP_Error('bombyx_invalid_request', __('A valid widget key is required.', 'bombyx-website-assistant'), ['status' => 400]);
        }

        $verified = $this->verify_rendered_widget_token($request, 'proactive-opening');
        if (is_wp_error($verified)) {
            return $verified;
        }
        if ($this->rate_limited('proactive:'.$key, 60, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before checking Assistant Presence again.', 'bombyx-website-assistant'), ['status' => 429]);
        }

        return $this->proxy_json($key, 'proactive-opening', [
            'visitor_id' => sanitize_text_field((string) $request->get_param('visitor_id')),
            'conversation_token' => sanitize_text_field((string) $request->get_param('conversation_token')),
            'site_url' => home_url('/'),
            'page_url' => $this->sanitize_context_url((string) $request->get_param('page_url')),
            'page_title' => $this->redact_title((string) $request->get_param('page_title')),
            'referrer' => $this->sanitize_referrer_url((string) $request->get_param('referrer')),
            'active_ms' => absint($request->get_param('active_ms')),
            'max_scroll_depth' => min(100, absint($request->get_param('max_scroll_depth'))),
            'page_trail' => $this->sanitize_page_trail($request->get_param('page_trail')),
            'session_prompt_count' => absint($request->get_param('session_prompt_count')),
            'trigger_reason' => sanitize_text_field((string) $request->get_param('trigger_reason')),
            'trigger_score' => min(200, absint($request->get_param('trigger_score'))),
            'trigger_kind' => sanitize_key((string) $request->get_param('trigger_kind')),
        ]);
    }

    public function rest_proactive_opening_shown(WP_REST_Request $request)
    {
        return $this->rest_proactive_lifecycle($request, 'shown');
    }

    public function rest_proactive_opening_dismissed(WP_REST_Request $request)
    {
        return $this->rest_proactive_lifecycle($request, 'dismissed');
    }

    public function rest_presence_bootstrap(WP_REST_Request $request)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        if ($key === '') {
            return new WP_Error('bombyx_invalid_request', __('A valid widget key is required.', 'bombyx-website-assistant'), ['status' => 400]);
        }
        $verified = $this->verify_rendered_widget_token($request, 'assistant-presence/bootstrap');
        if (is_wp_error($verified)) {
            return $verified;
        }
        if ($this->rate_limited('assistant-presence:bootstrap:'.$key, 60, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before checking for an assistant suggestion again.', 'bombyx-website-assistant'), ['status' => 429]);
        }

        return $this->proxy_json($key, 'presence/bootstrap', [
            'visitor_id' => sanitize_text_field((string) $request->get_param('visitor_id')),
            'conversation_token' => sanitize_text_field((string) $request->get_param('conversation_token')),
            'site_url' => home_url('/'),
            'page_url' => $this->sanitize_context_url((string) $request->get_param('page_url')),
            'page_title' => $this->redact_title((string) $request->get_param('page_title')),
            'page_history' => $this->sanitize_page_trail($request->get_param('page_history')),
            'session_id' => sanitize_text_field((string) $request->get_param('session_id')),
            'sequence_index' => min(100, absint($request->get_param('sequence_index'))),
            'shown_event_tokens' => array_slice(array_values(array_filter(array_map('sanitize_text_field', (array) $request->get_param('shown_event_tokens')))), -8),
            'selected_event_token' => sanitize_text_field((string) $request->get_param('selected_event_token')),
            'mobile' => rest_sanitize_boolean($request->get_param('mobile')),
        ]);
    }

    public function rest_presence_events(WP_REST_Request $request)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        if ($key === '') {
            return new WP_Error('bombyx_invalid_request', __('A valid widget key is required.', 'bombyx-website-assistant'), ['status' => 400]);
        }
        $verified = $this->verify_rendered_widget_token($request, 'assistant-presence/events');
        if (is_wp_error($verified)) {
            return $verified;
        }
        if ($this->rate_limited('assistant-presence:events:'.$key, 180, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before updating assistant suggestion activity.', 'bombyx-website-assistant'), ['status' => 429]);
        }

        return $this->proxy_json($key, 'presence/events', [
            'visitor_id' => sanitize_text_field((string) $request->get_param('visitor_id')),
            'site_url' => home_url('/'),
            'page_url' => $this->sanitize_context_url((string) $request->get_param('page_url')),
            'event' => sanitize_key((string) $request->get_param('event')),
            'event_token' => sanitize_text_field((string) $request->get_param('event_token')),
            'moment_id' => absint($request->get_param('moment_id')),
            'session_id' => sanitize_text_field((string) $request->get_param('session_id')),
            'sequence_index' => min(100, absint($request->get_param('sequence_index'))),
            'reason' => sanitize_key((string) $request->get_param('reason')),
        ]);
    }

    private function rest_proactive_lifecycle(WP_REST_Request $request, string $action)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        $token = sanitize_text_field((string) $request->get_param('event_token'));

        if ($key === '' || $token === '') {
            return new WP_Error('bombyx_invalid_request', __('A valid widget key and opener token are required.', 'bombyx-website-assistant'), ['status' => 400]);
        }
        $verified = $this->verify_rendered_widget_token($request, 'proactive-opening/'.$action);
        if (is_wp_error($verified)) {
            return $verified;
        }
        if ($this->rate_limited('proactive-lifecycle:'.$action.':'.$key, 120, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before updating assistant opener status again.', 'bombyx-website-assistant'), ['status' => 429]);
        }

        return $this->proxy_json($key, 'proactive-opening/'.$action, [
            'visitor_id' => sanitize_text_field((string) $request->get_param('visitor_id')),
            'site_url' => home_url('/'),
            'event_token' => $token,
            'page_context' => $this->sanitize_page_context($request->get_param('page_context')),
        ]);
    }

    public function rest_feedback(WP_REST_Request $request)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        $message_id = absint($request->get_param('message_id'));
        $rating = sanitize_key((string) $request->get_param('rating'));
        $feedback_token = sanitize_text_field((string) $request->get_param('feedback_token'));

        if ($key === '' || ! $message_id || ! in_array($rating, ['up', 'down', 'none'], true) || $feedback_token === '') {
            return new WP_Error('bombyx_invalid_feedback', __('Valid feedback details are required.', 'bombyx-website-assistant'), ['status' => 400]);
        }

        $verified = $this->verify_rendered_widget_token($request, 'feedback');
        if (is_wp_error($verified)) {
            return $verified;
        }
        if ($this->rate_limited('feedback:'.$key, 60, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before sending more feedback.', 'bombyx-website-assistant'), ['status' => 429]);
        }

        return $this->proxy_json($key, 'feedback', [
            'message_id' => $message_id,
            'rating' => $rating,
            'suggested_answer' => sanitize_textarea_field((string) $request->get_param('suggested_answer')),
            'feedback_kind' => sanitize_key((string) $request->get_param('feedback_kind')),
            'feedback_issue' => sanitize_key((string) $request->get_param('feedback_issue')),
            'feedback_issue_label' => sanitize_text_field((string) $request->get_param('feedback_issue_label')),
            'feedback_token' => $feedback_token,
            'page_url' => $this->sanitize_context_url((string) $request->get_param('page_url')),
        ]);
    }

    public function rest_events(WP_REST_Request $request)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        if ($key === '') {
            return new WP_Error('bombyx_invalid_request', __('A valid widget key is required.', 'bombyx-website-assistant'), ['status' => 400]);
        }

        $verified = $this->verify_rendered_widget_token($request, 'events');
        if (is_wp_error($verified)) {
            return $verified;
        }
        if ($this->rate_limited('events:'.$key, 180, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_rate_limited', __('Please wait a moment before sending assistant analytics again.', 'bombyx-website-assistant'), ['status' => 429]);
        }

        $events = $request->get_param('events');
        if (! is_array($events)) {
            $events = [[
                'event_id' => sanitize_text_field((string) $request->get_param('event_id')),
                'event_name' => sanitize_key((string) $request->get_param('event_name')),
                'event_source' => sanitize_key((string) $request->get_param('event_source')),
                'visitor_id' => sanitize_text_field((string) $request->get_param('visitor_id')),
                'session_id' => sanitize_text_field((string) $request->get_param('session_id')),
                'conversation_token' => sanitize_text_field((string) $request->get_param('conversation_token')),
                'page_context' => $this->sanitize_page_context($request->get_param('page_context')),
                'metadata' => $this->sanitize_analytics_metadata($request->get_param('metadata')),
                'occurred_at' => sanitize_text_field((string) $request->get_param('occurred_at')),
            ]];
            $this->add_positive_event_id($events[0], 'message_id', $request->get_param('message_id'));
            $this->add_positive_event_id($events[0], 'proactive_prompt_event_id', $request->get_param('proactive_prompt_event_id'));
        } else {
            $events = array_slice(array_map(function ($event) {
                $event = is_array($event) ? $event : [];

                $payload = [
                    'event_id' => sanitize_text_field((string) ($event['event_id'] ?? '')),
                    'event_name' => sanitize_key((string) ($event['event_name'] ?? '')),
                    'event_source' => sanitize_key((string) ($event['event_source'] ?? '')),
                    'visitor_id' => sanitize_text_field((string) ($event['visitor_id'] ?? '')),
                    'session_id' => sanitize_text_field((string) ($event['session_id'] ?? '')),
                    'conversation_token' => sanitize_text_field((string) ($event['conversation_token'] ?? '')),
                    'page_context' => $this->sanitize_page_context($event['page_context'] ?? []),
                    'metadata' => $this->sanitize_analytics_metadata($event['metadata'] ?? []),
                    'occurred_at' => sanitize_text_field((string) ($event['occurred_at'] ?? '')),
                ];
                $this->add_positive_event_id($payload, 'message_id', $event['message_id'] ?? null);
                $this->add_positive_event_id($payload, 'proactive_prompt_event_id', $event['proactive_prompt_event_id'] ?? null);

                return $payload;
            }, $events), 0, 20);
        }

        return $this->proxy_json($key, 'events', [
            'events' => $events,
            'site_url' => home_url('/'),
            'page_url' => $this->sanitize_context_url((string) $request->get_param('page_url')),
        ]);
    }

    public function rest_site_index(WP_REST_Request $request)
    {
        $verified = $this->verify_site_scan_request($request);
        if (is_wp_error($verified)) {
            return $verified;
        }

        $settings = $this->settings();
        $post_types = $this->site_scan_post_types($settings);
        if ($post_types === []) {
            return new WP_REST_Response([
                'ok' => true,
                'items' => [],
                'pagination' => ['page' => 1, 'per_page' => 0, 'has_more' => false, 'total' => 0],
            ], 200);
        }

        $page = max(1, absint($request->get_param('page')));
        $per_page = max(1, min(25, absint($request->get_param('per_page')) ?: 10));
        $query = new WP_Query([
            'post_type' => $post_types,
            'post_status' => 'publish',
            'has_password' => false,
            'posts_per_page' => $per_page,
            'paged' => $page,
            'orderby' => 'modified',
            'order' => 'ASC',
            'no_found_rows' => false,
        ]);

        $items = [];
        foreach ($query->posts as $post) {
            $item = $this->site_scan_item_from_post($post, false);
            if ($item) {
                $items[] = $item;
            }
        }

        return new WP_REST_Response([
            'ok' => true,
            'items' => $items,
            'pagination' => [
                'page' => $page,
                'per_page' => $per_page,
                'has_more' => $page < (int) $query->max_num_pages,
                'total' => (int) $query->found_posts,
            ],
        ], 200);
    }

    public function rest_site_content(WP_REST_Request $request)
    {
        $verified = $this->verify_site_scan_request($request);
        if (is_wp_error($verified)) {
            return $verified;
        }

        $settings = $this->settings();
        $post_types = $this->site_scan_post_types($settings);
        $external_id = sanitize_text_field((string) $request->get_param('external_id'));
        $url = esc_url_raw((string) $request->get_param('url'));
        $post = null;

        if (preg_match('/^wp:([a-zA-Z0-9_-]+):(\d+)$/', $external_id, $matches)) {
            $candidate = get_post((int) $matches[2]);
            if ($candidate instanceof WP_Post && in_array($candidate->post_type, $post_types, true)) {
                $post = $candidate;
            }
        }

        if (! $post && $url !== '') {
            $candidate_id = url_to_postid($url);
            $candidate = $candidate_id ? get_post($candidate_id) : null;
            if ($candidate instanceof WP_Post && in_array($candidate->post_type, $post_types, true)) {
                $post = $candidate;
            }
        }

        if (! $post || $post->post_status !== 'publish' || post_password_required($post)) {
            return new WP_Error('bombyx_site_content_not_found', __('This public WordPress page is not available for scanning.', 'bombyx-website-assistant'), ['status' => 404]);
        }

        $item = $this->site_scan_item_from_post($post, true);
        if (! $item) {
            return new WP_Error('bombyx_site_content_empty', __('This WordPress page did not contain readable content.', 'bombyx-website-assistant'), ['status' => 422]);
        }

        return new WP_REST_Response([
            'ok' => true,
            'item' => $item,
        ], 200);
    }

    public function render_block(array $attributes): string
    {
        return $this->render_assistant('', 'inline', $this->sanitize_block_overrides($attributes));
    }

    public function render_shortcode(array $atts = []): string
    {
        $atts = shortcode_atts(
            [
                'widget' => '',
                'display' => 'bubble',
                'mode' => '',
                'height' => '',
                'max_width' => '',
            ],
            $atts,
            'bombyx_assistant'
        );

        $display = (string) ($atts['mode'] ?: $atts['display']);
        $overrides = [];

        if (sanitize_key($display) === 'inline') {
            $height = $this->sanitize_positive_shortcode_px($atts['height'] ?? '');
            $max_width = $this->sanitize_positive_shortcode_px($atts['max_width'] ?? '');

            if ($height !== null) {
                $overrides['inline_min_height'] = $height;
            }

            if ($max_width !== null) {
                $overrides['inline_max_width'] = $max_width.'px';
            }
        }

        return $this->render_assistant((string) $atts['widget'], $display, $overrides);
    }

    public function register_privacy_policy_content(): void
    {
        if (! function_exists('wp_add_privacy_policy_content')) {
            return;
        }

        $privacy_content = '<p>'.esc_html__('If enabled, the Bombyx Website Assistant sends visitor chat questions, sanitized page URL, site URL, same-site page context, and a pseudonymous visitor/session identifier to Bombyx Labs so the configured assistant can answer. The plugin renders short-lived per-action page tokens in assistant markup so public REST proxy requests can be checked locally before the plugin signs and forwards them; these tokens are not the site scan/proxy secret. Page URLs are stripped of query strings and fragments, non-standard ports and private paths such as login, account, checkout, order, admin, password reset, user, token-like, email, phone-like, UUID, and long numeric paths are dropped, and external referrers are reduced to origin only. Page titles are redacted before sending for emails, phone numbers, UUIDs, long tokens, and sensitive words. The plugin also sends privacy-safe first-party assistant analytics events for impressions, opens, closes, active visible time, source-link clicks, feedback, lead-card lifecycle, dictation lifecycle, attachment use, blocked installs, and Assistant Presence lifecycle; these events do not include visitor message text, lead form values, private page content, passwords, tokens, payment data, or customer email/phone values. Assistant Presence may send a sanitized page URL, redacted page title, sanitized referrer, and a bounded same-site page trail to select a previously compiled Assistant Moment. Selection and display make no live AI request, store no unsolicited Moment in chat history, and stop for the browser session when the visitor begins interacting. If an administrator starts a page scan, readable public WordPress page content and related URLs/titles are made available to Bombyx Labs as assistant training material. The assistant service is provided by Bombyx Labs at https://bombyxlabs.com. Review Bombyx Labs Terms of Use and Privacy Policy before enabling the assistant.', 'bombyx-website-assistant').'</p>';

        wp_add_privacy_policy_content(
            __('Bombyx Website Assistant', 'bombyx-website-assistant'),
            wp_kses_post($privacy_content)
        );
    }

    public function maybe_enqueue_frontend_assets(): void
    {
        $settings = $this->settings();

        if ($settings['global_bubble'] === '1' && $settings['widget_key'] !== '' && ! is_admin()) {
            $this->enqueue_frontend_assets();
        }

        if (! is_singular()) {
            return;
        }

        $post = get_post();

        if (! $post instanceof WP_Post) {
            return;
        }

        if (has_block('bombyx/website-assistant', $post) || has_shortcode($post->post_content, 'bombyx_assistant')) {
            $this->enqueue_frontend_assets();
        }
    }

    public function render_global_bubble(): void
    {
        $settings = $this->settings();

        if ($settings['global_bubble'] !== '1' || $settings['widget_key'] === '') {
            return;
        }

        if (is_admin() || is_feed() || is_robots() || is_trackback()) {
            return;
        }

        if ($this->current_singular_has_assistant()) {
            return;
        }

        echo $this->render_assistant('', 'bubble'); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
    }

    private function render_assistant(string $override_key = '', string $display = 'bubble', array $overrides = []): string
    {
        $settings = $this->settings();

        $key = $this->extract_widget_key($override_key) ?: $settings['widget_key'];
        $display = $this->sanitize_display($display);
        $overrides = wp_parse_args($overrides, [
            'inline_max_width' => '840px',
            'inline_align' => 'center',
            'inline_padding' => 0,
            'inline_min_height' => 0,
            'corner_style' => '',
            'accent_color' => '',
            'accent_text_color' => '',
            'background_color' => '',
            'text_color' => '',
        ]);
        $accent_color = $overrides['accent_color'] ?: $settings['accent_color'];
        $accent_text_color = $overrides['accent_text_color'] ?: $settings['accent_text_color'];
        $background_color = $overrides['background_color'] ?: $settings['background_color'];
        $text_color = $overrides['text_color'] ?: $settings['text_color'];
        $corner_style = $overrides['corner_style'] ?: $settings['corner_style'];

        if ($key === '') {
            return current_user_can('manage_options')
                ? '<!-- Bombyx Website Assistant: widget key is not configured. -->'
                : '';
        }

        $this->enqueue_frontend_assets();

        $render_page_url = $this->current_page_url();
        $render_tokens = $this->create_rendered_widget_tokens($key, $render_page_url);

        return sprintf(
            '<div class="bombyx-assistant bombyx-assistant--%1$s bombyx-assistant--initializing" data-widget-key="%2$s" data-rest-status="%3$s" data-rest-message="%4$s" data-rest-feedback="%5$s" data-accent-color="%6$s" data-accent-text-color="%7$s" data-background-color="%8$s" data-text-color="%9$s" data-corner-style="%10$s" data-show-feedback="%11$s" data-page-url="%12$s" data-display-mode="%1$s" data-launcher-label="%13$s" data-assistant-title="%14$s" data-welcome-message="%15$s" data-question-placeholder="%16$s" data-launcher-font-size="%17$s" data-launcher-padding-y="%18$s" data-launcher-padding-x="%19$s" data-inline-max-width="%20$s" data-inline-align="%21$s" data-inline-padding="%22$s" data-inline-min-height="%23$s" data-rest-proactive="%24$s" data-proactive-enabled="%25$s" data-proactive-delay-seconds="%26$s" data-proactive-cooldown-hours="%27$s" data-proactive-max-prompts-per-session="%28$s" data-proactive-use-page-history="%29$s" data-proactive-excluded-paths="%30$s" data-proactive-prompt-style="%31$s" data-rest-proactive-shown="%32$s" data-rest-proactive-dismissed="%33$s" data-window-size="%34$s" data-window-mode="%34$s" data-allow-expand="%35$s" data-mobile-mode="%36$s" data-open-by-default="%48$s" data-property-public="%49$s" data-widget-tokens="%38$s" data-rest-tokens="%39$s" data-rest-lead="%40$s" data-rest-lead-dismiss="%41$s" data-rest-dictation="%42$s" data-shared-device-mode="%43$s" data-rest-events="%44$s" data-assistant-avatar="%45$s" data-assistant-avatar-url="%46$s" data-assistant-avatar-alt="%47$s" data-rest-presence-bootstrap="%50$s" data-rest-presence-events="%51$s" data-presence-first-delay-ms="%52$s" data-direct-message="%53$s"><noscript>%37$s</noscript></div>',
            esc_attr($display),
            esc_attr($key),
            esc_url(rest_url(self::REST_NAMESPACE.'/status')),
            esc_url(rest_url(self::REST_NAMESPACE.'/message')),
            esc_url(rest_url(self::REST_NAMESPACE.'/feedback')),
            esc_attr($accent_color),
            esc_attr($accent_text_color),
            esc_attr($background_color),
            esc_attr($text_color),
            esc_attr($corner_style),
            esc_attr($settings['show_feedback'] === '1' ? '1' : '0'),
            esc_url($render_page_url),
            esc_attr($settings['launcher_label']),
            esc_attr($settings['assistant_title']),
            esc_attr($settings['welcome_message']),
            esc_attr($settings['question_placeholder']),
            esc_attr($settings['launcher_font_size']),
            esc_attr($settings['launcher_padding_y']),
            esc_attr($settings['launcher_padding_x']),
            esc_attr($overrides['inline_max_width'] ?: '840px'),
            esc_attr($overrides['inline_align'] ?: 'center'),
            esc_attr((string) $overrides['inline_padding']),
            esc_attr((string) $overrides['inline_min_height']),
            esc_url(rest_url(self::REST_NAMESPACE.'/proactive-opening')),
            esc_attr($settings['proactive_enabled'] === '1' ? '1' : '0'),
            esc_attr($settings['proactive_delay_seconds']),
            esc_attr($settings['proactive_cooldown_hours']),
            esc_attr($settings['proactive_max_prompts_per_session']),
            esc_attr($settings['proactive_use_page_history'] === '1' ? '1' : '0'),
            esc_attr(wp_json_encode($this->proactive_paths_array($settings['proactive_excluded_paths']))),
            esc_attr($settings['proactive_prompt_style']),
            esc_url(rest_url(self::REST_NAMESPACE.'/proactive-opening/shown')),
            esc_url(rest_url(self::REST_NAMESPACE.'/proactive-opening/dismissed')),
            esc_attr($settings['chat_window_size']),
            esc_attr($settings['allow_expand'] === '1' ? '1' : '0'),
            esc_attr($this->settings_mobile_mode($settings)),
            esc_html__('Enable JavaScript to use the Bombyx website assistant.', 'bombyx-website-assistant'),
            esc_attr(wp_json_encode($render_tokens)),
            esc_url(rest_url(self::REST_NAMESPACE.'/tokens')),
            esc_url(rest_url(self::REST_NAMESPACE.'/lead')),
            esc_url(rest_url(self::REST_NAMESPACE.'/lead/dismiss')),
            esc_url(rest_url(self::REST_NAMESPACE.'/dictation')),
            esc_attr($settings['shared_device_mode'] === '1' ? '1' : '0'),
            esc_url(self::API_BASE.rawurlencode($key).'/events'),
            esc_attr($this->sanitize_assistant_avatar((string) $settings['assistant_avatar'], $settings)),
            esc_url($this->assistant_avatar_url((string) $settings['assistant_avatar'], $settings)),
            esc_attr($this->assistant_avatar_alt((string) $settings['assistant_avatar'], $settings)),
            esc_attr($settings['open_by_default'] === '1' ? '1' : '0'),
            esc_attr(($settings['property_public'] ?? '0') === '1' ? '1' : '0'),
            esc_url(rest_url(self::REST_NAMESPACE.'/presence/bootstrap')),
            esc_url(rest_url(self::REST_NAMESPACE.'/presence/events')),
            '300000',
            esc_url(self::API_BASE.rawurlencode($key).'/message')
        );
    }

    private function enqueue_frontend_assets(): void
    {
        wp_enqueue_style('bombyx-dictation', plugins_url('assets/dictation.css', __FILE__), [], $this->frontend_asset_version('assets/dictation.css'));
        wp_enqueue_script('bombyx-dictation', plugins_url('assets/dictation-core.js', __FILE__), [], $this->frontend_asset_version('assets/dictation-core.js'), true);
        wp_enqueue_style(
            'bombyx-website-assistant',
            plugins_url('assets/frontend.css', __FILE__),
            [],
            $this->frontend_asset_version('assets/frontend.css')
        );

        wp_enqueue_style('bombyx-website-assistant-presence', plugins_url('assets/presence.css', __FILE__), ['bombyx-website-assistant'], $this->frontend_asset_version('assets/presence.css'));
        wp_enqueue_script('bombyx-website-assistant-presence', plugins_url('assets/presence.js', __FILE__), [], $this->frontend_asset_version('assets/presence.js'), true);

        wp_enqueue_script('bombyx-website-assistant-stream', plugins_url('assets/widget-stream.js', __FILE__), [], $this->frontend_asset_version('assets/widget-stream.js'), true);

        wp_enqueue_script(
            'bombyx-website-assistant',
            plugins_url('assets/frontend.js', __FILE__),
            ['bombyx-website-assistant-presence', 'bombyx-dictation', 'bombyx-website-assistant-stream'],
            $this->frontend_asset_version('assets/frontend.js'),
            true
        );
    }

    private function frontend_asset_version(string $relative_path): string
    {
        $path = __DIR__.'/'.ltrim($relative_path, '/\\');
        $modified = is_readable($path) ? (string) filemtime($path) : '0';

        return self::VERSION.'-'.$modified;
    }

    private function proxy_json(string $key, string $action, array $payload)
    {
        $body = wp_json_encode($payload);
        $body_array = null;
        $status = 0;

        for ($attempt = 0; $attempt < 2; $attempt++) {
            $query = [];
            $headers = [
                'Accept' => 'application/json',
                'Content-Type' => 'application/json',
                'User-Agent' => 'Bombyx Website Assistant WordPress Plugin/'.self::VERSION.'; '.home_url('/'),
            ];
            $secret = $this->proxy_signing_secret($key, $attempt > 0);
            if ($secret !== '') {
                $query = $this->proxy_signature_query('POST', '/api/widget/'.$key.'/'.$action, (string) $body, $key, (string) ($payload['site_url'] ?? home_url('/')), $secret);
                $headers = array_merge($headers, $this->proxy_signature_headers($query));
            }

            $response = wp_remote_post(
                add_query_arg(
                    $query,
                    self::API_BASE.rawurlencode($key).'/'.$action
                ),
                [
                    'timeout' => $action === 'message' ? 75 : 20,
                    'headers' => $headers,
                    'body' => $body,
                ]
            );

            if (is_wp_error($response)) {
                return new WP_Error('bombyx_api_unavailable', __('The Bombyx assistant is unavailable right now.', 'bombyx-website-assistant'), ['status' => 502]);
            }

            $status = (int) wp_remote_retrieve_response_code($response);
            $body_array = json_decode((string) wp_remote_retrieve_body($response), true);

            if (! is_array($body_array)) {
                return new WP_Error('bombyx_api_bad_response', __('The Bombyx assistant returned an unexpected response.', 'bombyx-website-assistant'), ['status' => 502]);
            }

            if ($attempt === 0 && $this->proxy_trust_failed($status, $body_array)) {
                $this->forget_proxy_signing_secret($key);

                continue;
            }

            break;
        }

        return new WP_REST_Response($body_array, $status ?: 200);
    }

    private function proxy_multipart_dictation(string $key, array $fields, array $audio)
    {
        $body_signature = $this->dictation_signature_body(
            (string) $fields['site_url'],
            (string) $fields['page_url'],
            (string) $fields['visitor_id'],
            (string) ($fields['duration_seconds'] ?? ''),
            (string) $fields['_bombyx_file_sha256'],
            (string) ($fields['dictation_protocol'] ?? ''),
            (string) ($fields['request_id'] ?? ''),
            (string) ($fields['recovery_key'] ?? ''),
            (string) ($fields['dictation_action'] ?? '')
        );

        $status = 0;
        $body_array = null;

        for ($attempt = 0; $attempt < 2; $attempt++) {
            $query = [];
            $headers = [
                'Accept' => 'application/json',
                'User-Agent' => 'Bombyx Website Assistant WordPress Plugin/'.self::VERSION.'; '.home_url('/'),
            ];

            $secret = $this->proxy_signing_secret($key, $attempt > 0);
            if ($secret !== '') {
                $query = $this->proxy_signature_query('POST', '/api/widget/'.$key.'/dictation', $body_signature, $key, (string) $fields['site_url'], $secret);
                $headers = array_merge($headers, $this->proxy_signature_headers($query));
            }

            $boundary = '----BombyxDictation'.wp_generate_password(24, false, false);
            $multipart = $this->build_multipart_body($boundary, $fields, $audio);
            $headers['Content-Type'] = 'multipart/form-data; boundary='.$boundary;

            $response = wp_remote_post(
                add_query_arg($query, self::API_BASE.rawurlencode($key).'/dictation'),
                [
                    'timeout' => 75,
                    'headers' => $headers,
                    'body' => $multipart,
                ]
            );

            if (is_wp_error($response)) {
                return new WP_Error('bombyx_api_unavailable', __('Dictation is unavailable right now.', 'bombyx-website-assistant'), ['status' => 502, 'retryable' => true]);
            }

            $status = (int) wp_remote_retrieve_response_code($response);
            $body_array = json_decode((string) wp_remote_retrieve_body($response), true);

            if (! is_array($body_array)) {
                return new WP_Error('bombyx_api_bad_response', __('Dictation returned an unexpected response.', 'bombyx-website-assistant'), ['status' => 502, 'retryable' => true]);
            }

            if ($attempt === 0 && $this->proxy_trust_failed($status, $body_array)) {
                $this->forget_proxy_signing_secret($key);

                continue;
            }

            break;
        }

        return new WP_REST_Response($body_array, $status ?: 200);
    }

    private function proxy_multipart_message(string $key, array $fields, array $attachments)
    {
        if ($attachments === []) {
            return new WP_Error('bombyx_invalid_attachments', __('No valid image attachments were provided.', 'bombyx-website-assistant'), ['status' => 422]);
        }

        $attachmentHashes = array_map(function (array $attachment): string {
            return strtolower((string) hash_file('sha256', (string) $attachment['tmp_name']));
        }, $attachments);

        $fields['_bombyx_attachment_sha256'] = wp_json_encode($attachmentHashes);
        $fields['page_context'] = is_array($fields['page_context'] ?? null)
            ? wp_json_encode($fields['page_context'])
            : (string) ($fields['page_context'] ?? '');
        $fields['presence_shown_event_tokens'] = is_array($fields['presence_shown_event_tokens'] ?? null)
            ? wp_json_encode($fields['presence_shown_event_tokens'])
            : (string) ($fields['presence_shown_event_tokens'] ?? '');

        $bodySignature = $this->message_signature_body(
            (string) ($fields['site_url'] ?? ''),
            (string) ($fields['page_url'] ?? ''),
            (string) ($fields['visitor_id'] ?? ''),
            (string) ($fields['question'] ?? ''),
            (string) ($fields['conversation_token'] ?? ''),
            (string) ($fields['proactive_prompt_event_id'] ?? ''),
            (string) ($fields['proactive_prompt_event_token'] ?? ''),
            (string) ($fields['page_context'] ?? ''),
            $attachmentHashes
        );

        $status = 0;
        $bodyArray = null;

        for ($attempt = 0; $attempt < 2; $attempt++) {
            $query = [];
            $headers = [
                'Accept' => 'application/json',
                'User-Agent' => 'Bombyx Website Assistant WordPress Plugin/'.self::VERSION.'; '.home_url('/'),
            ];

            $secret = $this->proxy_signing_secret($key, $attempt > 0);
            if ($secret !== '') {
                $query = $this->proxy_signature_query('POST', '/api/widget/'.$key.'/message', $bodySignature, $key, (string) ($fields['site_url'] ?? home_url('/')), $secret);
                $headers = array_merge($headers, $this->proxy_signature_headers($query));
            }

            $boundary = '----BombyxMessage'.wp_generate_password(24, false, false);
            $multipart = $this->build_multipart_message_body($boundary, $fields, $attachments);
            $headers['Content-Type'] = 'multipart/form-data; boundary='.$boundary;

            $response = wp_remote_post(
                add_query_arg($query, self::API_BASE.rawurlencode($key).'/message'),
                [
                    'timeout' => 75,
                    'headers' => $headers,
                    'body' => $multipart,
                ]
            );

            if (is_wp_error($response)) {
                return new WP_Error('bombyx_api_unavailable', __('The Bombyx assistant is unavailable right now.', 'bombyx-website-assistant'), ['status' => 502]);
            }

            $status = (int) wp_remote_retrieve_response_code($response);
            $bodyArray = json_decode((string) wp_remote_retrieve_body($response), true);

            if (! is_array($bodyArray)) {
                return new WP_Error('bombyx_api_bad_response', __('The Bombyx assistant returned an unexpected response.', 'bombyx-website-assistant'), ['status' => 502]);
            }

            if ($attempt === 0 && $this->proxy_trust_failed($status, $bodyArray)) {
                $this->forget_proxy_signing_secret($key);

                continue;
            }

            break;
        }

        return new WP_REST_Response($bodyArray, $status ?: 200);
    }

    private function dictation_signature_body(
        string $site_url,
        string $page_url,
        string $visitor_id,
        string $duration_seconds,
        string $file_sha256,
        string $protocol = '',
        string $request_id = '',
        string $recovery_key = '',
        string $action = ''
    ): string {
        $fields = [$protocol === '2' ? 'multipart-dictation-v2' : 'multipart-dictation-v1', $site_url, $page_url, $visitor_id, $duration_seconds, strtolower($file_sha256)];
        if ($protocol === '2') {
            array_push($fields, $protocol, $request_id, $recovery_key, $action);
        }
        return implode("\n", $fields);
    }

    private function message_signature_body(
        string $site_url,
        string $page_url,
        string $visitor_id,
        string $question,
        string $conversation_token,
        string $proactive_prompt_event_id,
        string $proactive_prompt_event_token,
        string $page_context,
        array $attachment_hashes
    ): string {
        return implode("\n", [
            'multipart-message-v1',
            $site_url,
            $page_url,
            $visitor_id,
            $question,
            $conversation_token,
            $proactive_prompt_event_id,
            $proactive_prompt_event_token,
            $page_context,
            implode(',', array_map('strtolower', $attachment_hashes)),
        ]);
    }

    private function build_multipart_body(string $boundary, array $fields, array $audio): string
    {
        $eol = "\r\n";
        $body = '';

        foreach ($fields as $name => $value) {
            $body .= '--'.$boundary.$eol;
            $body .= 'Content-Disposition: form-data; name="'.str_replace('"', '', (string) $name).'"'.$eol.$eol;
            $body .= (string) $value.$eol;
        }

        if ($audio === []) {
            return $body.'--'.$boundary.'--'.$eol;
        }

        $filename = sanitize_file_name((string) ($audio['name'] ?? 'dictation.webm')) ?: 'dictation.webm';
        $mime = sanitize_text_field((string) ($audio['type'] ?? 'audio/webm')) ?: 'audio/webm';

        $body .= '--'.$boundary.$eol;
        $body .= 'Content-Disposition: form-data; name="audio"; filename="'.$filename.'"'.$eol;
        $body .= 'Content-Type: '.$mime.$eol.$eol;
        $body .= file_get_contents((string) $audio['tmp_name']).$eol;
        $body .= '--'.$boundary.'--'.$eol;

        return $body;
    }

    private function build_multipart_message_body(string $boundary, array $fields, array $attachments): string
    {
        $eol = "\r\n";
        $body = '';

        foreach ($fields as $name => $value) {
            $body .= '--'.$boundary.$eol;
            $body .= 'Content-Disposition: form-data; name="'.str_replace('"', '', (string) $name).'"'.$eol.$eol;
            $body .= (string) $value.$eol;
        }

        foreach ($attachments as $attachment) {
            $filename = sanitize_file_name((string) ($attachment['name'] ?? 'attachment.png')) ?: 'attachment.png';
            $mime = sanitize_text_field((string) ($attachment['type'] ?? 'image/png')) ?: 'image/png';

            $body .= '--'.$boundary.$eol;
            $body .= 'Content-Disposition: form-data; name="attachments[]"; filename="'.$filename.'"'.$eol;
            $body .= 'Content-Type: '.$mime.$eol.$eol;
            $body .= file_get_contents((string) $attachment['tmp_name']).$eol;
        }

        $body .= '--'.$boundary.'--'.$eol;

        return $body;
    }

    private function normalize_uploaded_files($files): array
    {
        if (! is_array($files) || $files === []) {
            return [];
        }

        if (isset($files['tmp_name'])) {
            if (is_array($files['tmp_name'])) {
                $normalized = [];
                foreach ($files['tmp_name'] as $index => $tmp_name) {
                    $normalized[] = [
                        'name' => $files['name'][$index] ?? '',
                        'type' => $files['type'][$index] ?? '',
                        'tmp_name' => $tmp_name,
                        'error' => $files['error'][$index] ?? 0,
                        'size' => $files['size'][$index] ?? 0,
                    ];
                }

                return $normalized;
            }

            return [$files];
        }

        $normalized = [];

        foreach ($files as $file) {
            if (! is_array($file)) {
                continue;
            }
            $normalized = array_merge($normalized, $this->normalize_uploaded_files($file));
        }

        return $normalized;
    }

    private function validated_message_attachments(array $attachments)
    {
        if ($attachments === []) {
            return [];
        }

        $maxCount = 4;
        $maxBytes = 6 * 1024 * 1024;
        $allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];

        if (count($attachments) > $maxCount) {
            return new WP_Error('bombyx_too_many_attachments', __('You can upload up to 4 images per message.', 'bombyx-website-assistant'), ['status' => 422]);
        }

        $validated = [];
        foreach ($attachments as $attachment) {
            if (! is_array($attachment)) {
                return new WP_Error('bombyx_invalid_attachment', __('One image upload was invalid.', 'bombyx-website-assistant'), ['status' => 422]);
            }

            $tmpName = (string) ($attachment['tmp_name'] ?? '');
            $error = (int) ($attachment['error'] ?? UPLOAD_ERR_NO_FILE);
            $size = max(0, (int) ($attachment['size'] ?? 0));
            if ($error !== UPLOAD_ERR_OK || $tmpName === '' || ! is_uploaded_file($tmpName)) {
                return new WP_Error('bombyx_upload_failed', __('One image failed to upload. Please try again.', 'bombyx-website-assistant'), ['status' => 422]);
            }

            if ($size <= 0 || $size > $maxBytes) {
                return new WP_Error('bombyx_image_too_large', __('Each image must be 6 MB or smaller.', 'bombyx-website-assistant'), ['status' => 422]);
            }

            $mime = sanitize_text_field((string) ($attachment['type'] ?? ''));
            if ($mime === '' && function_exists('mime_content_type')) {
                $mime = sanitize_text_field((string) mime_content_type($tmpName));
            }

            if (! in_array(strtolower($mime), $allowedMimeTypes, true)) {
                return new WP_Error('bombyx_unsupported_image_type', __('Only JPG, PNG, and WEBP images are supported.', 'bombyx-website-assistant'), ['status' => 422]);
            }

            $validated[] = $attachment;
        }

        return $validated;
    }

    private function proxy_signature_query(string $method, string $path, string $body, string $key, string $site_url, string $secret): array
    {
        $timestamp = (string) time();
        $nonce = wp_generate_uuid4();
        $signature = hash_hmac('sha256', implode("\n", [
            $timestamp,
            $nonce,
            strtoupper($method),
            $path,
            $body,
            $key,
            $site_url,
        ]), $secret);

        return [
            '_bombyx_timestamp' => $timestamp,
            '_bombyx_nonce' => $nonce,
            '_bombyx_signature' => $signature,
        ];
    }

    private function proxy_signature_headers(array $query): array
    {
        return [
            'X-Bombyx-Timestamp' => (string) ($query['_bombyx_timestamp'] ?? ''),
            'X-Bombyx-Nonce' => (string) ($query['_bombyx_nonce'] ?? ''),
            'X-Bombyx-Signature' => (string) ($query['_bombyx_signature'] ?? ''),
        ];
    }

    private function proxy_signing_secret(string $key, bool $force_refresh = false): string
    {
        $settings = $this->settings();
        $secret = (string) ($settings['site_scan_secret'] ?? '');
        if ($secret !== '' && ! $force_refresh) {
            return $secret;
        }

        $saved_key = $this->extract_widget_key((string) ($settings['widget_key'] ?? ''));
        if ($saved_key === '' || $saved_key !== $key || ! $this->has_verified_key($settings)) {
            return '';
        }

        $retry_key = 'bombyx_proxy_secret_retry_'.md5($key);
        if (get_transient($retry_key)) {
            return '';
        }

        $status = $this->fetch_widget_status($key, true);
        if ($status === null) {
            set_transient($retry_key, '1', 5 * MINUTE_IN_SECONDS);

            return '';
        }

        if (empty($status['site_scan_secret'])) {
            set_transient($retry_key, '1', 5 * MINUTE_IN_SECONDS);

            return '';
        }

        delete_transient($retry_key);
        $settings['site_scan_secret'] = sanitize_text_field((string) $status['site_scan_secret']);
        $settings['activation_status'] = ! empty($status['valid']) ? 'active' : 'inactive';
        $settings['key_verified'] = ! empty($status['key_verified']) ? '1' : '0';
        $settings['needs_turn_on'] = ! empty($status['needs_turn_on']) ? '1' : '0';
        $settings['activation_checked_at'] = gmdate('c');
        $settings['entitlement_checked_at'] = gmdate('c');
        $settings['entitlement_message'] = sanitize_text_field((string) ($status['message'] ?? $settings['entitlement_message']));
        update_option(self::OPTION, $settings);

        return (string) $settings['site_scan_secret'];
    }

    private function forget_proxy_signing_secret(string $key): void
    {
        $settings = $this->settings();
        $saved_key = $this->extract_widget_key((string) ($settings['widget_key'] ?? ''));
        if ($saved_key === '' || $saved_key !== $key) {
            return;
        }

        $settings['site_scan_secret'] = '';
        update_option(self::OPTION, $settings);
        delete_transient('bombyx_proxy_secret_retry_'.md5($key));
    }

    private function proxy_status(string $key, array $query)
    {
        $site_url = (string) ($query['site_url'] ?? home_url('/'));
        $body = null;
        $status = 0;

        for ($attempt = 0; $attempt < 2; $attempt++) {
            $signed_query = $query;
            $headers = [
                'Accept' => 'application/json',
                'User-Agent' => 'Bombyx Website Assistant WordPress Plugin/'.self::VERSION.'; '.home_url('/'),
            ];
            $secret = $this->proxy_signing_secret($key, $attempt > 0);
            if ($secret !== '') {
                $signature_query = $this->proxy_signature_query('GET', '/api/widget/'.$key.'/status', '', $key, $site_url, $secret);
                $signed_query = array_merge($signed_query, $signature_query);
                $headers = array_merge($headers, $this->proxy_signature_headers($signature_query));
            }

            $response = wp_remote_get(
                add_query_arg(
                    array_filter($signed_query),
                    self::API_BASE.rawurlencode($key).'/status'
                ),
                [
                    'timeout' => 8,
                    'headers' => $headers,
                ]
            );

            if (is_wp_error($response)) {
                return new WP_Error('bombyx_api_unavailable', __('The Bombyx assistant status is unavailable right now.', 'bombyx-website-assistant'), ['status' => 502]);
            }

            $status = (int) wp_remote_retrieve_response_code($response);
            $body = json_decode((string) wp_remote_retrieve_body($response), true);

            if (! is_array($body)) {
                return new WP_Error('bombyx_api_bad_response', __('The Bombyx assistant returned an unexpected status response.', 'bombyx-website-assistant'), ['status' => 502]);
            }

            if ($attempt === 0 && $this->proxy_trust_failed($status, $body)) {
                $this->forget_proxy_signing_secret($key);

                continue;
            }

            break;
        }

        if (($status ?: 200) < 400 && is_array($body) && array_key_exists('property_public', $body)) {
            $settings = $this->settings();
            if ($this->extract_widget_key((string) ($settings['widget_key'] ?? '')) === $key) {
                $settings['property_public'] = ! empty($body['property_public']) ? '1' : '0';
                update_option(self::OPTION, $settings);
            }
        }

        return new WP_REST_Response($body, $status ?: 200);
    }

    private function proxy_trust_failed(int $status, array $body): bool
    {
        if ($status !== 403) {
            return false;
        }

        $message = strtolower((string) ($body['message'] ?? $body['answer'] ?? ''));

        return strpos($message, 'trusted widget status is required') !== false
            || strpos($message, 'website assistant is not enabled for this website') !== false;
    }

    private function create_rendered_widget_tokens(string $key, string $page_url): array
    {
        $tokens = [];
        foreach ($this->rendered_widget_token_limits() as $action => $max_uses) {
            $token = wp_generate_password(48, false, false);
            set_transient('bombyx_widget_token_'.hash('sha256', $token), [
                'widget_key' => $key,
                'site_url' => home_url('/'),
                'action' => $action,
                'page_hash' => hash('sha256', strtolower($this->sanitize_context_url($page_url))),
                'uses' => 0,
                'max_uses' => $max_uses,
                'issued_at' => time(),
            ], 2 * HOUR_IN_SECONDS);
            $tokens[$action] = $token;
        }

        return $tokens;
    }

    private function rendered_widget_token_limits(): array
    {
        return [
            'tokens' => 120,
            'status' => 60,
            'message' => 250,
            'proactive-opening' => 30,
            'proactive-opening/shown' => 60,
            'proactive-opening/dismissed' => 60,
            'assistant-presence/bootstrap' => 80,
            'assistant-presence/events' => 240,
            'lead' => 40,
            'dictation' => 80,
            'feedback' => 80,
            'events' => 250,
        ];
    }

    private function verify_rendered_widget_token(WP_REST_Request $request, string $action, bool $required = true, bool $consume = true)
    {
        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        $token = sanitize_text_field((string) $request->get_param('widget_token'));
        if ($token === '' && ! $required) {
            return true;
        }
        if ($key === '' || $token === '') {
            return $this->rendered_widget_token_error(
                'bombyx_widget_token_required',
                __('This assistant request needs a current page token.', 'bombyx-website-assistant'),
                $action.':'.($key ?: 'missing').':missing_token',
                'missing_token'
            );
        }

        $transient_key = 'bombyx_widget_token_'.hash('sha256', $token);
        $stored = get_transient($transient_key);
        if (! is_array($stored)) {
            return $this->rendered_widget_token_error(
                'bombyx_widget_token_invalid',
                __('This assistant page token is invalid or expired.', 'bombyx-website-assistant'),
                $action.':'.$key.':missing_transient',
                'missing_transient'
            );
        }

        $diagnostic = null;
        if (! hash_equals((string) ($stored['widget_key'] ?? ''), $key)) {
            $diagnostic = 'widget_key_mismatch';
        } elseif (! hash_equals((string) ($stored['site_url'] ?? ''), home_url('/'))) {
            $diagnostic = 'site_url_mismatch';
        } elseif (! hash_equals((string) ($stored['action'] ?? ''), $action)) {
            $diagnostic = 'action_mismatch';
        } elseif (! hash_equals((string) ($stored['page_hash'] ?? ''), $this->request_page_hash($request))) {
            $diagnostic = 'page_hash_mismatch';
        }

        if ($diagnostic !== null) {
            return $this->rendered_widget_token_error(
                'bombyx_widget_token_invalid',
                __('This assistant page token is invalid or expired.', 'bombyx-website-assistant'),
                $action.':'.$key.':'.$diagnostic,
                $diagnostic
            );
        }

        $uses = absint($stored['uses'] ?? 0);
        $max_uses = absint($stored['max_uses'] ?? 0);
        if ($max_uses < 1 || $uses >= $max_uses) {
            delete_transient($transient_key);

            return new WP_Error('bombyx_widget_token_used', __('This assistant page token has expired.', 'bombyx-website-assistant'), ['status' => 403, 'token_diagnostic' => 'use_limit_exceeded']);
        }

        if ($consume) {
            // WordPress transients do not provide a portable compare-and-swap primitive here.
            // These per-action counters are a best-effort page-token budget; the signed Laravel
            // proxy limits and WordPress action rate limits remain the strict abuse controls.
            $stored['uses'] = $uses + 1;
            $stored['last_action'] = sanitize_key($action);
            set_transient($transient_key, $stored, 30 * MINUTE_IN_SECONDS);
        }

        return true;
    }

    private function rendered_widget_token_error(string $code, string $message, string $invalidScope, string $diagnostic): WP_Error
    {
        if ($this->rate_limited('invalid-token:'.$invalidScope, 30, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_invalid_token_rate_limited', __('Too many invalid assistant page token attempts. Please wait a moment and try again.', 'bombyx-website-assistant'), ['status' => 429, 'token_diagnostic' => $diagnostic]);
        }

        return new WP_Error($code, $message, ['status' => 403, 'token_diagnostic' => $diagnostic]);
    }

    private function truthy_request_value($value): bool
    {
        if (is_bool($value)) {
            return $value;
        }

        $value = strtolower(trim((string) $value));

        return in_array($value, ['1', 'true', 'yes', 'on'], true);
    }

    private function verify_token_bootstrap_request(WP_REST_Request $request, string $key, string $page_url)
    {
        $settings = $this->settings();

        if (! $this->has_verified_key($settings) || ! hash_equals((string) $settings['widget_key'], $key)) {
            return new WP_Error('bombyx_widget_token_bootstrap_key', __('A verified Bombyx widget key is required.', 'bombyx-website-assistant'), ['status' => 403, 'token_diagnostic' => 'widget_key_mismatch']);
        }

        if ($page_url === '' || ! $this->is_same_site_context_url($page_url)) {
            return new WP_Error('bombyx_widget_token_bootstrap_page', __('A same-site assistant page URL is required.', 'bombyx-website-assistant'), ['status' => 403, 'token_diagnostic' => 'page_hash_mismatch']);
        }

        $scope = 'tokens-bootstrap:'.$key.':'.md5(strtolower($page_url)).':'.(string) $request->get_header('user-agent');
        if ($this->rate_limited($scope, 30, MINUTE_IN_SECONDS)) {
            return new WP_Error('bombyx_widget_token_bootstrap_rate_limited', __('Please wait a moment before refreshing assistant tokens again.', 'bombyx-website-assistant'), ['status' => 429, 'token_diagnostic' => 'bootstrap_rate_limited']);
        }

        return true;
    }

    private function is_same_site_context_url(string $page_url): bool
    {
        $page_host = strtolower((string) wp_parse_url($page_url, PHP_URL_HOST));
        $home_host = strtolower((string) wp_parse_url(home_url('/'), PHP_URL_HOST));

        return $page_host !== '' && $home_host !== '' && hash_equals($home_host, $page_host);
    }

    private function token_response(array $payload, int $status): WP_REST_Response
    {
        $response = new WP_REST_Response($payload, $status);
        $response->header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
        $response->header('Pragma', 'no-cache');

        return $response;
    }

    private function request_page_hash(WP_REST_Request $request): string
    {
        $page_url = $this->sanitize_context_url((string) $request->get_param('page_url'));
        if ($page_url === '') {
            $context = $request->get_param('page_context');
            if (is_array($context)) {
                $page_url = $this->sanitize_context_url((string) ($context['page_url'] ?? ''));
            }
        }

        return hash('sha256', strtolower($page_url));
    }

    private function verify_site_scan_request(WP_REST_Request $request)
    {
        $settings = $this->settings();

        if ((string) $settings['site_scan_enabled'] !== '1' || (string) $settings['site_scan_secret'] === '') {
            return new WP_Error('bombyx_site_scan_disabled', __('WordPress page scanning is not enabled.', 'bombyx-website-assistant'), ['status' => 403]);
        }

        $key = $this->extract_widget_key((string) $request->get_param('widget_key'));
        if ($key === '' || ! hash_equals((string) $settings['widget_key'], $key)) {
            return new WP_Error('bombyx_site_scan_key', __('A valid Bombyx widget key is required.', 'bombyx-website-assistant'), ['status' => 403]);
        }

        $timestamp = sanitize_text_field((string) $request->get_header('x-bombyx-timestamp'));
        $nonce = sanitize_text_field((string) $request->get_header('x-bombyx-nonce'));
        $signature = sanitize_text_field((string) $request->get_header('x-bombyx-signature'));

        if ($timestamp === '' || $nonce === '' || $signature === '' || abs(time() - (int) $timestamp) > 300) {
            return new WP_Error('bombyx_site_scan_signature', __('The site scan signature is invalid or expired.', 'bombyx-website-assistant'), ['status' => 403]);
        }

        $nonce_key = 'bombyx_site_scan_nonce_'.md5($nonce);
        if (get_transient($nonce_key)) {
            return new WP_Error('bombyx_site_scan_replay', __('The site scan request has already been used.', 'bombyx-website-assistant'), ['status' => 403]);
        }

        $expected = hash_hmac('sha256', $this->site_scan_signature_payload($request, $timestamp, $nonce), (string) $settings['site_scan_secret']);
        if (! hash_equals($expected, $signature)) {
            return new WP_Error('bombyx_site_scan_signature', __('The site scan signature is invalid.', 'bombyx-website-assistant'), ['status' => 403]);
        }

        set_transient($nonce_key, '1', 10 * MINUTE_IN_SECONDS);

        return true;
    }

    private function site_scan_signature_payload(WP_REST_Request $request, string $timestamp, string $nonce): string
    {
        $uri = $this->request_uri_for_signature();
        $parts = wp_parse_url($uri);
        $path = is_array($parts) && isset($parts['path']) ? (string) $parts['path'] : '/'.ltrim((string) $request->get_route(), '/');
        $query = [];

        if (is_array($parts) && isset($parts['query'])) {
            wp_parse_str((string) $parts['query'], $query);
        }

        ksort($query);

        return implode("\n", [
            strtoupper((string) $request->get_method()),
            $path,
            http_build_query($query, '', '&', PHP_QUERY_RFC3986),
            $timestamp,
            $nonce,
        ]);
    }

    private function request_uri_for_signature(): string
    {
        // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- HMAC canonicalization must preserve RFC3986 encoded path/query bytes; control characters are stripped below.
        $uri = isset($_SERVER['REQUEST_URI']) ? (string) wp_unslash($_SERVER['REQUEST_URI']) : '';

        return (string) preg_replace('/[\x00-\x1F\x7F]/', '', $uri);
    }

    private function site_scan_post_types(array $settings): array
    {
        $post_types = [];

        if ((string) $settings['site_scan_include_pages'] === '1') {
            $post_types[] = 'page';
        }

        if ((string) $settings['site_scan_include_posts'] === '1') {
            $post_types[] = 'post';
        }

        return $post_types;
    }

    private function site_scan_item_from_post(WP_Post $post, bool $include_content): ?array
    {
        if ($post->post_status !== 'publish' || post_password_required($post)) {
            return null;
        }

        $url = get_permalink($post);
        if (! is_string($url) || $url === '') {
            return null;
        }

        $rendered_content = $this->site_scan_rendered_content($post);
        $text = $this->site_scan_clean_text($post, $rendered_content);
        if (strlen($text) < 40) {
            return null;
        }

        $title = get_the_title($post);
        $modified = get_post_modified_time('c', true, $post);
        $scan_dom = $this->site_scan_dom($rendered_content);
        $item = [
            'external_id' => 'wp:'.$post->post_type.':'.$post->ID,
            'url' => esc_url_raw($url),
            'canonical_url' => esc_url_raw($url),
            'title' => sanitize_text_field((string) $title),
            'post_type' => sanitize_key((string) $post->post_type),
            'status' => sanitize_key((string) $post->post_status),
            'modified_gmt' => $modified ?: '',
            'excerpt' => trim(wp_strip_all_tags((string) get_the_excerpt($post), true)),
            'headings' => $this->site_scan_headings($scan_dom),
            'links' => $this->site_scan_links($scan_dom),
            'tables' => $this->site_scan_tables($scan_dom),
            // Left out: the modified time. Scheduled imports re-save unchanged posts.
            'content_hash' => hash('sha256', implode("\n", [$url, $post->post_type, (string) $post->post_content, $text, wp_strip_all_tags($rendered_content, true)])),
            'eligible' => true,
        ];

        if ($include_content) {
            $item['content_text'] = $text;
            $item['rendered_content'] = $rendered_content;
            $item['raw_content'] = (string) $post->post_content;
            $item['blocks'] = $this->site_scan_blocks($post);
        }

        return $item;
    }

    private function site_scan_rendered_content(WP_Post $post): string
    {
        $content = do_blocks((string) $post->post_content);
        $content = strip_shortcodes($content);

        return trim((string) $content);
    }

    private function site_scan_clean_text(WP_Post $post, string $rendered_content = ''): string
    {
        $parts = [];
        $title = trim(wp_strip_all_tags((string) get_the_title($post), true));
        $excerpt = trim(wp_strip_all_tags((string) get_the_excerpt($post), true));
        $content = wp_strip_all_tags($rendered_content !== '' ? $rendered_content : $this->site_scan_rendered_content($post), true);

        foreach ([$title, $excerpt, $content] as $part) {
            $part = html_entity_decode((string) $part, ENT_QUOTES | ENT_HTML5, get_bloginfo('charset') ?: 'UTF-8');
            $part = preg_replace('/\s+/u', ' ', $part);
            $part = trim((string) $part);

            if ($part !== '' && ! in_array($part, $parts, true)) {
                $parts[] = $part;
            }
        }

        return trim(implode("\n\n", $parts));
    }

    private function site_scan_blocks(WP_Post $post): array
    {
        $blocks = parse_blocks((string) $post->post_content);

        return array_values(array_filter(array_map(function ($block): array {
            return [
                'block_name' => isset($block['blockName']) ? sanitize_text_field((string) $block['blockName']) : '',
                'inner_html' => isset($block['innerHTML']) ? wp_kses_post((string) $block['innerHTML']) : '',
                'inner_text' => trim(wp_strip_all_tags((string) ($block['innerHTML'] ?? ''), true)),
            ];
        }, is_array($blocks) ? $blocks : []), function (array $block): bool {
            return $block['inner_text'] !== '' || $block['inner_html'] !== '';
        }));
    }

    private function site_scan_dom(string $html)
    {
        if ($html === '' || ! class_exists('DOMDocument')) {
            return null;
        }

        $dom = new DOMDocument;
        libxml_use_internal_errors(true);
        $dom->loadHTML('<?xml encoding="UTF-8">'.$html);
        libxml_clear_errors();

        return $dom;
    }

    private function site_scan_headings($dom): array
    {
        if (! $dom instanceof DOMDocument) {
            return [];
        }

        $headings = [];

        foreach (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as $tag) {
            foreach ($dom->getElementsByTagName($tag) as $node) {
                $text = trim(wp_strip_all_tags($node->textContent, true));
                if ($text !== '') {
                    $headings[] = ['level' => (int) substr($tag, 1), 'text' => $text];
                }
            }
        }

        return $headings;
    }

    private function site_scan_links($dom): array
    {
        if (! $dom instanceof DOMDocument) {
            return [];
        }

        $links = [];

        foreach ($dom->getElementsByTagName('a') as $node) {
            $href = trim((string) $node->getAttribute('href'));
            $text = trim(wp_strip_all_tags($node->textContent, true));
            if ($href !== '' && $text !== '') {
                $links[] = ['text' => $text, 'href' => esc_url_raw($href)];
            }
        }

        return $links;
    }

    private function site_scan_tables($dom): array
    {
        if (! $dom instanceof DOMDocument) {
            return [];
        }

        $tables = [];

        foreach ($dom->getElementsByTagName('table') as $table) {
            $tables[] = trim(wp_strip_all_tags($table->textContent, true));
        }

        return array_values(array_filter($tables));
    }

    private function send_source_event_for_post(WP_Post $post, string $event_type): void
    {
        $settings = $this->settings();
        $key = $this->extract_widget_key((string) ($settings['widget_key'] ?? ''));

        if ($key === '' || ! $this->has_verified_key($settings) || (string) ($settings['site_scan_secret'] ?? '') === '') {
            return;
        }

        if (! in_array($event_type, ['created', 'updated', 'published', 'unpublished', 'trashed', 'deleted'], true)) {
            return;
        }

        if (! in_array($post->post_type, $this->site_scan_post_types($settings), true)) {
            return;
        }

        $available = $event_type === 'created' || $event_type === 'updated' || $event_type === 'published';
        $item = $available ? $this->site_scan_item_from_post($post, false) : null;
        $url = $item['canonical_url'] ?? get_permalink($post);
        $payload = [
            'site_url' => home_url('/'),
            'external_id' => 'wp:'.$post->post_type.':'.$post->ID,
            'url' => is_string($url) ? esc_url_raw($url) : '',
            'canonical_url' => is_string($url) ? esc_url_raw($url) : '',
            'post_type' => sanitize_key((string) $post->post_type),
            'status' => sanitize_key((string) $post->post_status),
            'modified_gmt' => get_post_modified_time('c', true, $post) ?: '',
            'event_type' => $event_type,
            'title' => sanitize_text_field((string) get_the_title($post)),
            'eligible' => $item !== null,
            'content_hash' => (string) ($item['content_hash'] ?? ''),
        ];

        // A published page that visitors can no longer read, such as one now behind a
        // password, must leave the assistant's answers.
        if ($available && $item === null) {
            $payload['event_type'] = 'unpublished';
        }

        $dedupe_key = 'bombyx_source_event_'.md5(wp_json_encode($payload));
        if (get_transient($dedupe_key)) {
            return;
        }
        set_transient($dedupe_key, '1', 90);

        $this->post_source_event($key, $settings, $payload);
    }

    private function post_source_event(string $key, array $settings, array $payload): void
    {
        $body = wp_json_encode($payload);
        if (! is_string($body)) {
            return;
        }

        $timestamp = (string) time();
        $nonce = wp_generate_uuid4();
        $signature = hash_hmac('sha256', implode("\n", [$timestamp, $nonce, $body]), (string) $settings['site_scan_secret']);

        $response = wp_remote_post(
            self::API_BASE.rawurlencode($key).'/source-events',
            [
                'timeout' => 8,
                'blocking' => false,
                'headers' => [
                    'Accept' => 'application/json',
                    'Content-Type' => 'application/json',
                    'X-Bombyx-Timestamp' => $timestamp,
                    'X-Bombyx-Nonce' => $nonce,
                    'X-Bombyx-Signature' => $signature,
                    'User-Agent' => 'Bombyx Website Assistant WordPress Plugin/'.self::VERSION.'; '.home_url('/'),
                ],
                'body' => $body,
            ]
        );

        $settings['last_site_scan_at'] = gmdate('c');
        $settings['last_site_scan_status'] = is_wp_error($response) ? 'event_failed' : 'refresh_event_sent';
        update_option(self::OPTION, $settings);
    }

    private function rate_limited(string $scope, int $limit, int $window): bool
    {
        $ip = isset($_SERVER['REMOTE_ADDR']) ? sanitize_text_field(wp_unslash((string) $_SERVER['REMOTE_ADDR'])) : 'unknown';
        $key = 'bombyx_rate_'.md5($scope.'|'.$ip);
        $count = (int) get_transient($key);

        if ($count >= $limit) {
            return true;
        }

        set_transient($key, $count + 1, $window);

        return false;
    }

    private function extract_widget_key(string $value): string
    {
        $value = trim(wp_unslash($value));

        if ($value === '') {
            return '';
        }

        if (preg_match('#https://bombyxlabs\.com/widget/([A-Za-z0-9_-]{20,80})\.js#', $value, $matches)) {
            $value = $matches[1];
        }

        return preg_match(self::KEY_PATTERN, $value) ? $value : '';
    }

    private function sanitize_block_overrides(array $attributes): array
    {
        $width_preset = sanitize_key((string) ($attributes['widthPreset'] ?? 'default'));
        $widths = [
            'default' => '840px',
            'narrow' => '620px',
            'wide' => '1040px',
            'full' => '100%',
        ];

        $inline_max_width = $widths[$width_preset] ?? $widths['default'];
        if ($width_preset === 'custom') {
            $inline_max_width = $this->sanitize_css_length((string) ($attributes['customWidth'] ?? ''), $widths['default']);
        }

        $align = sanitize_key((string) ($attributes['align'] ?? 'center'));
        if (! in_array($align, ['left', 'center', 'right'], true)) {
            $align = 'center';
        }

        return [
            'inline_max_width' => $inline_max_width,
            'inline_align' => $align,
            'inline_padding' => (int) $this->sanitize_int_setting($attributes['padding'] ?? 0, 0, 0, 48),
            'inline_min_height' => (int) $this->sanitize_int_setting($attributes['minHeight'] ?? 0, 0, 0, 720),
            'corner_style' => empty($attributes['cornerStyle']) ? '' : $this->sanitize_corner_style((string) $attributes['cornerStyle']),
            'accent_color' => $this->sanitize_optional_hex_color((string) ($attributes['accentColor'] ?? '')),
            'accent_text_color' => $this->sanitize_optional_hex_color((string) ($attributes['accentTextColor'] ?? '')),
            'background_color' => $this->sanitize_optional_hex_color((string) ($attributes['backgroundColor'] ?? '')),
            'text_color' => $this->sanitize_optional_hex_color((string) ($attributes['textColor'] ?? '')),
        ];
    }

    private function sanitize_css_length(string $value, string $fallback): string
    {
        $value = trim($value);

        return preg_match('/^(\d+|\d*\.\d+)(px|%|rem|em|vw|ch)$/i', $value) ? $value : $fallback;
    }

    private function sanitize_positive_shortcode_px($value): ?int
    {
        if ($value === null || $value === '') {
            return null;
        }

        $value = trim((string) $value);

        if (! preg_match('/^\d+$/', $value)) {
            return null;
        }

        $number = (int) $value;

        return $number > 0 ? $number : null;
    }

    private function sanitize_window_size(string $value): string
    {
        $value = sanitize_key($value);

        return in_array($value, ['compact', 'comfortable', 'expanded'], true)
            ? $value
            : 'comfortable';
    }

    private function sanitize_mobile_mode(string $value): string
    {
        $value = sanitize_key($value);

        return in_array($value, ['fullscreen', 'half', 'default'], true)
            ? $value
            : 'fullscreen';
    }

    private function settings_mobile_mode(array $settings): string
    {
        if (array_key_exists('mobile_mode', $settings)) {
            return $this->sanitize_mobile_mode((string) $settings['mobile_mode']);
        }

        return ! empty($settings['mobile_fullscreen']) ? 'fullscreen' : 'default';
    }

    private function sanitize_mobile_mode_from_input(array $input, array $settings): string
    {
        if (array_key_exists('mobile_mode', $input)) {
            return $this->sanitize_mobile_mode((string) $input['mobile_mode']);
        }

        if (array_key_exists('mobile_mode', $settings)) {
            return $this->settings_mobile_mode($settings);
        }

        if (array_key_exists('mobile_fullscreen', $input)) {
            return ! empty($input['mobile_fullscreen']) ? 'fullscreen' : 'default';
        }

        return $this->settings_mobile_mode($settings);
    }

    private function sanitize_display(string $display): string
    {
        return sanitize_key($display) === 'inline' ? 'inline' : 'bubble';
    }

    private function sanitize_corner_style(string $corner_style): string
    {
        $corner_style = sanitize_key($corner_style);

        return in_array($corner_style, ['rounded', 'soft', 'square'], true) ? $corner_style : 'rounded';
    }

    private function sanitize_hex_input(string $value, string $fallback): string
    {
        $value = trim(wp_unslash($value));

        if ($value !== '' && $value[0] !== '#') {
            $value = '#'.$value;
        }

        return sanitize_hex_color($value) ?: $fallback;
    }

    private function sanitize_optional_hex_color(string $value): string
    {
        $value = trim(wp_unslash($value));

        if ($value === '') {
            return '';
        }

        if ($value[0] !== '#') {
            $value = '#'.$value;
        }

        return sanitize_hex_color($value) ?: '';
    }

    private function sanitize_short_text(string $value, string $fallback, int $limit): string
    {
        $value = trim(sanitize_text_field(wp_unslash($value)));

        if ($value === '') {
            return $fallback;
        }

        return substr($value, 0, $limit);
    }

    private function sanitize_long_text(string $value, string $fallback, int $limit): string
    {
        $value = trim(sanitize_textarea_field(wp_unslash($value)));

        if ($value === '') {
            return $fallback;
        }

        return substr($value, 0, $limit);
    }

    private function sanitize_int_setting($value, int $fallback, int $min, int $max): string
    {
        $number = is_numeric($value) ? (int) $value : $fallback;
        $number = max($min, min($max, $number));

        return (string) $number;
    }

    private function sanitize_prompt_style(string $value): string
    {
        $value = sanitize_key($value);

        return in_array($value, ['consultative', 'concise', 'warm'], true) ? $value : 'consultative';
    }

    private function sanitize_proactive_paths(string $value): string
    {
        $paths = $this->proactive_paths_array($value);

        return implode("\n", $paths ?: $this->default_proactive_excluded_paths());
    }

    private function proactive_paths_array(string $value): array
    {
        $paths = preg_split('/\R+/', substr($value, 0, 2000)) ?: [];
        $clean = [];

        foreach ($paths as $path) {
            $path = trim(sanitize_text_field(wp_unslash($path)));
            if ($path === '') {
                continue;
            }
            $parsed = (string) (wp_parse_url($path, PHP_URL_PATH) ?: $path);
            $parsed = '/'.ltrim($parsed, '/');
            $parsed = rtrim($parsed, '/') ?: '/';
            if (! in_array($parsed, $clean, true)) {
                $clean[] = $parsed;
            }
            if (count($clean) >= 50) {
                break;
            }
        }

        return $clean;
    }

    private function default_proactive_excluded_paths(): array
    {
        return ['/cart', '/checkout', '/account', '/login', '/wp-admin', '/admin', '/password', '/register', '/signup', '/billing', '/payment'];
    }

    private function sanitize_page_context($context): array
    {
        if (! is_array($context)) {
            return [];
        }

        return [
            'page_url' => $this->sanitize_context_url((string) ($context['page_url'] ?? '')),
            'page_title' => $this->redact_title((string) ($context['page_title'] ?? '')),
            'referrer' => $this->sanitize_referrer_url((string) ($context['referrer'] ?? '')),
            'active_ms' => min(86400000, absint($context['active_ms'] ?? 0)),
            'max_scroll_depth' => min(100, absint($context['max_scroll_depth'] ?? 0)),
            'page_trail' => $this->sanitize_page_trail($context['page_trail'] ?? []),
        ];
    }

    private function sanitize_page_trail($trail): array
    {
        if (! is_array($trail)) {
            return [];
        }

        $items = array_filter(array_map(function ($item): ?array {
            $item = is_array($item) ? $item : [];
            $url = $this->sanitize_context_url((string) ($item['url'] ?? ''));
            if ($url === '') {
                return null;
            }

            return [
                'url' => $url,
                'title' => $this->redact_title((string) ($item['title'] ?? '')),
                'active_ms' => min(86400000, absint($item['active_ms'] ?? 0)),
            ];
        }, array_slice($trail, 0, 10)));

        return array_values($items);
    }

    private function sanitize_analytics_metadata($metadata): array
    {
        if (! is_array($metadata)) {
            return [];
        }

        $allowed = [
            'open_reason',
            'close_reason',
            'window_mode',
            'mobile_mode',
            'active_ms',
            'max_scroll_depth',
            'trigger_kind',
            'trigger_score',
            'trigger_reason',
            'dismiss_reason',
            'response_source',
            'source_count',
            'feedback_kind',
            'feedback_issue',
            'lead_mode',
            'link_url',
            'link_label',
            'duration_ms',
            'attachment_count',
            'attachment_bytes',
            'attachment_kind',
        ];
        $clean = [];
        foreach ($allowed as $key) {
            if (! array_key_exists($key, $metadata)) {
                continue;
            }
            $value = $metadata[$key];
            if (is_bool($value)) {
                $clean[$key] = $value;
            } elseif (is_numeric($value)) {
                $clean[$key] = 0 + $value;
            } elseif (is_string($value)) {
                $clean[$key] = sanitize_text_field(substr($value, 0, 180));
            }
        }
        if (isset($clean['link_url'])) {
            $clean['link_url'] = $this->sanitize_context_url((string) $clean['link_url']);
        }

        return array_filter($clean, fn ($value) => $value !== '' && $value !== null);
    }

    private function add_positive_event_id(array &$event, string $field, $value): void
    {
        $id = absint($value);
        if ($id > 0) {
            $event[$field] = $id;
        }
    }

    private function sanitize_context_url(string $url): string
    {
        $url = trim($url);
        if ($url === '') {
            return '';
        }

        $parts = wp_parse_url($url);
        if (! is_array($parts)) {
            return '';
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        $host = strtolower((string) ($parts['host'] ?? ''));
        $port = isset($parts['port']) ? absint($parts['port']) : null;
        if (! in_array($scheme, ['http', 'https'], true) || $host === '') {
            return '';
        }
        if ($port !== null && ! (($scheme === 'http' && $port === 80) || ($scheme === 'https' && $port === 443))) {
            return '';
        }

        $path = (string) ($parts['path'] ?? '/');
        if ($this->is_sensitive_context_path($path)) {
            return '';
        }

        return esc_url_raw($scheme.'://'.$host.(rtrim($path, '/') ?: '/'));
    }

    private function sanitize_referrer_url(string $url): string
    {
        $sanitized = $this->sanitize_context_url($url);
        if ($sanitized === '') {
            return '';
        }

        $host = wp_parse_url($sanitized, PHP_URL_HOST);
        $home_host = wp_parse_url(home_url('/'), PHP_URL_HOST);
        if ($host && $home_host && strtolower((string) $host) !== strtolower((string) $home_host)) {
            $scheme = strtolower((string) wp_parse_url($sanitized, PHP_URL_SCHEME)) ?: 'https';

            return esc_url_raw($scheme.'://'.strtolower((string) $host));
        }

        return $sanitized;
    }

    private function redact_title(string $title): string
    {
        $title = sanitize_text_field($title);
        $title = preg_replace('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i', '[redacted]', $title) ?: '';
        $title = preg_replace('/\+?\d[\d .()-]{8,}\d/', '[redacted]', $title) ?: '';
        $title = preg_replace('/\b[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b/i', '[redacted]', $title) ?: '';
        $title = preg_replace('/\b[A-Za-z0-9_-]{24,}\b/', '[redacted]', $title) ?: '';
        $title = preg_replace('/\b(password|reset token|access token|session|secret|credit card|ssn)\b/i', '[redacted]', $title) ?: '';

        return substr(trim($title), 0, 255);
    }

    private function redirect_after_verify(string $result): void
    {
        wp_safe_redirect(
            add_query_arg(
                [
                    'page' => 'bombyx-website-assistant-activation',
                    'bombyx_verify' => sanitize_key($result),
                ],
                admin_url('admin.php')
            )
        );
        exit;
    }

    private function redirect_after_scan(string $result): void
    {
        wp_safe_redirect(
            add_query_arg(
                [
                    'page' => 'bombyx-website-assistant-scan',
                    'bombyx_scan' => sanitize_key($result),
                ],
                admin_url('admin.php')
            )
        );
        exit;
    }

    private function has_verified_key(array $settings): bool
    {
        return (string) $settings['widget_key'] !== ''
            && (
                (string) $settings['activation_status'] === 'active'
                || ((string) $settings['activation_status'] === '' && (string) $settings['entitlement_checked_at'] !== '')
            );
    }

    private function fetch_widget_status(string $key, bool $bootstrap = false): ?array
    {
        $bootstrap_token = '';
        if ($bootstrap) {
            $bootstrap_token = wp_generate_password(48, false, false);
            set_transient('bombyx_bootstrap_'.$key, $bootstrap_token, 5 * MINUTE_IN_SECONDS);
        }

        $url = self::API_BASE.rawurlencode($key).($bootstrap ? '/wordpress-bootstrap' : '/status');
        $args = [
            'timeout' => 8,
            'headers' => [
                'Accept' => 'application/json',
                'User-Agent' => 'Bombyx Website Assistant WordPress Plugin/'.self::VERSION.'; '.home_url('/'),
            ],
        ];

        if ($bootstrap) {
            $args['headers']['Content-Type'] = 'application/json';
            $args['body'] = wp_json_encode([
                'site_url' => home_url('/'),
                'bootstrap_token' => $bootstrap_token,
            ]);
            $response = wp_remote_post($url, $args);
        } else {
            $response = wp_remote_get(add_query_arg(['site_url' => home_url('/')], $url), $args);
        }

        if (is_wp_error($response)) {
            return null;
        }

        $status = (int) wp_remote_retrieve_response_code($response);
        $body = json_decode((string) wp_remote_retrieve_body($response), true);

        if (! is_array($body)) {
            return null;
        }

        $valid = $status >= 200
            && $status < 300
            && ! empty($body['ok'])
            && ! empty($body['active'])
            && ! empty($body['published'])
            && empty($body['disabled']);
        $key_verified = $status >= 200
            && $status < 300
            && ! empty($body['ok'])
            && ! empty($body['active']);
        $needs_turn_on = $key_verified && empty($body['published']);
        $message = sanitize_text_field((string) ($body['message'] ?? ''));
        if ($needs_turn_on) {
            $message = __('This key is valid. Next step: turn on the Website Assistant in Bombyx Labs so it can appear for visitors.', 'bombyx-website-assistant');
        }
        if ($message === '') {
            $message = $valid
                ? __('Website assistant is ready.', 'bombyx-website-assistant')
                : __('This Bombyx widget key could not be verified.', 'bombyx-website-assistant');
        }

        return [
            'valid' => $valid,
            'key_verified' => $key_verified,
            'needs_turn_on' => $needs_turn_on,
            'message' => $message,
            'organization_id' => sanitize_text_field((string) ($body['organization']['id'] ?? '')),
            'organization_name' => sanitize_text_field((string) ($body['organization']['name'] ?? '')),
            'organization_url' => esc_url_raw((string) ($body['organization']['url'] ?? '')),
            'assistant_url' => esc_url_raw((string) ($body['assistant_url'] ?? '')),
            'property_public' => ! empty($body['property_public']),
            'site_scan_secret' => sanitize_text_field((string) ($body['wordpress_proxy']['site_scan_secret'] ?? '')),
            'wordpress_bootstrap_code' => sanitize_key((string) ($body['wordpress_bootstrap']['code'] ?? '')),
            'wordpress_bootstrap_message' => sanitize_text_field((string) ($body['wordpress_bootstrap']['message'] ?? '')),
        ];
    }

    private function apply_widget_status_to_settings(array $settings, array $status, string $key): array
    {
        $settings['widget_key'] = $key;
        $settings['activation_status'] = $status['valid'] ? 'active' : 'inactive';
        $settings['key_verified'] = $status['key_verified'] ? '1' : '0';
        $settings['needs_turn_on'] = $status['needs_turn_on'] ? '1' : '0';
        $settings['activation_checked_at'] = gmdate('c');
        $settings['entitlement_checked_at'] = gmdate('c');
        $settings['entitlement_message'] = sanitize_text_field((string) ($status['message'] ?? __('Unable to verify this key right now.', 'bombyx-website-assistant')));
        $settings['organization_id'] = sanitize_text_field((string) ($status['organization_id'] ?? ''));
        $settings['organization_name'] = sanitize_text_field((string) ($status['organization_name'] ?? ''));
        $settings['organization_url'] = esc_url_raw((string) ($status['organization_url'] ?? ''));
        $settings['assistant_url'] = esc_url_raw((string) ($status['assistant_url'] ?? ''));
        $settings['property_public'] = ! empty($status['property_public']) ? '1' : '0';

        if (! empty($status['site_scan_secret'])) {
            $settings['site_scan_secret'] = sanitize_text_field((string) $status['site_scan_secret']);
            $settings['site_scan_connection_status'] = 'ready';
            $settings['site_scan_connection_message'] = __('WordPress page scan connection is ready.', 'bombyx-website-assistant');
            $settings['site_scan_connection_checked_at'] = gmdate('c');
            $this->clear_site_scan_sources_cache($key);
        } elseif ($status['valid']) {
            $settings['site_scan_connection_status'] = 'warning';
            $settings['site_scan_connection_message'] = __('Assistant is active. WordPress page scan connection could not be verified automatically. Page Scan will retry automatically.', 'bombyx-website-assistant');
            $settings['site_scan_connection_checked_at'] = gmdate('c');
        } elseif (! $status['key_verified']) {
            $settings['site_scan_secret'] = '';
            $settings['site_scan_connection_status'] = '';
            $settings['site_scan_connection_message'] = '';
            $settings['site_scan_connection_checked_at'] = '';
            $this->clear_site_scan_sources_cache($key);
        }

        return $settings;
    }

    private function apply_widget_status_unavailable(array $settings, string $key, bool $key_changed): array
    {
        $currently_active = $this->has_verified_key($settings);

        if ($key_changed) {
            $settings['entitlement_message'] = __('Could not verify the new key right now. Existing assistant settings were not changed.', 'bombyx-website-assistant');
            $settings['activation_checked_at'] = gmdate('c');
            $settings['entitlement_checked_at'] = gmdate('c');

            return $settings;
        }

        if ($currently_active) {
            $settings['widget_key'] = $key;
            $settings['site_scan_connection_status'] = 'warning';
            $settings['site_scan_connection_message'] = __('Assistant is still active. WordPress page scan connection could not be checked automatically and will retry.', 'bombyx-website-assistant');
            $settings['site_scan_connection_checked_at'] = gmdate('c');
            $settings['activation_checked_at'] = gmdate('c');
            $settings['entitlement_checked_at'] = gmdate('c');

            return $settings;
        }

        $settings['widget_key'] = $key;
        $settings['activation_status'] = 'inactive';
        $settings['key_verified'] = '0';
        $settings['needs_turn_on'] = '0';
        $settings['activation_checked_at'] = gmdate('c');
        $settings['entitlement_checked_at'] = gmdate('c');
        $settings['entitlement_message'] = __('Unable to verify this key right now. Please try again.', 'bombyx-website-assistant');
        $settings['site_scan_secret'] = '';
        $settings['site_scan_connection_status'] = '';
        $settings['site_scan_connection_message'] = '';
        $settings['site_scan_connection_checked_at'] = '';

        return $settings;
    }

    private function maybe_refresh_site_scan_connection(array $settings, bool $force = false): array
    {
        $key = $this->extract_widget_key((string) ($settings['widget_key'] ?? ''));
        if ($key === '' || ! $this->has_verified_key($settings)) {
            return $settings;
        }

        $status = (string) ($settings['site_scan_connection_status'] ?? '');
        if (! $force && (string) ($settings['site_scan_secret'] ?? '') !== '' && $status !== 'warning' && $status !== 'failed') {
            return $settings;
        }

        $lock_key = 'bombyx_scan_connection_retry_'.md5($key.'|'.home_url('/'));
        if (! $force && get_transient($lock_key)) {
            return $settings;
        }

        if (! $force) {
            set_transient($lock_key, '1', 5 * MINUTE_IN_SECONDS);
        }

        $refreshed = $this->fetch_widget_status($key, true);
        if ($refreshed === null) {
            $settings = $this->apply_widget_status_unavailable($settings, $key, false);
            update_option(self::OPTION, $settings);

            return $settings;
        }

        $settings = $this->apply_widget_status_to_settings($settings, $refreshed, $key);
        update_option(self::OPTION, $settings);

        return $settings;
    }

    private function fetch_site_scan_sources(array $settings): array
    {
        $key = $this->extract_widget_key((string) ($settings['widget_key'] ?? ''));

        if ($key === '' || ! $this->has_verified_key($settings)) {
            return ['items' => [], 'error' => ''];
        }

        if ((string) ($settings['site_scan_secret'] ?? '') === '') {
            return [
                'items' => [],
                'error' => __('Could not load scanned Training materials right now.', 'bombyx-website-assistant'),
                'detail' => sanitize_text_field((string) ($settings['site_scan_connection_message'] ?? __('Page Scan will retry the WordPress connection automatically.', 'bombyx-website-assistant'))),
            ];
        }

        $site_url = home_url('/');
        $path = '/api/widget/'.$key.'/site-scan-sources';
        $body = wp_json_encode([
            'site_url' => $site_url,
        ]);

        if (! is_string($body)) {
            return ['items' => [], 'error' => ''];
        }

        $timestamp = (string) time();
        $nonce = wp_generate_uuid4();
        $signature = hash_hmac('sha256', implode("\n", [
            $timestamp,
            $nonce,
            'POST',
            $path,
            $body,
            $key,
            $site_url,
        ]), (string) $settings['site_scan_secret']);
        $cache_key = $this->site_scan_sources_cache_key($key);

        $response = wp_remote_post(
            self::API_BASE.rawurlencode($key).'/site-scan-sources',
            [
                'timeout' => 10,
                'headers' => [
                    'Accept' => 'application/json',
                    'Content-Type' => 'application/json',
                    'X-Bombyx-Timestamp' => $timestamp,
                    'X-Bombyx-Nonce' => $nonce,
                    'X-Bombyx-Signature' => $signature,
                    'User-Agent' => 'Bombyx Website Assistant WordPress Plugin/'.self::VERSION.'; '.home_url('/'),
                ],
                'body' => $body,
            ]
        );

        if (is_wp_error($response)) {
            return $this->site_scan_sources_failure($cache_key, $this->safe_site_scan_transport_detail($response));
        }

        $status = (int) wp_remote_retrieve_response_code($response);
        $response_body = (string) wp_remote_retrieve_body($response);
        $decoded = json_decode($response_body, true);

        if ($status < 200 || $status >= 300) {
            return $this->site_scan_sources_failure($cache_key, $this->safe_site_scan_response_detail($status, is_array($decoded) ? $decoded : []));
        }

        if (! is_array($decoded) || empty($decoded['ok']) || ! isset($decoded['sources']) || ! is_array($decoded['sources'])) {
            return $this->site_scan_sources_failure($cache_key, $this->safe_site_scan_response_detail($status, is_array($decoded) ? $decoded : []));
        }

        $sources = array_values(array_filter($decoded['sources'], 'is_array'));
        set_transient($cache_key, $sources, 5 * MINUTE_IN_SECONDS);

        return [
            'items' => $sources,
            'error' => '',
        ];
    }

    private function site_scan_sources_failure(string $cache_key, string $detail): array
    {
        $items = get_transient($cache_key);

        return [
            'items' => is_array($items) ? array_values(array_filter($items, 'is_array')) : [],
            'error' => __('Could not load scanned Training materials right now.', 'bombyx-website-assistant'),
            'detail' => $detail,
            'cached' => is_array($items) && ! empty($items),
        ];
    }

    private function site_scan_sources_cache_key(string $key): string
    {
        $host = (string) wp_parse_url(home_url('/'), PHP_URL_HOST);
        $normalized_host = strtolower($host !== '' ? $host : home_url('/'));

        return 'bombyx_site_scan_sources_'.md5($key.'|'.$normalized_host);
    }

    private function clear_site_scan_sources_cache(string $key): void
    {
        if ($key === '') {
            return;
        }

        delete_transient($this->site_scan_sources_cache_key($key));
    }

    private function safe_site_scan_transport_detail(WP_Error $error): string
    {
        return $this->limit_site_scan_detail(sprintf(
            /* translators: %s: safe WordPress transport error message. */
            __('Transport: %s', 'bombyx-website-assistant'),
            sanitize_text_field($error->get_error_message())
        ));
    }

    private function safe_site_scan_response_detail(int $status, array $body): string
    {
        $parts = [
            sprintf(
                /* translators: %d: HTTP status code. */
                __('Status: %d.', 'bombyx-website-assistant'),
                $status
            ),
        ];
        $code = isset($body['code']) && is_scalar($body['code']) ? sanitize_key((string) $body['code']) : '';
        $message = isset($body['message']) && is_scalar($body['message']) ? sanitize_text_field((string) $body['message']) : '';

        if ($code !== '') {
            $parts[] = sprintf(
                /* translators: %s: safe backend error code. */
                __('Code: %s.', 'bombyx-website-assistant'),
                $code
            );
        }

        if ($message !== '') {
            $parts[] = $message;
        }

        return $this->limit_site_scan_detail(implode(' ', $parts));
    }

    private function limit_site_scan_detail(string $detail): string
    {
        $detail = wp_strip_all_tags($detail, true);
        $detail = preg_replace('/\s+/', ' ', $detail);
        $detail = is_string($detail) ? trim($detail) : '';

        if (function_exists('mb_substr')) {
            return mb_substr($detail, 0, 240);
        }

        return substr($detail, 0, 240);
    }

    private function current_singular_has_assistant(): bool
    {
        if (! is_singular()) {
            return false;
        }

        $post = get_post();

        return $post instanceof WP_Post
            && (has_block('bombyx/website-assistant', $post) || has_shortcode($post->post_content, 'bombyx_assistant'));
    }

    private function settings(): array
    {
        $raw = (array) get_option(self::OPTION, []);
        $migrated = $this->migrate_settings($raw);

        return wp_parse_args($migrated, $this->default_settings());
    }

    private function migrate_settings(array $settings): array
    {
        $current_version = (int) ($settings['settings_schema_version'] ?? 0);

        if ($current_version < 2) {
            $settings['site_scan_include_posts'] = '1';
            $settings['settings_schema_version'] = (string) self::SETTINGS_SCHEMA_VERSION;
        }

        if ($current_version < 3) {
            $settings['proactive_enabled'] = $settings['proactive_enabled'] ?? '0';
            $settings['proactive_delay_seconds'] = $settings['proactive_delay_seconds'] ?? '12';
            $settings['proactive_cooldown_hours'] = $settings['proactive_cooldown_hours'] ?? '24';
            $settings['proactive_max_prompts_per_session'] = $settings['proactive_max_prompts_per_session'] ?? '1';
            $settings['proactive_use_page_history'] = $settings['proactive_use_page_history'] ?? '1';
            $settings['proactive_excluded_paths'] = $settings['proactive_excluded_paths'] ?? implode("\n", $this->default_proactive_excluded_paths());
            $settings['proactive_prompt_style'] = $settings['proactive_prompt_style'] ?? 'consultative';
            $settings['settings_schema_version'] = (string) self::SETTINGS_SCHEMA_VERSION;

            if ($settings !== (array) get_option(self::OPTION, [])) {
                update_option(self::OPTION, $settings);
            }
        }

        if ($current_version < 4) {
            $settings['settings_schema_version'] = (string) self::SETTINGS_SCHEMA_VERSION;

            if ($settings !== (array) get_option(self::OPTION, [])) {
                update_option(self::OPTION, $settings);
            }
        }

        if ($current_version < 5) {
            $settings['chat_window_size'] = $this->sanitize_window_size((string) ($settings['chat_window_size'] ?? 'comfortable'));
            $settings['allow_expand'] = array_key_exists('allow_expand', $settings)
                ? (! empty($settings['allow_expand']) ? '1' : '0')
                : '1';
            $settings['mobile_fullscreen'] = array_key_exists('mobile_fullscreen', $settings)
                ? (! empty($settings['mobile_fullscreen']) ? '1' : '0')
                : '1';
            $settings['settings_schema_version'] = (string) self::SETTINGS_SCHEMA_VERSION;

            if ($settings !== (array) get_option(self::OPTION, [])) {
                update_option(self::OPTION, $settings);
            }
        }

        if ($current_version < 6) {
            $settings['chat_window_size'] = $this->sanitize_window_size((string) ($settings['chat_window_size'] ?? 'comfortable'));

            // 1.0.91 could save the new window controls as disabled during migration.
            $settings['allow_expand'] = '1';
            $settings['mobile_fullscreen'] = '1';
            $settings['settings_schema_version'] = (string) self::SETTINGS_SCHEMA_VERSION;

            if ($settings !== (array) get_option(self::OPTION, [])) {
                update_option(self::OPTION, $settings);
            }
        }

        if ($current_version < 7) {
            $settings['shared_device_mode'] = array_key_exists('shared_device_mode', $settings)
                ? (! empty($settings['shared_device_mode']) ? '1' : '0')
                : '0';
            $settings['settings_schema_version'] = (string) self::SETTINGS_SCHEMA_VERSION;

            if ($settings !== (array) get_option(self::OPTION, [])) {
                update_option(self::OPTION, $settings);
            }
        }

        if ($current_version < 8) {
            $settings['assistant_avatar'] = $this->sanitize_assistant_avatar((string) ($settings['assistant_avatar'] ?? ''), $settings);
            $settings['settings_schema_version'] = (string) self::SETTINGS_SCHEMA_VERSION;

            if ($settings !== (array) get_option(self::OPTION, [])) {
                update_option(self::OPTION, $settings);
            }
        }

        if ($current_version < 9) {
            $settings['assistant_avatar_attachment_id'] = (string) max(0, absint($settings['assistant_avatar_attachment_id'] ?? 0));
            $settings['assistant_avatar'] = $this->sanitize_assistant_avatar((string) ($settings['assistant_avatar'] ?? ''), $settings);
            $settings['settings_schema_version'] = (string) self::SETTINGS_SCHEMA_VERSION;

            if ($settings !== (array) get_option(self::OPTION, [])) {
                update_option(self::OPTION, $settings);
            }
        }

        if ($current_version < 10) {
            $settings['open_by_default'] = ! empty($settings['open_by_default']) ? '1' : '0';
            $settings['mobile_mode'] = array_key_exists('mobile_mode', $settings)
                ? $this->sanitize_mobile_mode((string) $settings['mobile_mode'])
                : (! empty($settings['mobile_fullscreen']) ? 'fullscreen' : 'default');
            $settings['mobile_fullscreen'] = $settings['mobile_mode'] === 'fullscreen' ? '1' : '0';
            $settings['settings_schema_version'] = (string) self::SETTINGS_SCHEMA_VERSION;

            if ($settings !== (array) get_option(self::OPTION, [])) {
                update_option(self::OPTION, $settings);
            }
        }

        if ($current_version < 11) {
            $settings['property_public'] = ! empty($settings['property_public']) ? '1' : '0';
            $settings['settings_schema_version'] = (string) self::SETTINGS_SCHEMA_VERSION;

            if ($settings !== (array) get_option(self::OPTION, [])) {
                update_option(self::OPTION, $settings);
            }
        }

        return $settings;
    }

    private function default_settings(): array
    {
        return [
            'enabled' => '1',
            'global_bubble' => '0',
            'open_by_default' => '0',
            'chat_window_size' => 'comfortable',
            'allow_expand' => '1',
            'mobile_fullscreen' => '1',
            'mobile_mode' => 'fullscreen',
            'shared_device_mode' => '0',
            'show_feedback' => '1',
            'proactive_enabled' => '0',
            'proactive_delay_seconds' => '12',
            'proactive_cooldown_hours' => '24',
            'proactive_max_prompts_per_session' => '1',
            'proactive_use_page_history' => '1',
            'proactive_excluded_paths' => implode("\n", $this->default_proactive_excluded_paths()),
            'proactive_prompt_style' => 'consultative',
            'widget_key' => '',
            'accent_color' => '#0e756b',
            'accent_text_color' => '#ffffff',
            'background_color' => '#ffffff',
            'text_color' => '#111827',
            'corner_style' => 'rounded',
            'launcher_label' => 'Ask',
            'assistant_avatar' => $this->default_assistant_avatar(),
            'assistant_avatar_attachment_id' => '0',
            'launcher_font_size' => '14',
            'launcher_padding_y' => '13',
            'launcher_padding_x' => '18',
            'assistant_title' => 'Website assistant',
            'welcome_message' => 'Hi, I can help answer questions about this website.',
            'question_placeholder' => 'Ask a question',
            'activation_status' => '',
            'key_verified' => '0',
            'needs_turn_on' => '0',
            'activation_checked_at' => '',
            'entitlement_checked_at' => '',
            'entitlement_message' => '',
            'organization_id' => '',
            'organization_name' => '',
            'organization_url' => '',
            'assistant_url' => 'https://bombyxlabs.com/app/integrations#turn-on-assistant',
            'property_public' => '0',
            'site_scan_enabled' => '1',
            'site_scan_secret' => '',
            'site_scan_connection_status' => '',
            'site_scan_connection_message' => '',
            'site_scan_connection_checked_at' => '',
            'site_scan_include_pages' => '1',
            'site_scan_include_posts' => '1',
            'site_scan_max_items' => '10',
            'last_site_scan_status' => '',
            'last_site_scan_at' => '',
            'last_site_scan_run_id' => '',
            'settings_schema_version' => (string) self::SETTINGS_SCHEMA_VERSION,
        ];
    }

    private function current_page_url(): string
    {
        $uri = isset($_SERVER['REQUEST_URI']) ? sanitize_text_field(wp_unslash((string) $_SERVER['REQUEST_URI'])) : '';
        $path = (string) wp_parse_url($uri, PHP_URL_PATH);

        if ($path === '') {
            $path = '/';
        }

        if ($this->is_sensitive_context_path($path)) {
            return home_url('/');
        }

        return home_url($path);
    }

    private function is_sensitive_context_path(string $path): bool
    {
        $segments = array_values(array_filter(explode('/', $path), static fn ($segment) => $segment !== ''));
        $private_words = array_fill_keys(['reset-password', 'password', 'checkout', 'account', 'order', 'orders', 'session', 'users', 'user', 'billing', 'payment', 'login', 'register', 'signup', 'admin', 'wp-admin'], true);

        foreach ($segments as $index => $segment) {
            $decoded = strtolower(rawurldecode((string) $segment));
            $previous = strtolower(rawurldecode((string) ($segments[$index - 1] ?? '')));

            if (isset($private_words[$decoded]) || isset($private_words[$previous])) {
                return true;
            }

            if (is_email($decoded)
                || preg_match('/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i', $decoded)
                || preg_match('/[a-z0-9_-]{24,}/i', $decoded)
                || preg_match('/\b\d{6,}\b/', $decoded)
                || preg_match('/\+?\d[\d .()-]{8,}\d/', $decoded)) {
                return true;
            }
        }

        return false;
    }
}

new Bombyx_Website_Assistant;
