<?php
declare(strict_types=1);

namespace App\Util\Detail;

use App\Consts\Hook;
use App\Model\Bill;
use App\Model\Business;
use App\Model\BusinessLevel;
use App\Model\Cash;
use App\Model\Commodity;
use App\Model\Order;
use App\Model\Ticket;
use App\Model\User;
use App\Model\UserGroup;
use App\Model\UserLog;
use App\Model\UserMessage;
use App\Model\UserRecharge;
use App\Model\UserSession;
use App\Model\UserWebauthn;
use App\Util\Date;
use App\Util\Schema;
use Illuminate\Database\Capsule\Manager as DB;
use Kernel\Exception\JSONException;

/**
 * 后台会员详情抽屉的数据：资料、统计、各类记录的最新 10 条，以及按类型翻页。
 * 安全概况、安全日志、登录设备只给站长本人（$owner）。
 *
 * 统计口径：「笔数 / 金额」只算已支付且未退款（与商户统计、推广中心一致）；
 * 列表与 total 包含全部状态，行里带 status / refund_status 由前端标注。
 */
final class UserDetail
{
    public const TYPES = [
        'orders', 'shop_orders', 'promote_orders', 'substation_orders', 'bills', 'recharges', 'cashes',
        'tickets', 'downline', 'messages', 'commodities', 'logs', 'sessions',
    ];

    private const OWNER_TYPES = ['logs', 'sessions'];

    private const ORDER_TYPES = ['orders', 'shop_orders', 'promote_orders', 'substation_orders'];

    private const USER_COLUMNS = [
        'id', 'username', 'avatar', 'email', 'phone', 'qq', 'nicename', 'status', 'balance', 'coin', 'total_coin',
        'recharge', 'integral', 'pid', 'settlement', 'alipay', 'wechat', 'wallet_address', 'create_time',
        'login_time', 'login_ip', 'last_login_time', 'last_login_ip', 'business_level',
    ];

    private const BUSINESS_FIELDS = [
        'id', 'shop_name', 'title', 'notice', 'service_qq', 'service_url', 'subdomain', 'topdomain',
        'master_display', 'premium', 'premium_rounding', 'create_time',
    ];

    /** 提现状态：0=处理中，3=冻结期，都还没完成 */
    private const CASH_PENDING = [0, 3];

    /** 工单状态：0=待客服，1=待用户 */
    private const TICKET_OPEN = [Ticket::STATUS_PENDING_ADMIN, Ticket::STATUS_PENDING_USER];

    /**
     * @throws JSONException
     */
    public static function detail(int $id, bool $owner): array
    {
        self::ensureColumns();
        $row = self::userRow($id, $owner);
        $counts = self::counts($id, $owner);
        $buyer = self::buyer($id);
        $levelId = (int)($row->business_level ?? 0);
        $business = Business::query()->toBase()->where('user_id', $id)->first();
        $merchant = $levelId > 0 || $business !== null || $counts['commodities'] > 0
            || $counts['shop_total'] > 0 || $counts['substation_total'] > 0;

        $lookup = new Lookup();
        $lookup->want(Lookup::USER, $row->pid);
        $has = [
            'orders' => (int)$buyer->total > 0,
            'bills' => $counts['bills'] > 0,
            'recharges' => $counts['recharge_total'] > 0,
            'cashes' => $counts['cash_total'] > 0,
            'tickets' => $counts['tickets_total'] > 0,
            'downline' => $counts['downline'] > 0,
            'messages' => $counts['messages_total'] > 0,
            'shop_orders' => $merchant && $counts['shop_total'] > 0,
            'commodities' => $merchant && $counts['commodities'] > 0,
        ];
        if ($owner) {
            $has['logs'] = $counts['logs'] > 0;
            $has['sessions'] = $counts['sessions'] > 0;
        }
        $rows = [];
        foreach ($has as $type => $present) {
            $rows[$type] = $present ? self::fetch($type, $id, 1, Shape::LIST_LIMIT) : [];
            self::register($type, $rows[$type], $lookup);
        }
        $lookup->load();

        $user = self::user($row, $levelId, $business, $lookup);
        //推广链接：与会员中心「推广中心」同一格式
        $user['promote_url'] = \App\Util\Client::getUrl() . '?from=' . $id;
        if ($owner) {
            $totp = (int)($row->totp_on ?? 0) === 1;
            $user['security'] = [
                'totp' => $totp,
                //与 FundGuard 同口径：开了两步验证且没关资金二次验证才算生效
                'fund_2fa' => $totp && (int)($row->fund_2fa_on ?? 0) === 1,
                'passkeys' => $counts['passkeys'],
                'sessions' => $counts['sessions'],
            ];
        }

        $data = [
            'owner' => $owner,
            'user' => $user,
            'stats' => [
                'orders' => [
                    'count' => (int)$buyer->paid,
                    'amount' => Shape::money($buyer->amount),
                    'refunded' => (int)$buyer->refunded,
                    'last_time' => Shape::time($buyer->last_time),
                    'total' => (int)$buyer->total,
                ],
                'unpaid' => (int)$buyer->unpaid,
                'recharge' => [
                    'count' => $counts['recharge_count'],
                    'amount' => Shape::money($counts['recharge_amount']),
                    'total' => $counts['recharge_total'],
                ],
                'cash' => [
                    'count' => $counts['cash_total'],
                    'amount' => Shape::money($counts['cash_amount']),
                    'pending' => $counts['cash_pending'],
                    'pending_amount' => Shape::money($counts['cash_pending_amount']),
                ],
                'bills' => $counts['bills'],
                'tickets' => ['count' => $counts['tickets_total'], 'open' => $counts['tickets_open']],
                'downline' => $counts['downline'],
                'messages' => ['count' => $counts['messages_total'], 'unread' => $counts['messages_unread']],
                'promote' => [
                    'count' => $counts['promote_count'],
                    'amount' => Shape::money($counts['promote_amount']),
                    'total' => $counts['promote_total'],
                ],
                'shop' => $merchant ? self::shop($id, $counts) : null,
                'same_ip' => self::sameIp($id, (string)($row->login_ip ?? '')),
            ],
        ];
        if ($owner) {
            $data['stats']['logs'] = $counts['logs'];
            $data['passkeys'] = self::passkeys($id);
            $data['ip_whitelist'] = self::ipWhitelist($id);
        }
        foreach ($rows as $type => $list) {
            $data[$type] = self::format($type, $list, $lookup);
        }
        //插件附加的数据（订阅 ADMIN_API_USER_DETAIL），抽屉扩充在 api.ext 里拿
        $data['ext'] = Extension::collect(Hook::ADMIN_API_USER_DETAIL, $id, $data, $owner);
        return $data;
    }

    /** 与这位会员最近登录 IP 相同的其他会员数，最多数到 100（前端显示 99+）；user.login_ip 有索引 */
    private static function sameIp(int $id, string $ip): int
    {
        $ip = trim($ip);
        if ($ip === '') {
            return 0;
        }
        return User::query()->toBase()->where('login_ip', $ip)->where('id', '<>', $id)->limit(100)->pluck('id')->count();
    }

    /** 通行密钥：只给名称与使用情况，凭证与公钥不出库 */
    private static function passkeys(int $id): array
    {
        if (!Schema::tableExists('user_webauthn')) {
            return [];
        }
        return UserWebauthn::query()->toBase()->where('user_id', $id)->orderByDesc('id')->limit(20)
            ->get(['id', 'name', 'created_time', 'last_used_time', 'last_used_ip'])
            ->map(static fn(object $row): array => [
                'id' => (int)$row->id,
                'name' => (string)$row->name,
                'created_time' => Shape::time($row->created_time),
                'last_used_time' => Shape::time($row->last_used_time),
                'last_used_ip' => Shape::text($row->last_used_ip),
            ])->all();
    }

    /** 对接下单的 IP 白名单（会员在会员中心自己维护） */
    private static function ipWhitelist(int $id): array
    {
        if (!Schema::tableExists('user_ip_whitelist')) {
            return [];
        }
        return \App\Model\UserIpWhitelist::query()->toBase()->where('user_id', $id)->orderByDesc('id')->limit(50)
            ->get(['id', 'ip', 'note', 'create_time', 'last_used_time'])
            ->map(static fn(object $row): array => [
                'id' => (int)$row->id,
                'ip' => (string)$row->ip,
                'note' => Shape::text($row->note),
                'create_time' => Shape::time($row->create_time),
                'last_used_time' => Shape::time($row->last_used_time),
            ])->all();
    }

    /**
     * @return array{list: array, total: int, page: int, limit: int}
     * @throws JSONException
     */
    public static function page(int $id, string $type, int $page, int $limit, bool $owner): array
    {
        if (!in_array($type, self::TYPES, true)) {
            throw new JSONException('请求参数不正确');
        }
        if (!$owner && in_array($type, self::OWNER_TYPES, true)) {
            throw new JSONException('无权限');
        }
        self::ensureColumns();
        if (!User::query()->whereKey($id)->exists()) {
            throw new JSONException('用户不存在');
        }

        $source = self::source($type, $id);
        $total = $source === null ? 0 : (int)(clone $source[0])->count();
        $rows = $total > ($page - 1) * $limit ? self::fetch($type, $id, $page, $limit) : [];
        $lookup = new Lookup();
        self::register($type, $rows, $lookup);
        $lookup->load();

        return ['list' => self::format($type, $rows, $lookup), 'total' => $total, 'page' => $page, 'limit' => $limit];
    }

    /** 订单退款列、商品平台下架列是后来版本加的，老库先补上再查 */
    private static function ensureColumns(): void
    {
        Schema::ensureOrderRefund();
        Schema::ensureCommodityControl();
    }

    /**
     * 只查要展示的列。站长看安全概况时只取两步验证「开没开」，密钥本身不出数据库
     * @throws JSONException
     */
    private static function userRow(int $id, bool $owner): object
    {
        $query = User::query()->toBase()->where('id', $id)->select(self::USER_COLUMNS);
        if ($owner) {
            Schema::ensureUserTotp();
            $query->selectRaw("CASE WHEN `totp_secret` IS NULL OR `totp_secret` = '' THEN 0 ELSE 1 END AS totp_on, `fund_2fa` AS fund_2fa_on");
        }
        $row = $query->first();
        if (!$row) {
            throw new JSONException('用户不存在');
        }
        return $row;
    }

    private static function user(object $row, int $levelId, ?object $business, Lookup $lookup): array
    {
        $group = UserGroup::get((float)$row->recharge);
        $level = $levelId > 0 ? BusinessLevel::query()->toBase()->where('id', $levelId)->first() : null;
        $parent = $lookup->get(Lookup::USER, $row->pid);

        $shop = null;
        if ($business !== null) {
            $shop = [];
            foreach (self::BUSINESS_FIELDS as $field) {
                $shop[$field] = property_exists($business, $field) ? $business->{$field} : null;
            }
            $shop['id'] = (int)$shop['id'];
            $shop['master_display'] = (int)$shop['master_display'];
            foreach (['premium', 'premium_rounding'] as $field) {
                $shop[$field] = $shop[$field] === null ? null : (int)$shop[$field];
            }
        }

        return [
            'id' => (int)$row->id,
            'username' => (string)$row->username,
            'avatar' => Shape::text($row->avatar),
            'email' => Shape::text($row->email),
            'phone' => Shape::text($row->phone),
            'qq' => Shape::text($row->qq),
            'nicename' => Shape::text($row->nicename),
            'status' => (int)$row->status,
            'balance' => Shape::money($row->balance),
            'coin' => Shape::money($row->coin),
            'total_coin' => Shape::money($row->total_coin),
            'recharge' => Shape::money($row->recharge),
            'integral' => (int)$row->integral,
            'pid' => (int)$row->pid,
            'settlement' => (int)$row->settlement,
            'alipay' => Shape::text($row->alipay),
            'wechat' => Shape::text($row->wechat),
            'wallet_address' => Shape::text($row->wallet_address),
            'create_time' => Shape::time($row->create_time),
            'login_time' => Shape::time($row->login_time),
            'login_ip' => Shape::text($row->login_ip),
            'last_login_time' => Shape::time($row->last_login_time),
            'last_login_ip' => Shape::text($row->last_login_ip),
            'group' => $group ? [
                'id' => (int)$group->id,
                'name' => (string)$group->name,
                'icon' => Shape::text($group->icon),
                'recharge' => Shape::money($group->recharge),
            ] : null,
            'business_level' => $level ? [
                'id' => (int)$level->id,
                'name' => (string)$level->name,
                'icon' => Shape::text($level->icon),
                'cost' => (string)$level->cost,
                'accrual' => (string)$level->accrual,
                'substation' => (int)$level->substation,
                'top_domain' => (int)$level->top_domain,
                'price' => Shape::money($level->price),
                'supplier' => (int)($level->supplier ?? 0),
            ] : null,
            'business' => $shop,
            'parent' => $parent === null ? null : [
                'id' => $parent['id'],
                'username' => $parent['username'],
                'avatar' => $parent['avatar'],
            ],
        ];
    }

    /**
     * 作为买家的订单统计，一次扫完
     */
    private static function buyer(int $id): object
    {
        $unrefunded = Order::unrefundedSql();
        $refunded = '`refund_status` = ' . Order::REFUND_DONE;
        return Order::query()->toBase()->where('owner', $id)->selectRaw(
            'COUNT(*) AS total, '
            . 'COALESCE(SUM(CASE WHEN `status` = 1 THEN 1 ELSE 0 END), 0) AS paid, '
            . 'COALESCE(SUM(CASE WHEN `status` = 0 THEN 1 ELSE 0 END), 0) AS unpaid, '
            . "COALESCE(SUM(CASE WHEN `status` = 1 AND {$refunded} THEN 1 ELSE 0 END), 0) AS refunded, "
            . "COALESCE(SUM(CASE WHEN `status` = 1 AND {$unrefunded} THEN `amount` ELSE 0 END), 0) AS amount, "
            . 'MAX(CASE WHEN `status` = 1 THEN `create_time` END) AS last_time'
        )->first();
    }

    /**
     * 店铺（作为供货方，user_id = 会员）：与 /admin/api/user/statistics 同口径，再加分站成交
     */
    private static function shop(int $id, array $counts): array
    {
        $paid = '`status` = 1 AND ' . Order::unrefundedSql();
        $select = [
            "COALESCE(SUM(CASE WHEN {$paid} THEN 1 ELSE 0 END), 0) AS orders",
            "COALESCE(SUM(CASE WHEN {$paid} THEN `amount` ELSE 0 END), 0) AS amount",
        ];
        $bindings = [];
        foreach (Shape::windows() as $name => [$start, $end]) {
            $select[] = "COALESCE(SUM(CASE WHEN {$paid} AND `create_time` BETWEEN ? AND ? THEN `amount` ELSE 0 END), 0) AS `{$name}`";
            array_push($bindings, $start, $end);
        }
        $totals = $counts['shop_total'] > 0
            ? Order::query()->toBase()->where('user_id', $id)->selectRaw(implode(', ', $select), $bindings)->first()
            : null;

        return [
            'orders' => (int)($totals->orders ?? 0),
            'amount' => Shape::money($totals->amount ?? 0),
            'today' => Shape::money($totals->today ?? 0),
            'yesterday' => Shape::money($totals->yesterday ?? 0),
            'week' => Shape::money($totals->week ?? 0),
            'month' => Shape::money($totals->month ?? 0),
            'total' => $counts['shop_total'],
            'commodities' => $counts['commodities'],
            'substation' => [
                'orders' => $counts['substation_count'],
                'amount' => Shape::money($counts['substation_amount']),
                'total' => $counts['substation_total'],
            ],
        ];
    }

    /**
     * 各类记录的计数 / 合计一次取回（每项是一条走索引的标量子查询）
     * @return array<string, int|string>
     */
    private static function counts(int $id, bool $owner): array
    {
        $paidOrders = static fn(string $column) => Order::query()->where($column, $id)->where('status', 1)->unrefunded();
        $subqueries = [
            'recharge_total' => UserRecharge::query()->where('user_id', $id)->selectRaw('COUNT(*)'),
            'recharge_count' => UserRecharge::query()->where('user_id', $id)->where('status', 1)->selectRaw('COUNT(*)'),
            'recharge_amount' => UserRecharge::query()->where('user_id', $id)->where('status', 1)->selectRaw('COALESCE(SUM(`amount`), 0)'),
            'cash_total' => Cash::query()->where('user_id', $id)->selectRaw('COUNT(*)'),
            'cash_amount' => Cash::query()->where('user_id', $id)->where('status', 1)->selectRaw('COALESCE(SUM(`amount`), 0)'),
            'cash_pending' => Cash::query()->where('user_id', $id)->whereIn('status', self::CASH_PENDING)->selectRaw('COUNT(*)'),
            'cash_pending_amount' => Cash::query()->where('user_id', $id)->whereIn('status', self::CASH_PENDING)->selectRaw('COALESCE(SUM(`amount`), 0)'),
            'bills' => Bill::query()->where('owner', $id)->selectRaw('COUNT(*)'),
            'downline' => User::query()->where('pid', $id)->selectRaw('COUNT(*)'),
            'promote_total' => Order::query()->where('from', $id)->selectRaw('COUNT(*)'),
            'promote_count' => $paidOrders('from')->selectRaw('COUNT(*)'),
            'promote_amount' => $paidOrders('from')->selectRaw('COALESCE(SUM(`divide_amount`), 0)'),
            'commodities' => Commodity::query()->where('owner', $id)->selectRaw('COUNT(*)'),
            'shop_total' => Order::query()->where('user_id', $id)->selectRaw('COUNT(*)'),
            'substation_total' => Order::query()->where('substation_user_id', $id)->selectRaw('COUNT(*)'),
            'substation_count' => $paidOrders('substation_user_id')->selectRaw('COUNT(*)'),
            'substation_amount' => $paidOrders('substation_user_id')->selectRaw('COALESCE(SUM(`amount`), 0)'),
        ];
        if (Schema::tableExists('ticket')) {
            $subqueries['tickets_total'] = Ticket::query()->where('user_id', $id)->selectRaw('COUNT(*)');
            $subqueries['tickets_open'] = Ticket::query()->where('user_id', $id)->whereIn('status', self::TICKET_OPEN)->selectRaw('COUNT(*)');
        }
        if (Schema::tableExists('user_message')) {
            $subqueries['messages_total'] = UserMessage::query()->where('user_id', $id)->selectRaw('COUNT(*)');
            $subqueries['messages_unread'] = UserMessage::query()->where('user_id', $id)->whereNull('read_time')->selectRaw('COUNT(*)');
        }
        if ($owner) {
            if (Schema::tableExists('user_log')) {
                $subqueries['logs'] = UserLog::query()->where('user_id', $id)->selectRaw('COUNT(*)');
            }
            if (Schema::tableExists('user_webauthn')) {
                $subqueries['passkeys'] = UserWebauthn::query()->where('user_id', $id)->selectRaw('COUNT(*)');
            }
            if (Schema::tableExists('user_session')) {
                $subqueries['sessions'] = self::activeSessions($id)->selectRaw('COUNT(*)');
            }
        }

        $values = Shape::scalars($subqueries);
        $money = ['recharge_amount', 'cash_amount', 'cash_pending_amount', 'promote_amount', 'substation_amount'];
        $counts = [];
        foreach (array_merge(array_keys($subqueries), ['tickets_total', 'tickets_open', 'messages_total', 'messages_unread', 'logs', 'passkeys', 'sessions']) as $key) {
            $counts[$key] = in_array($key, $money, true) ? (string)($values[$key] ?? '0') : (int)($values[$key] ?? 0);
        }
        return $counts;
    }

    /** 还有效的登录会话：没撤销、没过期 */
    private static function activeSessions(int $id): mixed
    {
        return UserSession::query()->where('user_id', $id)->whereNull('revoked_time')->where('expires_time', '>', Date::current());
    }

    /**
     * @return array{0: mixed, 1: string[], 2: array}|null 查询、列、排序；表不存在时为 null
     */
    private static function source(string $type, int $id): ?array
    {
        $byId = [['id', 'desc']];
        return match ($type) {
            'orders' => [Order::query()->toBase()->where('owner', $id), Shape::ORDER_COLUMNS, $byId],
            'shop_orders' => [Order::query()->toBase()->where('user_id', $id), Shape::ORDER_COLUMNS, $byId],
            'promote_orders' => [Order::query()->toBase()->where('from', $id), Shape::ORDER_COLUMNS, $byId],
            'substation_orders' => [Order::query()->toBase()->where('substation_user_id', $id), Shape::ORDER_COLUMNS, $byId],
            'bills' => [Bill::query()->toBase()->where('owner', $id), Shape::BILL_COLUMNS, $byId],
            'recharges' => [UserRecharge::query()->toBase()->where('user_id', $id), Shape::RECHARGE_COLUMNS, $byId],
            'cashes' => [Cash::query()->toBase()->where('user_id', $id), Shape::CASH_COLUMNS, $byId],
            'downline' => [User::query()->toBase()->where('pid', $id), Shape::USER_BRIEF_COLUMNS, $byId],
            'commodities' => [Commodity::query()->toBase()->where('owner', $id), Shape::COMMODITY_BRIEF_COLUMNS, $byId],
            'tickets' => Schema::tableExists('ticket')
                ? [Ticket::query()->toBase()->where('user_id', $id), Shape::TICKET_COLUMNS, $byId]
                : null,
            'messages' => Schema::tableExists('user_message') && Schema::tableExists('system_message')
                ? [
                    DB::table('user_message AS receipt')
                        ->join('system_message AS message', 'message.id', '=', 'receipt.message_id')
                        ->where('receipt.user_id', $id),
                    ['receipt.id', 'receipt.message_id', 'receipt.read_time', 'receipt.create_time', 'message.title', 'message.summary'],
                    [['receipt.id', 'desc']],
                ]
                : null,
            'logs' => Schema::tableExists('user_log')
                ? [UserLog::query()->toBase()->where('user_id', $id), Shape::LOG_COLUMNS, $byId]
                : null,
            'sessions' => Schema::tableExists('user_session')
                ? [self::activeSessions($id)->toBase(), Shape::SESSION_COLUMNS, [['last_seen_time', 'desc'], ['id', 'desc']]]
                : null,
        };
    }

    /**
     * @return object[]
     */
    private static function fetch(string $type, int $id, int $page, int $limit): array
    {
        $source = self::source($type, $id);
        return $source === null ? [] : Shape::rows($source[0], $source[1], $source[2], $page, $limit);
    }

    private static function register(string $type, array $rows, Lookup $lookup): void
    {
        if (in_array($type, self::ORDER_TYPES, true)) {
            $lookup->wantOrders($rows, $type !== 'orders');
        } elseif ($type === 'recharges') {
            foreach ($rows as $row) {
                $lookup->want(Lookup::PAY, $row->pay_id);
            }
        }
    }

    private static function format(string $type, array $rows, Lookup $lookup): array
    {
        return array_map(static fn(object $row): array => match ($type) {
            'orders' => Shape::order($row, $lookup, false),
            'shop_orders', 'promote_orders', 'substation_orders' => Shape::order($row, $lookup, true),
            'bills' => Shape::bill($row),
            'recharges' => Shape::recharge($row, $lookup),
            'cashes' => Shape::cash($row),
            'tickets' => Shape::ticket($row),
            'downline' => Shape::userBrief($row),
            'messages' => Shape::message($row),
            'commodities' => Shape::commodityBrief($row),
            'logs' => Shape::log($row),
            'sessions' => Shape::session($row),
        }, $rows);
    }
}
