<?php
declare(strict_types=1);

namespace App\Util;

use App\Model\Commodity;
use App\Model\Config;
use App\Model\User;

/**
 * 店铺（分站、商户）功能的总开关（后台 其他设置 → 店铺与分站）。
 *
 * 关闭后数据都留着：分站域名当主站访问（{@see \App\Model\Business::get()}），商户自己上架的商品不显示也不能买，
 * 会员登录后按「没有商户等级」对待（{@see \App\Service\UserSessionManager::authenticate()}）。
 * 已经下过的订单照常发货、入账、查询。
 */
final class Merchant
{
    public const CLOSED_MESSAGE = '店铺功能已关闭';

    /** 缺键 = 开启 */
    public static function enabled(): bool
    {
        return Config::cached('business_state') !== '0';
    }

    /** 这件商品现在能不能卖：关闭后只卖主站自己的 */
    public static function sells(Commodity $commodity): bool
    {
        return (int)($commodity->getAttributes()['owner'] ?? 0) === 0 || self::enabled();
    }

    /**
     * 让这次请求里的会员看起来没有商户等级：各主题、插件的商户入口都是看 businessLevel / business_level 判断的，
     * 没更新的旧主题也会跟着收起来。只改内存里的模型，并同步成原值，之后 save() 不会把等级写丢。
     */
    public static function conceal(User $user): void
    {
        $user->setAttribute('business_level', null);
        $user->syncOriginalAttribute('business_level');
        $user->setRelation('businessLevel', null);
    }

    /**
     * 主站要一起展示哪些会员的商品：永远含 0（主站自己），后台没勾选展示、或关闭店铺功能时只有 0。
     *
     * @return array<int, int>
     */
    public static function displayOwners(): array
    {
        $owners = [0];
        if (!self::enabled() || (int)Config::cached('substation_display') !== 1) {
            return $owners;
        }
        foreach ((array)json_decode((string)Config::cached('substation_display_list'), true) as $owner) {
            if (is_scalar($owner) && (int)$owner > 0) {
                $owners[] = (int)$owner;
            }
        }
        return array_values(array_unique($owners));
    }

    /**
     * 「我的下级」给谁看：下级来自推广链接，也来自分站注册（算站长的下级）。
     * 推广开着所有会员都有；推广关了只有开了店铺的会员还会有下级；两个都关就没有了。
     */
    public static function memberVisible(?User $user): bool
    {
        if ($user === null) {
            return false;
        }
        return Promotion::enabled() || (self::enabled() && $user->businessLevel !== null);
    }
}
