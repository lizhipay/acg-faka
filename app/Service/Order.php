<?php
declare(strict_types=1);

namespace App\Service;


use App\Entity\CustomPrice;
use App\Entity\PriceFor;
use App\Model\Commodity;
use App\Model\User;
use App\Model\UserGroup;
use Kernel\Annotation\Bind;

#[Bind(class: \App\Service\Bind\Order::class)]
interface Order
{

    /**
     * @param int $owner
     * @param int $num
     * @param Commodity $commodity
     * @param UserGroup|null $group
     * @param string|null $race
     * @param bool $disableSubstation
     * @return float
     */
    public function calcAmount(int $owner, int $num, Commodity $commodity, ?UserGroup $group, ?string $race = null, bool $disableSubstation = false): float;

    /**
     * @param Commodity|int $commodity
     * @param int $num
     * @param string|null $race
     * @param array|null $sku
     * @param int|null $cardId
     * @param string|null $coupon
     * @param UserGroup|null $group
     * @param PriceFor|null $for 算给谁的，决定套不套会员专属价；不传＝$group 正是当前会员的等级时算给他
     * @return string
     */
    public function valuation(Commodity|int $commodity, int $num = 1, ?string $race = null, ?array $sku = [], ?int $cardId = null, ?string $coupon = null, ?UserGroup $group = null, ?PriceFor $for = null): string;

    /**
     * 插件给这位会员、这件商品设的专属价，没有返回 null（见 Hook::SERVICE_ORDER_PRICE）
     */
    public function customPrice(Commodity $commodity, ?UserGroup $group, ?PriceFor $for = null): ?CustomPrice;

    /**
     * @param Commodity|int $commodity
     * @param int $num
     * @param string|null $race
     * @param array|null $sku
     * @param int|null $cardId
     * @return string
     */
    public function getCost(Commodity|int $commodity, int $num = 1, ?string $race = null, ?array $sku = [], ?int $cardId = null): string;

    /**
     * @param int $commodityId
     * @param string|float|int $price
     * @param UserGroup|null $group
     * @return string
     */
    public function getValuationPrice(int $commodityId, string|float|int $price, ?UserGroup $group = null): string;

    /**
     * @param Commodity $commodity
     * @param UserGroup|null $group
     * @param PriceFor|null $for 同 valuation()
     */
    public function parseConfig(Commodity &$commodity, ?UserGroup $group, ?PriceFor $for = null): void;

    /**
     * @param Commodity $commodity
     * @param UserGroup|null $group
     * @return array|null
     */
    public function userDefinedPrice(Commodity $commodity, ?UserGroup $group): ?array;


    /**
     * @param User|null $user
     * @param UserGroup|null $userGroup
     * @param array $map
     * @return array
     */
    public function trade(?User $user, ?UserGroup $userGroup, array $map): array;


    /**
     * @param User|null $user
     * @param UserGroup|null $userGroup
     * @param int $cardId
     * @param int $num
     * @param string $coupon
     * @param int|Commodity|null $commodityId
     * @param string|null $race
     * @param array|null $sku
     * @param bool $disableShared
     * @return array
     */
    public function getTradeAmount(?User $user, ?UserGroup $userGroup, int $cardId, int $num, string $coupon, int|Commodity|null $commodityId, ?string $race = null, ?array $sku = [], bool $disableShared = false): array;


    /**
     * @param string $tradeNo 回调URL上带的订单号
     * @param array $map
     * @return string
     */
    public function callback(string $tradeNo, array $map): string;

    /**
     * @param \App\Model\Order $order
     * @return string
     */
    public function orderSuccess(\App\Model\Order $order): string;

    /**
     * 重新向上游取货：已付款、向上游下单失败被挂起的订单（#1172）。调用方要先锁住订单行。
     * @throws \Kernel\Exception\JSONException
     */
    public function retrySharedDelivery(\App\Model\Order $order): \App\Model\Order;

    /**
     * @param string $handle
     * @param array $map
     * @return array
     */
    public function callbackInitialize(\App\Model\Pay $pay, array $map, ?array $payConfig = null): array;

    /**
     * 赠送礼品
     * @param Commodity $commodity
     * @param string $race
     * @param int $num
     * @param string $contact
     * @param string $password
     * @param int|null $cardId
     * @param int $userId
     * @param string $widget
     * @return array
     */
    public function giftOrder(Commodity $commodity, string $race = "", int $num = 1, string $contact = "", string $password = "", ?int $cardId = null, int $userId = 0, string $widget = "[]"): array;
}