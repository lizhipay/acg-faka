<?php
declare(strict_types=1);

namespace App\Controller\User\Api;


use App\Consts\Hook;
use App\Controller\Base\API\User;
use App\Entity\CustomPrice;
use App\Entity\PriceFor;
use App\Entity\Query\Get;
use App\Interceptor\UserVisitor;
use App\Interceptor\Waf;
use App\Model\Card;
use App\Model\Commodity;
use App\Model\Config;
use App\Model\Order;
use App\Model\Pay;
use App\Model\UserCommodity;
use App\Model\UserGroup;
use App\Service\Query;
use App\Service\Shared;
use App\Service\Shop;
use App\Util\CardFile\Link;
use App\Util\Client;
use App\Util\Throttle;
use App\Util\Tree;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\Relation;
use Kernel\Annotation\Inject;
use Kernel\Annotation\Interceptor;
use Kernel\Exception\JSONException;
use Kernel\Exception\RuntimeException;
use Kernel\Util\Decimal;
use Kernel\Util\Log;
use Kernel\Waf\Filter;
use Kernel\Waf\Firewall;

#[Interceptor([Waf::class, UserVisitor::class])]
class Index extends User
{
    #[Inject]
    private Shared $shared;

    #[Inject]
    private Query $query;

    #[Inject]
    private \App\Service\Order $order;

    #[Inject]
    private Shop $shop;


    /**
     * @return array
     */
    public function data(): array
    {
        //分类名是站长自定义的动态文案，建树前在平层统一走 dyn 翻译
        $category = Tree::generate(\Kernel\Util\Lang::transList($this->shop->getCategory($this->getUserGroup()), ['name']));
        hook(Hook::USER_API_INDEX_CATEGORY_LIST, $category);
        return $this->json(200, "success", $category);
    }

    /**
     * @return array
     * @throws JSONException
     * @throws RuntimeException
     */
    public function commodity(): array
    {
        \App\Util\Schema::ensureCommodityTags();
        \App\Util\Schema::ensureCommodityControl();

        $keywords = (string)$_GET['keywords'];
        //本方法走 $_GET 直连 paginate（未过 Get::setPaginate 的钳制）：limit 为负会让 paginate 生成
        //take(-N) 非法 SQL→500（免登录可打）。limit=0 是「返回全部」的既有约定，负数归 0(与既有行为一致、不新增面)。
        $limit = (int)$_GET['limit'];
        if ($limit < 0) {
            $limit = 0;
        }
        $page = max(1, (int)$_GET['page']);
        $categoryId = $_GET['categoryId'];

        $commodity = Commodity::query()
            ->with(['owner' => function (Relation $relation) {
                $relation->select(["id", "username", "avatar"]);
            }, 'category' => function (Relation $relation) {
                $relation->select(["id", "name", "icon"]);
            }]);

        if ($categoryId == 'recommend') {
            $commodity = $commodity->where("recommend", 1);
        } elseif ($categoryId != 0) {
            $commodity = $commodity->where("category_id", $categoryId);
        }

        if ($keywords != "") {
            $commodity = $commodity->where('name', 'like', '%' . $keywords . '%');
        }

        $bus = \App\Model\Business::get();
        $userCommodityMap = []; //自定义名称的MAP
        $premiumRules = null; //分站加价规则（全店默认/分类），只对主站商品生效

        if ($bus) {
            //商家
            if ($bus->master_display == 0) {
                $commodity = $commodity->where("owner", $bus->user_id);
            } else {
                //查出所有自己定义的商品
                $userCommodity = UserCommodity::query()->where("user_id", $bus->user_id)->get();
                //隐藏的分类ID
                $hideCommodity = [];

                foreach ($userCommodity as $userComm) {
                    if ($userComm->status == 0) {
                        $hideCommodity[] = $userComm->commodity_id;
                    } else {
                        $userCommodityMap[$userComm->commodity_id] = $userComm;
                    }
                }

                $premiumRules = UserCommodity::rulesOf($bus);
                $commodity = $commodity->whereNotIn("id", $hideCommodity)->whereRaw("((`owner`=0 and `substation_disable`=0) or `owner`={$bus->user_id})");
            }
        } else {
            //主站：自己的商品，加上后台勾选要展示的商家
            $commodity = $commodity->whereIn("owner", \App\Util\Merchant::displayOwners());
        }

        $user = $this->getUser();
        $userGroup = $this->getUserGroup();
        //本站、当前会员等级可见的分类（推荐是伪分类，不进 SQL）
        $cates = [];
        $categoryIds = [];
        foreach ($this->shop->getCategory($userGroup) as $cate) {
            $cates[] = (string)$cate['id'];
            if (is_numeric($cate['id'])) {
                $categoryIds[] = (int)$cate['id'];
            }
        }

        //不可见分类、隐藏商品必须在分页前剔除：分页后再剔会让某页不满甚至整页为空，total 也偏大（#1222）
        $shownHidden = $this->shownHiddenCommodityIds($userGroup);
        $commodity = $commodity
            ->whereIn("category_id", $categoryIds)
            ->where(function (Builder $builder) use ($shownHidden) {
                $builder->where("hide", "<>", 1);
                if ($shownHidden) {
                    $builder->orWhereIn("id", $shownHidden);
                }
            });

        $commodity = $commodity
            ->where("status", 1)
            //sort 常有大量同值，只按 sort 排时 LIMIT/OFFSET 翻页会重复、漏读，补 id 固定次序（与后台列表一致）
            ->orderBy("sort", "asc")
            ->orderBy("id", "asc")
            ->select([
                'id', 'name', 'cover',
                'status', 'delivery_way', 'price',
                'user_price',
                'level_disable', 'level_price', 'hide', 'owner', 'inventory_hidden', "recommend", 'category_id', 'stock', 'shared_id',
                'tags',
                //下面几列只用于算出 seckill_active / has_wholesale 两个展示字段，
                //算完就从响应里剔掉（config 里有成本价和定价结构，不能外泄）。见 issue #806
                'seckill_status', 'seckill_start_time', 'seckill_end_time', 'config'
            ])
            //已售数量不含已退款订单（#1145）
            ->withCount(['order as order_sold' => function (Builder $relation) {
                $relation->where("delivery_status", 1)->unrefunded();
            }]);
        if ($limit == 0) {
            $commodity = $commodity
                ->get();
            $total = count($commodity);
            $data = $commodity->toArray();
        } else {
            $commodity = $commodity
                ->paginate($limit, ["*"], "", $page);
            $total = $commodity->total();
            $data = $commodity->toArray()['data'];
        }

        //最终的商品数据遍历
        foreach ($data as $key => $val) {
            try {
                $parseGroupConfig = Commodity::parseGroupConfig($val['level_price'], $userGroup);
            } catch (\Throwable $e) {
                //会员等级配置损坏时按无等级配置处理，单个商品的脏数据不能拖垮整个列表
                $parseGroupConfig = null;
                Log::inst()->error("商品[{$val['id']}]会员等级配置解析失败，已按默认处理：" . $e->getMessage());
            }
            if (!in_array((string)$val['category_id'], $cates) || $val['hide'] == 1 && (!$parseGroupConfig || !isset($parseGroupConfig['show']) || $parseGroupConfig['show'] != 1)) {
                //隐藏商品（查询时已按同一规则过滤，这里只是兜底）
                unset($data[$key]);
                continue;
            }

            //标签（#807）：入库是 JSON 字符串，给前端的是数组，脏数据当成没标签
            $data[$key]['tags'] = Commodity::parseTags($val['tags'] ?? null);

            if ($val['delivery_way'] == 0 && !$val['shared_id']) {
                //只算现在还能买到的卡：已删、已改名规格的旧卡不算库存（#1203）
                $data[$key]['stock'] = \App\Util\Sku::sellableCount($commodity[$key]);
            }

            //如果登录后，则自动计算登录后的价格
            if ($user) {
                try {
                    $tradeAmount = $this->order->valuation(commodity: $commodity[$key], group: $userGroup, for: PriceFor::buyer($user));
                    $data[$key]['price'] = $tradeAmount;
                    $data[$key]['user_price'] = $tradeAmount;
                } catch (\Throwable $e) {
                    //估价失败（通常是商品配置脏数据）时降级为原价展示，单个商品不能拖垮整个列表
                    Log::inst()->error("商品[{$val['id']}]会员价计算失败，已降级为原价展示：" . $e->getMessage());
                }
            }

            //秒杀是否"正在进行"（开关开着还不够，得落在起止时间内）、是否配了批发价。
            //让前端可以直接打标签，不用各家自己去解析 config。见 issue #806
            $data[$key]['seckill_active'] = $commodity[$key]->isSeckillActive();
            $data[$key]['has_wholesale'] = Commodity::hasWholesaleConfig($val['config'] ?? null);

            unset(
                $data[$key]['level_price'],
                $data[$key]['level_disable'],
                //原始配置不能给前端：里面有成本价、种类单价、SKU 加价等定价结构
                $data[$key]['config'],
                $data[$key]['seckill_start_time'],
                $data[$key]['seckill_end_time'],
                //shared_id 只用于上面那段库存分支。它一旦出现在响应里，任何人（本接口
                //免登录）都能一眼看出哪些商品是从别处转售来的、共几家上游——
                //这是转售身份的泄露面，见 App\Util\SharedPayload
                $data[$key]['shared_id']
            );

            if (!$val['cover']) {
                $data[$key]['cover'] = "/favicon.ico";
            }

            //会员价留空(0)时回退零售价，与下单计价口径一致（放在分站加价之前）
            if ((float)($data[$key]['user_price'] ?? 0) <= 0) {
                $data[$key]['user_price'] = $data[$key]['price'];
            }

            //分站自定义名称和价格：加价按 商品自己 → 分类规则 → 全店默认，与详情页、下单同一套
            if ($premiumRules !== null) {
                $var = $userCommodityMap[$val['id']] ?? null;
                //$val['owner'] 是 with('owner') 载入的关联（数组或 null），归属要读模型上的原始列
                $raw = $commodity[$key]->getAttributes();
                $markup = UserCommodity::fromRule(UserCommodity::pick($premiumRules, (int)($raw['owner'] ?? 0), (int)($raw['category_id'] ?? 0), $var));
                if ($markup) {
                    $data[$key]['price'] = $markup->markup($data[$key]['price']);
                    $data[$key]['user_price'] = $markup->markup($data[$key]['user_price']);
                }
                if ($var?->name) {
                    $data[$key]['name'] = $var->name;
                }
            }

            //隐藏库存
            $data[$key]['stock_state'] = $this->shop->getStockState($data[$key]['stock']);
            if ($val['inventory_hidden'] == 1) {
                $data[$key]['stock'] = $this->shop->getHideStock($data[$key]['stock']);
            }
        }

        $data = array_values($data);
        hook(Hook::USER_API_INDEX_COMMODITY_LIST, $data);
        //商品名（含分站自定义名）是动态文案，最终出口统一走 dyn 翻译；下单按 id 提交不受影响
        $data = \Kernel\Util\Lang::transList($data, ['name', 'category.name']);
        //卡片上还会露出标签，标签是对象数组，transList 覆盖不到
        $data = \App\Util\CommodityLang::listTags($data);
        $json = $this->json(200, "success", $data);
        $json['total'] = $total;
        return $json;
    }

    /**
     * 设了隐藏、但对当前会员等级单独放行（等级配置 show=1）的商品 ID
     * @param UserGroup|null $group
     * @return int[]
     */
    private function shownHiddenCommodityIds(?UserGroup $group): array
    {
        if (!$group) {
            return [];
        }

        $ids = [];
        foreach (Commodity::query()->where("hide", 1)->where("status", 1)->get(["id", "level_price"]) as $item) {
            try {
                $config = Commodity::parseGroupConfig($item->level_price, $group);
            } catch (\Throwable) {
                //等级配置损坏按没放行处理，与列表遍历的兜底口径一致
                continue;
            }
            if ($config && isset($config['show']) && $config['show'] == 1) {
                $ids[] = (int)$item->id;
            }
        }
        return $ids;
    }

    /**
     * @param int $commodityId
     * @return array
     */
    public function commodityDetail(int $commodityId): array
    {
        $array = $this->shop->getItem($commodityId, $this->getUser(), $this->getUserGroup());
        hook(Hook::USER_API_INDEX_COMMODITY_DETAIL_INFO, $array);

        $array['stock_state'] = $this->shop->getStockState($array['stock']);
        if ($array['inventory_hidden'] == 1) {
            $array['stock'] = $this->shop->getHideStock($array['stock']);
        }

        //商品展示文案统一在出口翻译（名称/详情/标签/自定义下单字段/各类提示），字段清单见 CommodityLang
        $array = \App\Util\CommodityLang::detail($array);

        return $this->json(200, 'success', $array);
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function card(): array
    {
        $map = $this->request->post();
        /**
         * @var Commodity $commodity
         */
        //item_id 必须是标量：传数组会让 find([]) 返回集合，后面 ->status 抛异常→500（免登录可打）。
        //归一化回 $map，供下方闭包 where("commodity_id",...) 与 shared 分支转发复用。
        $map['item_id'] = is_scalar($map['item_id'] ?? null) ? (int)$map['item_id'] : 0;
        $commodity = Commodity::with(['shared'])->find($map['item_id']);
        $limit = $map['limit'] ?? 10;

        if (!$commodity) {
            throw new JSONException("商品不存在");
        }

        if ($commodity->status != 1) {
            throw new JSONException("该商品暂未上架");
        }
        if ($commodity->draft_status != 1) {
            throw new JSONException("该商品不支持预选");
        }

        //限流：本接口免登录，纵深防御挡住对预选库存的高频枚举/盲注（主防线是下方 setFilterColumns 列白名单）。
        //阈值给得比订单/卡密查询宽松，正常买家翻页+搜索预选内容够用，脚本化刷库会被拦。
        if (Throttle::tooMany("draft:ip:" . Client::getAddress(), 60, 60)) {
            throw new JSONException("请求过于频繁，请稍后再试");
        }

        if ($commodity->shared) {
            $data = $this->shared->draftCard($commodity->shared, $commodity->shared_code, $map);
            //加价算法
            foreach ($data['list'] as &$item) {
                if ($item['draft_premium'] > 0) {
                    $item['draft_premium'] = $this->shared->AdjustmentExtra($commodity, $item['draft_premium']);
                }
            }
        } else {
            $get = new Get(Card::class);
            $get->setPaginate((int)$this->request->post("page"), (int)$limit);
            $get->setWhere($map);
            //本接口免登录、且强制 status=0（未售库存）。客户端唯一合法的过滤是「搜索可选内容」= search-draft，
            //draft 是本就随列表返回的预览内容。若放任客户端过滤任意列，search-secret / betweenStart-secret
            //会把 total 的 0/1 变成布尔预言机，匿名逐字符盲注拖走未售卡密的 secret。故只白名单 draft。
            $get->setFilterColumns(['draft']);
            $get->setColumn('id', 'draft', 'draft_premium');

            //商品现在没有种类时，卡上残留的旧种类不算数（与拉卡同口径）
            $byRace = \App\Util\Sku::hasCategories(\App\Util\Sku::selectionConfig($commodity));
            $data = $this->query->get($get, function (Builder $builder) use ($map, $byRace) {
                $builder = $builder->where("commodity_id", $map['item_id'])->where("status", 0);

                if ($byRace && !empty($map['race'])) {
                    $builder = $builder->where("race", $map['race']);
                }

                if (!empty($map['sku']) && is_array($map['sku'])) {
                    foreach ($map['sku'] as $k => $v) {
                        //$k 来自客户端，会拼进 JSON 路径 sku->{$k}。这条 append 闭包不经 Query 的子键校验，
                        //非法键会生成坏 JSON 路径触发 PDOException→500。按同一套 SKU 键名规则校验。
                        if (!\App\Util\Sku::isValidKey((string)$k)) {
                            throw new JSONException("规格参数不正确");
                        }
                        $builder = $builder->where("sku->{$k}", $v);
                    }
                }

                return $builder;
            });
        }

        //分站处理
        if (\App\Model\Business::state()) {
            foreach ($data['list'] as &$item) {
                if ($item['draft_premium'] > 0) {
                    $item['draft_premium'] = $this->shop->getSubstationPrice($commodity, $item['draft_premium']);
                }
            }
        }

        if ($commodity->level_disable != 1) {
            //折扣处理
            foreach ($data['list'] as &$item) {
                if ($item['draft_premium'] > 0) {
                    $item['draft_premium'] = $this->order->getValuationPrice($commodity->id, $item['draft_premium'], $this->getUserGroup());
                }
            }
        }

        //预选卡预告信息是动态文案，展示层翻译；下单按 card_id 提交不受影响
        $data['list'] = \Kernel\Util\Lang::transList($data['list'], ['draft']);

        return $this->json(data: $data);
    }


    /**
     * 估价。本接口免登录，带优惠券时就是一个「券码在不在、能不能用」的查询口，所以对带券的失败计数限流；
     * 不带券、券码有效的估价都不计数，正常选规格、改数量不受影响。
     * @return array
     * @throws JSONException
     */
    public
    function valuation(): array
    {
        $coupon = (string)$this->request->post("coupon");
        $trialKeys = $coupon === '' ? [] : $this->couponTrialKeys();
        foreach ($trialKeys as $key => $limit) {
            if (Throttle::reached($key, $limit)) {
                throw new JSONException("优惠券尝试次数过多，请稍后再试");
            }
        }

        try {
            $price = $this->order->valuation(
                commodity: (int)$this->request->post("item_id"),
                num: (int)$this->request->post("num"),
                race: (string)$this->request->post("race"),
                sku: (array)$this->request->post("sku"),
                cardId: (int)$this->request->post("card_id"),
                coupon: $coupon,
                group: $this->getUserGroup(),
                for: PriceFor::buyer($this->getUser())
            );
        } catch (JSONException $e) {
            //专属价不收券，是查券码之前就拒的，试不出券码，不计数
            foreach ($e->getMessage() === CustomPrice::COUPON_REFUSED ? [] : $trialKeys as $key => $limit) {
                Throttle::tooMany($key, $limit, 600);
            }
            throw $e;
        }
        $price = $this->shop->getSubstationPrice((int)$this->request->post("item_id"), $price);
        return $this->json(data: ["price" => $price]);
    }

    /**
     * 试券计数的维度：IP，加上会话（登录会员按账号，访客按 PHP 会话 cookie）。
     * 访客换 cookie 就能换会话，所以 IP 那一档是访客的上限；会话那一档挡的是同一账号换 IP 试。
     * @return array<string, int> key => 10 分钟内允许的失败次数
     */
    private function couponTrialKeys(): array
    {
        $keys = ["valuation:coupon:ip:" . Client::getAddress() => 30];
        $user = $this->getUser();
        if ($user) {
            $keys["valuation:coupon:uid:" . (int)$user->id] = 10;
        } else {
            $sid = (string)($_COOKIE[session_name()] ?? '');
            if ($sid !== '') {
                $keys["valuation:coupon:sid:" . md5($sid)] = 10;
            }
        }
        return $keys;
    }


    /**
     * @return array
     */
    public
    function stock(): array
    {
        $commodity = Commodity::with(['shared'])->find((int)$this->request->post("item_id"));

        //getItemStock 的入参不可空，商品不存在时传 null 会抛 TypeError 落到通用兜底=500。
        //与同控制器 valuation() 一致，改为返回干净的业务错误（也避免免登录高频触发 500 与日志噪声）。
        if (!$commodity) {
            throw new JSONException("商品不存在");
        }

        $_race = (string)$this->request->post("race");
        //没选的规格（空值）不参与筛选：前台传 sku=（被 (array) 转成 [0 => ""]）或 sku[组]= 时，
        //会去找「规格 = 空字符串」的卡密，永远是 0，有库存的商品显示「已售罄」。只在这个查询接口清掉；
        //下单走 Order::trade 自己的规格校验，发货也按订单上的规格筛卡，两边维持一致，不在共用的 getItemStock 里改
        $_skus = array_filter((array)$this->request->post("sku") ?: [], static fn($v): bool => $v !== '' && $v !== null);

        $stock = $this->shop->getItemStock($commodity, $_race, $_skus);

        $array = ["stock" => $stock];
        $array['stock_state'] = $this->shop->getStockState($stock);
        if ($commodity->inventory_hidden == 1) {
            $array['stock'] = $this->shop->getHideStock($stock);
        }
        return $this->json(data: $array);
    }


    /**
     * @return array
     */
    public
    function pay(): array
    {

        $equipment = 2;

        if (Client::isMobile()) {
            $equipment = 1;
        }

        if (Client::isWeChat()) {
            $equipment = 3;
        }

        $let = "(`equipment`=0 or `equipment`={$equipment})";

        if (!$this->getUser()) {
            $let .= " and id!=1";
        }

        //限额与手续费一并带出，前台据此预先置灰超限的接口（#1129）
        \App\Util\Schema::ensurePayAmountLimit();
        $pay = Pay::query()->orderBy("sort", "asc")->where("commodity", 1)->whereRaw($let)
            ->get(array_merge(['id', 'name', 'icon', 'handle'], \App\Util\PayLimit::LIST_COLUMNS))->toArray();

        $pay = \App\Util\PayConfig::available($pay);
        hook(Hook::USER_API_INDEX_PAY_LIST, $pay);
        $pay = \App\Util\PayLimit::present($pay);
        //支付方式名是站长自定义的动态文案，出口统一走 dyn 翻译（与后台支付接口列表口径一致）
        $pay = \Kernel\Util\Lang::transList($pay, ['name']);
        return $this->json(200, 'success', $pay);
    }


    /**
     * @return array
     * @throws JSONException
     */
    public function query(): array
    {
        //与下单侧同一条取参管线（Filter::NORMAL），保证入库值与检索值经历同样的转换（#833）
        $keywords = trim((string)$this->request->post("keywords", flags: Filter::NORMAL));

        if ($keywords == "-") {
            throw new JSONException("无数据");
        }

        //老订单兼容：历史联系方式入库自旧清洗管线（多一次 urldecode、裸 & 实体化），用旧管线重算一个候选值
        $firewall = Firewall::inst();
        $legacyKeywords = trim((string)$firewall->filterContent(
            $firewall->xssKillerLegacy((string)$this->request->unsafePost("keywords")),
            Filter::NORMAL
        ));
        $keywordsCandidates = array_values(array_unique(array_filter([$keywords, $legacyKeywords], fn($k) => $k !== "")));

        //限流：挡住按订单号/联系方式批量枚举订单卡密（本接口免登录）
        if (Throttle::tooMany("query:ip:" . Client::getAddress(), 30, 600)) {
            throw new JSONException("请求过于频繁，请稍后再试");
        }

        $get = new Get(Order::class);
        $get->setPaginate((int)$this->request->post("page"), (int)$this->request->post("limit"));
        $get->setColumn('id', 'trade_no', 'sku', 'secret', 'user_id', 'password', 'amount', 'pay_id', 'commodity_id', 'create_time', 'pay_time', 'delivery_status', 'status', 'card_num', 'contact', "race");

        $data = $this->query->get($get, function (Builder $builder) use ($keywords, $keywordsCandidates) {

            $builder = $builder->with(['pay' => function (Relation $relation) {
                $relation->select(['id', 'name', 'icon']);
            }, 'commodity' => function (Relation $relation) {
                $relation->select(['id', 'name', 'cover', 'password_status', 'leave_message']);
            }]);

            if (preg_match('/^\d{18}$/', $keywords)) {
                $builder = $builder->where("trade_no", $keywords);
            } else {
                $builder = $builder->whereIn("contact", $keywordsCandidates);
            }
            return $builder;
        });

        foreach ($data['list'] as &$item) {
            //发货留言统一在这里定版：优先订单快照，老订单回退商品表（issue #813）。
            //各主题读的都是 order.leave_message，这里给全了它们就都对
            $item['leave_message'] = \App\Model\Order::resolveLeaveMessage(
                $item['leave_message'] ?? null,
                $item['commodity']['leave_message'] ?? null
            );
            if ($item['status'] != 1) {
                unset($item['commodity']['leave_message'], $item['leave_message']);
                unset($item['secret']);
            }

            if (!empty($item['password'])) {
                $item['password'] = true;
                // Behind the query password like the card itself: secret() hands out both.
                unset($item['commodity']['leave_message'], $item['leave_message']);
                unset($item['secret']);
            }
        }
        unset($item);

        hook(Hook::USER_API_INDEX_QUERY_LIST, $data);
        // After the plugins: links re-pointed to this origin, metadata matching the final text.
        if (is_array($data['list'] ?? null)) {
            $data['list'] = Link::decorateRows($data['list']);
        }
        return $this->json(data: $data);
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function secret(): array
    {
        //与下单侧同一条取参管线（Filter::NORMAL）。旧版从 $_REQUEST 注入参数，
        //多经历一层 htmlspecialchars/strip_tags，含 & < > " ' 的查单密码永远对不上（#833）
        $tradeNo = trim((string)$this->request->post("tradeNo", flags: Filter::NORMAL));
        $password = (string)$this->request->post("password", flags: Filter::NORMAL);
        $ip = Client::getAddress();

        //限流：挡住卡密查询密码爆破 / 订单号枚举（本接口免登录，曾被单次刷 1 万+）。
        //除按 IP 外，再加一道「与 IP 无关、按订单号」的闸：否则攻击者换 IP 即可对同一订单的查单密码
        //重新获得 8 次机会（与找回密码 forget:target 同口径的加固；代价是单个订单可被短时锁定查询）。
        if (Throttle::tooMany("secret:ip:{$ip}", 40, 600)
            || Throttle::tooMany("secret:no:{$tradeNo}:{$ip}", 8, 600)
            || Throttle::tooMany("secret:no:{$tradeNo}", 20, 600)) {
            throw new JSONException("请求过于频繁，请稍后再试");
        }

        $order = Order::with(['commodity'])->where("trade_no", $tradeNo)->first();

        if (!$order) {
            throw new JSONException("未查询到相关信息");
        }

        if (!empty($order->password)) {
            //候选一：当前管线的值（新订单）；候选二：旧清洗管线重放值（3.5.8 及以前的订单，
            //当年入库的是「二次 urldecode + & 实体化」后的形态）。定时安全比较防按响应时间逐字符猜测
            $firewall = Firewall::inst();
            $legacyPassword = (string)$firewall->filterContent(
                $firewall->xssKillerLegacy((string)$this->request->unsafePost("password")),
                Filter::NORMAL
            );
            if (!hash_equals((string)$order->password, $password)
                && !hash_equals((string)$order->password, $legacyPassword)) {
                throw new JSONException("密码错误");
            }
        }

        if ($order->status != 1) {
            throw new JSONException("订单还未支付");
        }

        //验证通过，重置该订单的失败计数，避免正常用户多次查看被误伤
        Throttle::clear("secret:no:{$tradeNo}:{$ip}");

        $widget = (array)json_decode((string)$order->widget, true);
        if (empty($widget)) {
            $widget = null;
        }

        hook(Hook::USER_API_INDEX_QUERY_SECRET, $order);
        $secret = $order->secret;
        $deliveryFiles = [];
        if (is_string($secret)) {
            [$secret, $deliveryFiles] = Link::decorate($secret);
        }
        $data = [
            'secret' => $secret,
            'widget' => $widget,
            'leave_message' => \App\Model\Order::resolveLeaveMessage($order->leave_message, $order?->commodity?->leave_message)
        ];
        if ($deliveryFiles !== []) {
            $data['delivery_files'] = $deliveryFiles;
        }
        return $this->json(data: $data);
    }
}