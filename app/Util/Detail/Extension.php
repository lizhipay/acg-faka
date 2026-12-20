<?php
declare(strict_types=1);

namespace App\Util\Detail;

/**
 * 详情抽屉的插件附加数据（Hook::ADMIN_API_USER_DETAIL / Hook::ADMIN_API_COMMODITY_DETAIL）。
 *
 * 订阅方签名：function (int $id, array &$ext, array $data, bool $owner)，把自己的数据放进 $ext['插件名']，
 * 前端抽屉扩充里的 api.ext 就是这一份。$data 是抽屉本身的数据（只读副本）。
 * 插件抛错时，它之前的插件放进来的数据照常带走；塞了编不成 JSON 的东西就整份插件数据都不带。抽屉本身照常打开。
 */
final class Extension
{
    /**
     * @return array|\stdClass 空的时候是对象，前端拿到的永远是 {}
     */
    public static function collect(int $point, int $id, array $data, bool $owner): array|\stdClass
    {
        $ext = [];
        try {
            hook($point, $id, $ext, $data, $owner);
        } catch (\Throwable $e) {
            //出错的插件之前已经放进来的数据照样带走；它和排在它后面的插件这次就没有数据
            debug(sprintf('[detail-ext] hook 0x%X failed: %s', $point, $e->getMessage()));
        }
        if (!is_array($ext) || $ext === []) {
            return new \stdClass();
        }
        if (json_encode($ext) === false) {
            debug(sprintf('[detail-ext] hook 0x%X returned data that cannot be encoded as JSON', $point));
            return new \stdClass();
        }
        return $ext;
    }
}
