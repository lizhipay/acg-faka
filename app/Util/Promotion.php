<?php
declare(strict_types=1);

namespace App\Util;

use App\Model\Commodity;
use App\Model\Config;
use App\Model\Order;

/**
 * 推广分成的开关与算法（后台 其他设置 → 推广）。
 *
 * - level（默认，老站缺键也是它）：分成 = 成交价 − 推广人按自己会员等级的拿货价，见 Order::trade()。
 * - ratio（#1207）：分成 = 本单商品金额（已扣优惠券、不含支付手续费）× 比例，与推广人等级无关。
 *   比例先看商品自己的 promote_ratio（NULL=跟随全站，0=不参与），再看全站 promote_ratio；单位是百分数。
 *   可选只给首单：被推广会员在本站的第一笔付款订单才给（游客单认不出是谁，不给）。
 *
 * 两种算法共用同一套出账：分站/商户的单从他们那份收入（rebate）里扣、扣完还要有剩；
 * 主站自营的单按比例给，但不超过这单的毛利（售价 − 成本），成本不知道时照比例给。
 */
final class Promotion
{
    public const MODE_LEVEL = 'level';
    public const MODE_RATIO = 'ratio';

    public const TRIGGER_EVERY = 'every';
    public const TRIGGER_FIRST = 'first';

    /** 0 ~ 100，最多两位小数 */
    private const RATIO_PATTERN = '/^(?:100(?:\.0{1,2})?|[1-9]?\d(?:\.\d{1,2})?)$/';

    public static function enabled(): bool
    {
        return Config::cached("promote_state") !== "0";
    }

    public static function mode(): string
    {
        return Config::cached('promote_mode') === self::MODE_RATIO ? self::MODE_RATIO : self::MODE_LEVEL;
    }

    public static function trigger(): string
    {
        return Config::cached('promote_trigger') === self::TRIGGER_FIRST ? self::TRIGGER_FIRST : self::TRIGGER_EVERY;
    }

    public static function firstOnly(): bool
    {
        return self::mode() === self::MODE_RATIO && self::trigger() === self::TRIGGER_FIRST;
    }

    /** 全站比例（百分数，两位小数）；没设或不合法 = 0 */
    public static function defaultRatio(): string
    {
        return self::normalizeRatio((string)Config::cached('promote_ratio')) ?? '0.00';
    }

    /** "5.00" → "5"、"2.50" → "2.5"，给页面显示用 */
    public static function display(string $ratio): string
    {
        $ratio = self::normalizeRatio($ratio) ?? '0.00';
        return str_contains($ratio, '.') ? rtrim(rtrim($ratio, '0'), '.') : $ratio;
    }

    /** 0 ~ 100、最多两位小数的数规范成两位小数；其它一律 null */
    public static function normalizeRatio(string $value): ?string
    {
        $value = trim($value);
        if ($value === '' || preg_match(self::RATIO_PATTERN, $value) !== 1) {
            return null;
        }
        return number_format((float)$value, 2, '.', '');
    }

    /** 商品自己设了比例（含 0）就用商品的，留空跟随全站 */
    public static function ratioFor(Commodity $commodity): string
    {
        $own = $commodity->getAttribute('promote_ratio');
        if ($own !== null && $own !== '') {
            $normalized = self::normalizeRatio((string)$own);
            if ($normalized !== null) {
                return $normalized;
            }
        }
        return self::defaultRatio();
    }

    /** 金额 × 比例%，向下取整到分：不足 1 分就是 0 */
    public static function commission(string|int|float $amount, string $ratio): string
    {
        $amount = self::money($amount);
        if (bccomp($amount, '0', 2) <= 0 || bccomp($ratio, '0', 2) <= 0) {
            return '0.00';
        }
        return bcdiv(bcmul($amount, $ratio, 6), '100', 2);
    }

    /**
     * 把算好的分成落到这一单上。
     *
     * @param string|int|float $rebate 分站/商户这一单的收入；>0 时分成从里面扣，扣完必须还有剩，否则这单不给分成
     * @param string|int|float $rent 这一单的成本（对接实时报价或本地成本价），0 = 不知道成本
     * @return array{0: string, 1: string} [分成, 扣完分成后的 rebate]
     */
    public static function split(string $commission, string|int|float $amount, string|int|float $rebate, string|int|float $rent): array
    {
        $rebate = self::money($rebate);
        if (bccomp($rebate, '0', 2) > 0) {
            return bccomp($rebate, $commission, 2) > 0
                ? [$commission, bcsub($rebate, $commission, 2)]
                : ['0.00', $rebate];
        }

        $rent = self::money($rent);
        if (bccomp($rent, '0', 2) > 0) {
            $margin = bcsub(self::money($amount), $rent, 2);
            if (bccomp($commission, $margin, 2) > 0) {
                $commission = bccomp($margin, '0', 2) > 0 ? $margin : '0.00';
            }
        }
        return [$commission, $rebate];
    }

    /**
     * 这位会员在本站付过款的订单（金额 > 0、没退款）。
     * $paidAt 给定时只看比它早付款的单（同一时刻按订单号先后），用于付款时判断「谁先付」。
     */
    public static function hasPaidOrder(int $buyerId, int $exceptOrderId = 0, ?string $paidAt = null): bool
    {
        if ($buyerId <= 0) {
            return false;
        }
        $query = Order::query()
            ->where('owner', $buyerId)
            ->where('status', 1)
            ->where('amount', '>', 0)
            ->unrefunded();
        if ($exceptOrderId > 0) {
            $query->where('id', '!=', $exceptOrderId);
        }
        if ($paidAt !== null) {
            $query->where(static function ($q) use ($paidAt, $exceptOrderId): void {
                $q->whereNull('pay_time')
                    ->orWhere('pay_time', '<', $paidAt)
                    ->orWhere(static fn($same) => $same->where('pay_time', $paidAt)->where('id', '<', $exceptOrderId));
            });
        }
        return $query->exists();
    }

    /**
     * 付款入账前再核一次首单。下单时还没付过款，但可能同时开了几单再逐一付款，只有最先付款的那单算首单。
     * 只看当前设置：下单后站长才改成「只给首单」的未付款单也按首单算，宁可少给不多给。
     * 分成是从分站/商户收入里扣的，原数退回给他们。
     */
    public static function settle(Order $order): void
    {
        if ((int)$order->from <= 0 || (float)$order->divide_amount <= 0 || !self::firstOnly()) {
            return;
        }
        //第一次付款：别的单只要已付就不是首单。发货被挂起（风控审核）过的单放行时会重跑这里，
        //那时要按它第一次付款的时间比，不然会被挂起期间才付款的单挤掉
        $paidAt = (int)$order->getOriginal('status') === 1 && $order->getOriginal('pay_time')
            ? (string)$order->getOriginal('pay_time')
            : null;
        if ((int)$order->owner > 0 && !self::hasPaidOrder((int)$order->owner, (int)$order->id, $paidAt)) {
            return;
        }
        if ((float)$order->rebate > 0) {
            $order->rebate = bcadd(self::money($order->rebate), self::money($order->divide_amount), 2);
        }
        $order->divide_amount = 0;
    }

    private static function money(string|int|float|null $value): string
    {
        if ($value === null || $value === '') {
            return '0';
        }
        $value = is_string($value) ? trim($value) : sprintf('%.6F', (float)$value);
        if (preg_match('/^-?\d+(?:\.\d+)?$/', $value) === 1) {
            return $value;
        }
        //bcmath 不认科学计数法
        return is_numeric($value) ? sprintf('%.6F', (float)$value) : '0';
    }
}
