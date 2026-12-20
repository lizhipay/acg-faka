<?php
declare(strict_types=1);

namespace App\Util;

/**
 * 应用商店只读数据的本地缓存（账户信息、版本、公告、推荐、橱窗、作者名单）。
 *
 * 新鲜期内直接用；过了新鲜期、还在可用期内的，先把旧数据交给页面，回应送出之后再由一个请求（文件锁）去商店刷新；
 * 商店连不上时继续用旧数据，隔一会儿再试。只缓存成功的结果。
 * 数据放在 runtime/store（nginx 不对外），整份写进临时文件再改名，读到的永远是完整的一份。
 * forget() 让某一类缓存整体作废：之后读到的旧数据，以及作废之前就已经出发的刷新结果，都不再采用。
 */
final class StoreCache
{
    private const DIR = '/runtime/store/';

    /** 刷新失败后隔多久再试（秒），商店连不上时不让每个请求都去等一次超时 */
    private const RETRY = 60;

    /** @var array<string, callable> 回应送出之后才执行的刷新 */
    private static array $deferred = [];

    private static bool $hooked = false;

    /**
     * @param string $name 缓存类别（小写字母、数字、横线），forget() 按它整体作废
     * @param array $scope 决定存哪一份的因素（账户、线路、日期……）
     * @param int $fresh 新鲜期（秒），期内直接用
     * @param int $stale 新鲜期过后还能先用旧数据的时长（秒），同时在回应送出后刷新
     * @param callable $fetch 到商店取数据，失败时抛异常
     * @param int $fallback 商店连不上时，从取得时算起旧数据最多还能用多久（秒）
     * @param callable|null $obsolete 取数据失败时判断：这个异常是否说明旧数据已经作废（例如商店说未登录），是的话删掉旧数据
     * @return mixed
     * @throws \Throwable 没有可用的旧数据时，原样抛出 $fetch 的异常
     */
    public static function remember(string $name, array $scope, int $fresh, int $stale, callable $fetch, int $fallback = 0, ?callable $obsolete = null): mixed
    {
        $key = self::key($name, $scope);
        $reset = self::reset($name);
        $entry = self::read($key, $reset['at']);
        $now = microtime(true);
        //购买这类结果要过一会儿才在商店生效的操作之后，一段时间内每次都去商店取
        if ($reset['hold'] > $now) {
            $fresh = 0;
            $stale = 0;
        }
        if ($entry !== null) {
            $age = $now - $entry['at'];
            if ($age < $fresh) {
                self::mark($name, 'hit');
                return $entry['data'];
            }
            if ($age < $fresh + $stale) {
                if ($now >= $entry['retry']) {
                    self::defer($key, static fn() => self::refresh($name, $key, $fresh, $fetch, $obsolete));
                }
                self::mark($name, 'stale');
                return $entry['data'];
            }
            //刚失败过：在重试时间之前直接用旧数据，不再等一次超时
            if ($now < $entry['retry'] && $age < $fallback) {
                self::mark($name, 'fallback');
                return $entry['data'];
            }
        }
        $started = microtime(true);
        try {
            $data = $fetch();
        } catch (\Throwable $e) {
            if ($entry !== null) {
                if ($obsolete !== null && $obsolete($e)) {
                    self::delete($key);
                } elseif ($now - $entry['at'] < $fallback) {
                    self::write($name, $key, $entry['data'], $entry['at'], microtime(true) + self::RETRY);
                    self::mark($name, 'fallback');
                    return $entry['data'];
                }
            }
            throw $e;
        }
        self::write($name, $key, $data, $started);
        self::mark($name, 'miss');
        return $data;
    }

    /**
     * 让这几类缓存整体作废（所有账户、所有线路）。改了商店账户状态的操作成功后调用
     * @param string[] $names
     * @param int $hold 之后多少秒内不用缓存、每次都去商店取（购买要等付款完成才生效）
     */
    public static function forget(array $names, int $hold = 0): void
    {
        $now = microtime(true);
        foreach ($names as $name) {
            self::put(self::dir() . $name . '.reset', (string)json_encode(['at' => $now, 'hold' => $hold > 0 ? $now + $hold : 0]));
        }
    }

    /**
     * 当前登录的商店账户与线路：账户相关的缓存按它分开存，换了账户或线路自然就是另一份（文件名里只有哈希）
     * @return array
     */
    public static function account(): array
    {
        $store = (array)config("store");
        return [
            "id" => (int)($store['app_id'] ?? 0),
            "key" => hash('sha256', (string)($store['app_key'] ?? '')),
            "node" => \App\Service\App::APP_URL
        ];
    }

    /**
     * 不阻塞地拿一把文件锁，拿不到（别的请求正在刷新）返回 null
     * @param string $name
     * @return resource|null
     */
    public static function lock(string $name): mixed
    {
        $dir = self::dir();
        if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
            return null;
        }
        $handle = @fopen($dir . $name . '.lock', 'c');
        if ($handle === false) {
            return null;
        }
        if (!@flock($handle, LOCK_EX | LOCK_NB)) {
            fclose($handle);
            return null;
        }
        return $handle;
    }

    /**
     * @param resource $handle
     */
    public static function unlock(mixed $handle): void
    {
        if (is_resource($handle)) {
            @flock($handle, LOCK_UN);
            @fclose($handle);
        }
    }

    /**
     * 回应送出之后再执行（同一个 $id 只执行一次）。php-fpm 下先 fastcgi_finish_request() 把回应交给浏览器，
     * 页面不用等；其他环境就在请求结束前执行
     * @param string $id
     * @param callable $task
     */
    public static function defer(string $id, callable $task): void
    {
        self::$deferred[$id] = $task;
        if (self::$hooked) {
            return;
        }
        self::$hooked = true;
        //套两层：里面这层排在本请求所有收尾函数之后，别的收尾都做完了才送出回应、开始刷新
        register_shutdown_function(static function (): void {
            register_shutdown_function([self::class, 'runDeferred']);
        });
    }

    /**
     * @internal 由 defer() 注册的收尾函数调用
     */
    public static function runDeferred(): void
    {
        $tasks = self::$deferred;
        self::$deferred = [];
        if (!$tasks) {
            return;
        }
        //会话锁不放开的话，同一个浏览器的下一个请求要等刷新做完
        if (session_status() === PHP_SESSION_ACTIVE) {
            @session_write_close();
        }
        if (function_exists('ignore_user_abort')) {
            ignore_user_abort(true);
        }
        if (function_exists('fastcgi_finish_request')) {
            @fastcgi_finish_request();
        } elseif (function_exists('litespeed_finish_request')) {
            @litespeed_finish_request();
        }
        foreach ($tasks as $task) {
            try {
                $task();
            } catch (\Throwable $e) {
                //刷新失败只是这次没更新，旧数据还在
            }
        }
    }

    private static function refresh(string $name, string $key, int $fresh, callable $fetch, ?callable $obsolete): void
    {
        $lock = self::lock($key);
        if ($lock === null) {
            return;
        }
        try {
            //拿到锁时别的请求可能已经刷新过、或刚失败过
            $entry = self::read($key, self::reset($name)['at']);
            $now = microtime(true);
            if ($entry !== null && ($now - $entry['at'] < $fresh || $now < $entry['retry'])) {
                return;
            }
            $started = microtime(true);
            try {
                $data = $fetch();
            } catch (\Throwable $e) {
                if ($obsolete !== null && $obsolete($e)) {
                    self::delete($key);
                } elseif ($entry !== null) {
                    self::write($name, $key, $entry['data'], $entry['at'], microtime(true) + self::RETRY);
                }
                return;
            }
            self::write($name, $key, $data, $started);
        } finally {
            self::unlock($lock);
        }
    }

    private static function key(string $name, array $scope): string
    {
        return $name . '-' . substr(hash('sha256', (string)json_encode($scope)), 0, 24);
    }

    private static function dir(): string
    {
        return BASE_PATH . self::DIR;
    }

    /**
     * @param string $name
     * @return array{at: float, hold: float}
     */
    private static function reset(string $name): array
    {
        $raw = @file_get_contents(self::dir() . $name . '.reset');
        $data = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
        return [
            "at" => is_array($data) && is_numeric($data['at'] ?? null) ? (float)$data['at'] : 0.0,
            "hold" => is_array($data) && is_numeric($data['hold'] ?? null) ? (float)$data['hold'] : 0.0
        ];
    }

    /**
     * @param string $key
     * @param float $resetAt 早于这个时间取得的数据已经作废
     * @return array{at: float, retry: float, data: mixed}|null
     */
    private static function read(string $key, float $resetAt): ?array
    {
        $raw = @file_get_contents(self::dir() . $key . '.json');
        if (!is_string($raw) || $raw === '') {
            return null;
        }
        $entry = json_decode($raw, true);
        if (!is_array($entry) || !is_numeric($entry['at'] ?? null) || !array_key_exists('data', $entry)) {
            return null;
        }
        $at = (float)$entry['at'];
        //时间在未来的（服务器时间被往回调过）当作没有
        if ($at <= $resetAt || $at > microtime(true) + 60) {
            return null;
        }
        return ["at" => $at, "retry" => is_numeric($entry['retry'] ?? null) ? (float)$entry['retry'] : 0.0, "data" => $entry['data']];
    }

    private static function write(string $name, string $key, mixed $data, float $at, float $retry = 0.0): void
    {
        //取数据期间这类缓存被作废了：取到的可能是作废之前的状态，不能存
        if ($at <= self::reset($name)['at']) {
            return;
        }
        $json = json_encode(["at" => $at, "retry" => $retry, "data" => $data], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_PRESERVE_ZERO_FRACTION);
        if (is_string($json)) {
            self::put(self::dir() . $key . '.json', $json);
        }
    }

    private static function delete(string $key): void
    {
        @unlink(self::dir() . $key . '.json');
    }

    /**
     * 先写临时文件再改名：别的请求要么读到旧的一整份，要么读到新的一整份
     * @param string $file
     * @param string $contents
     * @return bool
     */
    public static function put(string $file, string $contents): bool
    {
        $dir = dirname($file);
        if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
            return false;
        }
        $tmp = $dir . '/.' . basename($file) . '.' . str_replace('.', '', uniqid((string)getmypid(), true)) . '.tmp';
        if (@file_put_contents($tmp, $contents) !== strlen($contents)) {
            @unlink($tmp);
            return false;
        }
        if (!@rename($tmp, $file)) {
            @unlink($tmp);
            return false;
        }
        return true;
    }

    /**
     * 回应头 X-Store-Cache 标明这次用的是哪种数据（hit / stale / miss / fallback / busy），排查问题用，不含任何账户信息
     * @param string $name
     * @param string $state
     */
    public static function mark(string $name, string $state): void
    {
        if (!headers_sent()) {
            header("X-Store-Cache: {$name}={$state}", false);
        }
    }
}
