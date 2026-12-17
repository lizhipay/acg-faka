<?php
declare(strict_types=1);

namespace App\Util\Mcp;

use Kernel\Exception\JSONException;

/**
 * MCP 工具入参的校验与整理。
 *
 * 入参来自 AI 客户端的 JSON：数字可能写成字符串、布尔可能写成 0/1，这里统一收口；
 * 报错文案是给 AI 看的，要说清楚是哪个参数、该怎么改。
 *
 * @package App\Util\Mcp
 */
final class Args
{
    /**
     * base64 文本的长度上限（与后台评论的 base64 通道一致）
     */
    public const MAX_BASE64 = 8192;

    /**
     * 正整数编号：12 或 "12" 都行
     * @param array $args
     * @param string $key
     * @param bool $required 选填的没给时返回 0；给了但不合法照样报错
     * @return int
     * @throws JSONException
     */
    public static function id(array $args, string $key, bool $required = true): int
    {
        $value = $args[$key] ?? null;
        if ($value === null || $value === "") {
            if ($required) {
                throw new JSONException("缺少参数 {$key}");
            }
            return 0;
        }
        $id = 0;
        if (is_int($value)) {
            $id = $value;
        } elseif (is_float($value) && floor($value) === $value) {
            $id = (int)$value;
        } elseif (is_string($value) && preg_match('/^\d{1,10}$/D', trim($value))) {
            $id = (int)trim($value);
        }
        if ($id <= 0 || $id > 4294967295) {
            throw new JSONException("{$key} 必须是正整数");
        }
        return $id;
    }

    /**
     * 编号清单：数组 [1,2] 或 "1,2"，去重，最多 $max 个
     * @param array $args
     * @param string $key
     * @param int $max
     * @return int[]
     * @throws JSONException
     */
    public static function ids(array $args, string $key, int $max): array
    {
        $raw = $args[$key] ?? null;
        if (is_string($raw)) {
            $raw = $raw === "" ? [] : explode(",", $raw);
        }
        if (!is_array($raw) || $raw === []) {
            throw new JSONException("缺少参数 {$key}");
        }
        $ids = [];
        foreach (array_values($raw) as $value) {
            try {
                $id = self::id(["id" => is_string($value) ? trim($value) : $value], "id");
            } catch (JSONException) {
                throw new JSONException("{$key} 里只能是正整数");
            }
            $ids[$id] = $id;
        }
        if (count($ids) > $max) {
            throw new JSONException("{$key} 一次最多 {$max} 个");
        }
        return array_values($ids);
    }

    /**
     * 开关：true/false、1/0、"true"/"false"
     * @param array $args
     * @param string $key
     * @param bool $default 没给时的值
     * @return bool
     * @throws JSONException
     */
    public static function flag(array $args, string $key, bool $default): bool
    {
        $value = $args[$key] ?? null;
        if ($value === null || $value === "") {
            return $default;
        }
        if (is_bool($value)) {
            return $value;
        }
        if ($value === 1 || $value === 0) {
            return $value === 1;
        }
        if (is_string($value)) {
            $text = strtolower(trim($value));
            if (in_array($text, ["true", "1"], true)) {
                return true;
            }
            if (in_array($text, ["false", "0"], true)) {
                return false;
            }
        }
        throw new JSONException("{$key} 只能是 true 或 false");
    }

    /**
     * 分页：page 从 1 开始，limit 超过上限按上限
     * @param array $args
     * @param int $defaultLimit
     * @param int $maxLimit
     * @return int[] [page, limit]
     * @throws JSONException
     */
    public static function page(array $args, int $defaultLimit, int $maxLimit): array
    {
        $page = self::id($args, "page", false) ?: 1;
        $limit = self::id($args, "limit", false) ?: $defaultLimit;
        return [min($page, 10000), min($limit, $maxLimit)];
    }

    /**
     * 选填的短字符串（不整理内容，只去首尾空白）
     * @param array $args
     * @param string $key
     * @return string
     * @throws JSONException
     */
    public static function string(array $args, string $key): string
    {
        $value = $args[$key] ?? "";
        if (is_int($value) || is_float($value)) {
            $value = (string)$value;
        }
        if (!is_string($value)) {
            throw new JSONException("{$key} 必须是字符串");
        }
        return trim($value);
    }

    /**
     * 自由文本，整理规则与后台 base64 通道、商店一致：统一换行、去控制字符（保留换行）、连续空行最多一行、去首尾空白
     * @param string $raw
     * @return string
     */
    public static function text(string $raw): string
    {
        $text = str_replace(["\r\n", "\r"], "\n", $raw);
        $text = (string)preg_replace('/[\x{0}-\x{9}\x{B}-\x{1F}\x{7F}-\x{9F}]/u', '', $text);
        return trim((string)preg_replace("/\n{3,}/", "\n\n", $text));
    }

    /**
     * 文本参数：直接给 $key，或给 {$key}_base64（UTF-8 文字的 base64，与后台评论的 base64 通道同一规则），二选一
     * @param array $args
     * @param string $key
     * @return string|null 两个都没给时为 null
     * @throws JSONException
     */
    public static function textOrBase64(array $args, string $key): ?string
    {
        $field = $key . "_base64";
        $plain = $args[$key] ?? null;
        $encoded = $args[$field] ?? null;
        $hasPlain = $plain !== null && $plain !== "";
        $hasEncoded = $encoded !== null && $encoded !== "";
        if ($hasPlain && $hasEncoded) {
            throw new JSONException("{$key} 和 {$field} 只能给一个");
        }
        if ($hasEncoded) {
            $encoded = is_string($encoded) ? trim($encoded) : "";
            $raw = $encoded !== "" && strlen($encoded) <= self::MAX_BASE64 ? base64_decode($encoded, true) : false;
            if ($raw === false || !mb_check_encoding($raw, "UTF-8")) {
                throw new JSONException("{$field} 必须是 UTF-8 文字的标准 base64");
            }
            return self::text($raw);
        }
        if (!$hasPlain) {
            return null;
        }
        if (!is_string($plain)) {
            throw new JSONException("{$key} 必须是字符串");
        }
        return self::text($plain);
    }

    /**
     * 是否含四字节字符（表情符号等）：商店的插件表是 utf8mb3，存不下
     * @param string $text
     * @return bool
     */
    public static function hasFourByte(string $text): bool
    {
        return preg_match('/[^\x{0000}-\x{FFFF}]/u', $text) === 1;
    }
}
