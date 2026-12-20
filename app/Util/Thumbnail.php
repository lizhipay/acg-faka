<?php
declare(strict_types=1);

namespace App\Util;

/**
 * 后台列表（商品图、分类图标）用的小缩略图。
 *
 * 列表里的图最大显示 44px，原图却常常是几百 KB 到几 MB。这里只处理本站上传目录里的 JPG、PNG、WebP、GIF：
 * 第一次显示时由生成接口用 GD 缩成短边 96px（2 倍屏够用），之后列表直接给静态文件地址。
 * 外链、SVG、动图、小图、太大的图一律照旧用原图。缩略图放在 /assets/cache/thumb（能直接访问，不经过 PHP），
 * 文件名是原图路径、大小、修改时间的哈希：原图换了内容就是另一张，不会拿到过期的。
 */
final class Thumbnail
{
    /** 缩略图短边（像素） */
    public const SIZE = 96;

    /** 只认这几个上传目录 */
    private const ROOTS = ['/assets/cache/general/', '/assets/cache/images/', '/assets/cache/user/'];

    private const DIR = '/assets/cache/thumb/';

    /** 原图本来就不大（字节）时不缩，直接用 */
    private const SMALL_BYTES = 24576;

    /** 超过这些限制的不缩：文件 20MB、单边 12000px、2500 万像素（GD 解码约需 宽×高×5 字节内存） */
    private const MAX_BYTES = 20971520;
    private const MAX_SIDE = 12000;
    private const MAX_PIXELS = 25000000;

    /** 缩略图规则变了就改这个，旧文件自然不再使用 */
    private const REVISION = 1;

    /** @var string[]|null 上传目录的真实路径（本次请求内只查一次） */
    private static ?array $roots = null;

    /**
     * 列表接口用：已经生成过的给静态文件地址；还没生成的给生成接口（第一次显示时生成）；
     * 不需要或不能缩的返回 null，前端照旧用原图
     * @param mixed $src 商品图、分类图标原来的地址
     * @return string|null
     */
    public static function url(mixed $src): ?string
    {
        $source = self::source($src);
        if ($source === null || $source['size'] <= self::SMALL_BYTES || !self::supported()) {
            return null;
        }
        [$file, $url] = self::target($source);
        if (is_file($file)) {
            return $url;
        }
        if (is_file($file . '.orig')) {
            return null;
        }
        return '/admin/api/thumb/image?src=' . rawurlencode($source['path']);
    }

    /**
     * 生成接口用：需要时生成缩略图，返回要跳转去的地址（缩略图，或不适合缩时的原图）；
     * 不是本站上传目录里的图片时返回 null
     * @param mixed $src
     * @return string|null
     */
    public static function make(mixed $src): ?string
    {
        $source = self::source($src);
        if ($source === null) {
            return null;
        }
        if ($source['size'] <= self::SMALL_BYTES || !self::supported()) {
            return $source['path'];
        }
        [$file, $url] = self::target($source);
        if (is_file($file)) {
            return $url;
        }
        $skip = $file . '.orig';
        if (is_file($skip)) {
            return $source['path'];
        }
        $result = self::render($source, $file);
        if ($result === null) {
            //动图、太大、读不出来：记下来，以后列表直接用原图，不再进这个接口
            StoreCache::put($skip, '');
        }
        return $result === true ? $url : $source['path'];
    }

    /**
     * 只接受站内相对路径：/assets/cache/{general,images,user}/…/名称.{png,jpg,jpeg,webp,gif}，
     * 每一段都不能以点开头；再用 realpath 确认真实位置仍在上传目录里（挡住 ../ 与指到外面的软链）
     * @param mixed $src
     * @return array{path: string, real: string, size: int, mtime: int}|null
     */
    private static function source(mixed $src): ?array
    {
        if (!is_string($src) || $src === '' || strlen($src) > 255) {
            return null;
        }
        $path = explode('#', explode('?', $src, 2)[0], 2)[0];
        if (!preg_match('#^/assets/cache/(?:general|images|user)/(?:[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}/){0,6}[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}\.(?:png|jpe?g|webp|gif)$#iD', $path)
            || str_contains($path, '..')) {
            return null;
        }
        $real = realpath(BASE_PATH . ltrim($path, '/'));
        if ($real === false || !is_file($real)) {
            return null;
        }
        if (self::$roots === null) {
            self::$roots = array_values(array_filter(array_map(static fn(string $root) => realpath(BASE_PATH . ltrim($root, '/')), self::ROOTS)));
        }
        foreach (self::$roots as $base) {
            if (str_starts_with($real, $base . DIRECTORY_SEPARATOR)) {
                $stat = @stat($real);
                return is_array($stat) ? ["path" => $path, "real" => $real, "size" => (int)$stat['size'], "mtime" => (int)$stat['mtime']] : null;
            }
        }
        return null;
    }

    /**
     * @param array $source
     * @return array{0: string, 1: string} [磁盘路径, 网址]
     */
    private static function target(array $source): array
    {
        $hash = sha1(implode('|', [$source['path'], $source['size'], $source['mtime'], self::SIZE, self::REVISION]));
        $relative = self::DIR . self::SIZE . '/' . substr($hash, 0, 2) . '/' . $hash . '.' . self::format($source['path']);
        return [BASE_PATH . ltrim($relative, '/'), $relative];
    }

    /**
     * 有 WebP 就出 WebP（体积最小、保留透明）；没有时 JPG 原图出 JPG，其余出 PNG（保留透明）
     * @param string $path
     * @return string
     */
    private static function format(string $path): string
    {
        if (function_exists('imagewebp')) {
            return 'webp';
        }
        return in_array(strtolower(pathinfo($path, PATHINFO_EXTENSION)), ['jpg', 'jpeg'], true) ? 'jpg' : 'png';
    }

    private static function supported(): bool
    {
        return function_exists('imagecreatetruecolor') && function_exists('imagecopyresampled');
    }

    /**
     * @param array $source
     * @param string $file
     * @return bool|null true 生成好了；null 这张图不适合缩（以后都用原图）；false 这次没写成（下次再试）
     */
    private static function render(array $source, string $file): ?bool
    {
        if ($source['size'] > self::MAX_BYTES) {
            return null;
        }
        $info = @getimagesize($source['real']);
        if (!is_array($info)) {
            return null;
        }
        $width = (int)$info[0];
        $height = (int)$info[1];
        $type = (int)$info[2];
        if ($width < 1 || $height < 1 || $width > self::MAX_SIDE || $height > self::MAX_SIDE || $width * $height > self::MAX_PIXELS
            || min($width, $height) <= self::SIZE) {
            return null;
        }
        $loader = [
            IMAGETYPE_JPEG => 'imagecreatefromjpeg',
            IMAGETYPE_PNG => 'imagecreatefrompng',
            IMAGETYPE_GIF => 'imagecreatefromgif',
            IMAGETYPE_WEBP => 'imagecreatefromwebp',
        ][$type] ?? null;
        if ($loader === null || !function_exists($loader) || self::animated($source['real'], $type)
            || !UploadGuard::ensureMemory($width * $height)) {
            return null;
        }
        $image = @$loader($source['real']);
        if (!$image) {
            return null;
        }
        if ($type === IMAGETYPE_JPEG) {
            //浏览器显示原图时会按 EXIF 方向摆正，GD 不会：先把方向套进像素，缩略图才不会横躺
            $image = UploadGuard::applyOrientation($image, UploadGuard::jpegOrientation($source['real']));
            $width = imagesx($image);
            $height = imagesy($image);
        }
        if (!imageistruecolor($image)) {
            imagepalettetotruecolor($image);
        }

        //短边缩到 SIZE，长边最多 4 倍，宽高比不变
        $scale = min(self::SIZE / min($width, $height), self::SIZE * 4 / max($width, $height));
        $w = max(1, (int)round($width * $scale));
        $h = max(1, (int)round($height * $scale));
        $thumb = imagecreatetruecolor($w, $h);
        $format = self::format($source['path']);
        if ($format === 'jpg') {
            imagefill($thumb, 0, 0, (int)imagecolorallocate($thumb, 255, 255, 255));
        } else {
            imagealphablending($thumb, false);
            imagesavealpha($thumb, true);
            imagefill($thumb, 0, 0, (int)imagecolorallocatealpha($thumb, 0, 0, 0, 127));
        }
        $copied = imagecopyresampled($thumb, $image, 0, 0, 0, 0, $w, $h, $width, $height);
        imagedestroy($image);
        if (!$copied) {
            imagedestroy($thumb);
            return null;
        }

        $dir = dirname($file);
        if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
            imagedestroy($thumb);
            return false;
        }
        $tmp = $dir . '/.' . basename($file) . '.' . str_replace('.', '', uniqid((string)getmypid(), true)) . '.tmp';
        $written = match ($format) {
            'webp' => @imagewebp($thumb, $tmp, 82),
            'jpg' => @imagejpeg($thumb, $tmp, 85),
            default => @imagepng($thumb, $tmp, 6),
        };
        imagedestroy($thumb);
        //先写临时文件再改名：别的请求不会读到写了一半的图
        if (!$written || !is_file($tmp) || filesize($tmp) < 1 || !@rename($tmp, $file)) {
            @unlink($tmp);
            return false;
        }
        return true;
    }

    /**
     * 动图缩成一帧就不动了：GIF 多于一帧、带动画的 WebP、APNG 都照旧用原图
     * @param string $path
     * @param int $type
     * @return bool
     */
    private static function animated(string $path, int $type): bool
    {
        if ($type === IMAGETYPE_GIF) {
            return self::gifFrames((string)@file_get_contents($path)) > 1;
        }
        $head = (string)@file_get_contents($path, false, null, 0, 65536);
        if ($type === IMAGETYPE_WEBP) {
            return substr($head, 12, 4) === 'VP8X' && (ord($head[20] ?? "\0") & 0x02) === 0x02;
        }
        if ($type === IMAGETYPE_PNG) {
            $actl = strpos($head, 'acTL');
            $idat = strpos($head, 'IDAT');
            return $actl !== false && ($idat === false || $actl < $idat);
        }
        return false;
    }

    /**
     * 按 GIF 的块结构数图像帧（数到 2 就停）；结构不对时按已数到的算
     * @param string $data
     * @return int
     */
    private static function gifFrames(string $data): int
    {
        $length = strlen($data);
        if ($length < 13) {
            return 0;
        }
        $pos = 13;
        $packed = ord($data[10]);
        if ($packed & 0x80) {
            $pos += 3 * (2 << ($packed & 0x07));
        }
        $frames = 0;
        while ($pos < $length) {
            $block = ord($data[$pos]);
            if ($block === 0x2C) {
                if (++$frames > 1 || $pos + 10 > $length) {
                    break;
                }
                $local = ord($data[$pos + 9]);
                $pos += 10 + (($local & 0x80) ? 3 * (2 << ($local & 0x07)) : 0) + 1;
            } elseif ($block === 0x21) {
                $pos += 2;
            } else {
                break;
            }
            //跳过数据子块：每块开头一个字节是长度，长度 0 表示结束
            while ($pos < $length && ($size = ord($data[$pos])) !== 0) {
                $pos += $size + 1;
            }
            $pos++;
        }
        return $frames;
    }
}
