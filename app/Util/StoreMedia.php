<?php
declare(strict_types=1);

namespace App\Util;

use App\Service\App;
use Kernel\Exception\JSONException;

/**
 * 评论截图在后台与应用商店之间的进出：转发前先在本地检查一遍，商店回来的数据一律按固定白名单整理
 */
final class StoreMedia
{
    public const MAX_IMAGES = 4;
    private const MAX_BYTES = 1200000;
    private const MIN_SIDE = 32;
    private const MAX_SIDE = 2560;
    private const MAX_PIXELS = 6500000;

    /**
     * 返回不带前缀的 base64；检查规则与商店一致，不合格的文件不会离开本站
     *
     * @throws JSONException
     */
    public static function image(mixed $value): string
    {
        if (!is_string($value) || $value === '') {
            throw new JSONException("只支持 PNG、JPEG、WebP 图片");
        }
        $declared = null;
        if (preg_match('~^data:(image/(?:png|jpeg|webp));base64,~i', $value, $prefix)) {
            $declared = strtolower($prefix[1]);
            $value = substr($value, strlen($prefix[0]));
        }
        if (strlen($value) > 4 * intdiv(self::MAX_BYTES + 2, 3)) {
            throw new JSONException("图片太大了，请压缩后再上传");
        }
        if (preg_match('~[^A-Za-z0-9+/=]~', $value)) {
            throw new JSONException("只支持 PNG、JPEG、WebP 图片");
        }
        $bytes = base64_decode($value, true);
        if ($bytes === false || $bytes === '') {
            throw new JSONException("只支持 PNG、JPEG、WebP 图片");
        }
        if (strlen($bytes) > self::MAX_BYTES) {
            throw new JSONException("图片太大了，请压缩后再上传");
        }
        $info = @getimagesizefromstring($bytes);
        if (!$info || !in_array($info[2], [IMAGETYPE_PNG, IMAGETYPE_JPEG, IMAGETYPE_WEBP], true)
            || ($declared !== null && $declared !== $info['mime'])) {
            throw new JSONException("只支持 PNG、JPEG、WebP 图片");
        }
        if (min($info[0], $info[1]) < self::MIN_SIDE || max($info[0], $info[1]) > self::MAX_SIDE
            || $info[0] * $info[1] > self::MAX_PIXELS) {
            throw new JSONException("图片的宽和高须介于 32～2560 像素");
        }
        return $value;
    }

    /**
     * 发言时的 images：最多 4 个不重复的 id，逗号分隔或数组
     *
     * @return int[]
     * @throws JSONException
     */
    public static function ids(mixed $value): array
    {
        if ($value === null || $value === '' || $value === []) {
            return [];
        }
        $parts = is_array($value) ? array_values($value) : (is_string($value) ? explode(',', $value) : null);
        if ($parts === null || count($parts) > self::MAX_IMAGES) {
            throw new JSONException("一则评论最多附 4 张图片");
        }
        $ids = [];
        foreach ($parts as $part) {
            $part = is_scalar($part) ? trim((string)$part) : '';
            if (!preg_match('/^[1-9][0-9]{0,9}$/D', $part) || in_array((int)$part, $ids, true)) {
                throw new JSONException("参数错误");
            }
            $ids[] = (int)$part;
        }
        return $ids;
    }

    /** 上传结果；结构不对就当作商店没有正常响应 */
    public static function upload(array $data): array
    {
        $image = self::one($data);
        if ($image === null) {
            throw new JSONException("应用商店暂时无法连接", App::SOCIAL_UNAVAILABLE);
        }
        return $image;
    }

    /** 一条留言的图片；格式不对的项目直接丢掉 */
    public static function images(mixed $value): array
    {
        $images = [];
        foreach (is_array($value) ? $value : [] as $row) {
            if (count($images) >= self::MAX_IMAGES) {
                break;
            }
            $image = is_array($row) ? self::one($row) : null;
            if ($image !== null) {
                $images[] = $image;
            }
        }
        return $images;
    }

    private static function one(array $row): ?array
    {
        $id = $row['id'] ?? null;
        $width = $row['width'] ?? null;
        $height = $row['height'] ?? null;
        $url = is_string($row['url'] ?? null) && strlen($row['url']) <= 512 ? ServiceLink::safeUrl($row['url']) : '';
        if (!is_int($id) || $id <= 0 || !is_int($width) || !is_int($height)
            || $width < 1 || $width > 4096 || $height < 1 || $height > 4096 || !$url) {
            return null;
        }
        return [
            'id' => $id,
            'url' => $url,
            'width' => $width,
            'height' => $height,
            'pending' => ($row['pending'] ?? false) === true,
            'removable' => ($row['removable'] ?? false) === true,
        ];
    }
}
