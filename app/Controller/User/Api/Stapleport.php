<?php
declare(strict_types=1);

namespace App\Controller\User\Api;

use App\Interceptor\Waf;
use App\Model\Order;
use App\Model\OrderOption;
use App\Pay\Stapleport\Impl\Gateway;
use App\Util\CallbackIpWhitelist;
use App\Util\PayProfile;
use Kernel\Annotation\Inject;
use Kernel\Annotation\Interceptor;

#[Interceptor([Waf::class])]
final class Stapleport
{
    #[Inject]
    private \App\Service\Order $orders;

    private function fields(string $expectedPath): array
    {
        [$path, $query] = array_pad(explode('?', $_SERVER['REQUEST_URI'] ?? '', 2), 2, '');
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET' || $path !== $expectedPath || strlen($query) > 2048) {
            return [];
        }
        $data = [];
        foreach (explode('&', $query) as $field) {
            $pair = explode('=', $field, 2);
            if (count($pair) !== 2 || !preg_match('/^[a-z_]+$/D', $pair[0]) || isset($data[$pair[0]])) {
                return [];
            }
            $data[$pair[0]] = urldecode($pair[1]);
        }
        return $data;
    }

    public function back(): string
    {
        header('Cache-Control: no-store');
        header('Referrer-Policy: no-referrer');
        $data = $this->fields(Gateway::BACK);
        $id = $data['out_trade_no'] ?? '';
        if (!preg_match(Gateway::ORDER, $id)) {
            return 'fail';
        }
        try {
            $order = Order::with('pay')->where('trade_no', $id)->first();
            if (!$order || $order->pay?->handle !== 'Stapleport' || $order->gateway_amount === null) {
                return 'fail';
            }
            $saved = OrderOption::get($order->id)['stapleport'] ?? [];
            if (!(new Gateway())->confirmed($data, $saved, Gateway::cny($order->gateway_amount))) {
                return 'fail';
            }
            $page = $order->owner == 0 ? '/user/index/query' : '/user/personal/purchaseRecord';
            header('Location: ' . $page . '?tradeNo=' . $id, true, 303);
            return '';
        } catch (\Throwable) {
            return 'fail';
        }
    }

    public function notify(): string
    {
        CallbackIpWhitelist::enforce();
        header('Content-Type: text/plain; charset=utf-8');
        header('Cache-Control: no-store');
        $data = $this->fields(Gateway::PATH);
        $id = $data['out_trade_no'] ?? '';
        if (!preg_match(Gateway::ORDER, $id)) {
            return 'fail';
        }
        try {
            $order = Order::with('pay')->where('trade_no', $id)->first();
            if (!$order || $order->pay?->handle !== 'Stapleport') {
                return 'fail';
            }
            if ($order->status === 1) {
                $callback = $this->orders->callbackInitialize($order->pay, $data, PayProfile::config($order->pay));
                return $callback['trade_no'] === $id ? $callback['success'] : 'fail';
            }
            return $this->orders->callback($id, $data);
        } catch (\Throwable) {
            return 'fail';
        }
    }
}
