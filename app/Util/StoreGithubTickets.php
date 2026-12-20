<?php
declare(strict_types=1);

namespace App\Util;

use Kernel\Exception\JSONException;
use Kernel\Util\Session;

final class StoreGithubTickets
{
    private const SESSION_KEY = 'store_github_tickets';
    private const LIMIT = 3;

    public static function remember(array $data, string $purpose): array
    {
        $public = StoreProfile::githubTicket($data);
        $id = $public['public_id'];
        $tickets = self::open();
        unset($tickets[$id]);
        $tickets[$id] = [
            'public_id' => $id,
            'secret' => $data['secret'],
            'purpose' => $purpose,
            'expire' => time() + $public['expire_in']
        ];
        $_SESSION[self::SESSION_KEY] = array_slice($tickets, -self::LIMIT, null, true);
        Session::end();
        return $public;
    }

    public static function find(string $id): ?array
    {
        $tickets = self::open();
        Session::end();
        return $tickets[$id] ?? null;
    }

    public static function consume(array $ticket): bool
    {
        //向商店轮询期间放开了 session 锁，落定结果前再确认一次票据没被别的请求用掉
        $tickets = self::open();
        $id = $ticket['public_id'];
        $current = ($tickets[$id] ?? null) === $ticket;
        if ($current) {
            unset($_SESSION[self::SESSION_KEY][$id]);
        }
        Session::end();
        return $current;
    }

    private static function open(): array
    {
        Session::start();
        if (session_status() !== PHP_SESSION_ACTIVE) {
            throw new JSONException("登录状态已失效，请重新登录");
        }
        $now = time();
        $tickets = $_SESSION[self::SESSION_KEY] ?? [];
        $_SESSION[self::SESSION_KEY] = array_filter(is_array($tickets) ? $tickets : [], static function ($ticket, $id) use ($now): bool {
            return is_array($ticket) && ($ticket['public_id'] ?? null) === $id
                && is_string($ticket['secret'] ?? null) && $ticket['secret'] !== ''
                && in_array($ticket['purpose'] ?? null, ['login', 'bind'], true)
                && is_int($ticket['expire'] ?? null) && $ticket['expire'] > $now;
        }, ARRAY_FILTER_USE_BOTH);
        return $_SESSION[self::SESSION_KEY];
    }
}
