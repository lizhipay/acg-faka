<?php
declare(strict_types=1);

namespace App\Util;

class Opcache
{

    /**
     * 废除列表
     * @var array
     */
    public static array $invalidate = [];


    /**
     * 重置OP缓存
     */
    public static function reset(): void
    {
        if (\Kernel\Util\Context::get(\Kernel\Consts\Base::OPCACHE)) {
            opcache_reset();
        }
    }

    /**
     * 废除脚本缓存
     * @param string ...$file
     */
    public static function invalidate(string ...$file): void
    {
        if (\Kernel\Util\Context::get(\Kernel\Consts\Base::OPCACHE)) {
            foreach ($file as $f) {
                opcache_invalidate($f, true);
            }
        }
    }

    /**
     * 读取前用：只有磁盘上的文件比缓存里的新时才废除（opcache_invalidate 不强制时会比对修改时间），
     * 文件没变就什么都不做。强制废除每次都把旧字节码记成浪费的共享内存，攒满了 OPcache 会整体重启。
     * 关闭了 validate_timestamps 的环境里 PHP 无法比对，会照旧直接废除
     * @param string ...$file
     */
    public static function refresh(string ...$file): void
    {
        if (\Kernel\Util\Context::get(\Kernel\Consts\Base::OPCACHE) && function_exists('opcache_invalidate')) {
            foreach ($file as $f) {
                opcache_invalidate($f, false);
            }
        }
    }
}