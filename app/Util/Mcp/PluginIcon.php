<?php
declare(strict_types=1);

namespace App\Util\Mcp;

use Kernel\Exception\JSONException;

/**
 * create_plugin 的图标：校验调用方给的图片，或直接读本机插件目录里的 icon.png。
 *
 * 只认「类型目录/插件标识/icon.png（或 Icon.png）」这一个位置，不接受任何调用方给的路径：
 * 插件目录的真实路径必须就在该类型目录下，图标不能是软链接、真实路径必须就在插件目录里；
 * 内容按商店同一套要求检查（PNG/JPG/GIF/WebP，≤2MB，边长 16～2048）。
 *
 * @package App\Util\Mcp
 */
final class PluginIcon
{
    /**
     * 插件目录里认的文件名
     */
    public const NAMES = ["icon.png", "Icon.png"];

    /**
     * 体积上限（商店 IconUpload::MAX_BYTES）
     */
    public const MAX_BYTES = 2 * 1024 * 1024;

    /**
     * 边长范围（商店 IconUpload）
     */
    private const MIN_SIDE = 16;
    private const MAX_SIDE = 2048;

    /**
     * 商店接受的图片类型
     */
    private const TYPES = [IMAGETYPE_PNG, IMAGETYPE_JPEG, IMAGETYPE_GIF, IMAGETYPE_WEBP];

    /**
     * 读本机插件目录里的图标
     * @param string $pluginKey 已按 plugin_key 规则校验过
     * @param int $type 0=通用扩展 1=支付扩展 2=网站模版
     * @return string 图片原始内容
     * @throws JSONException
     */
    public static function fromPlugin(string $pluginKey, int $type): string
    {
        $base = Toolset::DIRS[$type] ?? null;
        if ($base === null || !preg_match('/^[A-Za-z][A-Za-z0-9_]{3,31}$/D', $pluginKey)) {
            throw new JSONException("plugin_key 或 type 不正确，无法定位插件目录");
        }
        $relative = "{$base}/{$pluginKey}";
        $root = realpath(BASE_PATH . "/" . $base);
        $dir = realpath(BASE_PATH . "/" . $relative);
        if ($root === false || $dir === false || !is_dir($dir) || dirname($dir) !== $root) {
            throw new JSONException("本机没有插件目录 {$relative}，请先把插件放在这里（文件夹名要和 plugin_key 完全一致），或改用 icon_base64");
        }

        foreach (self::NAMES as $name) {
            $file = $dir . DIRECTORY_SEPARATOR . $name;
            if (!is_link($file) && !file_exists($file)) {
                continue;
            }
            if (is_link($file)) {
                throw new JSONException("{$relative}/{$name} 是软链接，不能当作图标，请放一个真实的图片文件");
            }
            $real = realpath($file);
            if ($real === false || !is_file($real) || dirname($real) !== $dir) {
                throw new JSONException("{$relative}/{$name} 不是插件目录里的普通文件");
            }
            $size = filesize($real);
            if ($size === false || $size <= 0) {
                throw new JSONException("{$relative}/{$name} 是空文件");
            }
            if ($size > self::MAX_BYTES) {
                throw new JSONException("{$relative}/{$name} 超过 2MB，请压缩后再试");
            }
            $bytes = file_get_contents($real, false, null, 0, self::MAX_BYTES + 1);
            if (!is_string($bytes)) {
                throw new JSONException("{$relative}/{$name} 读取失败（检查文件权限）");
            }
            self::check($bytes);
            return $bytes;
        }
        throw new JSONException("{$relative}/ 里没有 icon.png（或 Icon.png），请先把图标放进去，或改用 icon_base64");
    }

    /**
     * 与商店同一套要求：PNG/JPG/GIF/WebP，≤2MB，边长 16～2048 像素
     * @param string $bytes
     * @return void
     * @throws JSONException
     */
    public static function check(string $bytes): void
    {
        if ($bytes === "") {
            throw new JSONException("图标是空的");
        }
        if (strlen($bytes) > self::MAX_BYTES) {
            throw new JSONException("图标超过 2MB，请压缩后再试");
        }
        $info = @getimagesizefromstring($bytes);
        if (!is_array($info) || !in_array((int)($info[2] ?? 0), self::TYPES, true)) {
            throw new JSONException("图标只支持 PNG、JPG、GIF、WebP 图片");
        }
        $width = (int)$info[0];
        $height = (int)$info[1];
        if ($width < self::MIN_SIDE || $height < self::MIN_SIDE || $width > self::MAX_SIDE || $height > self::MAX_SIDE) {
            throw new JSONException("图标边长要在 16～2048 像素之间（现在是 {$width}x{$height}），建议 512x512 的正方形");
        }
    }
}
