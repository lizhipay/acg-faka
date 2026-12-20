<?php
declare(strict_types=1);

namespace App\Util\Detail;

use App\Consts\Hook;
use App\Model\Card;
use App\Model\Category;
use App\Model\Commodity;
use App\Model\Coupon;
use App\Model\Order;
use App\Model\Ticket;
use App\Model\UserCommodity;
use App\Util\Date;
use App\Util\Schema;
use App\Util\Sku;
use App\Util\SkuStock;
use Kernel\Exception\JSONException;

/**
 * 后台商品详情抽屉的数据：列表行的全部字段，加上库存、销售、走势，以及最新订单、优惠券、工单。
 * 销售额口径与商品列表相同：已支付且未退款，扣除支付通道手续费（pay_cost）。
 */
final class CommodityDetail
{
    public const TYPES = ['orders', 'coupons', 'tickets'];

    private const TREND_DAYS = 14;

    /**
     * @throws JSONException
     */
    public static function detail(int $id, bool $owner): array
    {
        //与列表接口一样先补列，老库缺列时查询才不会 500
        Schema::ensureCommodityControl();
        Schema::ensureCommoditySharedLeaveMessage();
        Schema::ensureCommodityPromoteRatio();
        Schema::ensureOrderRefund();

        $model = CommodityRow::load(Commodity::query()->whereKey($id))->first();
        if (!$model) {
            throw new JSONException('商品不存在');
        }
        $categories = Category::flatMap();
        $row = CommodityRow::decorate([$model->toArray()], $categories)[0];
        $row['shared'] = is_array($row['shared'] ?? null) ? array_intersect_key($row['shared'], array_flip(CommodityRow::SHARED_FIELDS)) : null;
        //列表里是名称数组，抽屉要能点进分类，换成 [{id, name}]；名称数组另存一份
        $row['category_names'] = $row['category_path'];
        $row['category_path'] = self::categoryPath((int)$row['category_id'], $categories);
        $row['description_text'] = Shape::plainText($row['description'] ?? '', 300);

        $tracksCards = self::tracksCards($row);
        $counts = self::counts($id, $tracksCards);
        $sales = self::sales($id);

        $lookup = new Lookup();
        $lookup->preset(Lookup::COMMODITY, $id, Lookup::commodity((object)$row));
        $orders = (int)$sales->orders_all > 0 ? self::fetch('orders', $id, 1, Shape::LIST_LIMIT) : [];
        $coupons = $counts['coupons'] > 0 ? self::fetch('coupons', $id, 1, Shape::LIST_LIMIT) : [];
        $tickets = $counts['tickets'] > 0 ? self::fetch('tickets', $id, 1, Shape::LIST_LIMIT) : [];
        self::register('orders', $orders, $lookup);
        self::register('tickets', $tickets, $lookup);
        $lookup->load();

        $data = [
            'owner' => $owner,
            'commodity' => $row,
            'stats' => [
                'stock' => $tracksCards ? self::stock($model, $counts) : null,
                'sales' => self::salesWindows($sales),
                'orders' => [
                    'all' => (int)$sales->orders_all,
                    'paid' => (int)$sales->orders_paid,
                    'unpaid' => (int)$sales->orders_unpaid,
                ],
                'coupons' => ['count' => $counts['coupons'], 'active' => $counts['coupons_active']],
                'substations' => $counts['substations'],
                'tickets' => $counts['tickets'],
            ],
            'trend' => self::trend($id),
            'orders' => self::format('orders', $orders, $lookup),
            'coupons' => self::format('coupons', $coupons, $lookup),
            'tickets' => self::format('tickets', $tickets, $lookup),
        ];
        //插件附加的数据（订阅 ADMIN_API_COMMODITY_DETAIL），抽屉扩充在 api.ext 里拿
        $data['ext'] = Extension::collect(Hook::ADMIN_API_COMMODITY_DETAIL, $id, $data, $owner);
        return $data;
    }

    /**
     * @return array{list: array, total: int, page: int, limit: int}
     * @throws JSONException
     */
    public static function page(int $id, string $type, int $page, int $limit): array
    {
        if (!in_array($type, self::TYPES, true)) {
            throw new JSONException('请求参数不正确');
        }
        Schema::ensureOrderRefund();
        if (!Commodity::query()->whereKey($id)->exists()) {
            throw new JSONException('商品不存在');
        }

        $source = self::source($type, $id);
        $total = $source === null ? 0 : (int)(clone $source[0])->count();
        $rows = $total > ($page - 1) * $limit ? self::fetch($type, $id, $page, $limit) : [];
        $lookup = new Lookup();
        self::register($type, $rows, $lookup);
        $lookup->load();

        return ['list' => self::format($type, $rows, $lookup), 'total' => $total, 'page' => $page, 'limit' => $limit];
    }

    /**
     * @return array{0: mixed, 1: string[], 2: array}|null 查询、列、排序；表不存在时为 null
     */
    private static function source(string $type, int $id): ?array
    {
        return match ($type) {
            'orders' => [Order::query()->toBase()->where('commodity_id', $id), Shape::ORDER_COLUMNS, [['id', 'desc']]],
            'coupons' => [Coupon::query()->toBase()->where('commodity_id', $id), Shape::COUPON_COLUMNS, [['id', 'desc']]],
            'tickets' => Schema::tableExists('ticket')
                ? [Ticket::query()->toBase()->where('commodity_id', $id), Shape::TICKET_COLUMNS, [['id', 'desc']]]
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
        if ($type === 'orders') {
            $lookup->wantOrders($rows, true);
        } elseif ($type === 'tickets') {
            foreach ($rows as $row) {
                $lookup->want(Lookup::USER, $row->user_id);
            }
        }
    }

    private static function format(string $type, array $rows, Lookup $lookup): array
    {
        return array_map(static fn(object $row): array => match ($type) {
            'orders' => Shape::order($row, $lookup, true),
            'coupons' => Shape::coupon($row),
            'tickets' => Shape::ticket($row, $lookup),
        }, $rows);
    }

    /**
     * 卡密、优惠券、分站映射、工单的计数一次取回
     * @return array<string, int>
     */
    private static function counts(int $id, bool $tracksCards): array
    {
        $subqueries = [
            'coupons' => Coupon::query()->where('commodity_id', $id)->selectRaw('COUNT(*)'),
            'coupons_active' => Coupon::query()->where('commodity_id', $id)->where('status', 0)
                ->where(static function ($query) {
                    $query->whereNull('expire_time')->orWhere('expire_time', '>', Date::current());
                })->selectRaw('COUNT(*)'),
        ];
        if (Schema::tableExists('user_commodity')) {
            $subqueries['substations'] = UserCommodity::query()->where('commodity_id', $id)->selectRaw('COUNT(*)');
        }
        if (Schema::tableExists('ticket')) {
            $subqueries['tickets'] = Ticket::query()->where('commodity_id', $id)->selectRaw('COUNT(*)');
        }
        if ($tracksCards) {
            foreach (['card_unsold' => 0, 'card_sold' => 1, 'card_locked' => 2] as $alias => $status) {
                $subqueries[$alias] = Card::query()->where('commodity_id', $id)->where('status', $status)->selectRaw('COUNT(*)');
            }
        }
        $values = Shape::scalars($subqueries);
        $counts = [];
        foreach (['coupons', 'coupons_active', 'substations', 'tickets', 'card_unsold', 'card_sold', 'card_locked'] as $key) {
            $counts[$key] = (int)($values[$key] ?? 0);
        }
        return $counts;
    }

    /**
     * 订单数与各时间窗的销售，一次扫完该商品的订单
     */
    private static function sales(int $id): object
    {
        $paid = '`status` = 1 AND ' . Order::unrefundedSql();
        $net = '`amount` - COALESCE(`pay_cost`, 0)';
        $select = [
            'COUNT(*) AS orders_all',
            'COALESCE(SUM(CASE WHEN `status` = 1 THEN 1 ELSE 0 END), 0) AS orders_paid',
            'COALESCE(SUM(CASE WHEN `status` = 0 THEN 1 ELSE 0 END), 0) AS orders_unpaid',
            'COALESCE(SUM(CASE WHEN `status` = 1 AND `refund_status` = ' . Order::REFUND_DONE . ' THEN 1 ELSE 0 END), 0) AS refunded',
            "COALESCE(SUM(CASE WHEN {$paid} THEN 1 ELSE 0 END), 0) AS total_count",
            "COALESCE(SUM(CASE WHEN {$paid} THEN {$net} ELSE 0 END), 0) AS total_amount",
            "COALESCE(SUM(CASE WHEN {$paid} THEN `amount` ELSE 0 END), 0) AS total_gross",
            "COALESCE(SUM(CASE WHEN {$paid} THEN `card_num` ELSE 0 END), 0) AS total_quantity",
        ];
        $bindings = [];
        foreach (Shape::windows() as $name => [$start, $end]) {
            $in = "{$paid} AND `create_time` BETWEEN ? AND ?";
            $select[] = "COALESCE(SUM(CASE WHEN {$in} THEN 1 ELSE 0 END), 0) AS {$name}_count";
            $select[] = "COALESCE(SUM(CASE WHEN {$in} THEN {$net} ELSE 0 END), 0) AS {$name}_amount";
            $select[] = "COALESCE(SUM(CASE WHEN {$in} THEN `amount` ELSE 0 END), 0) AS {$name}_gross";
            $select[] = "COALESCE(SUM(CASE WHEN {$in} THEN `card_num` ELSE 0 END), 0) AS {$name}_quantity";
            array_push($bindings, $start, $end, $start, $end, $start, $end, $start, $end);
        }
        return Order::query()->toBase()->where('commodity_id', $id)->selectRaw(implode(', ', $select), $bindings)->first();
    }

    private static function salesWindows(object $sales): array
    {
        $result = [];
        foreach (array_merge(array_keys(Shape::windows()), ['total']) as $name) {
            $result[$name] = [
                'count' => (int)$sales->{$name . '_count'},
                'amount' => Shape::money($sales->{$name . '_amount'}),
                'gross' => Shape::money($sales->{$name . '_gross'}),
                'quantity' => (int)$sales->{$name . '_quantity'},
            ];
        }
        $result['refunded'] = (int)$sales->refunded;
        return $result;
    }

    /**
     * 近 14 天（含今天）每天的成交，从早到晚，没有成交的日子补 0
     * @return array<int, array{date: string, count: int, amount: string}>
     */
    private static function trend(int $id): array
    {
        $rows = Order::query()->toBase()
            ->where('commodity_id', $id)
            ->where('status', 1)
            ->whereRaw(Order::unrefundedSql())
            ->where('create_time', '>=', Date::calcDay(1 - self::TREND_DAYS))
            ->selectRaw('DATE(`create_time`) AS day, COUNT(*) AS count, COALESCE(SUM(`amount` - COALESCE(`pay_cost`, 0)), 0) AS amount')
            ->groupByRaw('DATE(`create_time`)')
            ->get();
        $byDay = [];
        foreach ($rows as $row) {
            $byDay[(string)$row->day] = $row;
        }
        $trend = [];
        for ($offset = 1 - self::TREND_DAYS; $offset <= 0; $offset++) {
            $day = substr(Date::calcDay($offset), 0, 10);
            $trend[] = [
                'date' => $day,
                'count' => (int)($byDay[$day]->count ?? 0),
                'amount' => Shape::money($byDay[$day]->amount ?? 0),
            ];
        }
        return $trend;
    }

    /**
     * 本地卡密发货的库存：总数与按种类 / SKU 组合（只列当前配置里还买得到的组合）
     */
    private static function stock(Commodity $model, array $counts): array
    {
        $bySku = [];
        //没有种类 / SKU 选项的商品不用再按组合分组统计（结果只会是一行「无规格」）
        $config = Sku::configArray($model->config);
        $combos = empty($config['category']) && empty($config['sku']) ? [] : SkuStock::detail($model);
        foreach ($combos as $combo) {
            $race = trim((string)($combo['race'] ?? ''));
            $sku = is_array($combo['sku'] ?? null) ? $combo['sku'] : [];
            if ($race === '' && $sku === []) {
                continue;
            }
            $parts = $race === '' ? [] : [$race];
            foreach ($sku as $name => $value) {
                $parts[] = "{$name}: {$value}";
            }
            $bySku[] = [
                'race' => $race === '' ? null : $race,
                'sku' => $sku === [] ? null : $sku,
                'label' => implode(' / ', $parts),
                'unsold' => (int)$combo['unsold'],
                'locked' => (int)$combo['locked'],
                'sold' => (int)$combo['sold'],
                'total' => (int)$combo['total'],
            ];
        }
        return [
            'unsold' => $counts['card_unsold'],
            'locked' => $counts['card_locked'],
            'sold' => $counts['card_sold'],
            'by_sku' => $bySku,
        ];
    }

    /** 与 SkuStock 同口径：自动发货、非对接、非插件托管的商品才按本地卡密算库存 */
    private static function tracksCards(array $row): bool
    {
        return (int)($row['delivery_way'] ?? -1) === 0
            && (int)($row['shared_id'] ?? 0) <= 0
            && (int)($row['dock_g_id'] ?? 0) <= 0;
    }

    /**
     * 顶级分类 → 商品所在分类
     * @param array<int, array{name: string, pid: int}> $categories Category::flatMap()
     * @return array<int, array{id: int, name: string}>
     */
    private static function categoryPath(int $categoryId, array $categories): array
    {
        $path = [];
        $depth = 0;
        while ($categoryId > 0 && isset($categories[$categoryId]) && $depth < 100) {
            array_unshift($path, ['id' => $categoryId, 'name' => $categories[$categoryId]['name']]);
            $categoryId = $categories[$categoryId]['pid'];
            $depth++;
        }
        return $path;
    }
}
