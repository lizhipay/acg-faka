<?php
declare(strict_types=1);

namespace App\Util;

use App\Service\App;
use Kernel\Exception\JSONException;

final class StoreProfile
{
    private const MAX_IMAGE_BYTES = 1048576;
    private const STATES = ['none', 'active', 'rejected', 'reset'];
    private const CATEGORIES = ['ok', 'ad', 'abuse', 'sexual', 'political', 'impersonation', 'other'];

    public static function nickname(mixed $value): string
    {
        if (!is_string($value) || strlen($value) > 64 || !preg_match('/\S/u', trim($value))) {
            throw new JSONException("昵称不能为空且不能超过 64 个字节");
        }
        return trim($value);
    }

    public static function password(mixed $value): string
    {
        if (!is_string($value) || !preg_match('/^[^\p{Cc}]{6,26}$/uD', $value)) {
            throw new JSONException("密码长度必须为 6 到 26 个字符");
        }
        return $value;
    }

    public static function image(mixed $value): string
    {
        if (!is_string($value) || $value === '') {
            throw new JSONException("仅支持 JPG、PNG、WebP 图片");
        }
        preg_match('~^data:(image/(?:png|jpeg|webp));base64,~i', $value, $prefix);
        $offset = strlen($prefix[0] ?? '');
        if (strlen($value) - $offset > 4 * intdiv(self::MAX_IMAGE_BYTES + 2, 3)) {
            throw new JSONException("头像大小不能超过 1MB");
        }
        $base64 = substr($value, $offset);
        $bytes = base64_decode($base64, true);
        if ($bytes === false || $bytes === '' || preg_match('/\s/', $base64)) {
            throw new JSONException("仅支持 JPG、PNG、WebP 图片");
        }
        if (strlen($bytes) > self::MAX_IMAGE_BYTES) {
            throw new JSONException("头像大小不能超过 1MB");
        }
        $info = @getimagesizefromstring($bytes);
        if (!$info || !in_array($info[2], [IMAGETYPE_PNG, IMAGETYPE_JPEG, IMAGETYPE_WEBP], true)) {
            throw new JSONException("仅支持 JPG、PNG、WebP 图片");
        }
        if (isset($prefix[1]) && strtolower($prefix[1]) !== $info['mime']) {
            throw new JSONException("图片格式与文件内容不一致");
        }
        if ($info[0] < 128 || $info[1] < 128 || $info[0] > 2048 || $info[1] > 2048) {
            throw new JSONException("头像宽高必须在 128 到 2048 像素之间");
        }
        return $base64;
    }

    public static function avatar(mixed $value): ?string
    {
        if (!is_string($value) || strlen($value) > 255 || trim($value) !== $value) {
            return null;
        }
        return ServiceLink::safeUrl($value) ?: null;
    }

    public static function service(array $data): array
    {
        return array_replace($data, self::identity($data), ['unread' => self::count($data['unread'] ?? 0)]);
    }

    public static function githubPublicId(mixed $value): ?string
    {
        return is_string($value) && preg_match('/^[a-f0-9]{32}$/D', $value) ? $value : null;
    }

    private static function validToken(mixed $value): bool
    {
        return is_string($value) && preg_match('/^[\x21-\x7e]{1,512}$/D', $value);
    }

    private static function validAuthorizeUrl(mixed $url, string $id): bool
    {
        if (!is_string($url) || $url === '' || strlen($url) > 512 || ServiceLink::safeUrl($url) !== $url) {
            return false;
        }
        $parts = parse_url($url);
        $hosts = [
            strtolower((string)parse_url(App::APP_URL, PHP_URL_HOST)),
            strtolower((string)parse_url(App::MAIN_SERVER, PHP_URL_HOST))
        ];
        return strtolower($parts['scheme']) === 'https'
            && in_array(strtolower($parts['host']), $hosts, true)
            && ($parts['path'] ?? '') === '/auth/github/start'
            && ($parts['query'] ?? '') === 't=' . $id
            && !isset($parts['fragment']);
    }

    public static function githubTicket(array $data): array
    {
        $id = self::githubPublicId($data['public_id'] ?? null);
        $code = $data['user_code'] ?? null;
        $secret = $data['secret'] ?? null;
        $ttl = $data['expire_in'] ?? null;
        $url = $data['authorize_url'] ?? null;
        if ($id === null || !is_string($code) || !preg_match('/^\d{6}$/D', $code)
            || !self::validToken($secret) || $code === $secret
            || !is_int($ttl) || $ttl < 1 || $ttl > 600
            || !self::validAuthorizeUrl($url, $id) || str_contains($url, $secret)) {
            throw new JSONException("GitHub 授权信息无效，请重试");
        }
        return ['public_id' => $id, 'user_code' => $code, 'authorize_url' => $url, 'expire_in' => $ttl];
    }

    public static function githubPoll(array $data, string $purpose, string $secret): array
    {
        $status = $data['status'] ?? null;
        if ($status === 'pending' || $status === 'expired') {
            return ['status' => $status];
        }
        if ($status === 'failed') {
            return ['status' => 'failed', 'message' => self::message($data['message'] ?? '', $secret, $data['key'] ?? '')];
        }
        if ($status !== 'done' || ($data['purpose'] ?? null) !== $purpose || !in_array($purpose, ['login', 'bind'], true)) {
            throw new JSONException("GitHub 授权信息无效，请重试");
        }
        if ($purpose === 'login') {
            $id = $data['id'] ?? null;
            $key = $data['key'] ?? null;
            if ((!is_int($id) && !is_string($id)) || (int)$id <= 0 || (string)(int)$id !== (string)$id
                || !self::validToken($key) || $key === $secret) {
                throw new JSONException("GitHub 授权信息无效，请重试");
            }
        }
        return ['status' => 'done', 'purpose' => $purpose];
    }

    public static function message(mixed $value, mixed ...$sensitive): string
    {
        if (!is_string($value)) {
            return '';
        }
        $value = trim(preg_replace('/[\p{Cc}\p{Cf}]/u', '', $value) ?? '');
        foreach ($sensitive as $item) {
            if (is_string($item) && $item !== '' && str_contains($value, $item)) {
                return '';
            }
        }
        return mb_substr($value, 0, 200, 'UTF-8');
    }

    public static function response(string $action, array $data): array
    {
        if ($action === 'github') {
            return self::github($data) + ['password_set' => filter_var($data['password_set'] ?? true, FILTER_VALIDATE_BOOLEAN)];
        }
        if ($action === 'githubUnbind' || $action === 'setPassword') {
            $result = array_intersect_key(self::github($data), $data);
            if (isset($data['password_set'])) {
                $result['password_set'] = filter_var($data['password_set'], FILTER_VALIDATE_BOOLEAN);
            }
            if (is_array($data['github'] ?? null)) {
                $result['github'] = self::github($data['github']);
            }
            if (is_array($data['profile'] ?? null)) {
                $result['profile'] = self::profile($data['profile']);
            }
            return $result;
        }
        if (!is_array($data['profile'] ?? null)
            || ($action === 'nickname' && !in_array($data['result'] ?? null, ['approved', 'rejected'], true))) {
            throw new JSONException("应用商店暂时无法连接", App::SOCIAL_UNAVAILABLE);
        }
        $result = ['profile' => self::profile($data['profile'])];
        if ($action === 'info') {
            $result['unread'] = self::count($data['unread'] ?? 0);
        } elseif ($action === 'nickname') {
            $result['result'] = $data['result'];
            $result['category'] = self::category($data['category'] ?? null);
            $result['reason'] = self::text($data['reason'] ?? '', 255);
        } elseif ($action === 'avatar') {
            //商店审核头像之前的版本不回 result：上传成功就是已生效
            $rejected = ($data['result'] ?? null) === 'rejected';
            $result['result'] = $rejected ? 'rejected' : 'approved';
            $result['category'] = $rejected ? self::category($data['category'] ?? null) : 'ok';
            $result['reason'] = $rejected ? self::text($data['reason'] ?? '', 255) : '';
        }
        return $result;
    }

    private static function github(mixed $data): array
    {
        $login = $data['login'] ?? null;
        return [
            'bound' => filter_var($data['bound'] ?? false, FILTER_VALIDATE_BOOLEAN),
            'login' => is_string($login) && preg_match('/^[A-Za-z0-9-]{1,39}$/D', $login) ? $login : '',
            'avatar_url' => self::avatar($data['avatar_url'] ?? null),
            'bound_at' => self::date($data['bound_at'] ?? null)
        ];
    }

    private static function identity(array $data): array
    {
        $nickname = self::text($data['nickname'] ?? '', 32);
        return [
            'nickname' => $nickname !== '' ? $nickname : null,
            'alias' => self::text($data['alias'] ?? '', 16),
            'display_name' => self::text($data['display_name'] ?? '', 64),
            'avatar' => self::avatar($data['avatar'] ?? null)
        ];
    }

    private static function profile(array $profile): array
    {
        $state = $profile['nickname_state'] ?? null;
        $rejection = $profile['last_rejection'] ?? null;
        $rules = is_array($profile['rules'] ?? null) ? $profile['rules'] : [];
        return self::identity($profile) + [
            'password_set' => filter_var($profile['password_set'] ?? true, FILTER_VALIDATE_BOOLEAN),
            'github' => self::github($profile['github'] ?? null),
            'nickname_state' => in_array($state, self::STATES, true) ? $state : 'none',
            'nickname_locked' => (bool)($profile['nickname_locked'] ?? false),
            'nickname_next_change_at' => self::date($profile['nickname_next_change_at'] ?? null),
            'nickname_attempts_left' => self::count($profile['nickname_attempts_left'] ?? 0),
            'last_rejection' => is_array($rejection) ? [
                'nickname' => self::text($rejection['nickname'] ?? '', 32),
                'category' => self::category($rejection['category'] ?? null),
                'reason' => self::text($rejection['reason'] ?? '', 255),
                'date' => self::date($rejection['date'] ?? null)
            ] : null,
            'avatar_locked' => (bool)($profile['avatar_locked'] ?? false),
            'avatar_attempts_left' => self::count($profile['avatar_attempts_left'] ?? 0),
            'rules' => [
                'min' => self::count($rules['min'] ?? 2),
                'max' => self::count($rules['max'] ?? 16),
                'cooldown_days' => self::count($rules['cooldown_days'] ?? 7)
            ]
        ];
    }

    private static function category(mixed $value): string
    {
        return in_array($value, self::CATEGORIES, true) ? $value : 'other';
    }

    private static function text(mixed $value, int $max): string
    {
        if (!is_string($value)) {
            return '';
        }
        $value = preg_replace('/[\x00-\x1F\x7F]/u', '', trim($value)) ?? '';
        return mb_substr($value, 0, $max, 'UTF-8');
    }

    private static function count(mixed $value): int
    {
        return is_numeric($value) ? max(0, (int)$value) : 0;
    }

    private static function date(mixed $value): ?string
    {
        if (!is_string($value) || !preg_match('/^(\d{4})-(\d{2})-(\d{2}) (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/D', $value, $parts)) {
            return null;
        }
        return checkdate((int)$parts[2], (int)$parts[3], (int)$parts[1]) ? $value : null;
    }
}
