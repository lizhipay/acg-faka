<?php
declare(strict_types=1);

namespace Kernel\Util;

/**
 * 外挂钩子耗时取样。站长在后台按「开始取样」后的一段时间里，记下每个外挂在每个钩子点花掉的时间，
 * 用来找出拖慢整站的外挂。没在取样时，每个请求只多一次 is_file()。
 */
final class HookProfiler
{
    public const MAX_MINUTES = 30;

    private const DIR = BASE_PATH . '/runtime/plugin/hook-profile';
    private const FLAG = self::DIR . '/until';
    private const DATA = self::DIR . '/summary.json';
    private const LOCK = self::DIR . '/summary.lock';

    private static ?bool $active = null;

    /** @var array<string,array{ns:int,calls:int,points:array<int,int>}> 本请求内每个外挂的累计 */
    private static array $request = [];

    public static function active(): bool
    {
        if (self::$active !== null) {
            return self::$active;
        }
        self::$active = false;
        if (PHP_SAPI !== 'cli' && is_file(self::FLAG) && (int)@file_get_contents(self::FLAG) > time()) {
            self::$active = true;
            register_shutdown_function([self::class, 'flush']);
        }
        return self::$active;
    }

    public static function record(string $plugin, int $point, int $ns): void
    {
        $row = self::$request[$plugin] ?? ['ns' => 0, 'calls' => 0, 'points' => []];
        $row['ns'] += $ns;
        $row['calls']++;
        $row['points'][$point] = ($row['points'][$point] ?? 0) + $ns;
        self::$request[$plugin] = $row;
    }

    /**
     * 请求结束时并进汇总（取样期间每个请求一次，带文件锁）
     */
    public static function flush(): void
    {
        if (!is_dir(self::DIR)) {
            return;
        }
        $fp = @fopen(self::LOCK, 'c');
        if ($fp === false || !flock($fp, LOCK_EX)) {
            return;
        }
        try {
            $data = self::read();
            $data['requests'] = (int)($data['requests'] ?? 0) + 1;
            $data['since'] = (int)($data['since'] ?? 0) ?: time();
            foreach (self::$request as $plugin => $row) {
                $sum = $data['plugins'][$plugin] ?? ['ns' => 0, 'calls' => 0, 'requests' => 0, 'max' => 0, 'points' => []];
                $sum['ns'] += $row['ns'];
                $sum['calls'] += $row['calls'];
                $sum['requests']++;
                $sum['max'] = max((int)$sum['max'], $row['ns']);
                foreach ($row['points'] as $point => $ns) {
                    $sum['points'][(string)$point] = (int)($sum['points'][(string)$point] ?? 0) + $ns;
                }
                $data['plugins'][$plugin] = $sum;
            }
            $tmp = self::DATA . '.' . getmypid() . '.tmp';
            if (@file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_UNICODE)) !== false) {
                @rename($tmp, self::DATA);
            }
        } finally {
            flock($fp, LOCK_UN);
            fclose($fp);
        }
    }

    public static function start(int $minutes): int
    {
        $minutes = max(1, min(self::MAX_MINUTES, $minutes));
        if (!is_dir(self::DIR)) {
            @mkdir(self::DIR, 0755, true);
        }
        $until = time() + $minutes * 60;
        file_put_contents(self::FLAG, (string)$until, LOCK_EX);
        return $until;
    }

    public static function stop(): void
    {
        @unlink(self::FLAG);
    }

    public static function clear(): void
    {
        @unlink(self::DATA);
    }

    /**
     * @return array{active:bool,until:int,since:int,requests:int,plugins:array<int,array<string,mixed>>}
     */
    public static function status(): array
    {
        $until = is_file(self::FLAG) ? (int)@file_get_contents(self::FLAG) : 0;
        $data = self::read();
        $requests = max(0, (int)($data['requests'] ?? 0));
        $names = self::pointNames();
        $plugins = [];
        foreach ((array)($data['plugins'] ?? []) as $plugin => $sum) {
            $points = (array)($sum['points'] ?? []);
            arsort($points);
            $top = [];
            foreach (array_slice($points, 0, 3, true) as $point => $ns) {
                $top[] = ['point' => $names[(int)$point] ?? ('0x' . dechex((int)$point)), 'ms' => round($ns / 1e6, 2)];
            }
            $plugins[] = [
                'plugin' => (string)$plugin,
                'per_request_ms' => $requests > 0 ? round((int)$sum['ns'] / $requests / 1e6, 3) : 0,
                'total_ms' => round((int)$sum['ns'] / 1e6, 1),
                'max_ms' => round((int)$sum['max'] / 1e6, 2),
                'calls' => (int)$sum['calls'],
                'requests' => (int)$sum['requests'],
                'points' => $top,
            ];
        }
        usort($plugins, static fn(array $a, array $b): int => $b['total_ms'] <=> $a['total_ms']);
        return [
            'active' => $until > time(),
            'until' => $until,
            'since' => (int)($data['since'] ?? 0),
            'requests' => $requests,
            'plugins' => $plugins,
        ];
    }

    /** @return array<string,mixed> */
    private static function read(): array
    {
        if (!is_file(self::DATA)) {
            return [];
        }
        $data = json_decode((string)@file_get_contents(self::DATA), true);
        return is_array($data) ? $data : [];
    }

    /** @return array<int,string> 钩子编号 → 常量名，给面板显示用 */
    private static function pointNames(): array
    {
        $names = [];
        try {
            foreach ((new \ReflectionClass(\App\Consts\Hook::class))->getConstants() as $name => $value) {
                if (is_int($value)) {
                    $names[$value] = $name;
                }
            }
        } catch (\Throwable $e) {
        }
        return $names;
    }
}
