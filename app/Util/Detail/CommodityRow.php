<?php
declare(strict_types=1);

namespace App\Util\Detail;

use App\Model\Category;
use App\Util\Client;
use App\Util\Date;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\Relation;

/**
 * 后台商品列表的一行（/admin/api/commodity/data）。商品详情抽屉用同一份定义，两边字段始终一致。
 */
final class CommodityRow
{
    /** 对接平台只带展示用的列（各版本建表就有的列）：app_id / app_key 是上游凭证，列表接口所有后台角色都拿得到，不能下发 */
    public const SHARED_FIELDS = ['id', 'type', 'name', 'domain'];

    /**
     * 列表行要带的关联与统计列
     */
    public static function load(Builder $builder): Builder
    {
        return $builder->with(['shared' => function (Relation $relation) {
            $relation->select(self::SHARED_FIELDS);
        }, 'category', 'owner' => function (Relation $relation) {
            $relation->with(['business' => function (Relation $relation) {
                $relation->select(['id', 'user_id', 'subdomain', 'topdomain']);
            }])->select(["id", "username", "avatar"]);
        }])->withCount([
            'card as card_count' => function (Builder $builder) {
                $builder->where("status", 0);
            },
            'card as card_success_count' => function (Builder $builder) {
                $builder->where("status", 1);
            },
            //商品销售额（扣除支付通道手续费 pay_cost，不含商品成本 rent）。issue #903；以下四项均不含已退款订单（#1145）
            'order as order_all_amount' => function (Builder $relation) {
                $relation->where("status", 1)->unrefunded()->select(\App\Model\Order::query()->raw("COALESCE(sum(amount - COALESCE(pay_cost, 0)),0) as order_all_amount"));
            },
            //过去7天内盈利
            'order as order_week_amount' => function (Builder $relation) {
                $relation->whereBetween('create_time', [Date::weekDay(1, Date::TYPE_START), Date::weekDay(7, Date::TYPE_END)])->where("status", 1)->unrefunded()->select(\App\Model\Order::query()->raw("COALESCE(sum(amount - COALESCE(pay_cost, 0)),0) as order_week_amount"));
            },
            //昨日盈利
            'order as order_yesterday_amount' => function (Builder $relation) {
                $relation->whereBetween('create_time', [Date::calcDay(-1), Date::calcDay(-1, Date::TYPE_END)])->where("status", 1)->unrefunded()->select(\App\Model\Order::query()->raw("COALESCE(sum(amount - COALESCE(pay_cost, 0)),0) as order_yesterday_amount"));
            },
            //今日盈利
            'order as order_today_amount' => function (Builder $relation) {
                $relation->whereBetween('create_time', [Date::calcDay(), Date::calcDay(0, Date::TYPE_END)])->where("status", 1)->unrefunded()->select(\App\Model\Order::query()->raw("COALESCE(sum(amount - COALESCE(pay_cost, 0)),0) as order_today_amount"));
            }
        ]);
    }

    /**
     * 补上展示用字段：商品链接、分类路径、规格缺货、列表缩略图
     * @param array $rows load() 查出的行（toArray 后）
     * @param array|null $categoryFlatMap 调用方已加载 Category::flatMap() 时传入，省一次查询
     * @return array
     */
    public static function decorate(array $rows, ?array $categoryFlatMap = null): array
    {
        if ($rows === []) {
            return $rows;
        }
        $clientUrl = Client::getUrl();
        //无限极分类完整路径：一次性加载分类扁平映射，循环内复用避免 N+1
        $categoryFlatMap ??= Category::flatMap();
        $skuOutages = self::skuOutages($rows);
        foreach ($rows as &$val) {
            $url = $clientUrl;
            if ($val['owner'] && $val['owner']['business']) {
                if ($val['owner']['business']['subdomain']) {
                    $url = "https://" . $val['owner']['business']['subdomain'];
                }
                if ($val['owner']['business']['topdomain']) {
                    $url = "https://" . $val['owner']['business']['topdomain'];
                }
            }
            $val['share_url'] = $url . "/item/{$val['id']}";
            //顶级分类 -> 子分类 -> 商品所属分类
            $val['category_path'] = Category::resolvePath((int)($val['category_id'] ?? 0), $categoryFlatMap);
            $outage = $skuOutages[(int)$val['id']] ?? null;
            $val['sku_combo_count'] = $outage['combos'] ?? 0;
            $val['sku_out_count'] = $outage['out'] ?? 0;
            $val['sku_out'] = $outage['sample'] ?? [];
            //列表里显示的小图；没有（外链、小图、不能缩）时前端用原图。cover 本身不动，编辑、放大都还是原图
            $val['cover_thumb'] = \App\Util\Thumbnail::url($val['cover'] ?? null);
        }
        unset($val);
        return $rows;
    }

    /**
     * Race / SKU combinations at zero stock for the listed page (issue #985).
     * The badge is auxiliary, so a failure here must not break the list.
     * @param array $rows
     * @return array<int, array{combos: int, out: int, sample: array}>
     */
    private static function skuOutages(array $rows): array
    {
        try {
            return \App\Util\SkuStock::outages($rows);
        } catch (\Throwable $e) {
            \Kernel\Util\Log::inst()->error("[商品规格缺货] " . $e->getFile() . ":" . $e->getLine() . " " . $e->getMessage());
            return [];
        }
    }
}
