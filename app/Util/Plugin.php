<?php
declare(strict_types=1);

namespace App\Util;

use Kernel\Exception\JSONException;

/**
 * Class Plugin
 * @package App\Util
 */
class Plugin
{
    /**
     * @param string $pluginName
     * @param string $db
     * @param string $key
     * @param mixed $value
     * @param int $expire
     * @param bool $cli
     * @throws JSONException
     */
    public static function setCache(string $pluginName, string $db, string $key, mixed $value, int $expire = 0, bool $cli = false): void
    {
        $path = BASE_PATH . '/app/Plugin/' . $pluginName . '/Db/';
        $db = $path . $db . ".php";
        if (!is_dir($path)) {
            mkdir($path, 0777, true);
        }
        $data = [];
        if (file_exists($db)) {
            $data = (array)File::codeLoad($db, $cli);
        }

        $data[$key] = serialize([
            'data' => $value,
            'expire' => $expire == 0 ? 0 : time() + $expire
        ]);
        setConfig($data, $db);
    }

    /**
     * @param string $pluginName
     * @param string $db
     * @param string $key
     * @param bool $cli
     * @return mixed
     * @throws JSONException
     */
    public static function getCache(string $pluginName, string $db, string $key, bool $cli = false): mixed
    {
        $path = BASE_PATH . '/app/Plugin/' . $pluginName . '/Db/' . $db . ".php";

        if (!file_exists($path)) {
            return null;
        }

        $data = (array)File::codeLoad($path, $cli);

        if (!isset($data[$key])) {
            return null;
        }

        $unserialize = unserialize($data[$key]);
        if ($unserialize['expire'] != 0 && $unserialize['expire'] < time()) {
            self::delCache($pluginName, $db, $key);
            return null;
        }

        return $unserialize['data'];
    }

    /**
     * @param string $pluginName
     * @param string $db
     * @param bool $cli
     * @return array
     * @throws JSONException
     */
    public static function getCaches(string $pluginName, string $db, bool $cli = false): array
    {
        $path = BASE_PATH . '/app/Plugin/' . $pluginName . '/Db/' . $db . ".php";
        if (!file_exists($path)) {
            return [];
        }
        $data = (array)File::codeLoad($path, $cli);
        $success = [];
        foreach ($data as $key => $val) {
            $unserialize = unserialize($val);
            if ($unserialize['expire'] != 0 && (int)$unserialize['expire'] < time()) {
                self::delCache($pluginName, $db, $key);
                continue;
            }
            $success[$key] = $unserialize['data'];
        }
        return $success;
    }

    /**
     * @throws JSONException
     */
    public static function delCache(string $pluginName, string $db, string $key, bool $cli = false): void
    {
        $path = BASE_PATH . '/app/Plugin/' . $pluginName . '/Db/' . $db . ".php";
        if (!file_exists($path)) {
            return;
        }
        $data = (array)File::codeLoad($path, $cli);
        unset($data[$key]);

        if (count($data) == 0) {
            unlink($path);
            return;
        }

        setConfig($data, $path, true);
    }

    /**
     * @param string $pluginName
     * @param string $db
     */
    public static function clearCache(string $pluginName, string $db)
    {
        $path = BASE_PATH . '/app/Plugin/' . $pluginName . '/Db/' . $db . ".php";
        if (!file_exists($path)) {
            return;
        }
        unlink($path);
    }


    /**
     * @param string $pluginName
     * @param bool $cache
     * @return array
     */
    public static function getConfig(string $pluginName, bool $cache = true): array
    {
        $path = BASE_PATH . '/app/Plugin/' . $pluginName . '/Config/Config.php';
        if (!file_exists($path)) {
            return [];
        }

        if (!$cache) {
            //写入方（setConfig）会强制废除缓存；这里只在文件比缓存新时才废除，不再每次重新编译（外挂常在每个请求里这样读设定）
            Opcache::refresh($path);
            return (array)require($path);
        }

        return (array)File::codeLoad($path);
    }

    /**
     * @param string $pluginName
     * @param string $key
     * @param string $value
     * @param bool $cache
     * @throws \Kernel\Exception\JSONException
     */
    public static function setConfig(string $pluginName, string $key, string $value, bool $cache = true): void
    {
        unlink(BASE_PATH . "/runtime/plugin/plugin.cache");
        $config = self::getConfig($pluginName, false);
        $config[$key] = urldecode((string)$value);
        setConfig($config, BASE_PATH . '/app/Plugin/' . $pluginName . '/Config/Config.php');
    }


    /**
     * @param string $pluginName
     * @return string
     */
    public static function getPluginLog(string $pluginName): string
    {
        $path = BASE_PATH . '/app/Plugin/' . $pluginName . '/runtime.log';
        return (string)file_get_contents($path);
    }

    /**
     * @param string $pluginName
     * @return bool
     */
    public static function ClearPluginLog(string $pluginName): bool
    {
        $path = BASE_PATH . '/app/Plugin/' . $pluginName . '/runtime.log';
        return unlink($path);
    }

    /**
     * @param string $pluginName
     * @param string $message
     */
    public static function log(string $pluginName, string $message): void
    {
        $path = BASE_PATH . '/app/Plugin/' . $pluginName . '/runtime.log';
        file_put_contents($path, "[" . Date::current() . "]:" . $message . PHP_EOL, FILE_APPEND);
    }
}