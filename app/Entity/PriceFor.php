<?php
declare(strict_types=1);

namespace App\Entity;

use App\Model\User;
use App\Model\UserGroup;
use App\Util\Context;

/**
 * 一个价格是算给谁的。
 *
 * 计价方法只收会员等级，而等级认不出是哪一位会员；插件要按人定价（见 CustomPrice）就靠它。
 * 调用方不传时按 current() 处理，所以旧插件不用改也能算出当前登录会员的专属价。
 */
final class PriceFor
{
    /** 会员自己买（对接下游进货也是这一种） */
    public const BUYER = 'buyer';
    /** 分站站长的拿货价 */
    public const SUBSTATION = 'substation';
    /** 推广人的拿货价（按差价分成） */
    public const PROMOTER = 'promoter';

    /** 会员 ID；0 = 不是算给某一位会员的，例如游客价 */
    public int $userId;

    public string $role;

    private function __construct(User|int|null $user, string $role)
    {
        $this->userId = max(0, $user instanceof User ? (int)$user->id : (int)$user);
        $this->role = $role;
    }

    public static function buyer(User|int|null $user): self
    {
        return new self($user, self::BUYER);
    }

    public static function substation(User|int|null $user): self
    {
        return new self($user, self::SUBSTATION);
    }

    public static function promoter(User|int|null $user): self
    {
        return new self($user, self::PROMOTER);
    }

    public static function nobody(): self
    {
        return new self(0, self::BUYER);
    }

    /**
     * 当前请求里的会员（前台登录，或对接接口验签通过的账号）。
     * 传进来的等级不是他自己的，说明调用方在算别人或别的等级的价，这时不算给任何人。
     */
    public static function current(?UserGroup $group): self
    {
        $user = Context::get(\App\Consts\User::SESSION) ?? Context::get(\App\Consts\Shared::SESSION);
        if (!$user instanceof User) {
            return self::nobody();
        }
        $own = UserGroup::get((float)$user->recharge);
        return $own?->id === $group?->id ? self::buyer($user) : self::nobody();
    }
}
