<?php
declare(strict_types=1);

namespace App\Util\Detail;

use App\Model\Commodity;
use App\Model\Pay;
use App\Model\User;

/**
 * 详情抽屉里各类记录引用到的商品、支付方式、会员：先登记，再每类一次 whereIn 取齐，避免 N+1。
 */
final class Lookup
{
    public const COMMODITY = 'commodity';
    public const PAY = 'pay';
    public const USER = 'user';

    /** @var array<string, array<int, true>> */
    private array $wanted = [self::COMMODITY => [], self::PAY => [], self::USER => []];

    /** @var array<string, array<int, ?array>> */
    private array $loaded = [self::COMMODITY => [], self::PAY => [], self::USER => []];

    public function want(string $kind, mixed $id): void
    {
        $id = (int)$id;
        if ($id > 0 && !array_key_exists($id, $this->loaded[$kind])) {
            $this->wanted[$kind][$id] = true;
        }
    }

    /**
     * @param object[] $orders
     */
    public function wantOrders(array $orders, bool $withOwner): void
    {
        foreach ($orders as $order) {
            $this->want(self::COMMODITY, $order->commodity_id);
            $this->want(self::PAY, $order->pay_id);
            if ($withOwner) {
                $this->want(self::USER, $order->owner);
            }
        }
    }

    /** 调用方手里已有的数据直接放进来，不再查 */
    public function preset(string $kind, int $id, ?array $value): void
    {
        $this->loaded[$kind][$id] = $value;
        unset($this->wanted[$kind][$id]);
    }

    public function load(): void
    {
        foreach ($this->wanted as $kind => $ids) {
            if ($ids === []) {
                continue;
            }
            $ids = array_keys($ids);
            foreach ($ids as $id) {
                $this->loaded[$kind][$id] = null;
            }
            foreach ($this->fetch($kind, $ids) as $id => $value) {
                $this->loaded[$kind][$id] = $value;
            }
            $this->wanted[$kind] = [];
        }
    }

    public function get(string $kind, mixed $id): ?array
    {
        $id = (int)$id;
        if ($id <= 0) {
            return null;
        }
        if (isset($this->wanted[$kind][$id])) {
            $this->load();
        }
        return $this->loaded[$kind][$id] ?? null;
    }

    /**
     * @param int[] $ids
     * @return array<int, array>
     */
    private function fetch(string $kind, array $ids): array
    {
        $result = [];
        if ($kind === self::COMMODITY) {
            foreach (Commodity::query()->toBase()->whereIn('id', $ids)->get(['id', 'name', 'cover']) as $row) {
                $result[(int)$row->id] = self::commodity($row);
            }
        } elseif ($kind === self::PAY) {
            foreach (Pay::query()->toBase()->whereIn('id', $ids)->get(['id', 'name', 'icon']) as $row) {
                $result[(int)$row->id] = ['id' => (int)$row->id, 'name' => (string)$row->name, 'icon' => Shape::text($row->icon)];
            }
        } else {
            foreach (User::query()->toBase()->whereIn('id', $ids)->get(Shape::USER_BRIEF_COLUMNS) as $row) {
                $result[(int)$row->id] = Shape::userBrief($row);
            }
        }
        return $result;
    }

    /** 订单行里的商品：{id, name, cover, cover_thumb} */
    public static function commodity(object $row): array
    {
        return [
            'id' => (int)$row->id,
            'name' => (string)$row->name,
            'cover' => Shape::text($row->cover),
            'cover_thumb' => Shape::thumb($row->cover),
        ];
    }
}
