<?php
declare(strict_types=1);

namespace App\Entity;

use App\Model\Commodity;
use App\Model\UserGroup;

/**
 * 会员专属价的载体（0x2307）。
 *
 * 核心每次给某位会员计价时创建它、按引用传给钩子；订阅方查到他有专属价就调 unit() / category() / sku()，
 * 什么都不做 = 照旧计价。不靠钩子返回值，是因为 bool 会短路整条链。
 *
 * 填了的部分就是最终价，不再套等级价、批发价和会员组折扣；没填的部分照原来的规则算，两边相加才是单价。
 * 分站加价仍然加在单价上。金额为 0 的有价商品会被核心拒单，订阅方不要拿 0 当「免费」用。
 *
 * @see \App\Consts\Hook::SERVICE_ORDER_PRICE
 */
final class CustomPrice
{
    /** 用了专属价又带券时的拒绝提示 */
    public const COUPON_REFUSED = '专属价商品不能使用优惠券';

    /** 只读。config 是数组，已经并入会员等级的独立配置 */
    public Commodity $commodity;

    public ?UserGroup $group;

    public PriceFor $for;

    private array $config;

    private ?string $unit = null;

    /** @var array<array-key,string> 种类 => 单价 */
    private array $category = [];

    /** @var array<array-key,array<array-key,string>> 规格组 => 选项 => 加价 */
    private array $sku = [];

    private bool $wholesale = false;

    private bool $coupon = true;

    public function __construct(Commodity $commodity, ?UserGroup $group, PriceFor $for)
    {
        $this->commodity = $commodity;
        $this->group = $group;
        $this->for = $for;
        $this->config = is_array($commodity->config) ? $commodity->config : [];
    }

    /* ───────────── 订阅方调用 ───────────── */

    /** 商品单价。有种类的商品按种类成交，这时它只是列表上的标价 */
    public function unit(string|int|float $price): void
    {
        $this->unit = self::amount($price);
    }

    /** 某个种类的单价；商品已经没有这个种类就忽略 */
    public function category(string $name, string|int|float $price): void
    {
        $price = self::amount($price);
        if (isset($this->config['category'][$name])) {
            $this->category[$name] = $price;
        }
    }

    /** 某个规格选项的加价，0 = 不加钱；商品已经没有这个选项就忽略 */
    public function sku(string $group, string $option, string|int|float $premium): void
    {
        $premium = self::amount($premium);
        if (is_array($this->config['sku'][$group] ?? null) && isset($this->config['sku'][$group][$option])) {
            $this->sku[$group][$option] = $premium;
        }
    }

    /** 买的数量达到批发档、而批发价更低时，要不要让批发价生效；默认不要 */
    public function wholesale(bool $allow): void
    {
        $this->wholesale = $allow;
    }

    /** 专属价还能不能再用优惠券；默认能 */
    public function coupon(bool $allow): void
    {
        $this->coupon = $allow;
    }

    /** @return string[] 商品现有的种类 */
    public function categories(): array
    {
        return array_map('strval', array_keys(is_array($this->config['category'] ?? null) ? $this->config['category'] : []));
    }

    /** 种类现在的单价（已套会员等级的独立配置），没有这个种类返回 null */
    public function categoryPrice(string $name): ?string
    {
        $price = $this->config['category'][$name] ?? null;
        return is_numeric($price) ? (string)$price : null;
    }

    /* ───────────── 核心调用 ───────────── */

    public function isEmpty(): bool
    {
        return $this->unit === null && $this->category === [] && $this->sku === [];
    }

    /** 选了这个种类（没有种类时传空）的专属单价，没设返回 null */
    public function base(?string $race): ?string
    {
        if ((string)$race !== '' && !empty($this->config['category'])) {
            return $this->category[$race] ?? null;
        }
        return $this->unit;
    }

    public function premium(string $group, string $option): ?string
    {
        return $this->sku[$group][$option] ?? null;
    }

    /** 这样选会不会用到专属价 */
    public function covers(?string $race, ?array $sku): bool
    {
        if ($this->base($race) !== null) {
            return true;
        }
        foreach ((array)$sku as $group => $option) {
            if (is_scalar($option) && $this->premium((string)$group, (string)$option) !== null) {
                return true;
            }
        }
        return false;
    }

    public function allowsWholesale(): bool
    {
        return $this->wholesale;
    }

    public function allowsCoupon(): bool
    {
        return $this->coupon;
    }

    /** 不管怎么选都会用到专属价、又不能叠加优惠券：前台不必再出现优惠券输入框 */
    public function hidesCoupon(): bool
    {
        if ($this->coupon) {
            return false;
        }
        $categories = $this->config['category'] ?? [];
        if (empty($categories) ? $this->unit !== null : array_diff_key($categories, $this->category) === []) {
            return true;
        }
        //每组规格都要选一个：哪一组的选项全有专属加价，怎么选都绕不开
        foreach ($this->sku as $group => $options) {
            if (array_diff_key($this->config['sku'][$group], $options) === []) {
                return true;
            }
        }
        return false;
    }

    /**
     * 把专属价写进商品配置，给详情页展示。
     *
     * @param \Closure(mixed):string $pay 批发档 => 这位会员实付的单价（已套会员组折扣）
     */
    public function overlay(\Closure $pay): array
    {
        $config = $this->config;
        foreach ($this->category as $name => $price) {
            $config['category'][$name] = $price;
            if (isset($config['category_wholesale'][$name])) {
                $config['category_wholesale'][$name] = $this->tiers($config['category_wholesale'][$name], $price, $pay);
                if ($config['category_wholesale'][$name] === []) {
                    unset($config['category_wholesale'][$name]);
                }
            }
        }
        if ($this->unit !== null && empty($config['category']) && isset($config['wholesale'])) {
            $config['wholesale'] = $this->tiers($config['wholesale'], $this->unit, $pay);
        }
        foreach (['wholesale', 'category_wholesale'] as $section) {
            if (($config[$section] ?? null) === []) {
                unset($config[$section]);
            }
        }
        foreach ($this->sku as $group => $options) {
            foreach ($options as $option => $premium) {
                $config['sku'][$group][$option] = $premium;
            }
        }
        return $config;
    }

    /** 还会生效的批发档，与结算同一个判断：允许批发价、而且实付比专属价低。显示的就是实付单价 */
    private function tiers(mixed $list, string $price, \Closure $pay): array
    {
        if (!$this->wholesale || !is_array($list)) {
            return [];
        }
        $list = array_map($pay, array_filter($list, 'is_numeric'));
        return array_filter($list, static fn(string $tier): bool => bccomp($tier, $price, 2) < 0);
    }

    private static function amount(string|int|float $value): string
    {
        $value = is_float($value) ? sprintf('%.2F', $value) : trim((string)$value);
        if (!preg_match('/^\d{1,8}(\.\d{1,2})?$/D', $value)) {
            throw new \InvalidArgumentException('CustomPrice: amount must be between 0 and 99999999.99 with at most two decimals');
        }
        return bcadd($value, '0', 2);
    }
}
