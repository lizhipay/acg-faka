<?php
declare(strict_types=1);

namespace App\Util;

use Kernel\Exception\JSONException;

/**
 * MCP 访问秘钥（config/mcp.php）的读取与生成。
 *
 * 开发者中心（Admin\Api\Mcp）和 Claude 插件的「一键接入」共用这一份：同一个文件、同一种秘钥格式、同一套写法。
 * 这里不做权限判断，由调用方负责（开发者中心只给站长）。
 *
 * @package App\Util
 */
class McpAccess
{
    /**
     * MCP 端点路径（AdminEntrance 只对 /admin/mcp/* 放行安全入口门禁）
     */
    public const ENDPOINT = "/admin/mcp/server";

    /**
     * @return string
     */
    public static function path(): string
    {
        return BASE_PATH . "/config/mcp.php";
    }

    /**
     * @return array {access_key, enabled, key_version, created_at}
     */
    public static function config(): array
    {
        return (array)config("mcp");
    }

    /**
     * 当前的访问秘钥；还没有时返回 null，$create=true 时先生成一把（同时启用接口）
     * @param bool $create
     * @return string|null
     * @throws JSONException
     */
    public static function key(bool $create = false): ?string
    {
        $key = (string)(self::config()['access_key'] ?? "");
        if ($key !== "") {
            return $key;
        }
        return $create ? (string)self::generate()['access_key'] : null;
    }

    /**
     * 接口是否启用：停用时即使秘钥正确也会被拒绝
     * @return bool
     */
    public static function enabled(): bool
    {
        return (bool)(self::config()['enabled'] ?? false);
    }

    /**
     * @return string
     */
    public static function endpointPath(): string
    {
        return self::ENDPOINT;
    }

    /**
     * 生成新秘钥并启用接口，旧秘钥立即失效
     * @return array 写入的配置
     * @throws JSONException
     */
    public static function generate(): array
    {
        $data = [
            "access_key" => bin2hex(random_bytes(32)),
            "enabled" => true,
            "key_version" => (int)(self::config()['key_version'] ?? 0) + 1,
            "created_at" => Date::current(),
        ];
        self::write($data);
        return $data;
    }

    /**
     * 合并写入 config/mcp.php（权限 0600），并更新本次请求里 config() 的缓存，后面再读到的就是新值
     * @param array $data
     * @return void
     * @throws JSONException
     */
    public static function write(array $data): void
    {
        $path = self::path();
        $merged = array_replace(self::config(), $data);
        setConfig($data, $path);
        @chmod($path, 0600);
        Opcache::invalidate($path);
        \Kernel\Util\Context::set("config_mcp", $merged);
    }
}
