<?php
declare(strict_types=1);

namespace App\Controller\Admin;

use App\Controller\Base\View\Manage;
use App\Interceptor\ManageSession;
use App\Util\CallbackIpWhitelist;
use App\Util\Client;
use App\Util\Theme;
use Kernel\Annotation\Interceptor;
use Kernel\Exception\JSONException;
use Kernel\Exception\RuntimeException;
use Kernel\Exception\ViewException;

#[Interceptor(ManageSession::class)]
class Config extends Manage
{
    private array $TOOLBAR = [
        ["icon" => "🤡", "name" => "基本设置", "url" => "/admin/config/index"],
        ["icon" => "👹", "name" => "短信设置", "url" => "/admin/config/sms"],
        ["icon" => "👺", "name" => "邮箱设置", "url" => "/admin/config/email"],
        ["icon" => "🛡️", "name" => "其他设置", "url" => "/admin/config/other"],
        ["icon" => "🔐", "name" => "安全设置", "url" => "/admin/config/security"],
    ];

    public function __construct()
    {
        $this->TOOLBAR = array_merge($this->TOOLBAR, (array)hook(\App\Consts\Hook::ADMIN_VIEW_CONFIG_TOOLBAR));
    }

    public function index(): string
    {
        $modes = Client::HEADERS;

        foreach (array_keys($modes) as $i) {
            $ip = Client::getIp($i);
            $modes[$i] = $modes[$i] . " - " . ($ip ?: "此模式不适用");
        }

        //页面只放下拉框和更新提示要用的几项；每个模板的设置表单与已保存的设置在打开它的设置时再取（/admin/api/plugin/getThemeConfig）
        $themes = Theme::getSummaries();
        $cacheFile = BASE_PATH . "/runtime/plugin/store.cache";

        if (file_exists($cacheFile)) {
            $appStore = (array)json_decode((string)file_get_contents($cacheFile), true) ?: [];
            foreach ($themes as &$theme) {
                $key = $theme['info']['KEY'];

                if (isset($appStore[$key])) {
                    $plugin = $appStore[$key];

                    if (!empty($plugin['icon'])) {
                        $theme['icon'] = \App\Service\App::APP_URL . '/' . ltrim((string)$plugin['icon'], '/');
                    }
                    if ($theme['info']['VERSION'] !== $plugin['version']) {
                        $theme['have_update'] = true;
                        $theme['update_content'] = $plugin['update_content'];
                        $theme['update_version'] = $plugin['version'];

                        $theme['plugin_id'] = $plugin['id'] ?? 0;
                        $theme['plugin_type'] = $plugin['type'] ?? 2;
                    }
                }
            }
        }

        $themesJson = json_encode(
            $themes,
            JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE
        );

        return $this->render("网站设置", "Config/Setting.html", [
            "toolbar" => $this->TOOLBAR,
            "themes" => $themes,
            "themes_json" => is_string($themesJson) ? $themesJson : '[]',
            "user_center_mobile_theme" => \App\Model\Config::get("user_center_mobile_theme") ?: "0",
            "overview" => $this->overview(),
        ]);
    }

    /**
     * What the phone's list of settings shows beside the sections of the other pages: names and states only, never a secret.
     */
    private function overview(): array
    {
        $read = static function (string $key): array {
            $stored = json_decode((string)\App\Model\Config::get($key), true);
            return is_array($stored) ? $stored : [];
        };
        $sms = $read("sms_config");
        $email = $read("email_config");
        $platform = (int)($sms['platform'] ?? 0);
        $credentials = [['accessKeyId', 'accessKeySecret'], ['tencentSecretId', 'tencentSecretKey'], ['dxbao_username', 'dxbao_password']][$platform] ?? [];
        $ready = $credentials !== [] && array_filter($credentials, static fn(string $key): bool => empty($sms[$key])) === [];

        return [
            "sms" => $ready ? (string)$platform : "",
            "email" => empty($email['password']) ? "" : (string)($email['username'] ?? ''),
            "entrance" => \App\Model\Config::get("admin_entrance") ? "1" : "0",
            "ip" => Client::HEADERS[Client::getClientMode()] ?? "",
        ];
    }

    public function sms(): string
    {
        $smsConfig = json_decode(\App\Model\Config::get("sms_config"), true);
        $smsConfig = is_array($smsConfig) ? $smsConfig : [];
        foreach (['accessKeyId', 'accessKeySecret', 'tencentSecretId', 'tencentSecretKey', 'dxbao_password'] as $key) {
            unset($smsConfig[$key]);
        }
        return $this->render("短信设置", "Config/Sms.html", ["toolbar" => $this->TOOLBAR, "sms" => $smsConfig]);
    }

    public function email(): string
    {
        $emailConfig = json_decode(\App\Model\Config::get("email_config"), true);
        $emailConfig = is_array($emailConfig) ? $emailConfig : [];
        unset($emailConfig['password']);
        return $this->render("邮箱设置", "Config/Email.html", ["toolbar" => $this->TOOLBAR, "email" => $emailConfig]);
    }

    public function security(): string
    {
        $modes = Client::HEADERS;
        foreach (array_keys($modes) as $i) {
            $ip = Client::getIp($i);
            $modes[$i] = $modes[$i] . " - " . ($ip ?: "此模式不适用");
        }

        $cspAllow = [];
        foreach (\App\Util\Csp::KINDS as $kind => $spec) {
            foreach (\App\Util\Csp::allowList($kind) as $src) {
                $cspAllow[] = [
                    'source' => $src,
                    'kind' => $kind,
                    'label' => $spec['label'],
                    //只填到域名的条目范围最大，界面上要标出来
                    'broad' => $kind === 'script' && !str_contains(preg_replace('#^https?://#', '', $src) ?? $src, '/'),
                ];
            }
        }

        return $this->render("安全设置", "Config/Security.html", [
            "toolbar" => $this->TOOLBAR,
            "ip_get_mode" => $modes,
            "ip_mode" => Client::getClientMode(),
            "trusted_proxy_ips" => Client::getTrustedProxyConfig(),
            "link_domain_auto" => implode('、', \App\Util\LinkDomainGuard::allowList()),
            "admin_entrance" => (string)\App\Model\Config::get('admin_entrance'),
            "request_log_key" => \App\Util\RequestLogCrypto::keyB64(),
            "request_log_summary" => \Kernel\Util\RequestLogger::summary(),
            "csp_summary" => \App\Util\Csp::summary(),
            "csp_violations" => \App\Util\Csp::violations(30),
            "csp_allow" => $cspAllow,
        ]);
    }

    public function other(): string
    {
        $category = \App\Model\Category::query()->where("status", 1)->where("owner", 0)->get();
        return $this->render("其他设置", "Config/Other.html", [
            "toolbar" => $this->TOOLBAR,
            "category" => $category->toArray(),
            "config" => [
                CallbackIpWhitelist::ENABLED_CONFIG => \App\Model\Config::get(CallbackIpWhitelist::ENABLED_CONFIG),
                CallbackIpWhitelist::RULES_CONFIG => \App\Model\Config::get(CallbackIpWhitelist::RULES_CONFIG),
            ],
        ]);
    }
}
