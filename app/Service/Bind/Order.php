<?php
declare(strict_types=1);

namespace App\Service\Bind;

use App\Consts\Hook;
use App\Entity\CustomPrice;
use App\Entity\PayEntity;
use App\Entity\PriceFor;
use App\Model\Bill;
use App\Model\Business;
use App\Model\BusinessLevel;
use App\Model\Card;
use App\Model\CardFile;
use App\Model\Commodity;
use App\Model\CommodityGroup;
use App\Model\Config;
use App\Model\Coupon;
use App\Model\OrderOption;
use App\Model\Pay;
use App\Model\User;
use App\Model\UserCommodity;
use App\Model\UserGroup;
use App\Service\Email;
use App\Service\Shared;
use App\Util\CardFile\Link;
use App\Util\Client;
use App\Util\Currency;
use App\Util\Date;
use App\Util\Ini;
use App\Util\PayConfig;
use App\Util\PayFactory;
use App\Util\PayProfile;
use App\Util\PurchaseLimit;
use App\Util\SharedTradeFailure;
use App\Util\Sku;
use App\Util\Str;
use Illuminate\Database\Capsule\Manager as DB;
use Kernel\Annotation\Inject;
use Kernel\Container\Di;
use Kernel\Exception\JSONException;
use Kernel\Exception\RuntimeException;
use Kernel\Util\Arr;
use Kernel\Util\Context;
use Kernel\Util\Decimal;
use Kernel\Util\Plugin;
use Kernel\Waf\Firewall;

class Order implements \App\Service\Order
{
    private const ORDER_COMMODITY_SNAPSHOT_FIELDS = [
        'category_id',
        'factory_price',
        'price',
        'user_price',
        'delivery_way',
        'delivery_auto_mode',
        'delivery_message',
        'contact_type',
        'password_status',
        'coupon',
        'shared_id',
        'shared_code',
        'shared_premium',
        'shared_premium_type',
        'draft_status',
        'draft_premium',
        'widget',
        'level_price',
        'level_disable',
        'config',
        'substation_disable',
    ];

    public const CALLBACK_REJECT = "fail";

    #[Inject]
    private Shared $shared;

    #[Inject]
    private Email $email;

    /**
     * 向上游下单失败时怎么办（#1172）。默认照旧抛出，整单回滚；
     * 网关付款回调里钱已经收到了，一律挂起成「已付款、待发货」，等站长重新取货；
     * 余额购买时上游明确拒绝就回滚（会员不扣钱），说不准上游有没有成交的才挂起。
     */
    private const SHARED_FAIL_THROW = 0;
    private const SHARED_FAIL_HOLD_UNCERTAIN = 1;
    private const SHARED_FAIL_HOLD_ALL = 2;

    private int $sharedFailMode = self::SHARED_FAIL_THROW;

    /** 挂起的订单给买家看的提示 */
    public const SHARED_HOLD_SECRET = '上游发货遇到问题，商家正在处理，请稍后刷新查看或联系客服';

    private function withSharedFailMode(int $mode, callable $run): mixed
    {
        $previous = $this->sharedFailMode;
        $this->sharedFailMode = $mode;
        try {
            return $run();
        } finally {
            $this->sharedFailMode = $previous;
        }
    }

    private function shouldHoldSharedFailure(JSONException $e): bool
    {
        return match ($this->sharedFailMode) {
            self::SHARED_FAIL_HOLD_ALL => true,
            self::SHARED_FAIL_HOLD_UNCERTAIN => $e instanceof SharedTradeFailure && $e->mayHaveSucceeded(),
            default => false,
        };
    }

    private static function sharedFailureReason(JSONException $e): string
    {
        $reason = $e instanceof SharedTradeFailure ? $e->detail() : trim(strip_tags($e->getMessage()));
        return mb_substr($reason !== '' ? $reason : '上游下单失败', 0, 255);
    }

    /**
     * 这一单能不能交给备用货源插件换货源：有订阅方，且不是预选卡订单（选的是主货源的某一张卡，别家没有）。
     */
    private function sharedFailoverEligible(Commodity $commodity, int $cardId, int $point): bool
    {
        if ($cardId > 0 && (int)$commodity->draft_status === 1) {
            return false;
        }
        return getHookNum($point) > 0;
    }

    /** 本单实收：售价扣掉分站分成、推广分成和支付手续费 */
    private static function netReceived(mixed $amount, mixed $rebate, mixed $divideAmount, mixed $payCost): string
    {
        $net = new Decimal(is_numeric($amount) ? (string)$amount : '0', 2);
        foreach ([$rebate, $divideAmount, $payCost] as $deduct) {
            if (is_numeric($deduct) && (float)$deduct > 0) {
                $net = $net->sub((string)$deduct);
            }
        }
        return $net->getAmount();
    }

    /**
     * 付款后换货源（3.8.8）。只有主货源明确拒单（确定没成交）才交给订阅方，
     * 说不准的情况换一家可能买两次，照旧挂起。
     * @return \App\Entity\SharedFailover|null 别的货源成交了才返回
     * @throws JSONException 订阅方在别的货源那边也说不准时抛出，调用方按原规则挂起
     */
    private function sharedFailover(string $stage, \App\Model\Order $order, Commodity $commodity, ?SharedTradeFailure $refused): ?\App\Entity\SharedFailover
    {
        if ($refused !== null && $refused->kind() !== SharedTradeFailure::REJECTED) {
            return null;
        }
        $point = $stage === \App\Entity\SharedFailover::STAGE_RETRY ? Hook::ORDER_SHARED_RETRY_BEFORE : Hook::ORDER_SHARED_TRADE_FAILOVER;
        if (!$this->sharedFailoverEligible($commodity, (int)$order->card_id, $point)) {
            return null;
        }

        $failover = new \App\Entity\SharedFailover($stage, $commodity);
        $failover->order = $order;
        $failover->race = (string)$order->race;
        $failover->sku = is_array($order->sku) ? $order->sku : [];
        $failover->num = (int)$order->card_num;
        $failover->net = self::netReceived($order->amount, $order->rebate, $order->divide_amount, $order->pay_cost);
        $failover->rent = sprintf('%.2F', (float)$order->rent);
        $failover->failure = $refused;

        \App\Util\Context::set(Hook::CONTEXT_SHARED_TRADE, null);
        hook($point, $failover);
        return $failover->delivered() ? $failover : null;
    }

    public function calcAmount(int $owner, int $num, Commodity $commodity, ?UserGroup $group, ?string $race = null, bool $disableSubstation = false, ?array $sku = []): float
    {
        $premium = 0;

        $bus = Business::get(Client::getDomain());
        if ($bus && !$disableSubstation) {
            if ($userCommodity = UserCommodity::getCustom($bus->user_id, $commodity->id)) {
                $premium = (float)$userCommodity->premium;
            }
        }

        $source = $commodity;
        $commodity = clone $commodity;

        $userDefinedConfig = Commodity::parseGroupConfig((string)$commodity->level_price, $group);

        $this->mergeLevelConfig($commodity, $group);
        $config = (array)$commodity->config;

        $for = PriceFor::buyer($owner);
        if ($this->customPrice($commodity, $group, $for)?->covers($race, $sku)) {
            //有专属价就和下单用同一套算法，别在这里再写一份
            $total = (float)$this->valuation($source, $num, $race, $sku, null, null, $group, $for);
            return (int)(string)(($total + $num * $premium) * 100) / 100;
        }

        //会员价留空(0)时回退零售价，避免"忘填会员价 = 登录用户 0 元白嫖"
        $price = $owner == 0 ? $commodity->price : $commodity->memberPrice();

        if (!empty($race) && isset($config['category'][$race])) {
            $price = (float)$config['category'][$race];
        }

        if ($commodity->level_disable == 1) {
            return (int)(string)(($num * ($price + $premium)) * 100) / 100;
        }

        if ($userDefinedConfig && $userDefinedConfig['amount'] > 0) {
            if (empty($config['category'])) {
                $price = $userDefinedConfig['amount'];
            }
        } elseif ($group) {
            $price = $price - ($price * $group->discount);
        }

        if (!empty($config['category'])) {
            if (!empty($race) && isset($config['category_wholesale'][$race]) && is_array($config['category_wholesale'][$race])) {
                $list = $config['category_wholesale'][$race];
                krsort($list);
                foreach ($list as $k => $v) {
                    if ($num >= $k) {
                        $price = $v;
                        break;
                    }
                }
            }
        } else {
            $list = (array)($config['wholesale'] ?? []);
            krsort($list);
            foreach ($list as $k => $v) {
                if ($num >= $k) {
                    $price = $v;
                    break;
                }
            }
        }

        if (!empty($sku) && !empty($config['sku']) && is_array($config['sku'])) {
            foreach ($sku as $k => $v) {
                $skuPremium = $config['sku'][$k][$v] ?? 0;
                if (is_numeric($skuPremium) && $skuPremium > 0) {
                    $price += $skuPremium;
                }
            }
        }

        $price += $premium;
        return (int)(string)(($num * $price) * 100) / 100;
    }

    public function valuation(Commodity|int $commodity, int $num = 1, ?string $race = null, ?array $sku = [], ?int $cardId = null, ?string $coupon = null, ?UserGroup $group = null, ?PriceFor $for = null): string
    {
        if (is_int($commodity)) {
            $commodity = Commodity::query()->find($commodity);
        }

        if (!$commodity) {
            throw new JSONException("商品不存在#1");
        }

        //数量必须为正。虽然 trade() 已有 num<=0 守卫，但 valuation() 也被前台询价/插件下单等路径调用，
        //负数量会算出负价（前台展示 -6.66，且负价会命中 amount<=0 分支→免支付直发），这里统一兜底。
        if ($num <= 0) {
            throw new JSONException("至少购买1个");
        }

        $commodity = clone $commodity;
        //会员价留空(0)时回退零售价，避免"忘填会员价 = 登录用户 0 元白嫖"
        $price = (new Decimal($group ? $commodity->memberPrice() : $commodity->price, 2));

        $levelPrice = $this->userDefinedPrice($commodity, $group);
        if ($levelPrice && $levelPrice['amount'] > 0 && $levelPrice['amount'] < $price->getAmount()) {
            $price = new Decimal($levelPrice['amount'], 2);
        }

        $this->mergeLevelConfig($commodity, $group);

        //会员专属价：填了的部分是最终价，单独记在 $fixed，不套批发价和会员组折扣；没填的部分照旧算，最后相加
        $for ??= PriceFor::current($group);
        $custom = $this->customPrice($commodity, $group, $for);
        $fixed = null;
        $tier = false;

        if (!empty($race) && !empty($commodity->config['category'])) {
            $_race = $commodity->config['category'];

            if (!isset($_race[$race])) {
                throw new JSONException("此商品类型不存在[" . $this->echoSafe($race) . "]");
            }

            $price = (new Decimal($_race[$race], 2));
            if (is_array($commodity->config['category_wholesale'])) {
                if (array_key_exists($race, $commodity->config['category_wholesale'])) {
                    $list = $commodity->config['category_wholesale'][$race];
                    krsort($list);
                    foreach ($list as $k => $v) {
                        if ($num >= $k) {
                            $price = (new Decimal($v, 2));
                            $tier = true;
                            break;
                        }
                    }
                }

            }

        } else {
            if (is_array($commodity->config['wholesale'])) {
                $list = $commodity->config['wholesale'];
                krsort($list);
                foreach ($list as $k => $v) {
                    if ($num >= $k) {
                        $price = (new Decimal($v, 2));
                        $tier = true;
                        break;
                    }
                }
            }
        }

        $own = $custom?->base($race);
        if ($own !== null) {
            $tierWins = $tier && $custom->allowsWholesale()
                && bccomp($this->levelDiscount($commodity, $group, $price)->getAmount(), $own, 2) < 0;
            if (!$tierWins) {
                $fixed = new Decimal($own, 2);
                $price = new Decimal("0", 2);
            }
        }

        if (!empty($sku) && !empty($commodity->config['sku'])) {
            $_sku = $commodity->config['sku'];

            foreach ($sku as $k => $v) {
                if (!isset($_sku[$k])) {
                    throw new JSONException("此SKU不存在[" . $this->echoSafe($k) . "]");
                }

                if (!isset($_sku[$k][$v])) {
                    throw new JSONException("此SKU不存在[" . $this->echoSafe($v) . "]");
                }

                $own = $custom?->premium((string)$k, (string)$v);
                if ($own !== null) {
                    $fixed = ($fixed ?? new Decimal("0", 2))->add($own);
                    continue;
                }

                $_sku_price = $_sku[$k][$v] ?: 0;

                if (is_numeric($_sku_price) && $_sku_price > 0) {
                    $price = $price->add($_sku_price);
                }
            }
        }

        if (!empty($cardId) && $commodity->draft_status == 1 && $num == 1) {
            $shop = Di::inst()->make(\App\Service\Shop::class);

            //卡号必须正是所选的种类与规格（对接商品把规格带给上游一起确认），否则按便宜规格报出贵卡的价
            if ($commodity->shared) {
                $draft = $this->shared->getDraft($commodity->shared, $commodity->shared_code, $cardId, (string)$race, $sku ?: []);
                $draftPremium = $draft['draft_premium'] > 0 ? $this->shared->AdjustmentExtra($commodity, $draft['draft_premium']) : 0;
            } else {
                $draft = $shop->getDraft($commodity, $cardId, (string)$race, $sku ?: []);
                $draftPremium = $draft['draft_premium'];
            }

            if ($draftPremium > 0) {
                $price = $price->add($draftPremium);
            } else {
                $price = $price->add($commodity->draft_premium);
            }
        }

        //会员等级折扣禁用（level_disable）只跳过「会员分组折扣」，不影响优惠券——历史上这里直接 return，
        //把下面整段优惠券校验也一并跳过了，导致带券的 level_disable 商品可绕过归属校验。
        $price = $this->levelDiscount($commodity, $group, $price);

        if ($fixed !== null) {
            $price = $price->add($fixed->getAmount());
        }

        //优惠券：无论会员等级折扣是否禁用、无论购买数量，只要带了券就必须完整校验（商品券开关 + 单件限制 +
        //归属 + 适用性 + 状态 + 过期）再抵扣。历史上「level_disable 提前 return」与「仅 $num==1 才校验」会把归属
        //等校验整段跳过，而下单事务仍照常消耗券 → 任意会员可用 num>=2 或 level_disable 商品烧掉他人商户的券
        //（跨租户授权绕过）。归属/适用性校验收敛到 assertCouponApplicable，报价与消耗两处共用同一套口径。
        if (!empty($coupon)) {
            if ((int)$commodity->coupon !== 1) {
                throw new JSONException("该商品不支持使用优惠券");
            }
            if ($num != 1) {
                throw new JSONException("优惠券仅限购买单件商品时使用");
            }
            //只拦买家自己：分站和推广人的拿货价也带着这张券算，在那里报错会让别人的单下不了
            if ($fixed !== null && !$custom->allowsCoupon() && $for->role === PriceFor::BUYER) {
                throw new JSONException(CustomPrice::COUPON_REFUSED);
            }
            $voucher = Coupon::query()->where("code", $coupon)->first();
            if (!$voucher) {
                throw new JSONException("该优惠券不存在");
            }
            $this->assertCouponApplicable($voucher, $commodity, $race, $sku);

            $deduction = $voucher->mode == 0
                ? (new Decimal($voucher->money, 2))->getAmount()
                : $price->mul($voucher->money)->getAmount();
            $price = bccomp($deduction, $price->getAmount(), 2) >= 0
                ? new Decimal("0", 2)
                : $price->sub($deduction);
        }

        return $price->mul($num)->getAmount();
    }

    /** 会员组折扣：商品在哪个折扣组里就按那组打折，商品禁用了等级折扣则原样返回 */
    private function levelDiscount(Commodity $commodity, ?UserGroup $group, Decimal $price): Decimal
    {
        if ($commodity->level_disable == 1 || !$group || !is_array($group->discount_config)) {
            return $price;
        }

        $discountConfig = $group->discount_config;
        asort($discountConfig);
        $commodityGroups = CommodityGroup::query()->whereIn("id", array_keys($discountConfig))->get();

        foreach ($commodityGroups as $commodityGroup) {
            if (is_array($commodityGroup->commodity_list) && in_array($commodity->id, $commodityGroup->commodity_list)) {
                return $price->mul((new Decimal($discountConfig[$commodityGroup->id], 3))->div(100)->getAmount());
            }
        }

        return $price;
    }

    public function customPrice(Commodity $commodity, ?UserGroup $group, ?PriceFor $for = null): ?CustomPrice
    {
        if (getHookNum(Hook::SERVICE_ORDER_PRICE) <= 0) {
            return null;
        }
        $for ??= PriceFor::current($group);
        if ($for->userId <= 0) {
            return null;
        }
        if (!is_array($commodity->config)) {
            $commodity = clone $commodity;
            $this->mergeLevelConfig($commodity, $group);
        }

        $custom = new CustomPrice($commodity, $group, $for);
        //别的插件会在自己的钩子里问价，分发完要把「当前插件」还给它，否则它接着渲染页面会找错目录
        $plugin = Plugin::$currentPluginName;
        try {
            hook(Hook::SERVICE_ORDER_PRICE, $custom);
        } finally {
            Plugin::$currentPluginName = $plugin;
        }
        return $custom->isEmpty() ? null : $custom;
    }

    /**
     * 优惠券对「本次商品 / SKU / 品类 / 归属 / 状态 / 有效期」的适用性校验——报价(valuation)、下单消耗、
     * 金额预览三处共用同一套口径，确保「校验通过」与「允许消耗」永远一致（本次跨租户烧券绕过正源于三份
     * 校验各走各的）。不含数量(num)与商品券开关(commodity.coupon)判断，那两项由各调用点按场景另行把关。
     */
    private function assertCouponApplicable(Coupon $voucher, Commodity $commodity, ?string $race, ?array $sku): void
    {
        if ($voucher->owner != $commodity->owner) {
            throw new JSONException("该优惠券不存在");
        }
        if ($voucher->commodity_id != 0 && $voucher->commodity_id != $commodity->id) {
            throw new JSONException("该优惠券不属于该商品");
        }
        if ($voucher->race && $voucher->commodity_id != 0 && $race != $voucher->race) {
            throw new JSONException("该优惠券不能抵扣当前商品");
        }
        if ($voucher->sku && is_array($voucher->sku) && $voucher->commodity_id != 0) {
            if (!is_array($sku)) {
                throw new JSONException("此优惠券不适用当前商品");
            }
            foreach ($voucher->sku as $key => $sk) {
                if (!isset($sku[$key])) {
                    throw new JSONException("此优惠券不适用此SKU");
                }
                if ($sk != $sku[$key]) {
                    throw new JSONException("此优惠券不适用此SKU{$sku[$key]}");
                }
            }
        }
        if ($voucher->commodity_id == 0 && $voucher->category_id != 0 && $voucher->category_id != $commodity->category_id) {
            throw new JSONException("该优惠券不能抵扣当前商品");
        }
        if ($voucher->status != 0) {
            throw new JSONException("该优惠券已失效");
        }
        if ($voucher->expire_time != null && strtotime($voucher->expire_time) < time()) {
            throw new JSONException("该优惠券已过期");
        }
    }

    public function getCost(Commodity|int $commodity, int $num = 1, ?string $race = null, ?array $sku = [], ?int $cardId = null): string
    {
        if (is_int($commodity)) {
            $commodity = Commodity::query()->find($commodity);
        }

        if (!$commodity) {
            throw new JSONException("商品不存在");
        }

        $commodity = clone $commodity;

        $price = (new Decimal($commodity->factory_price, 2));

        $config = Ini::toArray($commodity->config ?: "") ?: [];

        if (!empty($race) && !empty($config['category_cost'])) {
            $_race = $config['category_cost'];
            if (isset($_race[$race])) {
                $price = (new Decimal($_race[$race], 2));
            } else {
                $price = (new Decimal(0, 2));
            }
        }

        if (!empty($sku) && !empty($config['sku_cost'])) {
            $_sku = $config['sku_cost'];
            foreach ($sku as $k => $v) {
                if (isset($_sku[$k][$v])) {
                    $_sku_price = $_sku[$k][$v] ?: 0;
                    if (is_numeric($_sku_price) && $_sku_price > 0) {
                        $price = $price->add($_sku_price);
                    }
                }
            }
        }

        if (!empty($cardId) && $commodity->draft_status == 1 && $num == 1) {
            $shop = Di::inst()->make(\App\Service\Shop::class);

            if ($commodity->shared) {
                $draft = $this->shared->getDraft($commodity->shared, $commodity->shared_code, $cardId, (string)$race, $sku ?: []);
                $draftPremium = $draft['draft_premium'];
            } else {
                $draft = $shop->getDraft($commodity, $cardId, (string)$race, $sku ?: []);
                $draftPremium = $draft['cost'];
            }

            if ($draftPremium > 0) {
                $price = $price->add($draftPremium);
            }
        }

        return $price->mul($num)->getAmount();
    }

    public function getValuationPrice(int $commodityId, string|float|int $price, ?UserGroup $group = null): string
    {
        $price = new Decimal($price);

        if ($group && is_array($group->discount_config)) {
            $discountConfig = $group->discount_config;
            asort($discountConfig);
            $commodityGroups = CommodityGroup::query()->whereIn("id", array_keys($discountConfig))->get();

            foreach ($commodityGroups as $commodityGroup) {
                if (is_array($commodityGroup->commodity_list) && in_array($commodityId, $commodityGroup->commodity_list)) {
                    $price = $price->mul((new Decimal($discountConfig[$commodityGroup->id], 3))->div(100)->getAmount());
                    break;
                }
            }
        }

        return $price->getAmount();
    }

    public function parseConfig(Commodity &$commodity, ?UserGroup $group, ?PriceFor $for = null): void
    {
        $this->mergeLevelConfig($commodity, $group);
        $custom = $this->customPrice($commodity, $group, $for);
        if ($custom) {
            $commodity->config = $custom->overlay(fn(mixed $tier): string => $this->levelDiscount($commodity, $group, new Decimal($tier, 2))->getAmount());
        }
    }

    /** 把商品配置解析成数组，并入会员等级的独立配置 */
    private function mergeLevelConfig(Commodity $commodity, ?UserGroup $group): void
    {
        $parseConfig = Ini::toArray((string)$commodity->config);

        $userDefinedConfig = Commodity::parseGroupConfig($commodity->level_price, $group);

        if ($userDefinedConfig) {
            if (key_exists("category", $userDefinedConfig['config'])) {
                $parseConfig['category'] = Arr::override($userDefinedConfig['config']['category'] ?? null, $parseConfig['category'] ?? null);
            }

            if (key_exists("wholesale", $userDefinedConfig['config'])) {
                $parseConfig['wholesale'] = Arr::override($userDefinedConfig['config']['wholesale'] ?? null, $parseConfig['wholesale'] ?? null);
            }

            if (key_exists("category_wholesale", $userDefinedConfig['config'])) {
                $parseConfig['category_wholesale'] = Arr::override($userDefinedConfig['config']['category_wholesale'] ?? null, $parseConfig['category_wholesale'] ?? null);
            }

            if (key_exists("sku", $userDefinedConfig['config'])) {
                $parseConfig['sku'] = Arr::override($userDefinedConfig['config']['sku'] ?? null, $parseConfig['sku'] ?? null);
            }
        }

        $commodity->config = $parseConfig;
        $commodity->level_price = null;
    }

    public function userDefinedPrice(Commodity $commodity, ?UserGroup $group): ?array
    {
        if ($group) {
            $levelPrice = (array)json_decode((string)$commodity->level_price, true);
            return array_key_exists($group->id, $levelPrice) ? $levelPrice[$group->id] : null;
        }
        return null;
    }

    private function lockCommodityForOrder(Commodity $expected): Commodity
    {
        $locked = Commodity::query()
            ->whereKey((int)$expected->id)
            ->lockForUpdate()
            ->first();

        if (!$locked) {
            throw new JSONException('商品不存在或已被删除，请刷新后重试');
        }
        if ((int)$locked->owner !== (int)$expected->owner) {
            throw new JSONException('商品归属已经变更，请刷新后重试');
        }

        $locked->load('shared');
        return $locked;
    }

    private function assertTradeCommoditySnapshot(Commodity $expected, Commodity $locked): void
    {
        foreach (self::ORDER_COMMODITY_SNAPSHOT_FIELDS as $field) {
            if ((string)$expected->getRawOriginal($field) !== (string)$locked->getRawOriginal($field)) {
                throw new JSONException('商品信息已经更新，请刷新后重新下单');
            }
        }
    }

    /**
     * 预选卡加行锁：存在、属于本商品、还没卖出。返回锁住的卡；不是本地预选商品时返回 null。
     */
    private function lockDraftCard(Commodity $commodity, int $cardId): ?Card
    {
        if ($cardId <= 0 || (int)$commodity->draft_status !== 1 || (int)$commodity->shared_id > 0) {
            return null;
        }

        $card = Card::query()
            ->whereKey($cardId)
            ->lockForUpdate()
            ->first(['id', 'commodity_id', 'status', 'race', 'sku']);
        if (!$card) {
            throw new JSONException('预选的宝贝不存在');
        }
        if ((int)$card->commodity_id !== (int)$commodity->id) {
            throw new JSONException('此预选卡密不属于当前商品');
        }
        if ((int)$card->status !== 0) {
            throw new JSONException('此宝贝已被他人抢走');
        }
        return $card;
    }

    /**
     * 下单时锁住预选卡，并确认它正是本单所选的种类与规格：订单按所选规格计价，
     * 换成别的规格的卡就是「便宜规格的价钱买走贵规格的卡」。
     */
    private function lockLocalDraftCardForOrder(Commodity $commodity, int $cardId, string $race, ?array $sku): void
    {
        $card = $this->lockDraftCard($commodity, $cardId);
        if ($card && !Sku::cardSelectable((int)$card->id, $race, $sku, Sku::selectionConfig($commodity))) {
            throw new JSONException(Sku::DRAFT_MISMATCH);
        }
    }

    /**
     * 这个商品「本身是否有价值」——用于判断一笔算出 0 元的订单是合法的免费商品，还是被压到 0 的攻击/误配。
     *
     * 只要满足任一条即视为「有价值」，就不允许 0 元直发：
     *   - 有成本(factory_price>0) 或 是转售/货源商品(shared_id>0)——0 元发货等于平台/上游净亏；
     *   - 零售价或会员价任一为正；
     *   - config 里任一价格档(category/wholesale/category_wholesale)为正。
     * 全都为 0 才是「本就免费」的商品(零售价 0、无档、无成本、非货源)，允许 0 元直发。
     * sku 是加价项、draft_premium 是溢价项，都只增不减，不参与「基础价值」判定。
     */
    private function commodityHasPositiveValue(Commodity $commodity): bool
    {
        if ((float)$commodity->factory_price > 0 || (int)$commodity->shared_id > 0) {
            return true;
        }
        if ((float)$commodity->price > 0 || (float)$commodity->user_price > 0) {
            return true;
        }
        $config = Ini::toArray((string)$commodity->config);
        foreach (['category', 'wholesale', 'category_wholesale'] as $section) {
            if (empty($config[$section]) || !is_array($config[$section])) {
                continue;
            }
            $positive = false;
            array_walk_recursive($config[$section], static function ($value) use (&$positive): void {
                if (is_numeric($value) && (float)$value > 0) {
                    $positive = true;
                }
            });
            if ($positive) {
                return true;
            }
        }
        //会员组独立定价(level_price)：只按会员组报价、顶层价格为 0 的商品，前面都判不出价值，会落到
        //0 元直发分支把真实卡密免费送出。这里把每个会员组的 amount 与其内层 config 一并纳入判定。
        $levelPrice = (array)json_decode((string)$commodity->level_price, true);
        foreach ($levelPrice as $entry) {
            if (!is_array($entry)) {
                continue;
            }
            if ((float)($entry['amount'] ?? 0) > 0) {
                return true;
            }
            $innerConfig = Ini::toArray((string)($entry['config'] ?? ''));
            foreach (['category', 'wholesale', 'category_wholesale'] as $section) {
                if (empty($innerConfig[$section]) || !is_array($innerConfig[$section])) {
                    continue;
                }
                $innerPositive = false;
                array_walk_recursive($innerConfig[$section], static function ($value) use (&$innerPositive): void {
                    if (is_numeric($value) && (float)$value > 0) {
                        $innerPositive = true;
                    }
                });
                if ($innerPositive) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * 对接商品不许亏本卖：本站实收（顾客实付扣掉分站返利、推广分成）不能低于上游对本站账号的实时报价。
     *
     * 本地售价只在详情页被访问时才跟上游同步，种类/批发/SKU 还要另开配置同步，普通加价从不碰等级价，
     * 汇率也会变——上游一涨价，本地就在不知情的情况下按旧价一直亏着卖（rent 算了却从来没人比）。
     * 只在拿到实时报价时判断，询价失败照旧放行；用了优惠券的单是站长主动让利（要先打开商品的优惠卷开关），不拦。
     *
     * @throws JSONException
     */
    private function assertNotBelowUpstreamCost(int $commodityId, mixed $quotedRent, string|int|float $amount, string|int|float $rebate, string|int|float $divideAmount, bool $couponApplied): void
    {
        if ($couponApplied || !is_numeric($quotedRent) || (float)$quotedRent <= 0) {
            return;
        }

        $net = new Decimal($amount, 2);
        (float)$rebate > 0 && $net = $net->sub($rebate);
        (float)$divideAmount > 0 && $net = $net->sub($divideAmount);
        //报价换算过汇率时可能带 6 位小数，截到分再比，别因为不到 1 分钱的换算误差拦单
        $cost = (new Decimal(sprintf('%.6F', (float)$quotedRent), 6))->getAmount();

        if (bccomp($net->getAmount(), $cost, 2) < 0) {
            throw new JSONException(\App\Util\SharedPayload::guardMessage(
                "对接商品[{$commodityId}]本单实收 {$net->getAmount()} 低于上游进价 {$cost}，已拒绝下单：请开启价格同步或调高加价",
                "商品价格已变动，请刷新页面后重新下单"
            ));
        }
    }

    public function trade(?User $user, ?UserGroup $userGroup, array $map): array
    {
        $commodityId = (int)$map['item_id'];
        $contact = (string)$map['contact'];
        $num = (int)$map['num'];
        $cardId = (int)$map['card_id'];
        $payId = (int)$map['pay_id'];
        $device = (int)$map['device'];
        $password = (string)$map['password'];
        $coupon = (string)$map['coupon'];
        $from = $_COOKIE['promotion_from'] ?? 0;
        $owner = $user == null ? 0 : $user->id;
        $race = (string)$map['race'];
        $requestNo = (string)$map['request_no'];
        $sku = $map['sku'] ?: null;

        if ($user && $user->pid > 0) {
            $from = $user->pid;
        }

        $promotion = \App\Util\Promotion::enabled();
        if (!$promotion) {
            $from = 0;
        }

        if ($commodityId == 0) {
            throw new JSONException("请选择商品");
        }

        if ($num <= 0) {
            throw new JSONException("至少购买1个");
        }

        \App\Util\Schema::ensureCommodityControl();
        $commodity = Commodity::with(['shared'])->find($commodityId);

        if (!$commodity) {
            throw new JSONException("商品不存在");
        }

        if ($commodity->status != 1) {
            throw new JSONException("当前商品已停售");
        }

        $substation = Business::get();
        if (($substation && !$substation->sells($commodity)) || !\App\Util\Merchant::sells($commodity)) {
            throw new JSONException("商品不存在");
        }

        if (Config::get("force_login") == 1 || $commodity->only_user == 1 || $commodity->purchase_count > 0) {
            if ($owner == 0) {
                throw new JSONException("请先登录后再购买哦");
            }
        }

        if ($commodity->minimum > 0 && $num < $commodity->minimum) {
            throw new JSONException("本商品最少购买{$commodity->minimum}个");
        }

        if ($commodity->maximum > 0 && $num > $commodity->maximum) {
            throw new JSONException("本商品单次最多购买{$commodity->maximum}个");
        }

        $widget = [];

        if ($commodity->widget) {
            $widgetList = (array)json_decode((string)$commodity->widget, true);
            foreach ($widgetList as $item) {
                if (($item['type'] ?? '') === 'custom') {
                    continue;
                }
                if ($item['regex'] != "") {
                    if (!preg_match("/{$item['regex']}/", (string)$map[$item['name']])) {
                        throw new JSONException($item['error']);
                    }
                }
                $widget[$item['name']] = [
                    "value" => $map[$item['name']],
                    "cn" => $item['cn']
                ];
            }
        }

        $widget = json_encode($widget, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        ($commodity->draft_status == 1 && $cardId != 0) && $num = 1;

        $regx = ['/^1[3456789]\d{9}$/', '/.*(.{2}@.*)$/i', '/[1-9]{1}[0-9]{4,11}/'];
        $msg = ['手机', '邮箱', 'QQ号'];

        $shopService = Di::inst()->make(\App\Service\Shop::class);

        if (!$user) {
            if (mb_strlen($contact) < 3) {
                throw new JSONException("联系方式不能低于3个字符");
            }

            //与 acg_order.contact 的 varchar(32) 一致：超长在严格模式下会变成数据库异常（500），而不是正常的提示
            if (mb_strlen(trim($contact)) > 32) {
                throw new JSONException("联系方式不能超过32个字符");
            }

            if ($commodity->contact_type != 0) {
                if (!preg_match($regx[$commodity->contact_type - 1], $contact)) {
                    throw new JSONException("您输入的{$msg[$commodity->contact_type - 1]}格式不正确！");
                }
            }
            if ($commodity->password_status == 1 && mb_strlen($password) < 6) {
                throw new JSONException("您的设置的密码过于简单，不能低于6位哦");
            }
        }

        if ($commodity->seckill_status == 1) {
            if (time() < strtotime($commodity->seckill_start_time)) {
                throw new JSONException("抢购还未开始");
            }
            if (time() > strtotime($commodity->seckill_end_time)) {
                throw new JSONException("抢购已结束");
            }
        }

        $configCommodity = clone $commodity;
        $this->mergeLevelConfig($configCommodity, $userGroup);
        $commodityConfig = is_array($configCommodity->config) ? $configCommodity->config : [];

        //类型与规格只收这件商品（按当前会员组）配置里有的。以前没配置的也照存进订单，
        //被拿来往后台和商家的订单列表里塞网页代码
        $categories = is_array($commodityConfig['category'] ?? null) ? $commodityConfig['category'] : [];
        if ($categories !== []) {
            if ($race === '') {
                throw new JSONException("请选择商品类型");
            }
            if (!array_key_exists($race, $categories)) {
                throw new JSONException("此商品类型不存在[" . $this->echoSafe($race) . "]");
            }
        } elseif ($race !== '') {
            throw new JSONException("此商品类型不存在[" . $this->echoSafe($race) . "]");
        }

        $sku = $this->checkoutSku($commodityConfig, $sku);

        $rent = 0;
        //主货源不够货时，有没有插件能改从别的货源出货（3.8.8，见 Hook::ORDER_SHARED_STOCK_SHORT）
        $canFailover = $commodity->shared && $this->sharedFailoverEligible($commodity, $cardId, Hook::ORDER_SHARED_STOCK_SHORT);
        $stockFailure = null;

        if ($commodity->shared) {
            try {
                $stock = $this->shared->getItemStock((clone $commodity), $commodity->shared, $commodity->shared_code, $race ?: null, $sku ?: []);
            } catch (JSONException $e) {
                if (!$canFailover) {
                    throw $e;
                }
                $stock = 0;
                $stockFailure = $e;
            }

            $rent = $this->shared->getValuation((clone $commodity), $commodity->shared, $commodity->shared_code, $num, $race, $sku, $cardId);
        } else {
            $stock = $shopService->getItemStock($commodity, $race, $sku);
        }

        $stockShort = $stock == 0 || $num > $stock;
        if ($stockShort && !$canFailover) {
            throw new JSONException("库存不足");
        }

        PurchaseLimit::assert($commodity, (int)$owner, (int)$num);

        $amount = $this->valuation($commodity, $num, $race, $sku, $cardId, $coupon, $userGroup, PriceFor::buyer($user));
        //对接商品的上游实时报价（询价失败为 0）；下面的 getCost 兜底只是本地估算，不能拿来判断亏本
        $quotedRent = $rent;
        $rent == 0 && $rent = $this->getCost($commodity, $num, $race, $sku, $cardId);
        $rebate = 0;
        $divideAmount = 0;

        $business = Business::get();
        if ($business) {
            $_user = User::query()->find($business->user_id);
            if ($commodity->owner === $business->user_id) {
                $_level = BusinessLevel::query()->find($_user->business_level);
                $rebate = (new Decimal($amount))->sub((new Decimal($amount))->mul($_level->cost)->getAmount())->getAmount();
            } else {
                $amount = $shopService->getSubstationPrice($commodity, $amount);
                $_userGroup = UserGroup::get($_user->recharge);

                $rebate = (new Decimal($amount))->sub($this->valuation($commodity, $num, $race, $sku, $cardId, $coupon, $_userGroup, PriceFor::substation($_user)))->getAmount();
            }
        } else {
            if ($commodity->owner > 0) {
                $_user = User::query()->find($commodity->owner);
                $_level = BusinessLevel::query()->find($_user->business_level);
                $rebate = (new Decimal($amount))->sub((new Decimal($amount))->mul($_level->cost)->getAmount())->getAmount();
            }
        }

        $x_user = null;
        if ($from > 0 && $commodity->owner != $from && $owner != $from && (!$business || $business->user_id != $from)) {
            $x_user = User::query()->find($from);
        }

        if (!$x_user) {
            //推广人不存在（cookie 是客户端带来的）、或是商品主/买家自己/分站站长：这单没有推广人
            $from = 0;
        } elseif (\App\Util\Promotion::mode() === \App\Util\Promotion::MODE_RATIO) {
            //按比例（#1207）：与推广人等级无关；只给首单时，游客单和付过款的会员都不给（付款时还会再核一次）
            $x_divideAmount = '0.00';
            if (!\App\Util\Promotion::firstOnly() || ($owner > 0 && !\App\Util\Promotion::hasPaidOrder((int)$owner))) {
                $x_divideAmount = \App\Util\Promotion::commission($amount, \App\Util\Promotion::ratioFor($commodity));
            }
            [$divideAmount, $rebate] = \App\Util\Promotion::split($x_divideAmount, $amount, $rebate, $rent);
        } else {
            $x_userGroup = UserGroup::get($x_user->recharge);

            $x_amount = $this->valuation($commodity, $num, $race, $sku, $cardId, $coupon, $x_userGroup, PriceFor::promoter($x_user));
            //推广人的拿货价与成交价同一口径，都含分站加价
            $x_amount = $shopService->getSubstationPrice($commodity, $x_amount);

            if ($rebate > 0) {
                $x_divideAmount = (new Decimal($amount))->sub($x_amount)->getAmount();
                //没有差价就没有分成
                if ((float)$x_divideAmount > 0 && $rebate > $x_divideAmount) {
                    $rebate = (new Decimal($rebate))->sub($x_divideAmount)->getAmount();
                    $divideAmount = $x_divideAmount;
                }
            } else {
                $divideAmount = (new Decimal($amount))->sub($x_amount)->getAmount();
            }
        }

        if ($commodity->shared) {
            if ($stockShort) {
                //主货源不够货：问备用货源插件。它要按本单实收判断换过去会不会亏，所以放在分成算完之后
                $failover = new \App\Entity\SharedFailover(\App\Entity\SharedFailover::STAGE_STOCK, $commodity);
                $failover->race = (string)$race;
                $failover->sku = $sku ?: [];
                $failover->num = (int)$num;
                $failover->net = self::netReceived($amount, $rebate, $divideAmount, 0);
                $failover->rent = sprintf('%.2F', (float)$rent);
                $failover->failure = $stockFailure;
                hook(Hook::ORDER_SHARED_STOCK_SHORT, $failover);
                if (!$failover->covered()) {
                    throw $stockFailure ?? new JSONException("库存不足");
                }
                //这一单会由别的货源出货：成本和亏本校验都按那边的进价
                $quotedRent = $failover->cost();
                (float)$quotedRent > 0 && $rent = $quotedRent;
            }
            $this->assertNotBelowUpstreamCost((int)$commodity->id, $quotedRent, $amount, $rebate, $divideAmount, !empty($coupon) && $num == 1);
        }

        $pay = Pay::query()->find($payId);

        if (!$pay) {
            throw new JSONException("该支付方式不存在");
        }

        if ($pay->commodity != 1) {
            throw new JSONException("当前支付方式已停用，请换个支付方式再进行支付");
        }

        $callbackDomain = trim(Config::get("callback_domain"), "/");
        $clientDomain = Client::getUrl();

        if (!$callbackDomain) {
            $callbackDomain = $clientDomain;
        }

        //挂起订单要写 shared_error；补列是 DDL，会隐式提交，必须在事务外做
        \App\Util\Schema::ensureOrderSharedError();
        DB::connection()->getPdo()->exec("set session transaction isolation level serializable");
        $result = Db::transaction(function () use ($commodity, $rent, $rebate, $divideAmount, $business, $sku, $requestNo, $user, $userGroup, $num, $contact, $device, $amount, $owner, $pay, $cardId, $password, $coupon, $from, $promotion, $widget, $race, $callbackDomain, $clientDomain) {
            $lockedCommodity = $this->lockCommodityForOrder($commodity);

            if ((int)$lockedCommodity->status !== 1) {
                throw new JSONException('当前商品已停售');
            }
            $this->assertTradeCommoditySnapshot($commodity, $lockedCommodity);
            $this->lockLocalDraftCardForOrder($lockedCommodity, $cardId, $race, $sku);

            if (((int)$lockedCommodity->only_user === 1 || (int)$lockedCommodity->purchase_count > 0) && $owner === 0) {
                throw new JSONException('请先登录后再购买哦');
            }
            if ((int)$lockedCommodity->minimum > 0 && $num < (int)$lockedCommodity->minimum) {
                throw new JSONException("本商品最少购买{$lockedCommodity->minimum}个");
            }
            if ((int)$lockedCommodity->maximum > 0 && $num > (int)$lockedCommodity->maximum) {
                throw new JSONException("本商品单次最多购买{$lockedCommodity->maximum}个");
            }
            if ((int)$lockedCommodity->seckill_status === 1) {
                if (time() < strtotime((string)$lockedCommodity->seckill_start_time)) {
                    throw new JSONException('抢购还未开始');
                }
                if (time() > strtotime((string)$lockedCommodity->seckill_end_time)) {
                    throw new JSONException('抢购已结束');
                }
            }
            //限购按件数：商品行已锁，同一商品的下单在这里排队，合计不会被并发绕过
            PurchaseLimit::assert($lockedCommodity, (int)$owner, (int)$num);

            if ($user) {
                $contact = Str::generateRandStr(16);
            }

            if ($requestNo && \App\Model\Order::query()->where("request_no", $requestNo)->first()) {
                throw new JSONException("The request ID already exists");
            }

            $date = Date::current();
            $order = new  \App\Model\Order();
            $order->widget = $widget;

            $order->leave_message = $lockedCommodity->leave_message;
            $order->owner = $owner;
            $order->trade_no = Str::generateTradeNo();
            $order->amount = (new Decimal($amount, 2))->getAmount();
            $order->commodity_id = $lockedCommodity->id;
            $order->pay_id = $pay->id;
            $order->create_time = $date;
            $order->create_ip = Client::getAddress();
            $order->create_device = $device;
            $order->status = 0;
            $order->contact = trim((string)$contact);
            $order->delivery_status = 0;
            $order->card_num = $num;
            $order->user_id = (int)$lockedCommodity->owner;
            $order->rent = $rent;

            if ($requestNo) $order->request_no = $requestNo;
            if (!empty($race)) $order->race = $race;
            if (!empty($sku)) $order->sku = $sku;
            if ($lockedCommodity->draft_status == 1 && $cardId != 0) $order->card_id = $cardId;
            //商品没开查询密码时不收（#1185）：直接调下单接口塞进来的密码不落库；对接下游会照常带上自己订单的密码，所以是忽略而不是拒单
            if ($password != "" && (int)$commodity->password_status === 1) $order->password = $password;
            if ($business) $order->substation_user_id = $business->user_id;
            if ($rebate > 0) $order->rebate = $rebate;
            if ($from > 0) $order->from = $from;
            if ($divideAmount > 0) $order->divide_amount = $divideAmount;

            if (!empty($coupon)) {
                //纵深防御：消耗前按与报价同一套口径再校验（归属 / 商品 / SKU / 品类 / 状态 / 过期）+ 限单件，
                //绝不消耗一张没通过校验的券——堵住 num>=2 / level_disable 等旁路烧掉他人商户券的跨租户绕过。
                if ($num != 1) {
                    throw new JSONException("优惠券仅限购买单件商品时使用");
                }
                $voucher = Coupon::query()->where("code", $coupon)->lockForUpdate()->first();
                if (!$voucher) {
                    throw new JSONException("该优惠券不存在");
                }
                $this->assertCouponApplicable($voucher, $commodity, $race, $sku);
                $voucher->service_time = $date;
                $voucher->use_life = $voucher->use_life + 1;
                $voucher->life = $voucher->life - 1;
                if ($voucher->life <= 0) {
                    $voucher->status = 1;
                }
                $voucher->trade_no = $order->trade_no;
                $voucher->save();
                $order->coupon_id = $voucher->id;
            }

            $secret = null;

            hook(Hook::USER_API_ORDER_TRADE_PAY_BEGIN, $lockedCommodity, $order, $pay);

            $url = "";
            $resume = null;
            if ((float)$order->amount <= 0) {
                //0 元直发**只对「本就免费」的商品成立**：零售价/会员价/各价格档全为 0、无成本、非货源。
                //否则一个被留空或填 0 的价格档、分站四舍五入抹零、100% 会员折扣，或对接方选中 0 价档，
                //都会让 valuation 算出 0 → 命中这里把**有价值的真实卡密**免费发出去（货源商品平台还要向上游代付）。
                //有价值的商品却算出 ≤0、且不是满额优惠券抵扣的，一律判为配置异常/被利用，拒单。
                if ((float)$order->amount < 0) {
                    throw new JSONException("商品价格配置异常，暂时无法下单，请联系商家");
                }
                $uncovered = empty($order->coupon_id)
                    || bccomp($this->valuation($lockedCommodity, $num, $race, $sku, $cardId, null, $userGroup, PriceFor::buyer($user)), "0", 2) <= 0;
                //后一个条件：本来要收钱的选择（例如只靠规格加价收费），被专属价压成了 0
                if ($uncovered && ($this->commodityHasPositiveValue($lockedCommodity)
                        || bccomp($this->valuation($lockedCommodity, $num, $race, $sku, $cardId, null, $userGroup, PriceFor::nobody()), "0", 2) > 0)) {
                    throw new JSONException("商品价格配置异常，暂时无法下单，请联系商家");
                }
                $order->amount = "0.00";
                $order->save();
                $secret = $this->withSharedFailMode(self::SHARED_FAIL_HOLD_UNCERTAIN, fn() => $this->orderSuccess($order));

                $url = $owner == 0
                    ? $clientDomain . '/user/index/query?tradeNo=' . $order->trade_no
                    : $clientDomain . '/user/personal/purchaseRecord?tradeNo=' . $order->trade_no;
            } else {
                if ($pay->handle == "#system") {
                    if ($owner == 0) {
                        throw new JSONException("您未登录，请先登录后再使用余额支付");
                    }
                    $session = User::query()->find($owner);
                    if (!$session) {
                        throw new JSONException("用户不存在");
                    }

                    if ($session->status != 1) {
                        throw new JSONException("You have been banned");
                    }
                    $parent = $session->parent;
                    if ($promotion && $parent && $order->user_id != $from) {
                        $order->from = $parent->id;
                    }

                    Bill::create($session, $order->amount, Bill::TYPE_SUB, "商品下单[{$order->trade_no}]");

                    $order->save();
                    $secret = $this->withSharedFailMode(self::SHARED_FAIL_HOLD_UNCERTAIN, fn() => $this->orderSuccess($order));

                    $url = $clientDomain . '/user/personal/purchaseRecord?tradeNo=' . $order->trade_no;
                } else {
                    $order->pay_cost = $pay->cost_type == 0 ? $pay->cost : (new Decimal($order->amount, 2))->mul($pay->cost)->getAmount();
                    $order->amount = (new Decimal($order->amount, 2))->add($order->pay_cost)->getAmount();

                    //接口单笔限额按含手续费的实付金额判断；在事务里抛出，优惠券消耗等一并回滚（#1129）
                    \App\Util\PayLimit::assert($pay, $order->amount);

                    if ($owner == 0) {
                        $returnUrl = $clientDomain . '/user/index/query?tradeNo=' . $order->trade_no;
                    } else {
                        $returnUrl = $clientDomain . '/user/personal/purchaseRecord?tradeNo=' . $order->trade_no;
                    }

                    $order->gateway_amount = Currency::toCny($order->amount);

                    $payObject = PayFactory::make(
                        $pay,
                        (string)$order->trade_no,
                        (float)$order->gateway_amount,
                        $callbackDomain . '/user/api/order/callback.' . $order->trade_no,
                        $returnUrl,
                        Client::getAddress()
                    );

                    $trade = $payObject->trade();
                    if ($trade instanceof PayEntity) {
                        $order->pay_url = $trade->getUrl();
                        switch ($trade->getType()) {
                            case \App\Pay\Pay::TYPE_REDIRECT:
                                $url = $order->pay_url;
                                $resume = $owner == 0 ? 'guest' : 'member';
                                break;
                            case \App\Pay\Pay::TYPE_LOCAL_RENDER:
                                $url = '/user/pay/order.' . $order->trade_no . ".1";
                                break;
                            case \App\Pay\Pay::TYPE_SUBMIT:
                                $url = '/user/pay/order.' . $order->trade_no . ".2";
                                break;
                        }
                        $order->save();
                        $option = $trade->getOption();
                        if (!empty($option)) {
                            OrderOption::create($order->id, $trade->getOption());
                        }
                    } else {
                        throw new JSONException("支付方式未部署成功");
                    }
                }
            }

            $order->save();

            hook(Hook::USER_API_ORDER_TRADE_AFTER, $lockedCommodity, $order, $pay);

            // Same rule as the order query: shown only once paid, and a gateway order is still unpaid here.
            $leaveMessage = (int)$order->status === 1 ? \App\Model\Order::resolveLeaveMessage($order->leave_message, null) : null;

            $result = ['url' => $url, 'amount' => $order->amount, 'tradeNo' => $order->trade_no, 'secret' => $secret, 'leave_message' => $leaveMessage];
            if ($resume !== null) {
                $result['resume'] = $resume;
            }
            return $result;
        });
        $result["stock"] = $shopService->getItemStock($commodity, $race, $sku);
        return $this->presentDelivery($result);
    }

    /**
     * Buyer-facing form of a trade result: file links on the origin the buyer is using now,
     * plus their name/size as delivery_files (only when the content carries this site's files).
     */
    private function presentDelivery(array $result): array
    {
        if (is_string($result['secret'] ?? null) && $result['secret'] !== '') {
            [$result['secret'], $deliveryFiles] = Link::decorate($result['secret']);
            if ($deliveryFiles !== []) {
                $result['delivery_files'] = $deliveryFiles;
            }
        }
        return $result;
    }

    public static function callbackFail(string $handle, string $reason, string $error, ?string $tradeNo, array $map, ?string $logMessage = null, string $logType = "CALLBACK"): void
    {
        if ($logMessage !== null && $handle !== '' && Str::isValid($handle) && PayConfig::isValid($handle)) {
            PayConfig::log($handle, $logType, $logMessage);
        }
        try {
            hook(Hook::SERVICE_PAY_CALLBACK_FAIL, $handle, $reason, $tradeNo, $map);
        } catch (\Throwable $e) {
        }
        throw new JSONException($error);
    }

    public function callbackInitialize(\App\Model\Pay $pay, array $map, ?array $payConfig = null): array
    {
        $handle = (string)$pay->handle;
        $payInfo = PayConfig::info($handle);

        if (!is_array($payInfo) || !is_array($payInfo['callback'] ?? null)) {
            self::callbackFail($handle, "plugin", self::CALLBACK_REJECT, null, $map, "插件缺少 Config/Info.php 的 callback 定义");
        }

        $payConfig = $payConfig ?? PayConfig::config($handle);
        $callback = $payInfo['callback'];
        $tradeNo = (string)($map[$callback[\App\Consts\Pay::FIELD_ORDER_KEY] ?? ''] ?? '') ?: null;

        $autoload = BASE_PATH . '/app/Pay/' . $handle . "/Vendor/autoload.php";
        if (file_exists($autoload)) {
            require($autoload);
        }

        if ($callback[\App\Consts\Pay::IS_SIGN]) {
            if (!self::payCredentialConfigured($payConfig)) {
                self::callbackFail($handle, "credential", self::CALLBACK_REJECT, $tradeNo, $map, "支付凭据未配置，拒绝回调");
            }
            $class = "\\App\\Pay\\{$handle}\\Impl\\Signature";
            if (!class_exists($class)) {
                self::callbackFail($handle, "plugin", self::CALLBACK_REJECT, $tradeNo, $map, "插件未实现接口");
            }
            $signature = new $class;
            Context::set(\App\Consts\Pay::DAFA, $map);
            if (!$signature->verification($map, $payConfig)) {
                self::callbackFail($handle, "sign", self::CALLBACK_REJECT, $tradeNo, $map, "签名验证失败");
            }

            $map = Context::get(\App\Consts\Pay::DAFA);
        }

        if ($callback[\App\Consts\Pay::IS_STATUS]) {
            if ((string)($map[$callback[\App\Consts\Pay::FIELD_STATUS_KEY]] ?? '') !== (string)$callback[\App\Consts\Pay::FIELD_STATUS_VALUE]) {
                self::callbackFail($handle, "status", self::CALLBACK_REJECT, $tradeNo, $map, "状态验证失败");
            }
        }

        return [
            "trade_no" => (string)($map[$callback[\App\Consts\Pay::FIELD_ORDER_KEY]] ?? ''),
            "amount" => $map[$callback[\App\Consts\Pay::FIELD_AMOUNT_KEY]] ?? null,
            "success" => $callback[\App\Consts\Pay::FIELD_RESPONSE]
        ];
    }

    private static function payCredentialConfigured(?array $config): bool
    {
        if (empty($config)) {
            return false;
        }
        $pattern = '/(secret|token|private_?key|public_?key|app_?secret|api_?key|mch_?key|md5_?key|(^|_)key$)/i';
        $found = false;
        foreach ($config as $k => $v) {
            if (is_string($k) && preg_match($pattern, $k)) {
                $found = true;
                if (is_string($v) && trim($v) !== '') {
                    return true;
                }
            }
        }
        return !$found;
    }

    public static function isCallbackTradeNo(string $param): bool
    {
        return $param !== '' && preg_match('/^\d+$/D', $param) === 1;
    }

    public function orderSuccess(\App\Model\Order $order): string
    {
        $commodity = $order->commodity;
        $order->pay_time = Date::current();
        $order->status = 1;

        //发货前的最后一道闸门。这是**唯一**能在卡密交出去之前把货扣下的位置，
        //一处插入覆盖全部支付路径（0 元单、余额支付、各网关回调）。
        //钱已经收到了，此刻不该再谈「拒绝」，只该决定卡发不发 ——
        //所以订阅方只用 REVIEW：delivery_status 留 0、secret 换成提示文案，
        //也就是手动发货商品在付款到发货之间的既有形态。
        $risk = new \App\Entity\RiskContext('delivery');
        hook(Hook::USER_API_ORDER_DELIVERY_BEGIN, $risk, $order, $commodity);
        if ($risk->held()) {
            $order->delivery_status = 0;
            $order->secret = $risk->message("订单正在人工审核中，通过后会立即发货，请耐心等待。");
            $order->save();
            //告诉订阅方「这次是发货被挂起」：审核放行时会重跑本方法、同一笔订单再触发一次。
            //通知类照常发「已付款」；向上游下单 / 交付类插件这次要跳过，否则审核没过就把货交出去、放行后再重复下单（#976）。
            //不加第 4 个参数：已有插件把 0x18 的第 4 个位置当成自己的内部参数
            \App\Util\Context::set(Hook::CONTEXT_DELIVERY_HELD, (int)$order->id);
            try {
                hook(Hook::USER_API_ORDER_PAY_AFTER, $commodity, $order, $order->pay);
            } finally {
                \App\Util\Context::set(Hook::CONTEXT_DELIVERY_HELD, 0);
            }
            //跳过：拉卡密、扣库存、分成与返利账单、发货邮件 ——
            //这些副作用一个都没执行，所以审核通过后重跑一次恰好是对的
            return (string)$order->secret;
        }

        $shared = $commodity->shared;

        if ($shared) {
            \App\Util\Context::set(Hook::CONTEXT_SHARED_TRADE, null);
            //实际成交的店铺：主货源拒单、改由别的货源出货时就是那一家
            $source = $shared;
            try {
                try {
                    $order->secret = $this->shared->trade($shared, $commodity, $order->contact, $order->card_num, (int)$order->card_id, $order->create_device, (string)$order->password, (string)$order->race, $order->sku ?: [], $order->widget, $order->trade_no);
                } catch (SharedTradeFailure $refused) {
                    $failover = $this->sharedFailover(\App\Entity\SharedFailover::STAGE_TRADE, $order, $commodity, $refused);
                    if ($failover === null) {
                        throw $refused;
                    }
                    $order->secret = $failover->secret();
                    $source = $failover->source();
                }
                $held = false;
            } catch (JSONException $e) {
                if (!$this->shouldHoldSharedFailure($e)) {
                    throw $e;
                }
                //付款照样记下，订单留在待发货，原因给站长看；后台「重新向上游取货」会先按请求号查、
                //查不到才用同一个请求号再下单，所以不会买第二次（#1172）
                $order->secret = self::SHARED_HOLD_SECRET;
                $order->delivery_status = 0;
                $order->shared_error = self::sharedFailureReason($e);
                $held = true;
            }
            if (!$held) {
                $order->delivery_status = 1;
                $sharedTrade = (array)\App\Util\Context::get(Hook::CONTEXT_SHARED_TRADE) + ['trade_no' => '', 'delivery_status' => null];
                hook(Hook::ORDER_SHARED_TRADE_AFTER, $order, $commodity, $source, $sharedTrade);
            }
        } else {
            if ($commodity->delivery_way == 0) {
                $order->secret = $this->pullCardForLocal($order, $commodity);
                $order->delivery_status = 1;
            } else {
                //付款即发货：发货信息是固定内容（通用卡密、下载链接等），直接作为卡密发出，订单即为已发货；
                //关闭时维持原状——发货信息只是等待提示，订单留在待发货，等站长手动发货
                if ((int)$commodity->delivery_auto === 1 && trim((string)$commodity->delivery_message) !== '') {
                    $order->secret = (string)$commodity->delivery_message;
                    $order->delivery_status = 1;
                } else {
                    $order->secret = ($commodity->delivery_message != null && $commodity->delivery_message != "") ? $commodity->delivery_message : '正在发货中，请耐心等待，如有疑问，请联系客服。';
                }

                if ($commodity->stock >= $order->card_num) {
                    Commodity::query()->where("id", $commodity->id)->decrement('stock', $order->card_num);
                } else {
                    Commodity::query()->where("id", $commodity->id)->update(['stock' => 0]);
                }
            }
        }

        //只给首单时：同时开了几单的，只有最先付款的那单给分成（#1207）
        \App\Util\Promotion::settle($order);

        if ($order->from > 0 && $order->divide_amount > 0) {
            Bill::create($order->from, $order->divide_amount, Bill::TYPE_ADD, "推广分成[$order->trade_no]", 1);
        }

        if ($order->rebate > 0) {
            if ($order->user_id > 0) {
                Bill::create($order->user_id, $order->rebate, Bill::TYPE_ADD, "自营商品出售[$order->trade_no]", 1);
            } elseif ($order->substation_user_id > 0) {
                Bill::create($order->substation_user_id, $order->rebate, Bill::TYPE_ADD, "分站商品出售[$order->trade_no]", 1);
            }
        }

        $order->save();

        //对接单被插件接手（delivery_status 改回 0）时，货还没到，提醒邮件由接手方发
        $deliveryDeferred = $shared && (int)$order->delivery_status !== 1;
        if (!$deliveryDeferred) {
            $this->sendDeliveryEmail($order, $commodity);
        }
        hook(Hook::USER_API_ORDER_PAY_AFTER, $commodity, $order, $order->pay);

        return (string)$order->secret;
    }

    private function pullCardForLocal(\App\Model\Order $order, Commodity $commodity): string
    {
        $soldOut = "很抱歉，有人在你付款之前抢走了商品，请联系客服。";

        //预选卡：下单时 lockLocalDraftCardForOrder 只校验了「未售、规格相符」但并未落定，付款到发货之间可能被另一笔
        //同样预选它的订单抢先发出。这里加行锁复查 status 后再落定交付，杜绝同一张卡密发给两个买家。
        $draft = $order->card;
        if ($draft) {
            return DB::transaction(function () use ($order, $commodity, $draft, $soldOut): string {
                $locked = Card::query()->whereKey($draft->id)->lockForUpdate()->first();
                if (!$locked || (int)$locked->status !== 0) {
                    return $soldOut;
                }
                //交付前按订单所选规格再比一次（含修补前已下、未付款的单）：不是这个规格的卡一律不发，交给站长处理
                if ((int)$locked->commodity_id !== (int)$order->commodity_id
                    || !Sku::cardSelectable((int)$locked->id, (string)$order->race, $order->sku ?: null, Sku::selectionConfig($commodity))) {
                    \Kernel\Util\Log::inst()->error("订单[{$order->trade_no}]预选卡密[{$locked->id}]与订单所选种类/规格不一致，未发货，请人工核对后处理");
                    return "预选卡密与订单所选规格不一致，暂时无法发货，请联系客服。";
                }
                $files = $this->lockCardFiles([(int)$locked->id]);
                $locked->purchase_time = $order->pay_time;
                $locked->order_id = $order->id;
                $locked->status = 1;
                $locked->save();
                return implode(PHP_EOL, $this->deliverCards([$locked], $files, $order));
            });
        }

        $direction = match ($commodity->delivery_auto_mode) {
            1 => "rand()",
            2 => "id desc",
            default => "id asc",
        };

        //自动拉卡：原实现「读候选」与「标记已售」之间无锁、且 UPDATE 不带 status=0 守卫，两笔并发能读到
        //同一批 status=0 的卡各自发货（同卡两卖）。照抄预选路径的做法——事务内 lockForUpdate 锁住候选行、
        //复核数量足够后再原子落定；不足则一张都不抢（避免锁到的卡被标售却没交付=泄漏库存，仍走「付了没货」
        //由站长手动退款的既有取舍）。高并发下单路径本就在 serializable 事务内，这里的锁与之叠加不改变语义。
        $selection = Sku::selectionConfig($commodity);
        return DB::transaction(function () use ($order, $direction, $soldOut, $selection): string {
            $cards = Card::query()
                ->where("commodity_id", $order->commodity_id)
                ->where("status", 0)
                ->orderByRaw($direction);

            //与预选卡复核同一口径（Sku::cardSelectable 也走这里）；商品没有种类时不按种类筛
            $cards = Sku::whereCardSelection($cards, (string)$order->race, $order->sku ?: null, $selection);

            $cards = $cards->lockForUpdate()->limit($order->card_num)->get();

            if (count($cards) != $order->card_num) {
                return $soldOut;
            }

            $ids = [];
            foreach ($cards as $card) {
                $ids[] = $card->id;
            }
            $files = $this->lockCardFiles($ids);

            //候选行已被本事务 lockForUpdate 锁住并复核为 status=0，落定必然成功、且不会与并发订单抢到同一张。
            Card::query()->whereIn("id", $ids)->update([
                'purchase_time' => $order->pay_time,
                'order_id' => $order->id,
                'status' => 1,
            ]);

            return trim(implode(PHP_EOL, $this->deliverCards($cards, $files, $order)), PHP_EOL);
        });
    }

    /**
     * Archives behind the selected cards, locked together with them; empty on sites without file cards.
     *
     * @param int[] $cardIds
     * @return array<int, CardFile> keyed by card id
     */
    private function lockCardFiles(array $cardIds): array
    {
        if ($cardIds === [] || !\App\Util\Schema::tableExists('card_file')) {
            return [];
        }
        $files = [];
        foreach (CardFile::query()->whereIn('card_id', $cardIds)->lockForUpdate()->get() as $file) {
            $files[(int)$file->card_id] = $file;
        }
        return $files;
    }

    /**
     * One delivered entry per selected card, in selection order: a file card becomes its download
     * line and is bound to the order (same transaction), any other card delivers its secret.
     *
     * @param iterable<Card> $cards
     * @param array<int, CardFile> $files keyed by card id
     * @return string[]
     */
    private function deliverCards(iterable $cards, array $files, \App\Model\Order $order): array
    {
        $base = null;
        $entries = [];
        foreach ($cards as $card) {
            $file = $files[(int)$card->id] ?? null;
            if ($file === null) {
                $entries[] = (string)$card->secret;
                continue;
            }
            $base ??= Link::deliveryBase();
            $entries[] = Link::line($file, $base);
        }

        if ($files !== []) {
            CardFile::query()
                ->whereIn('id', array_map(static fn(CardFile $file): int => (int)$file->id, array_values($files)))
                ->update(['order_id' => (int)$order->id]);
        }
        return $entries;
    }

    /** 游客用邮箱下单、商品开了邮件通知时，把发货内容和发货留言寄给买家 */
    private function sendDeliveryEmail(\App\Model\Order $order, Commodity $commodity): void
    {
        if ($commodity->contact_type == 2 && $commodity->send_email == 1 && $order->owner == 0) {
            try {
                $content = "您购买的卡密如下：" . $order->secret;
                // 与订单页面保持一致：优先使用下单时的留言快照，老订单回退到商品留言。
                $leaveMessage = \App\Model\Order::resolveLeaveMessage($order->leave_message, $commodity->leave_message);
                if ($leaveMessage !== null) {
                    $content .= "<br><br>发货留言：<br>" . nl2br(htmlspecialchars($leaveMessage, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'));
                }
                //邮件设置里的「发货邮件附加内容」（#1184），所有商品通用，附在最后
                $emailConfig = json_decode((string)Config::get("email_config"), true);
                $footer = is_array($emailConfig) && is_scalar($emailConfig['delivery_footer'] ?? null) ? trim((string)$emailConfig['delivery_footer']) : '';
                if ($footer !== '') {
                    $content .= "<br><br>" . nl2br(htmlspecialchars($footer, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'));
                }
                $this->email->send($order->contact, "【发货提醒】您购买的卡密发货啦", $content);
            } catch (\Exception|\Error $e) {
            }
        }
    }

    /**
     * 重新向上游取货（#1172）：订单已付款、但当初向上游下单失败被挂起。调用方要先锁住订单行。
     * 先按请求号查上游，查不到才用同一个请求号重新下单，上游按请求号去重，不会买第二次。
     * @throws JSONException
     */
    public function retrySharedDelivery(\App\Model\Order $order): \App\Model\Order
    {
        if ((int)$order->status !== 1) {
            throw new JSONException("仅已支付订单可以重新取货");
        }
        if (trim((string)$order->shared_error) === '') {
            throw new JSONException("这笔订单没有上游异常，不需要重新取货");
        }
        $commodity = Commodity::query()->find((int)$order->commodity_id);
        $shared = $commodity?->shared;
        if (!$commodity || !$shared) {
            throw new JSONException("这笔订单的商品已经不是对接商品，请用「手动发货」处理");
        }

        \App\Util\Context::set(Hook::CONTEXT_SHARED_TRADE, null);
        $source = $shared;
        try {
            //当初改由别的货源出货、结果说不准的订单，要先去那一家查；直接回主货源重下可能买两次
            $failover = $this->sharedFailover(\App\Entity\SharedFailover::STAGE_RETRY, $order, $commodity, null);
            if ($failover === null) {
                try {
                    $secret = $this->shared->retrieve($shared, $commodity, $order);
                } catch (SharedTradeFailure $refused) {
                    $failover = $this->sharedFailover(\App\Entity\SharedFailover::STAGE_TRADE, $order, $commodity, $refused);
                    if ($failover === null) {
                        throw $refused;
                    }
                }
            }
            if ($failover !== null) {
                $secret = $failover->secret();
                $source = $failover->source();
            }
        } catch (JSONException $e) {
            throw new JSONException("重新取货失败：" . self::sharedFailureReason($e));
        }

        $order->secret = $secret;
        $order->delivery_status = 1;
        $order->shared_error = null;
        $sharedTrade = (array)\App\Util\Context::get(Hook::CONTEXT_SHARED_TRADE) + ['trade_no' => '', 'delivery_status' => null];
        hook(Hook::ORDER_SHARED_TRADE_AFTER, $order, $commodity, $source, $sharedTrade);
        if (!$order->save()) {
            throw new JSONException("保存订单失败，请重试");
        }
        if ((int)$order->delivery_status === 1) {
            $this->sendDeliveryEmail($order, $commodity);
        }
        return $order;
    }

    public function callback(string $tradeNo, array $map): string
    {
        $tradeNo = Firewall::inst()->xssKiller($tradeNo);

        if (!self::isCallbackTradeNo($tradeNo)) {
            self::callbackFail('', "handle", self::CALLBACK_REJECT, null, $map);
        }

        $order = \App\Model\Order::with(['pay'])->where("trade_no", $tradeNo)->first();

        if (!$order || !$order->pay) {
            self::callbackFail('', "not_found", self::CALLBACK_REJECT, $tradeNo, $map);
        }

        $handle = (string)$order->pay->handle;

        try {
            $payConfig = PayProfile::config($order->pay);
        } catch (JSONException $e) {
            self::callbackFail($handle, "config", self::CALLBACK_REJECT, $tradeNo, $map, "支付配置不存在，无法验签：" . $e->getMessage());
            return self::CALLBACK_REJECT;
        }

        $callback = $this->callbackInitialize($order->pay, $map, $payConfig);

        $verifiedTradeNo = (string)($callback['trade_no'] ?? '');
        if ($verifiedTradeNo === '' || !hash_equals((string)$order->trade_no, $verifiedTradeNo)) {
            self::callbackFail($handle, "mismatch", self::CALLBACK_REJECT, (string)$order->trade_no, $map, "报文中取不到订单号、或与回调地址的订单号不一致，无法确认这笔回调属于本单，已拒绝");
        }

        $tradeNo = (string)$order->trade_no;
        \App\Util\Schema::ensureOrderSharedError();
        DB::connection()->getPdo()->exec("set session transaction isolation level serializable");
        DB::transaction(function () use ($handle, $map, $callback, $tradeNo) {
            $order = \App\Model\Order::query()->where("trade_no", $tradeNo)->first();
            if (!$order) {
                self::callbackFail($handle, "not_found", self::CALLBACK_REJECT, $tradeNo, $map, "订单不存在");
            }
            if ((int)$order->status !== 0) {
                self::callbackFail($handle, "duplicate", self::CALLBACK_REJECT, $tradeNo, $map, "重复通知，当前订单已支付");
            }

            $paidAmount = $callback['amount'] ?? null;
            if (!is_scalar($paidAmount) || !is_numeric((string)$paidAmount)) {
                self::callbackFail($handle, "amount", self::CALLBACK_REJECT, $tradeNo, $map, "回调金额不是合法数字");
            }

            $expectSource = $order->gateway_amount !== null ? (string)$order->gateway_amount : (string)$order->amount;
            $expectAmount = (new Decimal($expectSource, 2))->getAmount();
            $actualAmount = (new Decimal((string)$paidAmount, 2))->getAmount();
            if (!hash_equals($expectAmount, $actualAmount)) {
                self::callbackFail($handle, "amount", self::CALLBACK_REJECT, $tradeNo, $map, "订单金额不匹配");
            }

            if ($order->owner != 0 && $owner = User::query()->find($order->owner)) {
                $owner->recharge = $owner->recharge + $order->amount;
                $owner->save();
            }
            //钱已经到账：向上游下单出什么错都不能让这笔付款回滚成「未支付」（#1172）
            $this->withSharedFailMode(self::SHARED_FAIL_HOLD_ALL, fn() => $this->orderSuccess($order));
        });
        return $callback['success'];
    }

    public function getTradeAmount(
        ?User              $user,
        ?UserGroup         $userGroup,
        int                $cardId,
        int                $num,
        string             $coupon,
        int|Commodity|null $commodityId,
        ?string            $race = null,
        ?array             $sku = [],
        bool               $disableShared = false
    ): array
    {
        if ($num <= 0) {
            throw new JSONException("购买数量不能低于1个");
        }

        if ($commodityId instanceof Commodity) {
            $commodity = $commodityId;
        } else {
            $commodity = Commodity::query()->find($commodityId);
        }

        if (!$commodity) {
            throw new JSONException("商品不存在");
        }
        if ($commodity->status != 1) {
            throw new JSONException("当前商品已停售");
        }

        $data = [];
        $config = Ini::toArray((string)$commodity->config);

        if (!empty($config['category']) && is_array($config['category']) && !array_key_exists((string)$race, $config['category'])) {
            throw new JSONException("宝贝分类选择错误");
        }

        if (!empty($config['sku']) && is_array($config['sku'])) {
            if (empty($sku) || !is_array($sku)) {
                throw new JSONException("请选择SKU");
            }

            foreach ($config['sku'] as $sk => $ks) {
                if (!array_key_exists($sk, $sku)) {
                    throw new JSONException("请选择{$sk}");
                }

                if (!is_array($ks) || !array_key_exists($sku[$sk], $ks)) {
                    throw new JSONException("{$sk}中不存在{$sku[$sk]}，请选择正确的SKU");
                }
            }
        }

        $shopService = Di::inst()->make(\App\Service\Shop::class);

        $data['card_count'] = $shopService->getItemStock($commodityId, $race, $sku);

        if ($commodity->minimum != 0 && $num < $commodity->minimum) {
            throw new JSONException("本商品单次最少购买{$commodity->minimum}个");
        }

        if ($commodity->maximum != 0 && $num > $commodity->maximum) {
            throw new JSONException("本商品单次最多购买{$commodity->maximum}个");
        }

        if ($cardId != 0 && $commodity->draft_status == 1) {
            $num = 1;
        }

        $ow = 0;
        if ($user) {
            $ow = $user->id;
        }
        $amount = $this->calcAmount($ow, $num, $commodity, $userGroup, $race, sku: $sku);
        if ($cardId != 0 && $commodity->draft_status == 1) {
            $amount = $amount + $commodity->draft_premium;
        }

        $couponMoney = 0;

        $price = $amount / $num;

        if ($coupon != "") {
            $custom = $this->customPrice($commodity, $userGroup, PriceFor::buyer($ow));
            if ($custom && !$custom->allowsCoupon() && $custom->covers($race, $sku)) {
                throw new JSONException(CustomPrice::COUPON_REFUSED);
            }

            $voucher = Coupon::query()->where("code", $coupon)->first();

            if (!$voucher) {
                throw new JSONException("该优惠券不存在");
            }

            //与报价/消耗共用同一套适用性校验（归属 / 商品 / SKU / 品类 / 状态 / 过期）
            $this->assertCouponApplicable($voucher, $commodity, $race, $sku);

            if ($voucher->mode == 0 && $voucher->money >= $amount) {
                throw new JSONException("该优惠券面额大于订单金额");
            }

            $deduction = $voucher->mode == 0 ? $voucher->money : (new Decimal($price, 2))->mul($voucher->money)->getAmount();

            $amount = (new Decimal($amount))->sub($deduction)->getAmount();
            $couponMoney = $deduction;
        }

        $data ['amount'] = $amount;
        $data ['price'] = (new Decimal($price))->getAmount();
        $data ['couponMoney'] = (new Decimal($couponMoney))->getAmount();

        return $data;
    }

    public function giftOrder(Commodity $commodity, string $race = "", int $num = 1, string $contact = "", string $password = "", ?int $cardId = null, int $userId = 0, string $widget = "[]"): array
    {
        return DB::transaction(function () use ($race, $widget, $contact, $password, $num, $cardId, $commodity, $userId) {
            $lockedCommodity = $this->lockCommodityForOrder($commodity);
            //赠品送的就是这张卡：订单的种类与规格以卡为准，发货前的规格复核才对得上
            $giftCard = $this->lockDraftCard($lockedCommodity, (int)$cardId);
            $giftSku = null;
            if ($giftCard) {
                $race = (string)$giftCard->race;
                $giftSku = Sku::toArray($giftCard->sku) ?: null;
            }

            $date = Date::current();
            $order = new  \App\Model\Order();
            $order->owner = $userId;
            $order->trade_no = Str::generateTradeNo();
            $order->amount = 0;
            $order->commodity_id = $lockedCommodity->id;
            $order->card_id = $cardId;
            $order->card_num = $num;
            $order->pay_id = 1;
            $order->create_time = $date;
            $order->create_ip = Client::getAddress();
            $order->create_device = 0;
            $order->status = 0;
            $order->password = $password;
            $order->contact = trim($contact);
            $order->delivery_status = 0;
            $order->widget = $widget;

            $order->leave_message = $lockedCommodity->leave_message;
            $order->rent = 0;
            $order->race = $race;
            if ($giftSku) $order->sku = $giftSku;
            $order->user_id = $lockedCommodity->owner;
            $order->setRelation('commodity', $lockedCommodity);
            $order->save();
            $secret = $this->orderSuccess($order);
            return [
                "secret" => $secret,
                "tradeNo" => $order->trade_no,
                "leave_message" => \App\Model\Order::resolveLeaveMessage($order->leave_message, null)
            ];
        });
    }

    /**
     * 下单的规格只留配置里有的维度和选项，没选的空值丢掉；每个有选项的维度都必须选。
     *
     * @return array<string, string>|null
     * @throws JSONException
     */
    private function checkoutSku(array $config, mixed $sku): ?array
    {
        $groups = [];
        foreach (is_array($config['sku'] ?? null) ? $config['sku'] : [] as $name => $options) {
            if (is_array($options) && $options !== []) {
                $groups[(string)$name] = $options;
            }
        }

        if ($sku !== null && !is_array($sku)) {
            throw new JSONException("规格选择错误");
        }

        $picked = [];
        foreach ((array)$sku as $name => $value) {
            if (!is_scalar($value) && $value !== null) {
                throw new JSONException("规格选择错误");
            }
            $value = (string)$value;
            if ($value === '') {
                continue;
            }
            $name = (string)$name;
            if (!isset($groups[$name])) {
                throw new JSONException("规格选择错误");
            }
            if (!array_key_exists($value, $groups[$name])) {
                throw new JSONException("{$name}选择错误");
            }
            $picked[$name] = $value;
        }

        foreach ($groups as $name => $options) {
            if (!isset($picked[$name])) {
                throw new JSONException("请选择{$name}");
            }
        }

        return $picked ?: null;
    }

    private function echoSafe(mixed $value, int $limit = 32): string
    {
        $text = is_scalar($value) ? (string)$value : gettype($value);
        return mb_strlen($text) > $limit ? mb_substr($text, 0, $limit) . '…' : $text;
    }
}
