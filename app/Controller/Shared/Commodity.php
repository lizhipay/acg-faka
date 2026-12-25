<?php
declare(strict_types=1);

namespace App\Controller\Shared;


use App\Controller\Base\API\Shared;
use App\Entity\PriceFor;
use App\Entity\Query\Get;
use App\Interceptor\SharedValidation;
use App\Interceptor\Waf;
use App\Model\Card;
use App\Model\Category;
use App\Service\Order;
use App\Service\Query;
use App\Service\Shop;
use App\Util\CardFile\Link;
use App\Util\Ini;
use App\Util\SharedPayload;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\Relation;
use Kernel\Annotation\Inject;
use Kernel\Annotation\Interceptor;
use Kernel\Context\Interface\Request;
use Kernel\Exception\JSONException;
use Kernel\Waf\Filter;

#[Interceptor([Waf::class, SharedValidation::class], Interceptor::TYPE_API)]
class Commodity extends Shared
{
    #[Inject]
    private Order $order;

    #[Inject]
    private Query $query;

    #[Inject]
    private \App\Service\Shared $shared;

    #[Inject]
    private Shop $shop;

    /**
     * @return array
     * @throws JSONException
     */
    private function getItems(): array
    {
        $items = Category::query()->with(['children' => function (Relation $relation) {
            $relation->where("api_status", 1)->where("status", 1);
            if (!\App\Util\Merchant::enabled()) {
                $relation->where("owner", 0);
            }
        }])->where("status", 1)->get();

        $userGroup = $this->getUserGroup();
        $list = [];

        foreach ($items as $item) {
            $children = [];

            foreach ($item->children as $commodity) {
                $child = $commodity->toArray();

                $parseGroupConfig = \App\Model\Commodity::parseGroupConfig($child['level_price'] ?? null, $userGroup);
                if (($child['hide'] ?? 0) == 1 && (!$parseGroupConfig || !isset($parseGroupConfig['show']) || $parseGroupConfig['show'] != 1)) {
                    continue;
                }

                //出站前按白名单裁剪。这里以前是模型整行 toArray() 直接出站，于是
                //shared_id / shared_code（转售身份与上游商品编号）、factory_price（成本）、
                //level_price（会员定价结构）以及第三方面板往 commodity 表加的那些列
                //全都发给了下游。见 App\Util\SharedPayload。
                $row = SharedPayload::commodity($child);

                if (($child['delivery_way'] ?? 0) == 0) { //stock
                    //套娃商品（本站自己也是从别处对接来的）卡池恒为空，按卡数算会把整批
                    //有货商品报成 0 库存，下游只能全部判缺货下架。真实读数在 shared_stock
                    //缓存里（getItemStock 每次现拉后回写）。这里只读缓存不现拉：items()
                    //是整站商品的批量出口，逐个现拉会把一次请求放大成几百次上游 HTTP。
                    //卡池商品只算还能买到的卡：已删、已改名规格的旧卡算进去，下游会看到「有货」
                    //却哪个规格都买不到，自动货源还会按这个数把商品重新上架（#1203）
                    $row['stock'] = $commodity->shared_id
                        ? $this->sharedStockSnapshot($commodity)
                        : \App\Util\Sku::sellableCount($commodity);
                }

                $children[] = $row;
            }

            if (count($children) == 0) {
                continue;
            }

            $group = SharedPayload::category($item->toArray());
            $group['children'] = $children;
            $list[] = $group;
        }

        return $list;
    }

    /**
     * 对接商品的库存快照——批量列表的尽力而为读数，两个来源取**较大**的一个：
     *   - `shared_stock` 缓存：按 md5(id+种类+sku) 分档存，多档取最大（求和会把
     *     「全规格」和「单规格」两种读数叠成假数）。只在成交后失效、没有 TTL，
     *     所以可能陈旧；
     *   - `stock` 列：syncRemoteItem（详情页每次访问）和自动货源接入（每轮同步）
     *     都会把上游读数写在这里，多数时候反而更新。
     * 两边都可能是过期的 0，谁也不能单独当准；取大是因为**少报的代价远大于多报**——
     * 少报会让下游整批判缺货自动下架，多报则在真正下单时被 inventoryState 逐级
     * 打到最终上游拦下。要精确读数的场合下游该走 stock / inventory 接口，那两个是现拉。
     */
    private function sharedStockSnapshot(\App\Model\Commodity $commodity): int
    {
        $max = (int)$commodity->stock;
        foreach ((array)$commodity->shared_stock as $value) {
            if (is_numeric($value) && (int)$value > $max) {
                $max = (int)$value;
            }
        }
        return $max;
    }

    /**
     * 按对接 CODE 取商品，并校验「开放对接」开关（`api_status`）。
     *
     * 这个开关以前**只管住了 items() 的列表口径**：其余接口一律只按 code 查，
     * 而商品 code 在免登录的前台详情里就是公开的——于是任何持有下游凭据的人，
     * 都能对站长根本没开放对接的商品查价、查库存、拉预选卡，甚至直接下单进货。
     * 这里把同一道闸补到每一个按 code 寻址的入口上。
     *
     * **刻意只校验 api_status**，不连带校验分类状态与 hide：那两条在本站前台也不拦
     * 直链购买，跟着加会让「下游买得到的」比「买家自己买得到的」还少。
     *
     * 报错文案与「商品不存在」分开：下游要能分清是自己写错了 code，还是站长收回了
     * 对接权限。这不构成新的信息面——商品 code 本来就是公开的。
     *
     * @throws JSONException
     */
    private function dockedCommodity(mixed $code, string $notFound = "商品不存在"): \App\Model\Commodity
    {
        $code = is_scalar($code) ? trim((string)$code) : '';

        if ($code === '') {
            throw new JSONException($notFound);
        }

        $commodity = \App\Model\Commodity::query()->where("code", $code)->first();

        if (!$commodity || !\App\Util\Merchant::sells($commodity)) {
            throw new JSONException($notFound);
        }

        if ((int)$commodity->api_status !== 1) {
            throw new JSONException("该商品未开放对接");
        }

        return $commodity;
    }

    /**
     * 只校验开放对接，不返回模型——调用方后面还要按自己的时机重新取一次。
     * @throws JSONException
     */
    private function assertDocked(mixed $code): void
    {
        $this->dockedCommodity($code);
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function items(): array
    {
        return $this->json(data: $this->getItems());
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function item(): array
    {
        $code = $_POST['code'] ?? null;
        if (!$code) {
            throw new JSONException("对接CODE不能为空");
        }

        //闸要在 getItem() 之前：它内部的 syncRemoteItem 会真的往上游发一次 HTTP，
        //少了这道闸，拿本站任意商品 code 就能驱动我们去请求上游。
        $this->assertDocked($code);

        //getItem() 同时服务本站前台，出参里的上游图片被换成了占位图（前台照常显示）；
        //发给下游前要换成「没有图」，否则下游开着图片本地化会去下载本站 LOGO。见 SharedPayload::downstream()。
        $item = SharedPayload::downstream($this->shop->getItem($code));

        //#842 getItem() 的列白名单刻意不含 factory_price（那是本站自己的成本列，
        //不能进前台详情），但对接语义里下游要的 factory_price 是"它在本站的拿货价"——
        //即 inventory() 里按请求方身份现算的那个值。这里补同一份计算，否则下游
        //每轮 item 同步都会把进货价刷成 0。
        //注意：要在 getItem() 之后取模型，套娃商品的价格刚被里面的 syncRemoteItem 刷新过。
        $commodity = \App\Model\Commodity::query()->where("code", $code)->first();
        if ($commodity) {
            $userId = $this->getUser()->id;
            $userGroup = $this->getUserGroup();
            $factoryPrice = 0;
            $configs = Ini::toArray((string)$commodity->config);

            if (array_key_exists("category", $configs)) {
                //种类商品：单价合法为 0，逐种类算拿货价，与 inventory() 的 category_factory 同口径。
                //ini 数字种类名会被 PHP 数组转成 int 键，strict_types 下必须显式转回 string
                $factorys = [];
                foreach ($configs['category'] as $ck => $cv) {
                    try {
                        $factorys[$ck] = $this->order->calcAmount(owner: $userId, num: 1, disableSubstation: true, group: $userGroup, commodity: $commodity, race: (string)$ck);
                    } catch (\Error|\Exception $e) {
                        continue;
                    }
                }
                if (is_array($item['config'] ?? null)) {
                    //与 inventory() 同口径：陈旧的 category_factory 一律丢弃，只信本次现算
                    unset($item['config']['category_factory']);
                    if (count($factorys) != 0) {
                        $item['config']['category_factory'] = $factorys;
                    }
                }
            } else {
                $factoryPrice = $this->order->calcAmount(owner: $userId, num: 1, disableSubstation: true, group: $userGroup, commodity: $commodity);
            }

            $item['factory_price'] = $factoryPrice;

            //#972 发货留言只走这个要下游凭据、且商品已开放对接的口（公开详情 getItem() 仍然不带）；
            //下游采不采用由它自己的「远端发货留言同步」开关决定。套娃转售时抹掉我们自己上游的地址。
            $item['leave_message'] = SharedPayload::scrubText((string)$commodity->leave_message);
        }

        return $this->json(data: $item);
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function inventoryState(): array
    {
        $sharedCode = (string)$_POST['shared_code'];//商品CODE
        $cardId = (int)$_POST['card_id'];//预选的卡号ID
        $num = (int)$_POST['num']; //购买数量
        $race = (string)$_POST['race']; //类别

        if ($sharedCode == "") {
            throw new JSONException("商品代码不能为空");
        }
        $commodity = $this->dockedCommodity($sharedCode);

        if ($commodity->status != 1) {
            throw new JSONException("当前商品已停售");
        }

        $shared = $commodity->shared;
        //如果是套娃，直接拉远程服务器数据
        if ($shared) {
            if (!$this->shared->inventoryState($shared, $commodity, $cardId, $num, $race)) {
                throw new JSONException("库存不足");
            }
            return $this->json(200, "success");
        }

        //预选卡密
        if ($commodity->draft_status == 1 && $cardId != 0) {
            $card = Card::query()->find($cardId);
            if (!$card || $card->status != 0) {
                throw new JSONException("该卡已被他人抢走啦");
            }

            if ($card->commodity_id != $commodity->id) {
                throw new JSONException("该卡密不属于这个商品，无法预选");
            }
        } else {
            //自动发货，库存检测
            if ($commodity->delivery_way == 0) {
                $count = Card::query()->where("commodity_id", $commodity->id)->where("status", 0);
                $selection = \App\Util\Sku::selectionConfig($commodity);

                if ($race && \App\Util\Sku::hasCategories($selection)) {
                    $count = $count->where("race", $race);
                }

                $count = \App\Util\Sku::whereSellable($count, $selection)->count();

                if ($count == 0 || $num > $count) {
                    throw new JSONException("库存不足");
                }
            }
        }
        return $this->json(200, "success");
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function inventory(): array
    {
        $sharedCode = (string)$_POST['sharedCode'];//商品CODE
        $race = (string)$_POST['race'];

        if ($sharedCode == "") {
            throw new JSONException("商品代码不能为空");
        }

        $commodity = $this->dockedCommodity($sharedCode);

        if ($commodity->status != 1) {
            throw new JSONException("当前商品已停售");
        }

        $count = 0;

        $shared = $commodity->shared;

        //如果是套娃，直接拉远程服务器数据
        if ($shared) {
            $inventory = $this->shared->inventory($shared, $commodity, $race);
            return $this->json(200, "success", $inventory);
        }

        if ($commodity->delivery_way == 0) {
            $count = Card::query()->where("commodity_id", $commodity->id)->where("status", 0);
            $parseConfig = Ini::toArray((string)$commodity->config);
            if (key_exists("category", $parseConfig)) {
                $commodity->race = $parseConfig['category'];
                if ($race) {
                    $count = $count->where("race", $race);
                } else {
                    foreach ($commodity->race as $key => $race) {
                        $count = $count->where("race", $key);
                        break;
                    }
                }
            }

            $count = \App\Util\Sku::whereSellable($count, \App\Util\Sku::selectionConfig($commodity))->count();
        }

        //去掉原来的成本，准备计算拿货价
        $userId = $this->getUser()->id;
        $userGroup = $this->getUserGroup();

        $factoryPrice = 0;
        $isCategory = false;

        //出站前裁掉成本段：category_cost / sku_cost 是上游原价（我们的进货价），
        //shared_mapping 是上游的 SKU 主键，*_factory 是本站自己那层的拿货价快照。
        //陈旧的 category_factory 一律丢弃，只信下面按请求方身份现算的那份。
        $configs = SharedPayload::configArray(Ini::toArray((string)$commodity->config));

        //检测是否设置了种类
        if (array_key_exists("category", $configs)) {
            //挨个计算成本
            $categorys = $configs['category'];
            $factorys = [];
            //这里ck = race种类名称，cv=单价
            foreach ($categorys as $ck => $cv) {
                $isCategory = true;
                //计算当前种类的成本
                try {
                    $factorys[$ck] = $this->order->calcAmount(owner: $userId, num: 1, disableSubstation: true, group: $userGroup, commodity: $commodity, race: $ck);
                } catch (\Error|\Exception $e) {
                    unset($configs['category'][$ck]);
                    continue;
                }
            }
            if (count($factorys) != 0) {
                //覆盖成本
                $configs['category_factory'] = $factorys;
            }
        } else {
            //没有设置种类，计算会员价
            $factoryPrice = $this->order->calcAmount(owner: $userId, num: 1, disableSubstation: true, group: $userGroup, commodity: $commodity);
        }

        //将config array转换为配置文件
        $cfg = Ini::toConfig($configs);


        return $this->json(200, "success", [
            'count' => $count,
            'delivery_way' => $commodity->delivery_way,
            "draft_status" => $commodity->draft_status,
            'price' => $commodity->price,
            'user_price' => $commodity->user_price,
            "config" => $cfg,
            "factory_price" => $factoryPrice,
            "is_category" => $isCategory
        ]);
    }

    /**
     * @param Request $request
     * @return array
     * @throws JSONException
     */
    public function trade(Request $request): array
    {
        $map = $request->post(flags: Filter::NORMAL);
        $map['pay_id'] = 1; //强制走余额支付

        // 对接白名单：会员登记了来源 IP 就只放行清单内的来源；开启「资金操作二次验证」的账号清单为空时一律拒绝
        // （对接接口以 app_key 鉴权、无法交互式验证，否则会话被盗者读到 / 重置 app_key 即可绕过 TOTP 盗刷余额）。
        \App\Util\IpWhitelist::guardApiTrade($this->getUser());

        $commodity = $this->dockedCommodity($map['shared_code'] ?? null);
        $map['item_id'] = $commodity->id;
        $trade = $this->order->trade($this->getUser(), $this->getUserGroup(), $map);
        // trade() already points file links at the origin this downstream called; the downstream
        // stores the secret verbatim, so the protocol keeps its old shape.
        unset($trade['delivery_files']);
        // Lets a downstream tell a real delivery from a "being prepared" placeholder; older ones ignore it.
        $trade['delivery_status'] = (int)\App\Model\Order::query()->where("trade_no", (string)($trade['tradeNo'] ?? ''))->value('delivery_status');
        return $this->json(200, 'success', $trade);
    }


    /**
     * @return array
     * @throws JSONException
     */
    public function draftCard(): array
    {
        $map = $this->request->post();
        /**
         * @var \App\Model\Commodity $commodity
         */
        $commodity = $this->dockedCommodity($map['code'] ?? null);
        $limit = $map['limit'] ?? 10;

        if ($commodity->status != 1) {
            throw new JSONException("该商品暂未上架");
        }

        if ($commodity->draft_status != 1) {
            throw new JSONException("该商品不支持预选");
        }

        if ($commodity->shared) {
            $data = $this->shared->draftCard($commodity->shared, $commodity->shared_code, $map);
        } else {
            $get = new Get(Card::class);
            $get->setPaginate((int)$this->request->post("page"), (int)$limit);
            $get->setWhere($map);
            //与 User/Api/Index::card() 同源：强制 status=0（未售库存），客户端唯一合法过滤是 search-draft
            //（draft 是本就随列表返回的预览）。不设白名单，search-secret/betweenStart-secret 会让 total 的
            //0/1 变成布尔预言机，被下游转发上来匿名逐字符拖走上游未售卡密的 secret。故只白名单 draft。
            $get->setFilterColumns(['draft']);
            $get->setColumn('id', 'draft', 'draft_premium');

            //商品现在没有种类时，卡上残留的旧种类不算数（与拉卡同口径）
            $byRace = \App\Util\Sku::hasCategories(\App\Util\Sku::selectionConfig($commodity));
            $data = $this->query->get($get, function (Builder $builder) use ($map, $commodity, $byRace) {
                $builder = $builder->where("commodity_id", $commodity->id)->where("status", 0);

                if ($byRace && !empty($map['race'])) {
                    $builder = $builder->where("race", $map['race']);
                }

                if (!empty($map['sku']) && is_array($map['sku'])) {
                    foreach ($map['sku'] as $k => $v) {
                        //$k 来自对接方请求，拼进 JSON 路径 sku->{$k}；非法键会触发坏 JSON 路径→500。按 SKU 键名规则校验。
                        if (!\App\Util\Sku::isValidKey((string)$k)) {
                            throw new JSONException("规格参数不正确");
                        }
                        $builder = $builder->where("sku->{$k}", $v);
                    }
                }

                return $builder;
            });
        }

        return $this->json(data: $data);
    }


    /**
     * @param string $tradeNo
     * @return array
     * @throws JSONException
     */
    public function query(string $tradeNo): array
    {
        /**
         * @var \App\Model\Order $order
         */
        $order = \App\Model\Order::query()->where("trade_no", $tradeNo)->where("owner", $this->getUser()->id)->first();

        if (!$order) {
            throw new JSONException("订单不存在");
        }

        return $this->json(200, 'success', $this->orderPayload($order));
    }

    /**
     * 按下游的请求号查单（#1172）。下游下单时上游已经成交、但下游没拿到结果，
     * 下游手上只有自己的请求号（它的订单号），靠这个把那笔单找回来，而不是再买一次。
     * 只查调用者自己的订单；查不到返回 found=false，好让下游分清「没成交」和「接口出错」。
     * @throws JSONException
     */
    public function queryByRequest(): array
    {
        $requestNo = trim((string)$this->request->post('request_no'));
        if (!preg_match('/^[A-Za-z0-9]{1,32}$/D', $requestNo)) {
            throw new JSONException("请求号不正确");
        }
        $order = \App\Model\Order::query()->where("request_no", $requestNo)->where("owner", $this->getUser()->id)->first();
        if (!$order) {
            return $this->json(200, 'success', ['found' => false]);
        }
        return $this->json(200, 'success', ['found' => true, 'trade_no' => (string)$order->trade_no] + $this->orderPayload($order));
    }

    private function orderPayload(\App\Model\Order $order): array
    {
        $widget = (array)json_decode((string)$order->widget, true);
        if (empty($widget)) {
            $widget = null;
        }

        $secret = $order->secret;
        $files = [];
        if (is_string($secret)) {
            [$secret, $local] = Link::decorate($secret);
            if ($local !== []) {
                // Name, size and digest let a downstream verify the copy it keeps; the bearer token is already in the secret.
                foreach (\App\Model\CardFile::query()->whereIn('token', array_keys($local))->get(['token', 'name', 'size', 'hash']) as $file) {
                    $files[(string)$file->token] = ['name' => (string)$file->name, 'size' => (int)$file->size, 'sha256' => (string)$file->hash];
                }
            }
        }
        return [
            'secret' => $secret,
            'widget' => $widget,
            "status" => $order->status,
            'delivery_status' => (int)$order->delivery_status,
            'request_no' => (string)$order->request_no,
            'files' => $files === [] ? null : $files,
        ];
    }


    /**
     * @return array
     */
    public function stock(): array
    {
        $map = $this->request->post(flags: Filter::NORMAL);
        //传模型而不是 code：闸校验时已经把行取出来了，getItemStock 不必再查一次
        $commodity = $this->dockedCommodity($map['code'] ?? null);
        $stock = $this->shop->getItemStock($commodity, $map['race'] ?? null, $map['sku'] ?? null);
        return $this->json(data: ["stock" => $stock]);
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function valuation(): array
    {
        $commodity = $this->dockedCommodity($this->request->post("code"), "商品不存在#0");

        $price = $this->order->valuation(
            commodity: $commodity,
            num: (int)$this->request->post("num"),
            race: (string)$this->request->post("race"),
            sku: (array)$this->request->post("sku"),
            cardId: (int)$this->request->post("card_id"),
            group: $this->getUserGroup(),
            for: PriceFor::buyer($this->getUser())
        );
        $price = $this->shop->getSubstationPrice($commodity, $price);
        //附带本站货币代码：对接双方币种不一致时，拉取侧能发现并告警（金额数字本身不换算）
        return $this->json(data: ["price" => $price, "currency_code" => \App\Util\Currency::code()]);
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function draft(): array
    {
        $map = $this->request->post(flags: Filter::NORMAL);
        $commodity = $this->dockedCommodity($map['code'] ?? null);

        //3.8.4 起的下游询价会带上本单所选的种类与规格，一并确认卡号正是该规格；旧版下游不带，只回溢价
        //（它下单时仍走本站 trade，那里会再比对）。
        $selected = array_key_exists('race', $map) || array_key_exists('sku', $map);
        $race = $selected ? (is_scalar($map['race'] ?? null) ? (string)$map['race'] : '') : null;
        $sku = $selected ? (is_array($map['sku'] ?? null) ? $map['sku'] : []) : null;

        //getDraft() 还带着 card.cost（预选成本），那是本站的成本口径，不出站。
        //下游只读 draft_premium（见 Bind\Shared::getDraft 的消费点）。
        $draft = $this->shop->getDraft($commodity, (int)$map['card_id'], $race, $sku);
        unset($draft['cost']);

        return $this->json(data: $draft);
    }
}