<?php
declare(strict_types=1);

namespace App\Util;

/**
 * Custom order fields of goods that come from a merchant or an upstream shop, as plain text.
 */
final class WidgetText
{
    private const TYPES = ['text', 'password', 'number', 'select', 'textarea', 'checkbox', 'radio', 'custom'];

    /**
     * For storing. The pattern stays as written: only the server uses it, to check the answer.
     */
    public static function store(string $json): string
    {
        return (string)json_encode(self::fields(json_decode($json, true), true), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /**
     * For showing.
     */
    public static function show(mixed $fields): array
    {
        return self::fields($fields, false);
    }

    private static function fields(mixed $fields, bool $keepPattern): array
    {
        $plain = [];
        foreach (is_array($fields) ? $fields : [] as $field) {
            if (!is_array($field)) {
                continue;
            }
            foreach ($field as $key => $value) {
                $value = is_scalar($value) ? (string)$value : '';
                if ($key === 'regex') {
                    $field[$key] = $keepPattern || strpbrk($value, '<>"\'`') === false ? $value : '';
                } else {
                    $field[$key] = self::plain($value);
                }
            }
            if (!in_array($field['type'] ?? '', self::TYPES, true)) {
                $field['type'] = 'text';
            }
            $plain[] = $field;
        }
        return $plain;
    }

    private static function plain(string $value): string
    {
        return strtr(strip_tags($value), ['<' => '＜', '>' => '＞', '"' => '”', "'" => '’', '`' => '’']);
    }
}
