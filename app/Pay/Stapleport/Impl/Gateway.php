<?php
declare(strict_types=1);

namespace App\Pay\Stapleport\Impl;

use GuzzleHttp\Client;
use UnexpectedValueException;

final class Gateway
{
    public const PATH = '/user/api/stapleport/notify';
    public const BACK = '/user/api/stapleport/back';
    public const ORDER = '/^[1-9][0-9]{17}$/D';
    private const ORIGIN = '#^https://(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$#D';
    private const TOKEN = '0x55d398326f99059ff775485246999027b3197955';

    private string $origin;
    private string $shop;
    private string $pid;
    private string $key;
    private string $type;

    public function __construct()
    {
        $this->origin = (string)getenv('EPAY_ORIGIN');
        $this->pid = (string)getenv('EPAY_PID');
        $this->key = (string)getenv('EPAY_KEY');
        $notify = (string)getenv('EPAY_NOTIFY_URL');
        $this->shop = substr($notify, 0, -strlen(self::PATH));
        $this->type = match (getenv('EPAY_NETWORK')) {
            'bsc' => 'usdt',
            'sp-testnet' => 'usdsp',
            default => throw new UnexpectedValueException()
        };
        if (!preg_match(self::ORIGIN, $this->origin) || !preg_match(self::ORIGIN, $this->shop)
            || $this->origin === $this->shop || $notify !== $this->shop . self::PATH
            || !preg_match('/^[1-9][0-9]{0,11}$/D', $this->pid) || !preg_match('/^[!-~]{32,128}$/D', $this->key)) {
            throw new UnexpectedValueException();
        }
    }

    public static function cny(float $amount): string
    {
        $value = number_format($amount, 2, '.', '');
        if ($amount <= 0 || $amount >= 1e12 || (float)$value !== $amount) {
            throw new UnexpectedValueException();
        }
        return $value;
    }

    public static function quote(string $cny, string $rate): string
    {
        if (!preg_match('/^(0|[1-9]\d{0,7})(\.\d{1,6})?$/D', $rate) || bccomp($rate, '0', 6) <= 0) {
            throw new UnexpectedValueException();
        }
        $money = bcdiv($cny, $rate, 2);
        if (bccomp(bcmul($money, $rate, 8), $cny, 8) < 0) {
            $money = bcadd($money, '0.01', 2);
        }
        if (bccomp($money, '1000000000000', 2) >= 0) {
            throw new UnexpectedValueException();
        }
        return $money;
    }

    private function sign(array $fields): string
    {
        unset($fields['sign'], $fields['sign_type']);
        ksort($fields, SORT_STRING);
        $parts = [];
        foreach ($fields as $name => $value) {
            if (!is_string($value) || $value === '' || preg_match('/[&\x00-\x1f\x7f]/', $value)) {
                throw new UnexpectedValueException();
            }
            $parts[] = $name . '=' . $value;
        }
        return md5(implode('&', $parts) . $this->key);
    }

    private function post(string $path, array $fields): array
    {
        $fields['sign'] = $this->sign($fields);
        $fields['sign_type'] = 'MD5';
        $response = (new Client())->request('POST', $this->origin . $path, [
            'form_params' => $fields, 'allow_redirects' => false, 'verify' => true,
            'connect_timeout' => 3, 'timeout' => $path === '/api.php' ? 5 : 20
        ]);
        if ($response->getStatusCode() !== 200) {
            throw new UnexpectedValueException();
        }
        $result = json_decode((string)$response->getBody(), true, 8, JSON_THROW_ON_ERROR);
        if (($result['code'] ?? null) !== 1) {
            throw new UnexpectedValueException();
        }
        return $result;
    }

    private function terms(string $order, string $cny, string $rate): array
    {
        return [
            'pid' => $this->pid, 'type' => $this->type, 'out_trade_no' => $order,
            'name' => 'ACG order', 'money' => self::quote($cny, $rate), 'param' => $cny . ':' . $rate
        ];
    }

    public function create(Pay $pay): array
    {
        if ($pay->code !== $this->type || !preg_match(self::ORDER, $pay->tradeNo)
            || $pay->callbackUrl !== $this->shop . '/user/api/order/callback.' . $pay->tradeNo
            || !filter_var($pay->clientIp, FILTER_VALIDATE_IP)) {
            throw new UnexpectedValueException();
        }
        $cny = self::cny($pay->amount);
        $rate = (string)($pay->config['cny_rate'] ?? '');
        $terms = $this->terms($pay->tradeNo, $cny, $rate);
        $result = $this->post('/mapi.php', $terms + [
            'notify_url' => $this->shop . self::PATH, 'return_url' => $this->shop . self::BACK,
            'clientip' => $pay->clientIp
        ]);
        if (!preg_match('/^[a-f0-9]{32}$/D', $result['trade_no'] ?? '')
            || !preg_match('#^' . preg_quote($this->origin, '#') . '/pay/[a-f0-9]{32}$#D', $result['payurl'] ?? '')) {
            throw new UnexpectedValueException();
        }
        return [$result['payurl'], [
            'terms' => $terms, 'rate' => $rate, 'origin' => $this->origin, 'trade_no' => $result['trade_no']
        ]];
    }

    public function confirmed(array $data, array $saved, string $cny): bool
    {
        if ($this->type !== 'usdt' || ($saved['origin'] ?? '') !== $this->origin
            || !preg_match('/^[a-f0-9]{32}$/D', $saved['trade_no'] ?? '')) {
            return false;
        }
        $terms = $this->terms($data['out_trade_no'], $cny, $saved['rate']);
        if ($terms !== $saved['terms']) {
            return false;
        }
        $expected = $terms + ['trade_no' => $saved['trade_no'], 'trade_status' => 'TRADE_SUCCESS', 'sign_type' => 'MD5'];
        if (count($data) !== count($expected) + 1) {
            return false;
        }
        foreach ($expected as $key => $value) {
            if (($data[$key] ?? null) !== $value) {
                return false;
            }
        }
        if (!is_string($data['sign'] ?? null) || !hash_equals($this->sign($expected), $data['sign'])) {
            return false;
        }
        $result = $this->post('/api.php', [
            'act' => 'order', 'pid' => $this->pid, 'trade_no' => $saved['trade_no'],
            'out_trade_no' => $terms['out_trade_no']
        ]);
        $terms['pid'] = (int)$this->pid;
        foreach ($terms + ['trade_no' => $saved['trade_no'], 'status' => 1, 'collect_status' => 'paid',
            'network' => 'bsc', 'currency' => 'USDT'] as $key => $value) {
            if (($result[$key] ?? null) !== $value) {
                return false;
            }
        }
        if (array_key_exists('chain_id', $result) || array_key_exists('token', $result)) {
            return ($result['chain_id'] ?? null) === 56 && strtolower($result['token'] ?? '') === self::TOKEN;
        }
        return true;
    }
}
