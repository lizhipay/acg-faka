<?php
declare(strict_types=1);

namespace App\Util;

/**
 * 会让整站每个请求都变慢、而站长在面板里就能改掉的运行环境问题（只读检查，不到一毫秒）：
 * OPcache 没开或快满、加载了 Xdebug。
 * open_basedir（宝塔的「防跨站攻击」）虽然也会让 PHP 路径缓存失效，但它是安全隔离，不在这里劝站长关掉；
 * JIT、display_errors、log_errors 之类与速度无关或不归后台管，也不报。
 */
final class EnvHealth
{
    /** OPcache 内存或脚本槽位用到这个比例就算快满：满了以后新脚本不再缓存，每次请求都要重新编译 */
    private const OPCACHE_FULL_RATIO = 0.95;

    /**
     * @param array|null $probe 测试用：整组替换环境读数（结构同 {@see probe()}），不改服务器就能模拟各种情况
     * @return array{php: string, issues: array<int, array<string, mixed>>}
     */
    public static function check(?array $probe = null): array
    {
        $env = $probe ?? self::probe();
        $issues = [];

        $status = is_array($env['opcache_status'] ?? null) ? $env['opcache_status'] : null;
        if (empty($env['opcache_loaded']) || empty($env['opcache_enabled']) || ($status !== null && empty($status['opcache_enabled']))) {
            $issues[] = ['key' => 'opcache_off'];
        } elseif ($status !== null && ($full = self::opcacheFull($status)) !== null) {
            $issues[] = ['key' => 'opcache_full'] + $full;
        }

        if (!empty($env['xdebug'])) {
            $issues[] = ['key' => 'xdebug'];
        }

        return ['php' => (string)($env['php'] ?? ''), 'issues' => $issues];
    }

    /**
     * @return array{limit: string, used: int}|null limit=memory 内存快满 / files 脚本数快满；used 为百分比
     */
    private static function opcacheFull(array $status): ?array
    {
        $memory = (array)($status['memory_usage'] ?? []);
        $used = (float)($memory['used_memory'] ?? 0) + (float)($memory['wasted_memory'] ?? 0);
        $total = $used + (float)($memory['free_memory'] ?? 0);
        $memoryRatio = $total > 0 ? $used / $total : 0.0;

        $stats = (array)($status['opcache_statistics'] ?? []);
        $maxKeys = (float)($stats['max_cached_keys'] ?? 0);
        $keyRatio = $maxKeys > 0 ? (float)($stats['num_cached_keys'] ?? 0) / $maxKeys : 0.0;

        if ($keyRatio >= self::OPCACHE_FULL_RATIO && $keyRatio >= $memoryRatio) {
            return ['limit' => 'files', 'used' => (int)min(100, round($keyRatio * 100))];
        }
        if ($memoryRatio >= self::OPCACHE_FULL_RATIO || !empty($status['cache_full'])) {
            return ['limit' => 'memory', 'used' => (int)min(100, round($memoryRatio * 100))];
        }
        return null;
    }

    private static function probe(): array
    {
        $loaded = extension_loaded('Zend OPcache');
        $enabled = $loaded && filter_var(ini_get(PHP_SAPI === 'cli' ? 'opcache.enable_cli' : 'opcache.enable'), FILTER_VALIDATE_BOOLEAN);
        $status = null;
        if ($enabled && function_exists('opcache_get_status')) {
            //opcache.restrict_api 可能不让读状态：读不到就只判断开没开
            $read = @opcache_get_status(false);
            $status = is_array($read) ? $read : null;
        }
        return [
            'php' => PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION,
            'opcache_loaded' => $loaded,
            'opcache_enabled' => $enabled,
            'opcache_status' => $status,
            'xdebug' => extension_loaded('xdebug'),
        ];
    }
}
