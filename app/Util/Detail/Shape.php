<?php
declare(strict_types=1);

namespace App\Util\Detail;

use App\Util\Date;
use App\Util\Thumbnail;
use Illuminate\Database\Capsule\Manager as DB;
use Kernel\Exception\JSONException;

/**
 * 详情抽屉（会员 / 商品）的行格式与分页。
 * 金额一律两位小数字符串，时间原样字符串，没有值给 null；卡密、密码、对接密钥、订单密码之类的列根本不查。
 */
final class Shape
{
    /** 详情里每类记录给最新几条 */
    public const LIST_LIMIT = 10;

    private const PAGE_MAX = 100000;
    private const LIMIT_MAX = 50;

    public const ORDER_COLUMNS = ['id', 'trade_no', 'amount', 'status', 'delivery_status', 'refund_status', 'refund_amount', 'card_num', 'create_time', 'pay_time', 'commodity_id', 'pay_id', 'owner', 'contact', 'race', 'sku'];
    public const RECHARGE_COLUMNS = ['id', 'trade_no', 'amount', 'status', 'create_time', 'pay_time', 'pay_id'];
    public const BILL_COLUMNS = ['id', 'amount', 'balance', 'type', 'currency', 'log', 'create_time'];
    public const CASH_COLUMNS = ['id', 'amount', 'cost', 'type', 'card', 'status', 'message', 'create_time', 'arrive_time'];
    public const TICKET_COLUMNS = ['id', 'ticket_no', 'title', 'status', 'type', 'priority', 'create_time', 'last_message_time', 'manage_unread', 'user_id', 'commodity_id', 'commodity_name', 'order_trade_no', 'last_sender_type'];
    public const USER_BRIEF_COLUMNS = ['id', 'username', 'avatar', 'status', 'recharge', 'create_time'];
    public const COMMODITY_BRIEF_COLUMNS = ['id', 'name', 'cover', 'price', 'user_price', 'status', 'ban', 'create_time'];
    public const LOG_COLUMNS = ['id', 'action', 'content', 'create_time', 'create_ip', 'ua', 'risk'];
    public const SESSION_COLUMNS = ['id', 'device_type', 'device_name', 'login_ip', 'last_ip', 'created_time', 'last_seen_time', 'expires_time'];
    public const COUPON_COLUMNS = ['id', 'code', 'money', 'mode', 'status', 'life', 'use_life', 'expire_time', 'create_time', 'note', 'race', 'service_time'];

    /** @var array<string, ?string> 同一张封面只算一次缩略图 */
    private static array $thumbs = [];

    public static function money(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        return number_format((float)$value, 2, '.', '');
    }

    public static function time(mixed $value): ?string
    {
        $value = $value === null ? '' : (string)$value;
        return $value === '' || str_starts_with($value, '0000-00-00') ? null : $value;
    }

    public static function text(mixed $value): ?string
    {
        $value = $value === null ? '' : (string)$value;
        return $value === '' ? null : $value;
    }

    public static function thumb(mixed $cover): ?string
    {
        if (!is_string($cover) || $cover === '') {
            return null;
        }
        if (!array_key_exists($cover, self::$thumbs)) {
            self::$thumbs[$cover] = Thumbnail::url($cover);
        }
        return self::$thumbs[$cover];
    }

    /**
     * @throws JSONException
     */
    public static function recordId(mixed $value, string $missing): int
    {
        $id = is_scalar($value) ? filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) : false;
        if ($id === false) {
            throw new JSONException($missing);
        }
        return $id;
    }

    /**
     * @return array{0:int, 1:int} [page, limit]
     * @throws JSONException
     */
    public static function pagination(mixed $page, mixed $limit): array
    {
        return [
            self::intArg($page, 1, self::PAGE_MAX),
            self::intArg($limit, self::LIST_LIMIT, self::LIMIT_MAX),
        ];
    }

    /**
     * @throws JSONException
     */
    private static function intArg(mixed $value, int $default, int $max): int
    {
        if ($value === null || $value === '') {
            return $default;
        }
        $int = is_scalar($value) ? filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => $max]]) : false;
        if ($int === false) {
            throw new JSONException('请求参数不正确');
        }
        return $int;
    }

    /**
     * 今日 / 昨日 / 本周 / 本月，口径与商品列表、商户统计相同（按下单时间，闭区间）。
     * @return array<string, array{0:string, 1:string}>
     */
    public static function windows(): array
    {
        return [
            'today' => [Date::calcDay(), Date::calcDay(0, Date::TYPE_END)],
            'yesterday' => [Date::calcDay(-1), Date::calcDay(-1, Date::TYPE_END)],
            'week' => [Date::weekDay(1, Date::TYPE_START), Date::weekDay(7, Date::TYPE_END)],
            'month' => [Date::monthDay(), Date::monthDay(Date::TYPE_END)],
        ];
    }

    /**
     * 多个计数 / 合计一次取回：每项是一条标量子查询（各自走自己的索引）。
     * @param array<string, mixed> $subqueries 别名 => 只 select 一个聚合值的查询
     * @return array<string, mixed>
     */
    public static function scalars(array $subqueries): array
    {
        if ($subqueries === []) {
            return [];
        }
        $query = DB::query();
        foreach ($subqueries as $alias => $subquery) {
            $query->selectSub($subquery, $alias);
        }
        return (array)$query->first();
    }

    /**
     * @param mixed $query 已带筛选条件的查询
     * @param array<int, array{0:string, 1:string}> $order
     * @return object[]
     */
    public static function rows(mixed $query, array $columns, array $order, int $page, int $limit): array
    {
        foreach ($order as [$column, $direction]) {
            $query->orderBy($column, $direction);
        }
        return $query->forPage($page, $limit)->get($columns)->all();
    }

    public static function order(object $row, Lookup $lookup, bool $withOwner): array
    {
        $sku = is_string($row->sku ?? null) ? json_decode($row->sku, true) : null;
        $item = [
            'id' => (int)$row->id,
            'trade_no' => (string)$row->trade_no,
            'amount' => self::money($row->amount),
            'status' => (int)$row->status,
            'delivery_status' => (int)$row->delivery_status,
            'refund_status' => (int)($row->refund_status ?? 0),
            'refund_amount' => self::money($row->refund_amount ?? null),
            'card_num' => (int)$row->card_num,
            'create_time' => self::time($row->create_time),
            'pay_time' => self::time($row->pay_time),
            'contact' => self::text($row->contact),
            'race' => self::text($row->race),
            'sku' => is_array($sku) && $sku !== [] ? $sku : null,
            'commodity' => $lookup->get(Lookup::COMMODITY, $row->commodity_id),
            'pay' => $lookup->get(Lookup::PAY, $row->pay_id),
        ];
        if ($withOwner) {
            $item['owner'] = $lookup->get(Lookup::USER, $row->owner);
        }
        return $item;
    }

    public static function recharge(object $row, Lookup $lookup): array
    {
        return [
            'id' => (int)$row->id,
            'trade_no' => (string)$row->trade_no,
            'amount' => self::money($row->amount),
            'status' => (int)$row->status,
            'create_time' => self::time($row->create_time),
            'pay_time' => self::time($row->pay_time),
            'pay' => $lookup->get(Lookup::PAY, $row->pay_id),
        ];
    }

    public static function bill(object $row): array
    {
        return [
            'id' => (int)$row->id,
            'amount' => self::money($row->amount),
            'balance' => self::money($row->balance),
            'type' => (int)$row->type,
            'currency' => (int)$row->currency,
            'log' => (string)$row->log,
            'create_time' => self::time($row->create_time),
        ];
    }

    public static function cash(object $row): array
    {
        return [
            'id' => (int)$row->id,
            'amount' => self::money($row->amount),
            'cost' => self::money($row->cost),
            'type' => (int)$row->type,
            'card' => (int)$row->card,
            'status' => (int)$row->status,
            'message' => self::text($row->message),
            'create_time' => self::time($row->create_time),
            'arrive_time' => self::time($row->arrive_time),
        ];
    }

    public static function ticket(object $row, ?Lookup $lookup = null): array
    {
        $item = [
            'id' => (int)$row->id,
            'ticket_no' => (string)$row->ticket_no,
            'title' => (string)$row->title,
            'status' => (int)$row->status,
            'type' => (int)$row->type,
            'priority' => (int)$row->priority,
            'create_time' => self::time($row->create_time),
            'last_message_time' => self::time($row->last_message_time),
            'manage_unread' => (int)$row->manage_unread,
            'user_id' => (int)$row->user_id,
            'commodity_id' => $row->commodity_id === null ? null : (int)$row->commodity_id,
            'commodity_name' => self::text($row->commodity_name),
            'order_trade_no' => self::text($row->order_trade_no),
            'last_sender_type' => $row->last_sender_type === null ? null : (int)$row->last_sender_type,
        ];
        if ($lookup !== null) {
            $item['user'] = $lookup->get(Lookup::USER, $row->user_id);
        }
        return $item;
    }

    public static function userBrief(object $row): array
    {
        return [
            'id' => (int)$row->id,
            'username' => (string)$row->username,
            'avatar' => self::text($row->avatar),
            'status' => (int)$row->status,
            'recharge' => self::money($row->recharge),
            'create_time' => self::time($row->create_time),
        ];
    }

    public static function commodityBrief(object $row): array
    {
        return [
            'id' => (int)$row->id,
            'name' => (string)$row->name,
            'cover' => self::text($row->cover),
            'cover_thumb' => self::thumb($row->cover),
            'price' => self::money($row->price),
            'user_price' => self::money($row->user_price),
            'status' => (int)$row->status,
            'ban' => (int)($row->ban ?? 0),
            'create_time' => self::time($row->create_time),
        ];
    }

    public static function message(object $row): array
    {
        return [
            'id' => (int)$row->id,
            'message_id' => (int)$row->message_id,
            'title' => (string)$row->title,
            'summary' => self::text($row->summary),
            'read_time' => self::time($row->read_time),
            'create_time' => self::time($row->create_time),
        ];
    }

    public static function log(object $row): array
    {
        return [
            'id' => (int)$row->id,
            'action' => (string)$row->action,
            'content' => (string)$row->content,
            'create_time' => self::time($row->create_time),
            'create_ip' => self::text($row->create_ip),
            'ua' => self::text($row->ua),
            'risk' => (int)$row->risk,
        ];
    }

    public static function session(object $row): array
    {
        return [
            'id' => (int)$row->id,
            'device_type' => (string)$row->device_type,
            'device_name' => (string)$row->device_name,
            'login_ip' => self::text($row->login_ip),
            'last_ip' => self::text($row->last_ip),
            'created_time' => self::time($row->created_time),
            'last_seen_time' => self::time($row->last_seen_time),
            'expires_time' => self::time($row->expires_time),
        ];
    }

    public static function coupon(object $row): array
    {
        return [
            'id' => (int)$row->id,
            'code' => self::maskCode((string)$row->code),
            'money' => self::money($row->money),
            'mode' => (int)$row->mode,
            'status' => (int)$row->status,
            'life' => (int)$row->life,
            'use_life' => (int)$row->use_life,
            'expire_time' => self::time($row->expire_time),
            'create_time' => self::time($row->create_time),
            'service_time' => self::time($row->service_time),
            'note' => self::text($row->note),
            'race' => self::text($row->race),
        ];
    }

    /**
     * 优惠券码只露头尾：常规券码（16 位以上）是前 4 + **** + 后 4；短码至少遮住三分之一。
     */
    public static function maskCode(string $code): string
    {
        $length = mb_strlen($code);
        $keep = min(4, intdiv($length, 3));
        if ($keep === 0) {
            return '****';
        }
        return mb_substr($code, 0, $keep) . '****' . mb_substr($code, -$keep);
    }

    /**
     * 富文本转一行纯文本（脚本、样式的内容不留），最多 $max 个字。
     */
    public static function plainText(mixed $html, int $max): string
    {
        $text = mb_scrub((string)$html, 'UTF-8');
        $text = (string)preg_replace('#<(script|style|template|noscript|iframe)\b[^>]*>.*?</\1\s*>#isu', ' ', $text);
        $text = (string)preg_replace('#<(br|hr|/p|/div|/li|/tr|/h[1-6])\b[^>]*>#iu', ' ', $text);
        $text = html_entity_decode(strip_tags($text), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $text = trim((string)preg_replace('/[\s\x{00A0}\x{3000}]+/u', ' ', $text));
        if (mb_strlen($text) > $max) {
            $text = rtrim(mb_substr($text, 0, $max - 1)) . '…';
        }
        return $text;
    }
}
