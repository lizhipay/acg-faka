<?php
declare(strict_types=1);

namespace App\Pay\Stapleport\Impl;

use App\Consts\Pay;
use App\Model\Order;
use App\Model\OrderOption;
use Kernel\Consts\Base;
use Kernel\Util\Context;

final class Signature implements \App\Pay\Signature
{
    public function verification(array $data, array $config): bool
    {
        try {
            if (Context::get(Base::ROUTE) !== Gateway::PATH || !preg_match(Gateway::ORDER, $data['out_trade_no'] ?? '')) {
                return false;
            }
            $order = Order::with('pay')->where('trade_no', $data['out_trade_no'])->first();
            if (!$order || $order->pay?->handle !== 'Stapleport' || $order->pay->code !== 'usdt'
                || $order->gateway_amount === null) {
                return false;
            }
            $saved = OrderOption::get($order->id)['stapleport'] ?? null;
            $cny = Gateway::cny($order->gateway_amount);
            if (!is_array($saved) || !(new Gateway())->confirmed($data, $saved, $cny)) {
                return false;
            }
            Context::set(Pay::DAFA, $data + ['cny' => $cny]);
            return true;
        } catch (\Throwable) {
            return false;
        }
    }
}
