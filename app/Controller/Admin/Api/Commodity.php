<?php
declare(strict_types=1);

namespace App\Controller\Admin\Api;


use App\Controller\Base\API\Manage;
use App\Entity\Query\Get;
use App\Entity\Query\Save;
use App\Interceptor\ManageSession;
use App\Model\ManageLog;
use App\Util\LangRecycle;
use App\Service\Query;
use App\Util\Client;
use App\Util\Date;
use App\Util\Ini;
use App\Util\Str;
use Illuminate\Database\Capsule\Manager as DB;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\Relation;
use Kernel\Annotation\Inject;
use Kernel\Annotation\Interceptor;
use Kernel\Context\Interface\Request;
use Kernel\Exception\JSONException;
use Kernel\Exception\NotFoundException;
use Kernel\Exception\RuntimeException;
use Kernel\Waf\Filter;

#[Interceptor(ManageSession::class, Interceptor::TYPE_API)]
class Commodity extends Manage
{
    #[Inject]
    private Query $query;

    private const BATCH_SETTING_FIELDS = [
        'api_status',
        'password_status',
        'coupon',
        'inventory_hidden',
        'recommend',
        'shared_sync',
        'shared_amount_sync',
        'shared_config_sync',
        'shared_leave_message_sync',
    ];

    /**
     * @param mixed $value
     * @return int[]
     */
    private function commodityIds(mixed $value): array
    {
        if (is_string($value)) {
            $value = explode(',', $value);
        }
        if (!is_array($value)) {
            $value = [$value];
        }

        $ids = [];
        foreach ($value as $candidate) {
            if (is_int($candidate)) {
                $id = $candidate;
            } elseif (is_string($candidate) && ctype_digit(trim($candidate))) {
                $id = (int)trim($candidate);
            } else {
                throw new JSONException('商品 ID 必须是正整数');
            }
            if ($id <= 0) {
                throw new JSONException('商品 ID 必须是正整数');
            }
            $ids[] = $id;
        }
        $ids = array_values(array_unique($ids));
        if (count($ids) > 500) {
            throw new JSONException('单次最多操作 500 个商品');
        }
        return $ids;
    }

    /**
     * @param Builder $query
     * @return array<int, int>
     */
    private function groupedCommodityReferenceCounts(Builder $query): array
    {
        $rows = $query
            ->select(['commodity_id'])
            ->selectRaw('COUNT(*) AS reference_count')
            ->groupBy('commodity_id')
            ->get();
        $counts = [];
        foreach ($rows as $row) {
            $commodityId = (int)$row->commodity_id;
            if ($commodityId > 0) {
                $counts[$commodityId] = (int)$row->reference_count;
            }
        }
        return $counts;
    }

    /**
     * @param int[] $commodityIds
     * @param array<int, string> $namesById
     * @param array<string, array<int, int>> $referenceCounts
     * @return array{deletable_ids:int[], deletable_names:string[], blocked_count:int, blocked_names:string[]}
     */
    /**
     * 有关联数据不再阻止删除 —— 关联的卡密、订单、优惠券、商户映射、工单
     * 会由 App\Util\CommodityPurge::cascade() 一并删掉。
     * 这里只负责把名字挑出来，给前端的确认弹窗用。
     */
    private function commodityDeletionPlan(array $commodityIds, array $namesById, array $referenceCounts): array
    {
        $deletableNames = [];
        foreach ($commodityIds as $commodityId) {
            if (count($deletableNames) >= 3) {
                break;
            }
            $deletableNames[] = (string)($namesById[$commodityId] ?? "商品 #{$commodityId}");
        }

        return [
            'deletable_ids' => $commodityIds,
            'deletable_names' => $deletableNames,
            'blocked_count' => 0,
            'blocked_names' => [],
        ];
    }

    /**
     * Resolve every relationship which would be changed or orphaned by a
     * physical commodity deletion. Historical records are deliberately treated
     * as blockers; administrators should delist or hide used commodities.
     *
     * @param int[] $requestedIds
     * @param bool $lock
     * @return array
     * @throws JSONException
     */
    private function commodityDeleteImpact(array $requestedIds, bool $lock = false): array
    {
        if ($requestedIds === []) {
            throw new JSONException('你还没有选择商品');
        }

        $query = \App\Model\Commodity::query()
            ->whereIn('id', $requestedIds)
            ->orderBy('id')
            ->select(['id', 'name']);
        if ($lock) {
            $query->lockForUpdate();
        }
        $commodities = $query->get();
        $commodityIds = $commodities->pluck('id')->map(static fn($id): int => (int)$id)->all();
        $missingIds = array_values(array_diff($requestedIds, $commodityIds));
        $namesById = [];
        foreach ($commodities as $commodity) {
            $namesById[(int)$commodity->id] = (string)$commodity->name;
        }

        $cardCounts = [];
        $soldCardCounts = [];
        $orderCounts = [];
        $couponCounts = [];
        $merchantMappingCounts = [];
        $ticketCounts = [];
        $commodityGroupCounts = [];
        $commodityGroupCount = 0;
        $commodityGroupNames = [];

        if ($commodityIds !== []) {
            $cardQuery = \App\Model\Card::query()->whereIn('commodity_id', $commodityIds);
            $cardCounts = $this->groupedCommodityReferenceCounts(clone $cardQuery);
            $soldCardCounts = $this->groupedCommodityReferenceCounts(
                (clone $cardQuery)->where(function (Builder $builder) {
                    $builder->where('status', 1)->orWhereNotNull('order_id');
                })
            );
            $orderCounts = $this->groupedCommodityReferenceCounts(
                \App\Model\Order::query()->whereIn('commodity_id', $commodityIds)
            );
            $couponCounts = $this->groupedCommodityReferenceCounts(
                \App\Model\Coupon::query()->whereIn('commodity_id', $commodityIds)
            );
            //商户映射、工单、商品分组都是后来版本引入的表（3.1.3~3.5.1），
            //升级不完整的老库可能整张缺失——缺表按零引用降级，别让删除功能整个 500（issue #837）
            $merchantMappingCounts = \App\Util\Schema::tableExists('user_commodity')
                ? $this->groupedCommodityReferenceCounts(
                    \App\Model\UserCommodity::query()->whereIn('commodity_id', $commodityIds)
                )
                : [];
            $ticketCounts = \App\Util\Schema::tableExists('ticket')
                ? $this->groupedCommodityReferenceCounts(
                    \App\Model\Ticket::query()->whereIn('commodity_id', $commodityIds)
                )
                : [];

            // CommodityGroup stores references in JSON and therefore has no
            // database foreign key. The final delete path locks the complete,
            // ordered group scan after locking commodities. CommodityGroup::save()
            // uses the same Commodity -> CommodityGroup order, so a concurrent edit
            // cannot create an orphan between this scan and the physical deletion.
            $commodityGroupQuery = \App\Model\CommodityGroup::query()
                ->orderBy('id')
                ->select(['id', 'name', 'commodity_list']);
            if ($lock) {
                $commodityGroupQuery->lockForUpdate();
            }
            $commodityIdLookup = array_fill_keys($commodityIds, true);
            $commodityGroupRows = \App\Util\Schema::tableExists('commodity_group')
                ? $commodityGroupQuery->get()
                : collect();
            foreach ($commodityGroupRows as $commodityGroup) {
                $references = $commodityGroup->commodity_list;
                if (!is_array($references)) {
                    $references = [$references];
                }
                $matchedIds = [];
                foreach ($references as $reference) {
                    if (is_int($reference)) {
                        $referenceId = $reference;
                    } elseif (is_string($reference) && ctype_digit(trim($reference))) {
                        $referenceId = (int)trim($reference);
                    } else {
                        continue;
                    }
                    if ($referenceId > 0 && isset($commodityIdLookup[$referenceId])) {
                        $matchedIds[$referenceId] = true;
                    }
                }
                if ($matchedIds === []) {
                    continue;
                }
                $commodityGroupCount++;
                if (count($commodityGroupNames) < 3) {
                    $commodityGroupNames[] = (string)$commodityGroup->name;
                }
                foreach (array_keys($matchedIds) as $matchedId) {
                    $commodityGroupCounts[$matchedId] = (int)($commodityGroupCounts[$matchedId] ?? 0) + 1;
                }
            }
        }

        $plan = $this->commodityDeletionPlan($commodityIds, $namesById, [
            'cards' => $cardCounts,
            'orders' => $orderCounts,
            'coupons' => $couponCounts,
            'merchant_mappings' => $merchantMappingCounts,
            'tickets' => $ticketCounts,
            'commodity_groups' => $commodityGroupCounts,
        ]);
        $missingCount = count($missingIds);
        $deletableCount = count($plan['deletable_ids']);
        $skippedCount = $plan['blocked_count'] + $missingCount;

        return [
            'commodity_ids' => $commodityIds,
            'deletable_ids' => $plan['deletable_ids'],
            'missing_ids' => $missingIds,
            'names' => $commodities->pluck('name')->take(3)->values()->all(),
            'deletable_names' => $plan['deletable_names'],
            'blocked_names' => $plan['blocked_names'],
            'requested_count' => count($requestedIds),
            'commodity_count' => count($commodityIds),
            'deletable_count' => $deletableCount,
            'blocked_count' => $plan['blocked_count'],
            'missing_count' => $missingCount,
            'skipped_count' => $skippedCount,
            'card_count' => array_sum($cardCounts),
            'sold_card_count' => array_sum($soldCardCounts),
            'order_count' => array_sum($orderCounts),
            'coupon_count' => array_sum($couponCounts),
            'merchant_mapping_count' => array_sum($merchantMappingCounts),
            'ticket_count' => array_sum($ticketCounts),
            'commodity_group_count' => $commodityGroupCount,
            'commodity_group_names' => $commodityGroupNames,
            'can_delete' => $skippedCount === 0,
        ];
    }

    /**
     * 商品管理左侧的分类树（主站分类 + 按商家分组的商家分类，数量含下级），跟随列表的显示范围。
     * @return array
     */
    public function categoryTree(): array
    {
        return $this->json(data: \App\Util\CategoryTree::forAdmin(
            (int)($_POST['display_scope'] ?? 0),
            (int)($_POST['user_id'] ?? 0)
        ));
    }

    /**
     * @return array
     */
    public function data(): array
    {
        \App\Util\Schema::ensureCommodityControl();
        \App\Util\Schema::ensureCommoditySharedLeaveMessage();
        \App\Util\Schema::ensureCommodityPromoteRatio();
        $map = $_POST;
        $get = new Get(\App\Model\Commodity::class);
        $get->setPaginate((int)$this->request->post("page"), (int)$this->request->post("limit"));
        $get->setWhere($map);
        $get->setOrderBy(...$this->query->getOrderBy($map, "sort", "asc"));
        //排序值相同（绝大多数商品都是 0）时按 id 定先后：分页才不会漏行重行，拖动排序也要以这个顺序为准（见 reorder()）
        $get->addOrderBy("id", "asc");

        $data = $this->query->get($get, function (Builder $builder) use ($map) {
            //左侧分类树：选中分类时连同全部下级分类一起筛
            if (isset($map['category_tree']) && (int)$map['category_tree'] > 0) {
                $builder = $builder->whereIn("category_id", \App\Util\CategoryTree::descendantIds((int)$map['category_tree']));
            }
            if (isset($map['display_scope'])) {
                if ($map['display_scope'] == 1) {
                    $builder = $builder->where("owner", 0);
                } elseif ($map['display_scope'] == 2) {
                    if (isset($map['user_id']) && $map['user_id'] > 0) {
                        $builder = $builder->where("owner", $map['user_id']);
                    } else {
                        $builder = $builder->where("owner", "!=", 0);
                    }
                }
            }

            return $builder->with(['shared', 'category', 'owner' => function (Relation $relation) {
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
        });

        $clientUrl = Client::getUrl();
        //无限极分类完整路径：一次性加载分类扁平映射，循环内复用避免 N+1
        $categoryFlatMap = $data['list'] ? \App\Model\Category::flatMap() : [];
        $skuOutages = $this->skuOutages($data['list']);
        foreach ($data['list'] as &$val) {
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
            $val['category_path'] = \App\Model\Category::resolvePath((int)($val['category_id'] ?? 0), $categoryFlatMap);
            $outage = $skuOutages[(int)$val['id']] ?? null;
            $val['sku_combo_count'] = $outage['combos'] ?? 0;
            $val['sku_out_count'] = $outage['out'] ?? 0;
            $val['sku_out'] = $outage['sample'] ?? [];
        }


        return $this->json(data: $data);
    }

    /**
     * Race / SKU combinations at zero stock for the listed page (issue #985).
     * The badge is auxiliary, so a failure here must not break the list.
     * @param array $rows
     * @return array<int, array{combos: int, out: int, sample: array}>
     */
    private function skuOutages(array $rows): array
    {
        try {
            return \App\Util\SkuStock::outages($rows);
        } catch (\Throwable $e) {
            \Kernel\Util\Log::inst()->error("[商品规格缺货] " . $e->getFile() . ":" . $e->getLine() . " " . $e->getMessage());
            return [];
        }
    }


    /**
     * @param Request $request
     * @return array
     * @throws JSONException
     */
    public function save(Request $request): array
    {
        \App\Util\Schema::ensureCommodityControl();
        \App\Util\Schema::ensureCommodityDeliveryAuto();
        \App\Util\Schema::ensureCommoditySharedLeaveMessage();
        $raw = $request->post(flags: Filter::NORMAL);
        $allowed = [
            'id', 'category_id', 'name', 'description', 'cover', 'factory_price', 'price', 'user_price',
            'status', 'api_status', 'delivery_way', 'delivery_auto_mode', 'delivery_message', 'delivery_auto', 'contact_type',
            'password_status', 'sort', 'coupon', 'shared_id', 'shared_code', 'shared_premium',
            'shared_premium_type', 'shared_premium_template',
            'seckill_status', 'seckill_start_time', 'seckill_end_time', 'draft_status',
            'draft_premium', 'inventory_hidden', 'leave_message', 'recommend', 'send_email', 'only_user',
            'purchase_count', 'widget', 'level_price', 'level_disable', 'minimum', 'maximum', 'shared_sync',
            'config', 'hide', 'stock', 'inventory_sync', 'shared_amount_sync', 'shared_config_sync', 'shared_leave_message_sync',
            'tags', 'substation_disable', 'promote_ratio',
            'pay_intercept',
            'dock_g_id', 'dock_mode', 'dock_mode_value', 'dock_lucky_decimal', 'dock_sync_price',
            'dock_sync_content', 'dock_sync_title', 'dock_sync_now',
            'asyn_request_status', 'asyn_request_type', 'asyn_request_url', 'asyn_request_template',
        ];
        $map = array_intersect_key($raw, array_flip($allowed));

        // widget/tags 来自表单的 widget/attribute 组件，提交前恒做 encodeURIComponent
        //（防输入清洗层伤 JSON）。旧版靠清洗层的隐式二次 urldecode 还原成明文入库，
        // 清洗层修正（#833）后必须在消费点显式解码——与插件/主题配置保存（Plugin.php）的惯例一致，
        // 否则编码态入库会炸掉编辑弹窗和买家侧的控件渲染。
        foreach (['widget', 'tags'] as $encodedKey) {
            if (isset($map[$encodedKey]) && is_string($map[$encodedKey])) {
                $map[$encodedKey] = urldecode($map[$encodedKey]);
            }
        }

        // 标签（#807）：表单提交的是 attribute 组件的 [{name,value}]，
        // 这里归一化成 [{text,color}] 并做数量/长度/颜色白名单裁剪
        if (array_key_exists('tags', $map)) {
            \App\Util\Schema::ensureCommodityTags();
            $map['tags'] = \App\Model\Commodity::normalizeTags($map['tags']);
        }

        //商品介绍是富文本，但必须与商户端同一条 post() 净化管线（HTMLPurifier：去脚本/事件/伪协议、留排版）。
        //$map['description'] 已经是 $raw（post(NORMAL)=已净化）里的值，这里不再用 unsafePost 原文覆盖它——
        //否则任意管理员档位即可把可执行 HTML 写进 item.description(∈ RAW_PATHS 原样渲染) → 全站存储型 XSS。

        $id = isset($map['id']) ? (int)$map['id'] : 0;
        $current = $id > 0 ? \App\Model\Commodity::query()->find($id) : null;
        if ($id > 0 && !$current) {
            throw new JSONException('商品不存在');
        }

        // create new
        if ($id === 0) {
            if (trim((string)($map['name'] ?? '')) === '') {
                throw new JSONException("商品名称不能为空哦(｡￫‿￩｡)");
            }
            if (!isset($map['category_id']) || (int)$map['category_id'] <= 0) {
                throw new JSONException('请选择商品分类');
            }
            if (!isset($map['price'], $map['user_price']) || (float)$map['price'] < 0 || (float)$map['user_price'] < 0) {
                throw new JSONException("商品单价不能低于0哦(｡￫‿￩｡)");
            }
        } elseif (array_key_exists('name', $map) && trim((string)$map['name']) === '') {
            throw new JSONException('商品名称不能为空');
        }

        //如果选择了别人平台
        if (array_key_exists('shared_id', $map) && (int)$map['shared_id'] !== 0) {
            $map['delivery_way'] = 0;
            if (trim((string)($map['shared_code'] ?? '')) === '') {
                throw new JSONException("您选择了对接别人店铺，所以要填写商品对接代码哦(｡￫‿￩｡)");
            }
        }

        \App\Model\Commodity::assertDeliveryAuto($map, $current);

        //加价模板（issue #798）：选了模板就必须指向一个存在的模板；切回普通加价时要把模板清掉，
        //否则每次远端同步还会按老模板重算价格
        if (array_key_exists('shared_premium_type', $map)) {
            if ((int)$map['shared_premium_type'] === \App\Model\PriceTemplate::SHARED_PREMIUM_TYPE) {
                $templateId = (int)($map['shared_premium_template'] ?? 0);
                if ($templateId < 1 || !\App\Model\PriceTemplate::query()->whereKey($templateId)->exists()) {
                    throw new JSONException('加价模式选择了加价模板，请再选择一个有效的模板');
                }
                $map['shared_premium_template'] = $templateId;
            } else {
                $map['shared_premium_template'] = 0;
            }
        }

        if (isset($map['seckill_status']) && (int)$map['seckill_status'] === 1) {
            if (empty($map['seckill_start_time']) || empty($map['seckill_end_time'])) {
                throw new JSONException("您开启了秒杀功能，所以请指定秒杀的开始时间和结束时间哦(｡￫‿￩｡)");
            }
            if (strtotime($map['seckill_end_time']) < strtotime($map['seckill_start_time'])) {
                throw new JSONException("秒杀结束时间不能低于秒杀开始时间哦，请认真指定秒杀结束时间(｡￫‿￩｡)");
            }
        }

        if (isset($map['draft_status']) && (int)$map['draft_status'] === 1) {
            if (!array_key_exists('draft_premium', $map) || $map['draft_premium'] === "") {
                throw new JSONException("您开启了预选卡密功能，请填写预选时的溢价(｡￫‿￩｡)");
            }
        }

        //解析配置文件
        if (!empty($map['config'])) {
            Ini::toArray($map['config']);
        }

        //校验会员等级独立配置，脏数据入库会导致登录用户的商品列表整体报错
        if (!empty($map['level_price'])) {
            \App\Model\Commodity::validateLevelPrice((string)$map['level_price']);
        }

        foreach (['factory_price', 'price', 'user_price', 'shared_premium', 'draft_premium'] as $moneyField) {
            if (!array_key_exists($moneyField, $map) || $map[$moneyField] === '') {
                continue;
            }
            $value = filter_var($map[$moneyField], FILTER_VALIDATE_FLOAT);
            if ($value === false || !is_finite((float)$value) || (float)$value < 0) {
                throw new JSONException('商品金额必须是大于等于 0 的有效数字');
            }
        }
        //推广分成比例（#1207）：留空 = 跟随全站，要写成 NULL；0 = 不参与。setMap 会跳过空字符串，所以单独强制写入
        $promoteRatio = false;
        if (array_key_exists('promote_ratio', $map)) {
            $raw = is_scalar($map['promote_ratio']) ? trim(rtrim(trim((string)$map['promote_ratio']), '%')) : '';
            $promoteRatio = $raw === '' ? null : \App\Util\Promotion::normalizeRatio($raw);
            if ($raw !== '' && $promoteRatio === null) {
                throw new JSONException('推广分成比例要填 0 到 100 的数字，最多两位小数；留空跟随全站');
            }
            unset($map['promote_ratio']);
            \App\Util\Schema::ensureCommodityPromoteRatio();
            //补列失败（数据库账号没有 ALTER 权限）时不写这一列，别让整个商品保存失败
            if (!\Illuminate\Database\Capsule\Manager::schema()->hasColumn('commodity', 'promote_ratio')) {
                $promoteRatio = false;
            }
        }

        if (array_key_exists('stock', $map) && $map['stock'] !== '') {
            $stock = filter_var($map['stock'], FILTER_VALIDATE_INT, [
                'options' => ['min_range' => 0, 'max_range' => 2147483647],
            ]);
            if ($stock === false) {
                throw new JSONException('商品库存必须是有效的非负整数');
            }
            $map['stock'] = $stock;
        }

        $save = new Save(\App\Model\Commodity::class);
        //封面是可选字段，允许清空（移除商品封面图）
        $save->allowEmpty = ['cover'];
        $save->setMap($map, $allowed);
        if (array_key_exists('config', $map)) {
            $save->addForceMap('config', $map['config'] ?? '');
        }
        if ($promoteRatio !== false) {
            $save->addForceMap('promote_ratio', $promoteRatio);
        }
        $newCode = '';
        if ($id === 0) {
            $newCode = strtoupper(Str::generateRandStr(16));
            $save->addForceMap('owner', 0);
            $save->addForceMap('code', $newCode);
        } else {
            $save->disableAddable();
        }
        $save->enableCreateTime();
        $owner = $current ? (int)$current->owner : 0;
        $saved = DB::transaction(function () use ($save, $map, $id, $owner) {
            // Category deletion uses the same Category -> Commodity lock order.
            // Holding the target category row until the commodity write commits
            // prevents a create/move from racing a physical category deletion.
            if (array_key_exists('category_id', $map)) {
                $category = \App\Model\Category::query()
                    ->where('owner', $owner)
                    ->where('id', (int)$map['category_id'])
                    ->lockForUpdate()
                    ->first();
                if (!$category) {
                    throw new JSONException('商品分类不存在或不属于同一创建者');
                }
            }

            if ($id > 0) {
                $lockedCommodity = \App\Model\Commodity::query()
                    ->where('id', $id)
                    ->where('owner', $owner)
                    ->lockForUpdate()
                    ->first();
                if (!$lockedCommodity) {
                    throw new JSONException('商品不存在');
                }
                if ((int)$lockedCommodity->ban === 1 && (int)($map['status'] ?? 0) === 1) {
                    throw new JSONException('该商品已被平台下架，请先解除平台下架');
                }
            }

            return $this->query->save($save);
        });
        if (!$saved) {
            throw new JSONException("保存失败，请检查信息填写是否完整");
        }

        ManageLog::log($this->getManage(), "[修改/新增]商品");
        //Query::save() 只返回 bool，新建路径拿不到自增 id，靠刚生成的 code 回查（code 有索引）
        $changedId = $id > 0 ? $id : (int)\App\Model\Commodity::query()->where('code', $newCode)->value('id');
        if ($changedId > 0) {
            //hook() 的变参是按引用接收的，字面量和表达式都传不进去，必须先落成变量
            $ebIds = [$changedId];
            $ebAction = $id > 0 ? 'update' : 'create';
            hook(\App\Consts\Hook::COMMODITY_CHANGE_AFTER, $ebIds, $ebAction, $current);
        }

        //改掉的旧文案要把它的翻译带走：翻译库按 md5(原文) 寻址，不回收的话改一次名字
        //就多一条没人认领的废词条，日子久了词条表里全是垃圾（GitHub #888）
        if ($current !== null && $changedId > 0) {
            $before = LangRecycle::commodityTexts($current);
            $after = LangRecycle::commodityTexts(\App\Model\Commodity::query()->find($changedId));
            LangRecycle::release(array_diff($before, $after));
        }

        return $this->json(200, '（＾∀＾）保存成功');
    }


    /**
     * @return array
     * @throws JSONException
     */
    public function del(): array
    {
        $requestedIds = $this->commodityIds($_POST['list'] ?? []);
        //删完就查不到了，先把这些商品的文案抓在手上，事务成功后再去回收它们的翻译
        $doomedTexts = [];
        foreach (\App\Model\Commodity::query()->whereIn('id', $requestedIds)->get() as $doomed) {
            $doomedTexts = array_merge($doomedTexts, LangRecycle::commodityTexts($doomed));
        }
        try {
            $impact = DB::transaction(function () use ($requestedIds): array {
                $impact = $this->commodityDeleteImpact($requestedIds, true);
                if (count($requestedIds) === 1 && $impact['missing_count'] > 0) {
                    throw new JSONException('商品不存在，请刷新后重试');
                }

                $ids = $impact['commodity_ids'];
                if ($ids !== []) {
                    \App\Util\CommodityPurge::cascade($ids);
                }

                $expectedDeleteCount = count($ids);
                $deleted = $expectedDeleteCount > 0
                    ? \App\Model\Commodity::query()->whereIn('id', $ids)->delete()
                    : 0;
                if ($deleted !== $expectedDeleteCount) {
                    throw new JSONException('商品删除数量异常，操作已回滚，请刷新后重试');
                }
                return $impact;
            });
        } catch (JSONException $e) {
            throw $e;
        } catch (\Throwable $e) {
            //与 deleteImpact 同理：事务已回滚，把真实原因透出去并落日志（issue #837）
            \Kernel\Util\Log::inst()->error("[商品删除] " . $e->getFile() . ":" . $e->getLine() . " " . $e->getMessage());
            throw new JSONException("商品删除失败，操作已回滚：" . mb_substr($e->getMessage(), 0, 160));
        }

        $deletedIds = array_values(array_map('intval', (array)($impact['commodity_ids'] ?? [])));
        if ($deletedIds !== []) {
            \App\Util\CardFile\Purge::sweepOrphans();
            $ebAction = 'delete';
            $ebBefore = null;
            hook(\App\Consts\Hook::COMMODITY_CHANGE_AFTER, $deletedIds, $ebAction, $ebBefore);
            //商品没了，它的翻译也跟着走（前提是没有别的商品/分类/历史订单还在用同一段文案）
            LangRecycle::release($doomedTexts);
        }

        $deletedCount = $impact['deletable_count'];
        $skippedCount = $impact['skipped_count'];
        $operation = count($requestedIds) > 1 ? '批量删除' : '删除';
        ManageLog::log(
            $this->getManage(),
            "[{$operation}]商品，成功：{$deletedCount}，跳过：{$skippedCount}"
        );
        $message = $skippedCount > 0
            ? "批量删除完成：成功 {$deletedCount} 个，跳过 {$skippedCount} 个"
            : '（＾∀＾）移除成功';
        return $this->json(200, $message, [
            'count' => $deletedCount,
            'deleted_count' => $deletedCount,
            'skipped_count' => $skippedCount,
            'blocked_count' => $impact['blocked_count'],
            'missing_count' => $impact['missing_count'],
            'blocked_names' => $impact['blocked_names'],
            'card_count' => $impact['card_count'],
            'order_count' => $impact['order_count'],
            'coupon_count' => $impact['coupon_count'],
            'merchant_mapping_count' => $impact['merchant_mapping_count'],
            'ticket_count' => $impact['ticket_count'],
            'commodity_group_count' => $impact['commodity_group_count'],
        ]);
    }

    /**
     * Read-only impact preview for the irreversible delete dialog.
     * @return array
     * @throws JSONException
     */
    public function deleteImpact(): array
    {
        try {
            $impact = $this->commodityDeleteImpact($this->commodityIds($_POST['list'] ?? []));
        } catch (JSONException $e) {
            throw $e;
        } catch (\Throwable $e) {
            //底层异常（缺表/缺列、SQL 报错等）原样透给前端并落日志。
            //以前这里会冒泡成 HTML 错误页，前端只能报一句「无法计算商品删除影响」，
            //站长与我们都拿不到任何线索（issue #837）
            \Kernel\Util\Log::inst()->error("[商品删除影响] " . $e->getFile() . ":" . $e->getLine() . " " . $e->getMessage());
            throw new JSONException("删除影响计算失败：" . mb_substr($e->getMessage(), 0, 160));
        }
        unset($impact['commodity_ids'], $impact['deletable_ids'], $impact['missing_ids']);
        return $this->json(data: $impact);
    }

    /**
     * 拖动排序：前端提交「当前这一页商品」拖完之后的顺序。
     *
     * 商品列表是分页 + 可筛选的：只重排这一页、给它们写 0..n-1，会和其它页的排序值撞号，全站顺序就乱了。
     * 这里把全部商品按列表同一口径（sort 升序、id 升序）排成一条全局顺序，这一页的商品在里面占着若干个位置——
     * **位置集合不变，只把这几个商品按新顺序填回这些位置**，其余商品原地不动；再把全局顺序落成连续的排序值。
     * 分页、按分类 / 名称 / 状态 / 对接平台筛选时都成立。
     *
     * 第一次拖时大多数商品排序值都是 0（先后靠 id 兜底），要整体落一次号；之后每次只改这一页里真正换了位置的商品。
     * 商品变更钩子**只报位置真的变了的商品**：一次性落号只是把隐式顺序写成显式数字，先后没变——
     * 事件广播中心的指纹含 sort，全报的话下游会收到整站商品的变更事件（下游自动货源接入并不使用 sort）。
     *
     * @return array
     * @throws JSONException
     */
    public function reorder(): array
    {
        $ids = $this->commodityIds($_POST['list'] ?? []);
        if (count($ids) < 2) {
            throw new JSONException('至少需要两个商品才能调整顺序');
        }

        $result = DB::transaction(function () use ($ids): array {
            $rows = \App\Model\Commodity::query()->orderBy('sort')->orderBy('id')->lockForUpdate()->get(['id', 'sort']);
            $order = [];
            $current = [];
            foreach ($rows as $row) {
                $order[] = (int)$row->id;
                $current[(int)$row->id] = (int)$row->sort;
            }
            //sort 列是 smallint unsigned，连续编号最多放得下 65536 个
            if (count($order) > 65536) {
                throw new JSONException('商品数量超过 65536 个，排序值放不下，无法拖动排序');
            }

            $position = array_flip($order);
            $slots = [];
            foreach ($ids as $id) {
                if (!isset($position[$id])) {
                    throw new JSONException('部分商品已不存在，请刷新后再调整顺序');
                }
                $slots[] = $position[$id];
            }
            sort($slots, SORT_NUMERIC);

            $moved = [];
            foreach ($slots as $k => $slot) {
                if ($order[$slot] !== $ids[$k]) {
                    $moved[] = $ids[$k];
                }
                $order[$slot] = $ids[$k];
            }
            if ($moved === []) {
                //顺序和库里一致（比如别人刚排过同样的顺序）：什么都不写，把现有排序值还给前端显示
                $sorts = [];
                foreach ($ids as $id) {
                    $sorts[$id] = $current[$id];
                }
                return ['moved' => [], 'updated' => 0, 'sorts' => $sorts];
            }

            $updates = [];
            foreach ($order as $index => $id) {
                if ($current[$id] !== $index) {
                    $updates[$id] = $index;
                }
            }
            //批量写：CASE 里只有整数，没有外部字符串，不存在注入面
            foreach (array_chunk($updates, 500, true) as $chunk) {
                $case = 'CASE `id`';
                foreach ($chunk as $id => $sort) {
                    $case .= ' WHEN ' . (int)$id . ' THEN ' . (int)$sort;
                }
                $case .= ' END';
                \App\Model\Commodity::query()->whereIn('id', array_keys($chunk))->update(['sort' => DB::raw($case)]);
            }

            $newPosition = array_flip($order);
            $sorts = [];
            foreach ($ids as $id) {
                $sorts[$id] = $newPosition[$id];
            }
            return ['moved' => $moved, 'updated' => count($updates), 'sorts' => $sorts];
        });

        if ($result['moved'] !== []) {
            //hook() 的变参按引用接收，必须先落成变量
            $ebIds = $result['moved'];
            $ebAction = 'sort';
            $ebBefore = null;
            hook(\App\Consts\Hook::COMMODITY_CHANGE_AFTER, $ebIds, $ebAction, $ebBefore);
            ManageLog::log($this->getManage(), "[拖动排序]商品，调整 " . count($result['moved']) . " 个，写入排序值 {$result['updated']} 个");
        }

        return $this->json(200, '排序已保存', ['sorts' => $result['sorts']]);
    }

    /**
     * @return array
     */
    public function status(): array
    {
        $list = $this->commodityIds($_POST['list'] ?? []);
        $rawStatus = (string)($_POST['status'] ?? '');
        if ($list === [] || !in_array($rawStatus, ['0', '1'], true)) {
            throw new JSONException('商品状态请求参数不正确');
        }
        $status = (int)$rawStatus;
        \App\Util\Schema::ensureCommodityControl();
        $count = \App\Model\Commodity::query()
            ->whereIn('id', $list)
            ->when($status === 1, fn(Builder $builder) => $builder->where('ban', 0))
            ->update(['status' => $status]);
        if ($count > 0) {
            $ebAction = 'status';
            $ebBefore = null;
            hook(\App\Consts\Hook::COMMODITY_CHANGE_AFTER, $list, $ebAction, $ebBefore);
        }
        ManageLog::log($this->getManage(), "[批量更新]商品启停状态，共计：{$count}");
        return $this->json(200, $count > 0 ? '商品状态已经更新' : '商品状态无需更新', ['count' => $count]);
    }

    public function ban(): array
    {
        \App\Util\Schema::ensureCommodityControl();
        $id = (int)($_POST['id'] ?? 0);
        $reason = trim(strip_tags(html_entity_decode((string)($_POST['reason'] ?? ''), ENT_QUOTES | ENT_HTML5, 'UTF-8')));
        if (mb_strlen($reason) > 200) {
            throw new JSONException('下架原因最多 200 个字');
        }

        $commodity = \App\Model\Commodity::query()->find($id);
        if (!$commodity) {
            throw new JSONException('商品不存在');
        }
        if ((int)$commodity->owner === 0) {
            throw new JSONException('主站商品直接下架即可');
        }

        \App\Model\Commodity::query()->whereKey($id)->update([
            'ban' => 1,
            'ban_reason' => $reason === '' ? null : $reason,
            'status' => 0,
        ]);

        $ebIds = [$id];
        $ebAction = 'status';
        $ebBefore = null;
        hook(\App\Consts\Hook::COMMODITY_CHANGE_AFTER, $ebIds, $ebAction, $ebBefore);
        ManageLog::log($this->getManage(), "[平台下架]商品：{$id}");
        return $this->json(200, '已下架，商户无法自行重新上架');
    }

    public function unban(): array
    {
        \App\Util\Schema::ensureCommodityControl();
        $id = (int)($_POST['id'] ?? 0);
        $count = \App\Model\Commodity::query()->whereKey($id)->where('ban', 1)->update(['ban' => 0, 'ban_reason' => null]);
        if ($count < 1) {
            throw new JSONException('该商品不在平台下架状态');
        }
        ManageLog::log($this->getManage(), "[解除平台下架]商品：{$id}");
        return $this->json(200, '已解除，商户可以重新上架');
    }


    /**
     * @return array
     */
    public function fastEnable(): array
    {
        \App\Util\Schema::ensureCommoditySharedLeaveMessage();
        $raw = $this->request->post();
        $list = $this->commodityIds($raw['list'] ?? []);
        if ($list === []) {
            throw new JSONException('请至少选择一个商品');
        }

        $changes = [];
        foreach (self::BATCH_SETTING_FIELDS as $field) {
            if (!array_key_exists($field, $raw)) {
                continue;
            }
            $value = (string)$raw[$field];
            if ($value === '' || $value === '-1' || $value === 'keep') {
                continue;
            }
            if (!in_array($value, ['0', '1'], true)) {
                throw new JSONException('批量设置参数不正确');
            }
            $changes[$field] = (int)$value;
        }
        $templateId = $this->batchTemplateId($raw['shared_premium_template'] ?? '');
        if ($changes === [] && $templateId === 0) {
            throw new JSONException('你还没有选择任何需要修改的设置');
        }

        $sharedFields = ['shared_sync', 'shared_amount_sync', 'shared_config_sync', 'shared_leave_message_sync'];
        $sharedChanges = array_intersect_key($changes, array_flip($sharedFields));
        $baseChanges = array_diff_key($changes, array_flip($sharedFields));

        $result = DB::transaction(function () use ($list, $baseChanges, $sharedChanges, $templateId): array {
            $selected = \App\Model\Commodity::query()->whereIn('id', $list)->lockForUpdate()->pluck('id');
            $selectedIds = $selected->map(static fn($id): int => (int)$id)->all();
            if ($selectedIds === []) {
                throw new JSONException('所选商品不存在');
            }

            $baseCount = $baseChanges === []
                ? 0
                : \App\Model\Commodity::query()->whereIn('id', $selectedIds)->update($baseChanges);
            $sharedCount = $sharedChanges === []
                ? 0
                : \App\Model\Commodity::query()
                    ->whereIn('id', $selectedIds)
                    ->where('shared_id', '>', 0)
                    ->update($sharedChanges);
            $template = $templateId > 0 ? $this->switchPriceTemplate($selectedIds, $templateId) : [];
            if ($template !== [] && $template['template_count'] === 0 && $baseChanges === [] && $sharedChanges === []) {
                throw new JSONException('所选商品都不能切换加价模板：只有主站的对接商品可以切换，自动货源托管的商品请到托管设置里修改');
            }

            return [
                'selected_count' => count($selectedIds),
                'updated_count' => max($baseCount, $sharedCount, $template['template_count'] ?? 0),
                'shared_updated_count' => $sharedCount,
            ] + $template;
        });

        //广播用请求的 id 集合即可：订阅方是拿快照算差量的，多给的 id 算不出变化，不会产生事件
        if ((int)($result['updated_count'] ?? 0) > 0) {
            $ebAction = 'batch';
            $ebBefore = null;
            hook(\App\Consts\Hook::COMMODITY_CHANGE_AFTER, $list, $ebAction, $ebBefore);
        }

        if ($changes !== []) {
            ManageLog::log(
                $this->getManage(),
                "[批量设置]商品 {$result['selected_count']} 个，字段：" . implode(',', array_keys($changes))
            );
        }
        if ($templateId > 0) {
            ManageLog::log(
                $this->getManage(),
                "[批量设置]商品 {$result['selected_count']} 个切换加价模板 #{$templateId}，实际切换 {$result['template_count']} 个"
            );
        }
        return $this->json(200, '更新成功', $result);
    }

    /**
     * @throws JSONException
     */
    private function batchTemplateId(mixed $value): int
    {
        if ($value === '' || $value === null) {
            return 0;
        }
        if (
            !is_scalar($value)
            || !preg_match('/^[1-9]\d{0,9}$/D', (string)$value)
            || !\App\Model\PriceTemplate::query()->whereKey((int)$value)->exists()
        ) {
            throw new JSONException('请选择有效的加价模板');
        }
        return (int)$value;
    }

    /**
     * 只换绑定不改价：下次同步按新模板算，想立刻生效到加价模板点「应用」。
     * 自动货源托管的商品跳过：托管按自己的模板算价，这里再换一个，托管和详情页同步会轮流改价。
     *
     * @param int[] $ids
     * @return array{template_count: int, template_managed: int, template_unsupported: int}
     */
    private function switchPriceTemplate(array $ids, int $templateId): array
    {
        $docked = \App\Model\Commodity::query()
            ->whereIn('id', $ids)
            ->where('owner', 0)
            ->where('shared_id', '>', 0)
            ->pluck('id')
            ->map(static fn($id): int => (int)$id)
            ->all();

        $managed = $docked !== [] && \App\Util\Schema::tableExists('autodock_item')
            ? DB::table('autodock_item')->whereIn('commodity_id', $docked)->pluck('commodity_id')->map(static fn($id): int => (int)$id)->all()
            : [];

        $targets = array_values(array_diff($docked, $managed));
        if ($targets !== []) {
            \App\Model\Commodity::query()->whereIn('id', $targets)->update([
                'shared_premium_type' => \App\Model\PriceTemplate::SHARED_PREMIUM_TYPE,
                'shared_premium_template' => $templateId,
            ]);
        }

        return [
            'template_count' => count($targets),
            'template_managed' => count($docked) - count($targets),
            'template_unsupported' => count($ids) - count($docked),
        ];
    }
}
