<?php
declare(strict_types=1);

namespace App\Entity;

use App\Model\Commodity;
use App\Model\Order;
use App\Model\Shared;

/**
 * 对接商品换货源的载体（0x2203 / 0x2204 / 0x2205）。
 *
 * 核心创建它、按引用传给钩子；订阅方读场景数据，接手成功就调 cover() / deliver()，
 * 核心随后据此决定继续还是照旧报错。不靠钩子返回值，是因为 bool 会短路整条链。
 *
 * 只有「确定没成交」才会进到这里：上游明确拒单、下单前库存不够。超时、回应看不懂这类
 * 说不准的情况，换一家货源就可能买两次，核心照旧挂起。预选卡订单（选的是主货源的某一张卡）也不换。
 *
 * @see \App\Consts\Hook::ORDER_SHARED_STOCK_SHORT
 * @see \App\Consts\Hook::ORDER_SHARED_TRADE_FAILOVER
 * @see \App\Consts\Hook::ORDER_SHARED_RETRY_BEFORE
 */
class SharedFailover
{
    /** 下单前：主货源库存不够或查不到 */
    public const STAGE_STOCK = 'stock';
    /** 付款后：主货源明确拒单 */
    public const STAGE_TRADE = 'trade';
    /** 后台「重新向上游取货」：先让当初接手的订阅方去它选的货源那边查 */
    public const STAGE_RETRY = 'retry';

    public string $stage;

    /** 买家下单的商品（主货源，shared 关系已加载） */
    public Commodity $commodity;

    /** 付款后的场景才有 */
    public ?Order $order = null;

    public string $race = '';

    public array $sku = [];

    public int $num = 1;

    /** 这一单本站实际留下的钱：售价扣掉分站分成、推广分成，付款后的场景还扣支付手续费 */
    public string $net = '0.00';

    /** 主货源的进价（上游报价，报价失败时是本地估算） */
    public string $rent = '0.00';

    /** 主货源为什么不行：拒单或查库存失败的异常；下单前只是库存不够时为 null */
    public ?\Throwable $failure = null;

    private bool $covered = false;

    private int $stock = 0;

    private string $cost = '0.00';

    private bool $delivered = false;

    private string $secret = '';

    private ?Shared $source = null;

    public function __construct(string $stage, Commodity $commodity)
    {
        $this->stage = $stage;
        $this->commodity = $commodity;
    }

    /**
     * 下单前：别的货源能供这么多货，进价是多少（按本单数量算的总价）。
     */
    public function cover(int $stock, string|int|float $cost): void
    {
        if ($this->covered || $stock < $this->num) {
            return;
        }
        $this->covered = true;
        $this->stock = $stock;
        $this->cost = sprintf('%.2F', max(0, (float)$cost));
    }

    /**
     * 付款后：已经在别的货源成交。调用 \App\Service\Shared::trade() / retrieve() 时
     * 它们会把上游单号写进 Hook::CONTEXT_SHARED_TRADE，核心照常读取。
     */
    public function deliver(string $secret, Shared $source): void
    {
        if ($this->delivered) {
            return;
        }
        $this->delivered = true;
        $this->secret = $secret;
        $this->source = $source;
    }

    public function covered(): bool
    {
        return $this->covered;
    }

    public function stock(): int
    {
        return $this->stock;
    }

    public function cost(): string
    {
        return $this->cost;
    }

    public function delivered(): bool
    {
        return $this->delivered && $this->source !== null;
    }

    public function secret(): string
    {
        return $this->secret;
    }

    public function source(): ?Shared
    {
        return $this->source;
    }
}
