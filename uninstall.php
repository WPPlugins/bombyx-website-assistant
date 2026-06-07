<?php
/**
 * Remove Bombyx Website Assistant options on uninstall.
 *
 * @package BombyxWebsiteAssistant
 */

if (! defined('WP_UNINSTALL_PLUGIN')) {
    exit;
}

delete_option('bombyx_website_assistant_settings');
