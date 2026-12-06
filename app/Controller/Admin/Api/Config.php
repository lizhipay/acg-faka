<?php
declare(strict_types=1);

namespace App\Controller\Admin\Api;

use App\Consts\Manage as ManageConst;
use App\Controller\Base\API\Manage;
use App\Entity\Query\Get;
use App\Interceptor\ManageSession;
use App\Interceptor\Owner;
use App\Model\Business;
use App\Model\Category;
use App\Model\Config as CFG;
use App\Model\ManageLog;
use App\Service\Email;
use App\Service\Query;
use App\Service\Sms;
use App\Util\CallbackIpWhitelist;
use App\Util\CardFile\Policy as CardFilePolicy;
use App\Util\Client;
use App\Util\LinkDomainGuard;
use App\Util\Promotion;
use App\Util\Date;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\Relation;
use Kernel\Annotation\Inject;
use Kernel\Annotation\Interceptor;
use Kernel\Context\Interface\Request;
use Kernel\Exception\JSONException;
use Kernel\Waf\Filter;
use PHPMailer\PHPMailer\PHPMailer;

#[Interceptor(ManageSession::class, Interceptor::TYPE_API)]
class Config extends Manage
{
    private const SETTING_REQUEST_FIELDS = [
        'logo',
        'closed_message',
        'background_mobile_url',
        'closed',
        'username_len',
        'user_theme',
        'user_mobile_theme',
        'user_center_theme',
        'user_center_mobile_theme',
        'background_url',
        'shop_name',
        'title',
        'description',
        'keywords',
        'registered_state',
        'registered_type',
        'registered_verification',
        'registered_phone_verification',
        'registered_email_verification',
        'login_verification',
        'admin_login_verification',
        'forget_type',
        'notice',
        'trade_verification',
        'session_expire',
        'card_file_max_size',
    ];

    private const SETTING_BOOLEAN_FIELDS = [
        'closed',
        'registered_state',
        'registered_verification',
        'registered_phone_verification',
        'registered_email_verification',
        'login_verification',
        'admin_login_verification',
        'trade_verification',
    ];

    private const SECURITY_REQUEST_FIELDS = [
        'request_log_enabled',
        'request_log_key',
        'admin_entrance_secret',
        'ip_get_mode',
        'trusted_proxy_ips',
        'link_domain_filter',
        'link_domain_whitelist',
        'csp_mode',
        'admin_lock_timeout',
    ];

    private const SMS_REQUEST_FIELDS = [
        'platform',
        'accessKeyId_secret',
        'accessKeySecret',
        'signName',
        'templateCode',
        'tencentSecretId',
        'tencentSecretKey',
        'tencentSdkAppId',
        'tencentSignName',
        'tencentTemplateId',
        'dxbao_username',
        'dxbao_password',
        'dxbao_template',
    ];

    private const EMAIL_REQUEST_FIELDS = [
        'smtp',
        'secure',
        'port',
        'username',
        'from',
        'password',
        'delivery_footer',
    ];

    private const OTHER_REQUEST_FIELDS = [
        'callback_domain',
        'callback_ip_whitelist',
        'callback_ip_whitelist_rules',
        'domain',
        'cname',
        'substation_display',
        'force_login',
        'business_state',
        'promote_state',
        'promote_mode',
        'promote_ratio',
        'promote_trigger',
        'recharge_min',
        'recharge_max',
        'recharge_welfare',
        'recharge_welfare_config',
        'service_qq',
        'service_url',
        'cash_type_alipay',
        'cash_type_wechat',
        'cash_type_usdt',
        'cash_type_balance',
        'cash_cost',
        'cash_min',
        'default_category',
        'commodity_recommend',
        'commodity_name',
        'currency_code',
        'currency_symbol',
        'currency_rate',
        'currency_decimals',
    ];

    private const OTHER_BOOLEAN_FIELDS = [
        'callback_ip_whitelist',
        'substation_display',
        'force_login',
        'promote_state',
        'recharge_welfare',
        'cash_type_alipay',
        'cash_type_wechat',
        'cash_type_usdt',
        'cash_type_balance',
        'commodity_recommend',
    ];

    #[Inject]
    private Query $query;

    #[Inject]
    private Sms $sms;

    #[Inject]
    private Email $email;

    #[Inject]
    private \App\Service\Currency $currency;

    private function settingString(array $post, string $key, int $maxLength, bool $required = false): string
    {
        if (!array_key_exists($key, $post) || (!is_scalar($post[$key]) && $post[$key] !== null)) {
            throw new JSONException('网站设置参数不完整，请刷新页面后重试');
        }
        $value = (string)($post[$key] ?? '');
        if (str_contains($value, "\0")) {
            throw new JSONException('网站设置内容包含不允许的字符');
        }
        if ($required && trim($value) === '') {
            throw new JSONException('网站设置必填项不能为空');
        }

        if (mb_strlen($value) > $maxLength || strlen($value) > 60000) {
            throw new JSONException('网站设置内容超出允许长度');
        }
        return $value;
    }

    private function settingInteger(
        array $post,
        string $key,
        int $min,
        int $max,
        string $label,
        ?int $blankDefault = null
    ): int
    {
        if (!array_key_exists($key, $post) || (!is_scalar($post[$key]) && $post[$key] !== null)) {
            throw new JSONException($label . '参数不完整，请刷新页面后重试');
        }

        $raw = trim((string)($post[$key] ?? ''));
        if ($raw === '' && $blankDefault !== null) {
            return $blankDefault;
        }
        if (!preg_match('/^[+-]?\d+$/D', $raw)) {
            throw new JSONException("{$label}必须是 {$min} 到 {$max} 之间的整数");
        }

        $negative = str_starts_with($raw, '-');
        $digits = ltrim(ltrim($raw, '+-'), '0');
        $normalized = $digits === '' ? '0' : ($negative ? '-' : '') . $digits;
        $value = filter_var($normalized, FILTER_VALIDATE_INT, [
            'options' => ['min_range' => $min, 'max_range' => $max],
        ]);
        if ($value === false || $value < $min || $value > $max) {
            throw new JSONException("{$label}必须是 {$min} 到 {$max} 之间的整数");
        }
        return (int)$value;
    }

    private function settingBoolean(array $post, string $key): int
    {
        if (!array_key_exists($key, $post)) {
            return 0;
        }
        if (!is_scalar($post[$key])) {
            throw new JSONException('网站设置开关参数不正确');
        }
        $value = filter_var($post[$key], FILTER_VALIDATE_INT);
        if ($value === false || !in_array($value, [0, 1], true)) {
            throw new JSONException('网站设置开关参数不正确');
        }
        return (int)$value;
    }

    private function settingUrl(array $post, string $key): string
    {
        $value = trim($this->settingString($post, $key, 2048));
        if ($value === '') {
            return '';
        }
        if (preg_match('/[\x00-\x20\x7f\\\\]/', $value)) {
            throw new JSONException('背景图片地址包含不允许的字符');
        }
        if (str_starts_with($value, '/') && !str_starts_with($value, '//')) {
            return $value;
        }
        $scheme = strtolower((string)parse_url($value, PHP_URL_SCHEME));
        if (!in_array($scheme, ['http', 'https'], true) || filter_var($value, FILTER_VALIDATE_URL) === false) {
            throw new JSONException('背景图片地址仅支持站内路径或 HTTP/HTTPS 地址');
        }
        return $value;
    }

    private function settingTheme(array $post, string $key, bool $allowFollow = false): string
    {
        $theme = trim($this->settingString($post, $key, 64, true));
        if ($allowFollow && $theme === '0') {
            return '0';
        }
        if (!preg_match('/^[A-Za-z][A-Za-z0-9_]{0,63}$/', $theme)
            || !is_dir(BASE_PATH . '/app/View/User/Theme/' . $theme)
            || !is_file(BASE_PATH . '/app/View/User/Theme/' . $theme . '/Config.php')) {
            throw new JSONException('所选网站模板未安装或已损坏');
        }
        return $theme;
    }

    private function installFavicon(string $logo): void
    {
        if ($logo === '/favicon.ico') {
            return;
        }
        if (!preg_match('#^/assets/cache/general/image/[A-Za-z0-9._-]+\.(?:png|jpe?g|ico|webp|gif|bmp)$#i', $logo)) {
            throw new JSONException('LOGO 文件路径不正确，请重新上传');
        }
        $allowedDirectory = realpath(BASE_PATH . '/assets/cache/general/image');
        $source = realpath(BASE_PATH . '/' . ltrim($logo, '/'));
        if ($allowedDirectory === false || $source === false || !is_file($source)
            || !str_starts_with($source, $allowedDirectory . DIRECTORY_SEPARATOR)) {
            throw new JSONException('LOGO 文件不存在或不在允许目录');
        }
        $size = filesize($source);
        if ($size === false || $size > 10 * 1024 * 1024) {
            throw new JSONException('LOGO 文件大小不能超过 10MB');
        }

        $publicFavicon = BASE_PATH . '/favicon.ico';
        // Docker 部署的公开文件是符号链接，实际内容必须写进持久化卷；传统部署仍然
        // 直接覆盖网站根目录的 favicon.ico，保持原有行为。
        $target = is_link($publicFavicon)
            ? BASE_PATH . '/assets/cache/favicon.ico'
            : $publicFavicon;
        try {
            $temporary = $target . '.setting-' . bin2hex(random_bytes(6));
        } catch (\Throwable $e) {
            throw new JSONException('无法创建安全的 LOGO 临时文件');
        }
        if (!copy($source, $temporary)) {
            throw new JSONException('LOGO 保存失败，请检查目录权限');
        }

        // /favicon.ico 在 Docker 中是指向 assets/cache/favicon.ico 的符号链接。
        // 不能 rename 到链接路径：rename 会替换链接本身，图片只留在容器可写层，
        // 重启时链接被恢复后就会重新显示持久化卷里的旧图。
        if (!@rename($temporary, $target)) {
            // Windows 不一定允许 rename 覆盖已有文件，保留非 Docker 部署的兼容路径。
            if (!@copy($temporary, $target)) {
                @unlink($temporary);
                throw new JSONException('LOGO 保存失败，请检查目录权限');
            }
            @unlink($temporary);
        }
        @chmod($target, 0664);
        clearstatcache(true, $target);

    }

    private function configPost(array $allowedFields, string $label): array
    {
        if (strtoupper($this->request->method()) !== 'POST') {
            throw new JSONException($label . '仅接受 POST 请求');
        }
        $post = $this->request->post(flags: Filter::NORMAL);
        if (!is_array($post)) {
            throw new JSONException($label . '参数不正确');
        }
        $unknownFields = array_diff(array_map('strval', array_keys($post)), $allowedFields);
        if ($unknownFields !== []) {
            throw new JSONException($label . '包含未允许的字段，请刷新页面后重试');
        }
        return $post;
    }

    private function configString(
        array $post,
        string $key,
        int $maxLength,
        string $label,
        bool $required = false
    ): string {
        if (!array_key_exists($key, $post) || (!is_scalar($post[$key]) && $post[$key] !== null)) {
            throw new JSONException($label . '参数不完整，请刷新页面后重试');
        }
        $value = trim((string)($post[$key] ?? ''));
        if (str_contains($value, "\0")) {
            throw new JSONException($label . '包含不允许的字符');
        }
        if ($required && $value === '') {
            throw new JSONException($label . '不能为空');
        }
        if (mb_strlen($value) > $maxLength || strlen($value) > 60000) {
            throw new JSONException($label . '超出允许长度');
        }
        return $value;
    }

    private function configSecret(array $post, string $key, int $maxLength, string $label): string
    {
        if (!array_key_exists($key, $post) || !is_scalar($post[$key])) {
            throw new JSONException($label . '参数不完整，请刷新页面后重试');
        }
        $value = (string)$post[$key];
        if (trim($value) === '') {
            return '';
        }
        if (preg_match('/[\x00-\x1f\x7f]/', $value)
            || mb_strlen($value) > $maxLength
            || strlen($value) > 4096) {
            throw new JSONException($label . '格式或长度不正确');
        }
        return $value;
    }

    private function configInteger(array $post, string $key, int $min, int $max, string $label): int
    {
        if (!array_key_exists($key, $post) || !is_scalar($post[$key])) {
            throw new JSONException($label . '参数不完整，请刷新页面后重试');
        }
        $value = filter_var($post[$key], FILTER_VALIDATE_INT);
        if ($value === false || $value < $min || $value > $max) {
            throw new JSONException($label . '超出允许范围');
        }
        return (int)$value;
    }

    private function configBoolean(array $post, string $key, string $label): int
    {
        if (!array_key_exists($key, $post)) {
            return 0;
        }
        if (!is_scalar($post[$key])) {
            throw new JSONException($label . '参数不正确');
        }
        $value = filter_var($post[$key], FILTER_VALIDATE_INT);
        if ($value === false || !in_array($value, [0, 1], true)) {
            throw new JSONException($label . '参数不正确');
        }
        return (int)$value;
    }

    private function configMoney(array $post, string $key, string $label): string
    {
        $value = $this->configString($post, $key, 16, $label, true);
        if (!preg_match('/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/', $value)) {
            throw new JSONException($label . '必须是 0 至 999999999.99 的金额，最多两位小数');
        }
        return $value;
    }

    private function configHttpUrl(
        array $post,
        string $key,
        string $label,
        bool $allowLocal = false,
        bool $originOnly = false
    ): string
    {
        $value = $this->configString($post, $key, 2048, $label);
        if ($value === '') {
            return '';
        }
        if ($allowLocal && str_starts_with($value, '/') && !str_starts_with($value, '//')
            && !preg_match('/[\x00-\x20\x7f\\\\]/', $value)) {
            return $value;
        }
        if (preg_match('/[\x00-\x20\x7f\\\\]/', $value)
            || filter_var($value, FILTER_VALIDATE_URL) === false
            || !in_array(strtolower((string)parse_url($value, PHP_URL_SCHEME)), ['http', 'https'], true)
            || parse_url($value, PHP_URL_HOST) === null
            || parse_url($value, PHP_URL_USER) !== null
            || parse_url($value, PHP_URL_PASS) !== null) {
            throw new JSONException($label . '仅支持不含账号密码的 HTTP/HTTPS 地址');
        }
        if ($originOnly && (
            !in_array((string)(parse_url($value, PHP_URL_PATH) ?? ''), ['', '/'], true)
            || parse_url($value, PHP_URL_QUERY) !== null
            || parse_url($value, PHP_URL_FRAGMENT) !== null
        )) {
            throw new JSONException($label . '只能填写协议、域名和可选端口，不能包含路径或参数');
        }
        return $originOnly ? rtrim($value, '/') : $value;
    }

    private function configDomainList(array $post, string $key, string $label, bool $multiple): string
    {
        $value = $this->configString($post, $key, 2048, $label);
        if ($value === '') {
            return '';
        }
        $domains = $multiple ? explode(',', $value) : [$value];
        if (count($domains) > 50) {
            throw new JSONException($label . '数量不能超过 50 个');
        }
        $normalized = [];
        foreach ($domains as $domain) {
            $domain = strtolower(trim($domain));
            if ($domain === '' || strlen($domain) > 253
                || !preg_match('/^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?::[1-9]\d{0,4})?$/', $domain)) {
                throw new JSONException($label . '格式不正确，请填写域名，不要包含协议或路径');
            }
            if (preg_match('/:(\d+)$/', $domain, $port) && (int)$port[1] > 65535) {
                throw new JSONException($label . '端口必须在 1 至 65535 之间');
            }
            $normalized[] = $domain;
        }
        return implode(',', array_values(array_unique($normalized)));
    }

    private function configCallbackIpRules(array $post, bool $enabled): string
    {
        $rules = $this->configString(
            $post,
            CallbackIpWhitelist::RULES_CONFIG,
            8192,
            '回调白名单 IP 规则'
        );
        try {
            $rules = CallbackIpWhitelist::normalizeRules($rules);
        } catch (\InvalidArgumentException $e) {
            if (!$enabled) {
                return '';
            }
            throw new JSONException($e->getMessage());
        }
        if ($enabled && $rules === '') {
            throw new JSONException('开启回调白名单 IP 后，至少需要填写一条 IP 规则');
        }
        return $rules;
    }

    private function configWelfareRules(array $post): string
    {
        $value = trim(str_replace(["\r\n", "\r"], "\n", $this->configString(
            $post,
            'recharge_welfare_config',
            10000,
            '充值赠送配置'
        )));
        if ($value === '') {
            return '';
        }
        $lines = array_values(array_filter(array_map('trim', explode("\n", $value)), static fn(string $line): bool => $line !== ''));
        if (count($lines) > 100) {
            throw new JSONException('充值赠送配置最多支持 100 条规则');
        }
        $thresholds = [];
        foreach ($lines as $line) {
            if (!preg_match('/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?-(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/', $line)) {
                throw new JSONException('充值赠送配置规则应为“充值金额-赠送金额”，最多两位小数');
            }
            [$threshold, $gift] = explode('-', $line, 2);
            if ((float)$threshold <= 0 || (float)$gift <= 0) {
                throw new JSONException('充值赠送配置中的金额必须大于 0');
            }
            $thresholdKey = number_format((float)$threshold, 2, '.', '');
            if (isset($thresholds[$thresholdKey])) {
                throw new JSONException('充值赠送配置不能包含重复的充值金额');
            }
            $thresholds[$thresholdKey] = true;
        }
        return implode(PHP_EOL, $lines);
    }

    private function normalizeDefaultCategory(array $post): string
    {
        $value = $this->configString($post, 'default_category', 32, '默认展开分类', true);
        if (in_array($value, ['0', 'recommend'], true)) {
            return $value;
        }
        if (!ctype_digit($value) || (int)$value < 1) {
            throw new JSONException('默认展开分类不存在、已停用或不属于主站');
        }
        return (string)(int)$value;
    }

    private function lockDefaultCategory(string $value): void
    {
        if (in_array($value, ['0', 'recommend'], true)) {
            return;
        }
        $category = Category::query()
            ->where('id', (int)$value)
            ->where('status', 1)
            ->where('owner', 0)
            ->lockForUpdate()
            ->first(['id']);
        if (!$category) {
            throw new JSONException('默认展开分类不存在、已停用或不属于主站');
        }
    }

    private function storedJsonConfig(string $key): array
    {
        try {
            $value = json_decode(CFG::get($key), true, 32, JSON_THROW_ON_ERROR);
            return is_array($value) ? $value : [];
        } catch (\Throwable $e) {
            return [];
        }
    }

    private function encodeJsonConfig(array $config, string $label): string
    {
        try {
            return json_encode($config, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        } catch (\Throwable $e) {
            throw new JSONException($label . '包含无法保存的字符');
        }
    }

    private function preserveSecret(array $stored, string $storedKey, string $incoming): string
    {
        return $incoming !== '' ? $incoming : (is_scalar($stored[$storedKey] ?? null) ? (string)$stored[$storedKey] : '');
    }

    private const TEST_SEND_LIMITS = [
        'email' => ['max' => 20, 'window' => 300, 'interval' => 3],
        'sms' => ['max' => 3, 'window' => 300, 'interval' => 30],
    ];

    private function consumeTestSendQuota(string $channel): void
    {
        $limit = self::TEST_SEND_LIMITS[$channel] ?? self::TEST_SEND_LIMITS['sms'];
        $directory = BASE_PATH . '/runtime/config-test-throttle';
        if (!is_dir($directory) && !@mkdir($directory, 0755, true) && !is_dir($directory)) {
            throw new JSONException('无法启用测试发送保护，请检查 runtime 目录权限');
        }
        $manageId = (int)($this->getManage()?->id ?? 0);
        $ip = Client::getAddress() ?: (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown');
        $sessionFingerprint = hash('sha256', (string)($_COOKIE[ManageConst::SESSION] ?? ''));
        $paths = [
            $directory . '/' . hash('sha256', 'session|' . $channel . '|' . $sessionFingerprint) . '.lock',
            $directory . '/' . hash('sha256', 'manage|' . $channel . '|' . $manageId) . '.lock',
            $directory . '/' . hash('sha256', 'ip|' . $channel . '|' . $ip) . '.lock',
        ];
        sort($paths, SORT_STRING);
        $handles = [];
        try {
            foreach ($paths as $path) {
                $handle = @fopen($path, 'c+');
                if (!$handle) {
                    throw new JSONException('无法启用测试发送保护，请稍后重试');
                }
                $handles[] = $handle;
                if (!flock($handle, LOCK_EX)) {
                    throw new JSONException('无法锁定测试发送状态，请稍后重试');
                }
            }

            $now = time();
            $records = [];
            foreach ($handles as $handle) {
                rewind($handle);
                $record = json_decode((string)stream_get_contents($handle), true);
                $count = 0;
                $reset = $now + $limit['window'];
                $last = 0;
                if (is_array($record) && (int)($record['reset'] ?? 0) > $now) {
                    $count = max(0, (int)($record['count'] ?? 0));
                    $reset = (int)$record['reset'];
                    $last = max(0, (int)($record['last'] ?? 0));
                }
                if ($last > 0 && $last + $limit['interval'] > $now) {
                    $wait = $last + $limit['interval'] - $now;
                    throw new JSONException("测试发送过于频繁，请 {$wait} 秒后再试");
                }
                if ($count >= $limit['max']) {
                    $wait = max(1, (int)ceil(($reset - $now) / 60));
                    throw new JSONException("测试发送次数过多（{$limit['window']} 秒内最多 {$limit['max']} 次），请 {$wait} 分钟后再试");
                }
                $records[] = ['count' => $count + 1, 'reset' => $reset, 'last' => $now];
            }

            foreach ($handles as $index => $handle) {
                $encoded = (string)json_encode($records[$index]);
                rewind($handle);
                $truncated = ftruncate($handle, 0);
                $written = $truncated ? fwrite($handle, $encoded) : false;
                if (!$truncated || $written !== strlen($encoded) || !fflush($handle)) {
                    throw new JSONException('无法记录测试发送状态，请稍后重试');
                }
            }
        } finally {
            foreach (array_reverse($handles) as $handle) {
                @flock($handle, LOCK_UN);
                fclose($handle);
            }
        }
    }

    //网站设置(含安全相关开关/公告/主题)，收敛到站长(type==0)本人（F-12）
    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function setting(Request $request): array
    {
        if (strtoupper($request->method()) !== 'POST') {
            throw new JSONException('网站设置仅接受 POST 请求');
        }
        $post = $request->post(flags: Filter::NORMAL);
        if (!is_array($post)) {
            throw new JSONException('网站设置参数不正确');
        }
        $unknownFields = array_diff(array_map('strval', array_keys($post)), self::SETTING_REQUEST_FIELDS);
        if ($unknownFields !== []) {
            throw new JSONException('网站设置包含未允许的字段，请刷新页面后重试');
        }

        $logo = trim($this->settingString($post, 'logo', 255, true));
        $registeredType = $this->settingInteger($post, 'registered_type', 0, 2, '注册方式');
        $forgetType = $this->settingInteger($post, 'forget_type', 0, 1, '找回密码方式');
        $usernameLength = $this->settingInteger($post, 'username_len', 1, 32, '注册用户名长度', 6);
        $sessionExpire = $this->settingInteger($post, 'session_expire', 0, 31536000, '会话保持时间', 0);
        if ($sessionExpire > 0 && $sessionExpire < 120) {
            throw new JSONException('会话保持时间必须为 0，或至少 120 秒');
        }
        $cardFileMaxSize = $this->settingInteger(
            $post,
            'card_file_max_size',
            CardFilePolicy::MIN_MB,
            CardFilePolicy::MAX_MB,
            '压缩包大小上限',
            CardFilePolicy::DEFAULT_MB
        );

        $settings = [
            'closed_message' => $this->settingString($post, 'closed_message', 5000),
            'background_mobile_url' => $this->settingUrl($post, 'background_mobile_url'),
            'username_len' => $usernameLength,
            'user_theme' => $this->settingTheme($post, 'user_theme'),
            'user_mobile_theme' => $this->settingTheme($post, 'user_mobile_theme', true),
            'user_center_theme' => $this->settingTheme($post, 'user_center_theme'),
            'user_center_mobile_theme' => $this->settingTheme($post, 'user_center_mobile_theme', true),
            'background_url' => $this->settingUrl($post, 'background_url'),
            'shop_name' => trim($this->settingString($post, 'shop_name', 128, true)),
            'title' => trim($this->settingString($post, 'title', 256, true)),
            'description' => $this->settingString($post, 'description', 2000),
            'keywords' => $this->settingString($post, 'keywords', 1000),
            'registered_type' => $registeredType,
            'forget_type' => $forgetType,
            'notice' => $this->settingString($post, 'notice', 60000),
            'session_expire' => $sessionExpire,
            'card_file_max_size' => $cardFileMaxSize,
        ];
        foreach (self::SETTING_BOOLEAN_FIELDS as $key) {
            $settings[$key] = $this->settingBoolean($post, $key);
        }

        //公告是富文本，但走 settingString($post) 的 post() 净化管线（已在上面赋值给 $settings['notice']）。
        //不再用 unsafePost 原文覆盖：config.notice ∈ RAW_PATHS，首页/site.info 原样渲染，任意管理员档位
        //写入的可执行 HTML 会变成首页级存储型 XSS（F-27/F-51）。

        $this->installFavicon($logo);
        try {
            CFG::putMany($settings);
        } catch (\Throwable $e) {
            throw new JSONException("保存失败，请检查原因");
        }

        _plugin_start($settings['user_theme'], true);
        ManageLog::log($this->getManage(), "修改了网站设置");
        return $this->json(200, '保存成功');
    }

    //安全设置：关请求日志/轮换日志密钥/改后台安全入口/改IP获取模式——最敏感，收敛到站长(type==0)（F-12）
    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function security(Request $request): array
    {
        $post = $this->configPost(self::SECURITY_REQUEST_FIELDS, '安全设置');

        $ipGetMode = $this->settingInteger($post, 'ip_get_mode', 0, count(Client::HEADERS) - 1, 'CDN 获取 IP 方式');
        //后台闲置锁屏分钟数：0=关闭，最长 1440(24 小时)；留空视为默认 15 分钟
        $lockTimeout = $this->settingInteger($post, 'admin_lock_timeout', 0, 1440, '后台锁屏闲置分钟', 15);
        try {
            $trustedProxyConfig = Client::normalizeTrustedProxyConfig(
                array_key_exists('trusted_proxy_ips', $post)
                    ? $this->settingString($post, 'trusted_proxy_ips', 8192)
                    : Client::getTrustedProxyConfig()
            );
        } catch (\InvalidArgumentException $e) {
            throw new JSONException($e->getMessage());
        }

        //提交上来的值就是状态：填了=启用该入口，清空=不启用。没有独立开关，避免两处状态互相矛盾。
        $entranceInput = trim($this->settingString($post, 'admin_entrance_secret', 65));
        if ($entranceInput === '') {
            $entrance = '';
        } else {
            if (!preg_match('#^/?[A-Za-z0-9][A-Za-z0-9_-]{0,63}$#', $entranceInput)) {
                throw new JSONException('后台安全入口仅支持单段字母、数字、下划线和短横线');
            }
            $entranceName = strtolower(ltrim($entranceInput, '/'));
            if (in_array($entranceName, ['admin', 'user', 'shared', 'plugin', 'install', 'assets', 'index.php', 'favicon.ico'], true)) {
                throw new JSONException('后台安全入口不能使用系统保留地址');
            }
            $entrance = '/' . ltrim($entranceInput, '/');
        }

        $logKey = trim($this->settingString($post, 'request_log_key', 64));
        if ($logKey === '') {
            //库里没有密钥（新装失败、或被人删了）时的恢复路径：保存一次就补一把。
            //已有密钥则留空表示"不改"，不会误换掉、把历史日志变成天书。
            if (!\App\Util\RequestLogCrypto::available()) {
                \App\Util\RequestLogCrypto::generate();
            }
        } elseif ($logKey !== \App\Util\RequestLogCrypto::keyB64()
            && !\App\Util\RequestLogCrypto::setKeyB64($logKey)) {
            throw new JSONException('日志加密密钥必须是 base64 编码的 32 字节');
        }

        $whitelist = $this->settingString($post, 'link_domain_whitelist', 8192);
        $normalized = [];
        foreach (preg_split('/[\r\n,]+/', $whitelist) ?: [] as $line) {
            $line = trim((string)$line);
            if ($line === '') {
                continue;
            }
            if (str_contains($line, '://')) {
                $line = (string)parse_url($line, PHP_URL_HOST);
            }
            $line = strtolower(ltrim(trim($line, "/ \t"), '*.'));
            $line = explode('/', $line)[0];
            if ($line === '') {
                continue;
            }
            if (!preg_match('/^[a-z0-9._-]{1,253}$/', $line)) {
                throw new JSONException("外链域名白名单里有不合法的条目：{$line}");
            }
            $normalized[$line] = true;
        }

        $settings = [
            'request_log_enabled' => $this->settingBoolean($post, 'request_log_enabled'),
            'admin_entrance' => $entrance,
            Client::MODE_CONFIG => (string)$ipGetMode,
            LinkDomainGuard::ENABLED_CONFIG => $this->settingBoolean($post, 'link_domain_filter'),
            LinkDomainGuard::WHITELIST_CONFIG => implode("\n", array_keys($normalized)),
            \App\Util\Csp::MODE_CONFIG => in_array(($m = trim($this->settingString($post, 'csp_mode', 16))), ['off', 'report', 'enforce'], true) ? $m : 'report',
            //受信代理清单和 IP 获取方式必须一起落库：分两次写的话，前者成后者败会留下
            //「模式改了、清单没改」的半截状态，而这两个值只有配套才有意义（#928）
            Client::TRUSTED_PROXY_CONFIG => $trustedProxyConfig,
            'admin_lock_timeout' => (string)$lockTimeout,
        ];

        try {
            CFG::putMany($settings);
        } catch (\Throwable $e) {
            throw new JSONException("保存失败，请检查原因");
        }

        Client::resetModeCache();
        Client::resetTrustedProxyCache();
        LinkDomainGuard::resetCache();
        \App\Util\Csp::resetCache();
        ManageLog::log($this->getManage(), "修改了安全设置");
        return $this->json(200, '保存成功');
    }

    //清请求日志=反取证，收敛到站长(type==0)本人（F-12）
    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function requestLogClear(): array
    {
        if (strtoupper($this->request->method()) !== 'POST') {
            throw new JSONException('仅接受 POST 请求');
        }
        $days = (int)$this->request->post('days');
        if (!in_array($days, [0, 7, 15, 30], true)) {
            throw new JSONException('清理范围不正确');
        }

        $result = \Kernel\Util\RequestLogger::prune($days);
        $scope = $days === 0 ? '全部' : "{$days} 天前";
        ManageLog::log($this->getManage(), "清理了请求日志({$scope})");

        return $this->json(200, sprintf(
            '已清理 %d 个日志文件，释放 %.1f MB',
            $result['deleted'],
            $result['bytes'] / 1048576
        ));
    }

    //CSP 违规记录清空，收敛到站长(type==0)本人（F-12）
    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function cspClear(): array
    {
        if (strtoupper($this->request->method()) !== 'POST') {
            throw new JSONException('仅接受 POST 请求');
        }
        \App\Util\Csp::clear();
        ManageLog::log($this->getManage(), "清空了 CSP 违规统计");
        return $this->json(200, '已清空');
    }

    /**
     * 把一条违规记录加进对应种类的外部资源放行清单。
     *
     * 关键：入参是**违规记录的分组 key**，不是站长自己敲的域名。服务端拿 key 去违规库里
     * 反查，只有本站真实请求过、真的被拦下来的外部地址才允许放行（脚本还必须发生在前台）——
     * 站长因此填不宽也填不错，这是这套机制唯一的安全支点（GitHub #909）。
     *
     * @return array
     * @throws JSONException
     */
    //CSP 脚本源加白=放行外部脚本来源，收敛到站长(type==0)本人（F-12）
    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function cspAllow(): array
    {
        if (strtoupper($this->request->method()) !== 'POST') {
            throw new JSONException('仅接受 POST 请求');
        }

        $key = trim((string)($_POST['key'] ?? ''));
        $grain = (string)($_POST['grain'] ?? 'dir');
        if (!in_array($grain, ['file', 'dir', 'host'], true)) {
            $grain = 'dir';
        }

        $row = null;
        foreach (\App\Util\Csp::violations(1000) as $item) {
            if (($item['key'] ?? '') === $key) {
                $row = $item;
                break;
            }
        }
        if ($row === null) {
            throw new JSONException('这条违规记录不存在，可能已被清空，请刷新后重试');
        }
        $kind = \App\Util\Csp::kindOf((string)($row['directive'] ?? ''));
        if ($kind === null || !\App\Util\Csp::allowable($row)) {
            throw new JSONException(
                $kind === 'script' && str_starts_with((string)($row['document'] ?? ''), '/admin')
                    ? '后台页面的脚本不能在这里放行。后台一律不加载第三方脚本；确有需要请用插件订阅 CSP_SOURCE_ALLOW 钩子。'
                    : '这条违规不是外部地址被拦（比如内联脚本、eval），加白名单解决不了它。'
            );
        }

        $source = \App\Util\Csp::deriveSource((string)$row['blocked'], $grain, $kind);
        if ($source === '') {
            throw new JSONException('无法从这条记录里解析出可放行的地址');
        }

        $list = \App\Util\Csp::allowList($kind);
        if (in_array($source, $list, true)) {
            return $this->json(200, '这个地址已经在放行清单里了', ['list' => $list]);
        }
        if (count($list) >= \App\Util\Csp::MAX_ALLOW) {
            throw new JSONException('放行清单最多 ' . \App\Util\Csp::MAX_ALLOW . ' 条，请先移除不用的');
        }

        $list[] = $source;
        $list = \App\Util\Csp::saveAllowList($list, $kind);

        $label = \App\Util\Csp::KINDS[$kind]['label'];
        ManageLog::log($this->getManage(), "[CSP]放行外部{$label}源 {$source}");
        return $this->json(200, $kind === 'script' ? "已放行 {$source}，刷新前台页面即可生效" : "已放行 {$source}，刷新页面即可生效", ['list' => $list]);
    }

    /**
     * 从放行清单里移除一条
     * @return array
     * @throws JSONException
     */
    //CSP 脚本源移除，收敛到站长(type==0)本人（F-12）
    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function cspAllowRemove(): array
    {
        if (strtoupper($this->request->method()) !== 'POST') {
            throw new JSONException('仅接受 POST 请求');
        }

        $source = trim((string)($_POST['source'] ?? ''));
        $kind = trim((string)($_POST['kind'] ?? 'script'));
        if (!isset(\App\Util\Csp::KINDS[$kind])) {
            throw new JSONException('这条放行记录不存在');
        }
        $list = \App\Util\Csp::allowList($kind);
        if ($source === '' || !in_array($source, $list, true)) {
            throw new JSONException('这条放行记录不存在');
        }

        $list = \App\Util\Csp::saveAllowList(array_values(array_diff($list, [$source])), $kind);
        $label = \App\Util\Csp::KINDS[$kind]['label'];
        ManageLog::log($this->getManage(), "[CSP]移除外部{$label}源 {$source}");
        return $this->json(200, "已移除 {$source}", ['list' => $list]);
    }

    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function cspAllowBlocked(): array
    {
        if (strtoupper($this->request->method()) !== 'POST') {
            throw new JSONException('仅接受 POST 请求');
        }

        $directive = trim((string)($_POST['directive'] ?? ''));
        $blocked = trim((string)($_POST['blocked'] ?? ''));
        $kind = \App\Util\Csp::kindOf($directive);
        if ($kind === null || $kind === 'script') {
            throw new JSONException('这类内容不能在编辑器里放行，请到「安全设置 → 违规统计」里处理');
        }

        $source = \App\Util\Csp::deriveSource($blocked, 'host', $kind);
        if ($source === '') {
            throw new JSONException('无法从被拦地址里解析出可放行的域名');
        }

        $recorded = false;
        foreach (\App\Util\Csp::violations(1000) as $row) {
            if (($row['kind'] ?? '') === $kind && !empty($row['allowable'])
                && \App\Util\Csp::deriveSource((string)($row['blocked'] ?? ''), 'host', $kind) === $source) {
                $recorded = true;
                break;
            }
        }
        if (!$recorded) {
            throw new JSONException('还没收到浏览器的拦截记录，请过几秒再试');
        }

        $list = \App\Util\Csp::allowList($kind);
        if (!in_array($source, $list, true)) {
            if (count($list) >= \App\Util\Csp::MAX_ALLOW) {
                throw new JSONException('放行清单最多 ' . \App\Util\Csp::MAX_ALLOW . ' 条，请先到安全设置里移除不用的');
            }
            $list[] = $source;
            $list = \App\Util\Csp::saveAllowList($list, $kind);
            $label = \App\Util\Csp::KINDS[$kind]['label'];
            ManageLog::log($this->getManage(), "[CSP]放行外部{$label}源 {$source}");
        }

        return $this->json(200, "已放行 {$source}，刷新页面后生效", ['source' => $source, 'list' => $list]);
    }

    public function linkDomainCheck(): array
    {
        if (strtoupper($this->request->method()) !== 'POST') {
            throw new JSONException('仅接受 POST 请求');
        }

        $enabled = LinkDomainGuard::enabled();
        $blocked = [];
        if ($enabled) {
            foreach ($this->linkDomainHosts() as $host) {
                if (!LinkDomainGuard::allows($host)) {
                    $blocked[] = $host;
                }
            }
        }

        return $this->json(200, 'success', [
            'enabled' => $enabled,
            'blocked' => $blocked,
            'can_add' => (int)($this->getManage()?->type ?? -1) === 0,
        ]);
    }

    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function linkDomainAllow(): array
    {
        if (strtoupper($this->request->method()) !== 'POST') {
            throw new JSONException('仅接受 POST 请求');
        }

        $hosts = $this->linkDomainHosts();
        if ($hosts === []) {
            throw new JSONException('没有可以加入白名单的域名');
        }

        $list = [];
        foreach (preg_split('/[\r\n,]+/', (string)(CFG::cached(LinkDomainGuard::WHITELIST_CONFIG) ?? '')) ?: [] as $line) {
            $line = trim((string)$line);
            if ($line !== '') {
                $list[$line] = true;
            }
        }

        $added = [];
        foreach ($hosts as $host) {
            if (!LinkDomainGuard::allows($host)) {
                $list[$host] = true;
                $added[] = $host;
            }
        }
        if ($added === []) {
            return $this->json(200, '这些域名已经在白名单里了', ['added' => []]);
        }

        try {
            CFG::put(LinkDomainGuard::WHITELIST_CONFIG, implode("\n", array_keys($list)));
        } catch (\Throwable) {
            throw new JSONException('保存失败，请检查原因');
        }
        LinkDomainGuard::resetCache();

        ManageLog::log($this->getManage(), '[外链白名单]加入 ' . implode('、', $added));
        return $this->json(200, '已加入外链白名单：' . implode('、', $added), ['added' => $added]);
    }

    private function linkDomainHosts(): array
    {
        $raw = $this->request->post('hosts');
        if (!is_array($raw)) {
            $raw = is_scalar($raw) && (string)$raw !== '' ? [$raw] : [];
        }

        $hosts = [];
        foreach ($raw as $host) {
            if (!is_scalar($host)) {
                continue;
            }
            $host = strtolower(trim((string)$host, " \t\n\r\0\x0B."));
            if ($host === '' || !preg_match('/^[a-z0-9._-]{1,253}$/', $host)) {
                continue;
            }
            $hosts[$host] = true;
            if (count($hosts) >= 50) {
                break;
            }
        }
        return array_keys($hosts);
    }

    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function other(): array
    {
        $map = $this->configPost(self::OTHER_REQUEST_FIELDS, '其他设置');
        $callbackIpWhitelist = $this->configBoolean(
            $map,
            CallbackIpWhitelist::ENABLED_CONFIG,
            '回调白名单 IP 开关'
        );
        $callbackIpWhitelistRules = $this->configCallbackIpRules(
            $map,
            $callbackIpWhitelist === 1
        );
        $rechargeMin = $this->configMoney($map, 'recharge_min', '单次最低充值金额');
        $rechargeMax = $this->configMoney($map, 'recharge_max', '单次最高充值金额');
        if ((float)$rechargeMin > 0 && (float)$rechargeMax > 0 && (float)$rechargeMin > (float)$rechargeMax) {
            throw new JSONException('单次最低充值金额不能高于单次最高充值金额');
        }

        $currency = [];
        if (array_key_exists('currency_code', $map)) {
            $currency['currency_code'] = \App\Service\Bind\Currency::assertCode((string)$map['currency_code']);
        }
        if (array_key_exists('currency_symbol', $map)) {
            $currency['currency_symbol'] = \App\Service\Bind\Currency::assertSymbol((string)$map['currency_symbol']);
        }
        if (array_key_exists('currency_rate', $map)) {
            $currency['currency_rate'] = \App\Service\Bind\Currency::assertRate((string)$map['currency_rate']);
        }
        if (array_key_exists('currency_decimals', $map)) {
            $currencyDecimals = trim((string)$map['currency_decimals']);
            if ($currencyDecimals !== '0' && $currencyDecimals !== '2') {
                throw new JSONException('显示小数位只支持 0 或 2');
            }
            $currency['currency_decimals'] = $currencyDecimals;
        }

        $business = [];
        if (array_key_exists('business_state', $map)) {
            //缺键不动：升级前打开、没刷新的旧页面没有这一项，不能当成关闭
            $business['business_state'] = $this->configBoolean($map, 'business_state', '店铺功能开关');
        }

        $settings = $currency + $business + $this->promoteSettings($map) + [
            'callback_domain' => $this->configHttpUrl($map, 'callback_domain', '自定义支付回调域名', false, true),
            CallbackIpWhitelist::RULES_CONFIG => $callbackIpWhitelistRules,
            'domain' => $this->configDomainList($map, 'domain', '主站域名', true),
            'cname' => $this->configDomainList($map, 'cname', 'DNS-CNAME', false),
            'recharge_min' => $rechargeMin,
            'recharge_max' => $rechargeMax,
            'recharge_welfare_config' => $this->configWelfareRules($map),
            'service_qq' => $this->configString($map, 'service_qq', 128, '客服 QQ'),
            'service_url' => $this->configHttpUrl($map, 'service_url', '网页客服地址', true),
            'cash_cost' => $this->configMoney($map, 'cash_cost', '提现手续费'),
            'cash_min' => $this->configMoney($map, 'cash_min', '最低提现金额'),
            'default_category' => $this->normalizeDefaultCategory($map),
            'commodity_name' => $this->configString($map, 'commodity_name', 128, '推荐分类名称'),
        ];
        foreach (self::OTHER_BOOLEAN_FIELDS as $key) {
            $settings[$key] = $key === CallbackIpWhitelist::ENABLED_CONFIG
                ? $callbackIpWhitelist
                : $this->configBoolean($map, $key, '其他设置开关');
        }

        try {
            CFG::putManyGuarded($settings, function () use ($settings): void {
                $this->lockDefaultCategory($settings['default_category']);
            });
        } catch (JSONException $e) {
            throw $e;
        } catch (\Throwable $e) {
            throw new JSONException("保存失败，请检查原因");
        }

        ManageLog::log($this->getManage(), "修改了其他设置");
        return $this->json(200, '保存成功');
    }

    /**
     * 推广分成算法（#1207）。只收表单带来的键：升级前打开、没刷新的旧页面不会把已选的按比例冲回默认。
     * @throws JSONException
     */
    private function promoteSettings(array $map): array
    {
        $settings = [];
        if (array_key_exists('promote_mode', $map)) {
            $mode = is_scalar($map['promote_mode']) ? trim((string)$map['promote_mode']) : '';
            if (!in_array($mode, [Promotion::MODE_LEVEL, Promotion::MODE_RATIO], true)) {
                throw new JSONException('分成算法只能选按会员等级差价或按成交金额比例');
            }
            $settings['promote_mode'] = $mode;
        }
        if (array_key_exists('promote_ratio', $map)) {
            $raw = is_scalar($map['promote_ratio']) ? trim(rtrim(trim((string)$map['promote_ratio']), '%')) : '';
            $ratio = $raw === '' ? '0.00' : Promotion::normalizeRatio($raw);
            if ($ratio === null) {
                throw new JSONException('全站分成比例要填 0 到 100 的数字，最多两位小数');
            }
            $settings['promote_ratio'] = $ratio;
        }
        if (array_key_exists('promote_trigger', $map)) {
            $trigger = is_scalar($map['promote_trigger']) ? trim((string)$map['promote_trigger']) : '';
            if (!in_array($trigger, [Promotion::TRIGGER_EVERY, Promotion::TRIGGER_FIRST], true)) {
                throw new JSONException('分成次数只能选每单都给或只给首单');
            }
            $settings['promote_trigger'] = $trigger;
        }
        return $settings;
    }

    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function currencyConvert(): array
    {
        $code = trim((string)($_POST['currency_code'] ?? ''));
        $symbol = trim((string)($_POST['currency_symbol'] ?? ''));
        $rate = trim((string)($_POST['currency_rate'] ?? ''));
        $decimalsRaw = trim((string)($_POST['currency_decimals'] ?? ''));
        $decimals = $decimalsRaw === '' ? null : (int)$decimalsRaw;

        $fromCode = \App\Util\Currency::code();
        $fromRate = \App\Util\Currency::rate();

        $summary = $this->currency->convertAll($code, $symbol, $rate, $decimals);

        $converted = array_sum(array_map('intval', $summary));
        ManageLog::log(
            $this->getManage(),
            "切换站点货币 {$fromCode}(汇率{$fromRate}) → " . strtoupper($code) . "(汇率{$rate})，并按汇率换算了全站金额数据，共改写 {$converted} 行"
        );

        return $this->json(200, '换算完成', ['summary' => $summary, 'total' => $converted]);
    }

    public function setSubstationDisplayList(): array
    {
        $userId = (int)$_POST['id'];
        $type = (int)$_POST['type'];
        $list = json_decode(CFG::get("substation_display_list"), true);
        if ($type == 0) {
            if (!in_array($userId, $list)) {
                $list[] = $userId;
            }
        } else {
            if (($key = array_search($userId, $list)) !== false) {
                unset($list[$key]);
                $list = array_values($list);
            }
        }

        ManageLog::log($this->getManage(), "修改了子站显示列表");
        CFG::put("substation_display_list", json_encode($list));
        return $this->json(200, "成功", $list);
    }

    //短信通道配置(含短信平台真实凭据)，收敛到站长(type==0)本人（F-12）
    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function sms(): array
    {
        $map = $this->configPost(self::SMS_REQUEST_FIELDS, '短信设置');
        $stored = $this->storedJsonConfig('sms_config');
        $platform = $this->configInteger($map, 'platform', 0, 2, '短信平台');
        $config = [
            'platform' => $platform,
            'accessKeyId' => $this->preserveSecret(
                $stored,
                'accessKeyId',
                $this->configSecret($map, 'accessKeyId_secret', 256, 'AccessKeyId')
            ),
            'accessKeySecret' => $this->preserveSecret(
                $stored,
                'accessKeySecret',
                $this->configSecret($map, 'accessKeySecret', 512, 'AccessKeySecret')
            ),
            'signName' => $this->configString($map, 'signName', 128, '阿里云短信签名'),
            'templateCode' => $this->configString($map, 'templateCode', 128, '阿里云模板 CODE'),
            'tencentSecretId' => $this->preserveSecret(
                $stored,
                'tencentSecretId',
                $this->configSecret($map, 'tencentSecretId', 256, '腾讯云 SecretId')
            ),
            'tencentSecretKey' => $this->preserveSecret(
                $stored,
                'tencentSecretKey',
                $this->configSecret($map, 'tencentSecretKey', 512, '腾讯云 SecretKey')
            ),
            'tencentSdkAppId' => $this->configString($map, 'tencentSdkAppId', 32, '腾讯云 SDK AppId'),
            'tencentSignName' => $this->configString($map, 'tencentSignName', 128, '腾讯云短信签名'),
            'tencentTemplateId' => $this->configString($map, 'tencentTemplateId', 64, '腾讯云模板 ID'),
            'dxbao_username' => $this->configString($map, 'dxbao_username', 128, '短信宝账号'),
            'dxbao_password' => $this->preserveSecret(
                $stored,
                'dxbao_password',
                $this->configSecret($map, 'dxbao_password', 512, '短信宝密码')
            ),
            'dxbao_template' => $this->configString($map, 'dxbao_template', 2000, '短信宝模板'),
        ];

        $required = match ($platform) {
            0 => ['accessKeyId', 'accessKeySecret', 'signName', 'templateCode'],
            1 => ['tencentSecretId', 'tencentSecretKey', 'tencentSdkAppId', 'tencentSignName', 'tencentTemplateId'],
            2 => ['dxbao_username', 'dxbao_password', 'dxbao_template'],
        };
        foreach ($required as $key) {
            if (trim((string)$config[$key]) === '') {
                throw new JSONException('当前短信平台配置不完整，请补充必填项');
            }
        }
        if ($platform === 0 && !preg_match('/^[A-Za-z0-9_-]+$/', $config['templateCode'])) {
            throw new JSONException('阿里云模板 CODE 格式不正确');
        }
        if ($platform === 1
            && (!ctype_digit($config['tencentSdkAppId']) || !ctype_digit($config['tencentTemplateId']))) {
            throw new JSONException('腾讯云 SDK AppId 和模板 ID 必须是数字');
        }
        if ($platform === 2 && !str_contains($config['dxbao_template'], '{code}')) {
            throw new JSONException('短信宝模板必须包含 {code} 验证码占位符');
        }

        try {
            CFG::put('sms_config', $this->encodeJsonConfig($config, '短信设置'));
        } catch (JSONException $e) {
            throw $e;
        } catch (\Throwable $e) {
            throw new JSONException("保存失败，请检查原因");
        }

        ManageLog::log($this->getManage(), "修改了短信配置");
        return $this->json(200, '保存成功');
    }

    //邮箱通道配置(含 SMTP 真实凭据)，收敛到站长(type==0)本人（F-12）
    #[Interceptor(Owner::class, Interceptor::TYPE_API)]
    public function email(): array
    {
        $map = $this->configPost(self::EMAIL_REQUEST_FIELDS, '邮箱设置');
        $stored = $this->storedJsonConfig('email_config');
        $smtp = $this->configString($map, 'smtp', 253, 'SMTP 服务器', true);
        $smtpAddress = trim($smtp, '[]');
        if (filter_var($smtpAddress, FILTER_VALIDATE_IP) === false
            && !preg_match('/^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/', $smtp)) {
            throw new JSONException('SMTP 服务器应为有效的主机名或 IP 地址');
        }
        $storedFrom = isset($stored['from']) && is_scalar($stored['from']) ? trim((string)$stored['from']) : '';
        $from = array_key_exists('from', $map)
            ? $this->configString($map, 'from', 320, '发件人邮箱')
            : $storedFrom;
        if ($from !== '' && !PHPMailer::validateAddress($from)) {
            throw new JSONException('发件人邮箱格式不正确');
        }
        //发货邮件附加内容（#1184）：纯文字，发送时再转义；旧页面没有这一栏时保留原值
        $deliveryFooter = array_key_exists('delivery_footer', $map)
            ? str_replace(["\r\n", "\r"], "\n", $this->configString($map, 'delivery_footer', 1000, '发货邮件附加内容'))
            : (isset($stored['delivery_footer']) && is_scalar($stored['delivery_footer']) ? (string)$stored['delivery_footer'] : '');
        $config = [
            'smtp' => $smtp,
            'secure' => $this->configInteger($map, 'secure', 0, 2, 'SMTP 加密方式'),
            'port' => $this->configInteger($map, 'port', 1, 65535, 'SMTP 端口'),
            'username' => $this->configString($map, 'username', 320, 'SMTP 用户名', true),
            'from' => $from,
            'password' => $this->preserveSecret(
                $stored,
                'password',
                $this->configSecret($map, 'password', 1024, 'SMTP 授权码')
            ),
            'delivery_footer' => $deliveryFooter,
        ];
        if ($config['password'] === '') {
            throw new JSONException('SMTP 授权码尚未配置，请输入授权码');
        }

        try {
            CFG::put('email_config', $this->encodeJsonConfig($config, '邮箱设置'));
        } catch (JSONException $e) {
            throw $e;
        } catch (\Throwable $e) {
            throw new JSONException("保存失败，请检查原因");
        }

        ManageLog::log($this->getManage(), "修改了邮件配置");
        return $this->json(200, '保存成功');
    }

    public function smsTest(): array
    {
        $map = $this->configPost(['phone'], '测试短信');
        $phone = $this->configString($map, 'phone', 20, '手机号', true);
        if (!preg_match('/^1[3-9]\d{9}$/', $phone)) {
            throw new JSONException('请输入正确的国内手机号');
        }
        $this->consumeTestSendQuota('sms');
        $this->sms->sendCaptcha($phone, Sms::CAPTCHA_REGISTER);

        ManageLog::log($this->getManage(), "测试了短信发送");
        return $this->json(200, "短信发送成功");
    }

    public function emailTest(): array
    {
        $map = $this->configPost(['email'], '测试邮件');
        $address = $this->configString($map, 'email', 320, '邮箱地址', true);
        if (!PHPMailer::validateAddress($address)) {
            throw new JSONException('请输入正确的邮箱地址');
        }
        $this->consumeTestSendQuota('email');
        $shopName = CFG::get("shop_name");
        $result = $this->email->send($address, $shopName . "-手动测试邮件", '测试邮件，发送时间：' . Date::current());
        if (!$result) {
            throw new JSONException($this->emailFailureMessage($this->email->getLastError()));
        }
        ManageLog::log($this->getManage(), "测试了邮件发送");
        return $this->json(200, "成功!");
    }

    private function emailFailureMessage(string $error): string
    {
        $error = trim($error);
        if ($error === '') {
            return '发送失败：SMTP 未返回具体原因，请检查服务器是否允许对外连接邮件端口';
        }

        $config = json_decode((string)CFG::get('email_config'), true);
        $port = is_array($config) ? (int)($config['port'] ?? 0) : 0;
        $secure = is_array($config) ? (int)($config['secure'] ?? 0) : 0;
        $lower = strtolower($error);
        $hint = '';

        if (str_contains($lower, 'authenticate') || str_contains($lower, 'username and password') || str_contains($lower, '535')) {
            $hint = '账号或授权码不正确。请注意：Gmail / QQ / 163 等需要填「应用专用密码（授权码）」，不是邮箱登录密码。';
        } elseif (str_contains($lower, 'connect') || str_contains($lower, 'timed out') || str_contains($lower, 'timeout') || str_contains($lower, 'refused')) {
            $hint = '连不上 SMTP 服务器。请确认服务器可对外访问该端口（云厂商常默认封禁 25/465），以及服务器地址与端口填写正确。';
        } elseif (str_contains($lower, 'ssl') || str_contains($lower, 'tls') || str_contains($lower, 'starttls') || str_contains($lower, 'handshake')) {
            $hint = '加密方式与端口不匹配。常见对应关系：465 端口用 SSL、587 端口用 TLS、25 端口用不加密。';
        }

        //常见对应关系：465 用 SSL、587 用 TLS、25 用不加密（邮件服务商支持时也可用 TLS）
        $expect = match (true) {
            $port === 465 && $secure !== \App\Service\Bind\Email::SECURE_SSL => 'SSL',
            $port === 587 && $secure !== \App\Service\Bind\Email::SECURE_TLS => 'TLS',
            $port === 25 && $secure === \App\Service\Bind\Email::SECURE_SSL => '不加密',
            default => '',
        };
        if ($expect !== '') {
            $current = match ($secure) {
                \App\Service\Bind\Email::SECURE_SSL => 'SSL',
                \App\Service\Bind\Email::SECURE_NONE => '不加密',
                default => 'TLS',
            };
            $hint = "当前是 {$port} 端口 + {$current} 的组合，通常不可用，{$port} 端口请改用 {$expect}。" . $hint;
        } elseif ($secure === \App\Service\Bind\Email::SECURE_NONE && preg_match('/authenticate|starttls|encryption required|\b(?:530|538)\b/', $lower) === 1) {
            $hint .= '很多邮件服务商不允许不加密登录，账号和授权码确认无误的话，请改用 TLS 或 SSL。';
        }

        return '发送失败：' . $error . ($hint !== '' ? "（{$hint}）" : '');
    }

    public function getBusiness(): array
    {
        $get = new Get(Business::class);
        $get->setPaginate((int)$this->request->post("page"), (int)$this->request->post("limit"));
        $data = $this->query->get($get, function (Builder $builder) {
            return $builder->with(['user' => function (Relation $relation) {
                $relation->with(['businessLevel'])->select(["id", "business_level", "username", "avatar"]);
            }]);
        });
        return $this->json(data: $data);
    }
}
