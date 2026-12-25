<?php
declare(strict_types=1);

namespace App\Util;

use Kernel\Exception\JSONException;

/**
 * Stored credentials of plugins and payment gateways never travel to the browser with their settings form:
 * the form gets an empty field plus the fact that something is stored, an untouched empty field keeps the
 * stored value, and reading one back takes the admin's login password.
 *
 * What counts as a credential follows from the field name, the type the form declares for it and the stored
 * value: "mask_secret" is a switch, not a secret. Identifiers (*_id) and public keys stay visible.
 */
final class ConfigSecret
{
    /** Stands in for a stored credential wherever a form script only wants to know that there is one */
    public const HIDDEN = '••••••••';

    /** A field of one of these types is a choice or a file, whatever its name says */
    private const OPEN_TYPES = [
        'switch', 'select', 'radio', 'checkbox', 'number', 'image', 'file', 'date', 'treeselect', 'treecheckbox', 'explain', 'html',
    ];

    /** Name segments that say nothing about which service an address belongs to */
    private const GENERIC_SEGMENTS = ['api', 'app', 'url', 'base', 'gateway', 'server', 'proxy', 'host', 'domain', 'endpoint'];

    public static function isSecret(string $name): bool
    {
        $name = self::normalize($name);
        if ($name === '' || preg_match('/(^|_)(pub|public|publishable)(_|key|$)|(^|_)id$/', $name)) {
            return false;
        }
        return preg_match(
            '/(^|_)(auth|auth_code|authorization|pass|passphrase|passcode|pwd|salt|signature|pem|private|cookies?|credentials?)\d*$'
            . '|(key|secret|token|password|passwd|pwd)(_?\d+)?$'
            . '|(^|_)(api_?key|(app|api|client|access)_?secret|secret_?key|private_?key|access_?token)_'
            . '|(^|_)(api|app|secret|access|private)_?keys$/',
            $name
        ) === 1;
    }

    /**
     * What the plugin's own form says about its fields: name => [type, default]. Submit.php is an array; Submit.js
     * is source the browser evaluates, so only what stands literally beside the name can be read here.
     */
    public static function fields(mixed $submit): array
    {
        $fields = [];
        if (is_array($submit)) {
            self::collectFields($submit, $fields);
            return $fields;
        }
        if (!is_string($submit) || !preg_match_all('/\bname\s*:\s*([\'"`])([A-Za-z][\w.-]*)\1/', $submit, $matches, PREG_OFFSET_CAPTURE)) {
            return $fields;
        }
        foreach ($matches[2] as $index => [$name, $offset]) {
            $after = substr($submit, $offset, 600);
            $start = max(0, $matches[0][$index][1] - 300);
            $before = substr($submit, $start, $matches[0][$index][1] - $start);
            $type = preg_match('/^[^{}]*?\btype\s*:\s*([\'"`])(\w+)\1/', $after, $match)
                || preg_match('/\btype\s*:\s*([\'"`])(\w+)\1[^{}]*$/', $before, $match) ? strtolower($match[2]) : '';
            $default = preg_match('/^[^{}]*?\bdefault\s*:\s*([\'"`])(.*?)\1/', $after, $match) ? $match[2] : '';
            if ($type !== '' || !isset($fields[$name])) {
                $fields[$name] = ['type' => $type, 'default' => $default];
            }
        }
        return $fields;
    }

    /**
     * Credentials stored in $config: name => declared type, '' for one the form does not declare.
     */
    public static function stored(array $config, array $fields): array
    {
        $names = [];
        foreach ($config as $name => $value) {
            $type = (string)($fields[$name]['type'] ?? '');
            if (
                is_string($name) && is_scalar($value) && self::isSecret($name) && !in_array($type, self::OPEN_TYPES, true)
                && !preg_match('/^(|0|1|on|off|yes|no|true|false)$/i', trim((string)$value))
            ) {
                $names[$name] = $type;
            }
        }
        return $names;
    }

    /**
     * $config without its credentials, for the browser.
     */
    public static function mask(array $config, array $fields): array
    {
        return array_replace($config, array_fill_keys(array_keys(self::stored($config, $fields)), ''));
    }

    /**
     * The form for the browser, with no credentials among its defaults.
     */
    public static function maskForm(mixed $submit, array $config, array $fields): mixed
    {
        return is_array($submit) ? self::blankDefaults($submit, self::stored($config, $fields)) : $submit;
    }

    /**
     * Puts the stored credentials back where the form sent none. A credential goes away only when its name is in $cleared.
     * A service address can only change together with its credentials.
     *
     * @throws JSONException
     */
    public static function restore(array $input, array $config, array $fields, array $cleared = []): array
    {
        $carried = [];
        $stored = array_keys(self::stored($config, $fields));
        foreach ($stored as $name) {
            $value = $input[$name] ?? '';
            $empty = is_scalar($value) && in_array(trim((string)$value), ['', self::HIDDEN], true);
            if ($empty && !in_array($name, $cleared, true)) {
                $carried[] = $name;
                if (array_key_exists($name, $input)) {
                    $input[$name] = $config[$name];
                }
            }
        }

        foreach ($input as $name => $value) {
            $previous = $config[$name] ?? $fields[$name]['default'] ?? '';
            if (
                self::isEndpoint((string)$name) && is_scalar($value) && is_scalar($previous)
                && array_diff(self::hosts((string)$value), self::hosts((string)$previous)) !== []
                && array_intersect(self::belonging((string)$name, $stored), $carried) !== []
            ) {
                throw new JSONException('更换接口地址时，请重新填写密钥，或先点密钥旁的「查看」');
            }
        }
        return $input;
    }

    /**
     * Forms send what was typed, character for character. The legacy urldecode() on saving would turn the "+" of such a
     * credential into a space, which nobody can see any more once the value is hidden.
     */
    public static function isLiteral(string $name, array $fields): bool
    {
        return self::isSecret($name) && in_array($fields[$name]['type'] ?? '', ['input', 'text', 'password', 'textarea'], true);
    }

    private static function collectFields(array $schema, array &$fields): void
    {
        if (isset($schema['name'], $schema['type']) && is_string($schema['name']) && is_string($schema['type'])) {
            $default = $schema['default'] ?? '';
            $fields[trim($schema['name'])] = [
                'type' => strtolower(trim($schema['type'])),
                'default' => is_scalar($default) ? (string)$default : '',
            ];
        }
        foreach ($schema as $item) {
            is_array($item) && self::collectFields($item, $fields);
        }
    }

    private static function blankDefaults(array $schema, array $stored): array
    {
        foreach ($schema as $key => $item) {
            if (is_array($item)) {
                $schema[$key] = self::blankDefaults($item, $stored);
            }
        }
        if (isset($schema['default']) && is_string($schema['name'] ?? null) && isset($stored[trim($schema['name'])])) {
            $schema['default'] = '';
        }
        return $schema;
    }

    /** appKey, AppKey, app-key and app.key all read as app_key */
    private static function normalize(string $name): string
    {
        return strtolower((string)preg_replace(['/(?<=[a-z0-9])(?=[A-Z])/', '/[.\-]+/'], '_', trim($name)));
    }

    /** An address requests are sent to, as opposed to one of the shop's own pages */
    private static function isEndpoint(string $name): bool
    {
        $name = self::normalize($name);
        return preg_match('/(^|_)(url|api|gateway|endpoint|base|host|domain|server|proxy)$/', $name) === 1
            && preg_match(
                '/^(site|web|home|shop|success|return|redirect|jump|notify|callback|webhook|wap|http|listen|manual|geo|custom|download|official|contact'
                . '|group|share|help|doc|docs|about|privacy|terms|demo|video|music|logo|icon|image|avatar|banner|cover|background)(_|$)/',
                $name
            ) !== 1;
    }

    /**
     * Host and port of every address in the value; some fields take a list. Read the way browsers and cURL do:
     * a backslash is a slash, and the scheme may be missing.
     */
    private static function hosts(string $value): array
    {
        $hosts = [];
        foreach (preg_split('/[\s,;|]+/', strtolower(str_replace('\\', '/', $value)), -1, PREG_SPLIT_NO_EMPTY) ?: [] as $address) {
            $address = (string)preg_replace(['#^([a-z][a-z0-9+.-]*:)?/+#', '#[/?\#].*$#s'], '', $address);
            $at = strrpos($address, '@');
            $hosts[] = (string)preg_replace('/:(80|443)$/', '', $at === false ? $address : substr($address, $at + 1));
        }
        return array_filter($hosts, static fn(string $host): bool => $host !== '');
    }

    /** The credentials an address goes with: those sharing its first name segment, or all of them when that says nothing */
    private static function belonging(string $endpoint, array $names): array
    {
        $segment = explode('_', self::normalize($endpoint))[0];
        if (in_array($segment, self::GENERIC_SEGMENTS, true)) {
            return $names;
        }
        $same = array_filter($names, static fn(string $name): bool => explode('_', self::normalize($name))[0] === $segment);
        return $same !== [] ? $same : $names;
    }
}
