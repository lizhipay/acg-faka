<?php
declare(strict_types=1);

namespace App\Util;

use App\Model\Manage;
use App\Model\ManageLog;
use Kernel\Context\Interface\Request;
use Kernel\Exception\JSONException;

/**
 * Asks the signed-in admin for the login password once more before a sensitive action.
 */
final class AdminPassword
{
    private const LIMIT = 5;
    private const WINDOW = 600;

    /**
     * @param string $action what was attempted, for the admin log
     * @throws JSONException
     */
    public static function confirm(?Manage $manage, Request $request, string $action): Manage
    {
        if (!$manage) {
            throw new JSONException('登录状态已失效，请重新登录');
        }
        $key = "adminpassword:{$manage->id}";
        if (Throttle::reached($key, self::LIMIT)) {
            throw new JSONException('密码错误次数过多，请 10 分钟后再试');
        }
        $password = $request->post('password');
        if (!is_string($password) || $password === '') {
            throw new JSONException('请输入后台登录密码');
        }
        $raw = $request->unsafePost('password');
        if (!Str::verifyPassword((string)$manage->password, (string)$manage->salt, $password, is_string($raw) ? $raw : null)) {
            Throttle::tooMany($key, self::LIMIT, self::WINDOW);
            ManageLog::log($manage, "{$action}失败：登录密码错误");
            throw new JSONException('后台登录密码不正确');
        }
        Throttle::clear($key);
        return $manage;
    }
}
