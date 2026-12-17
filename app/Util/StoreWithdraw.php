<?php
declare(strict_types=1);

namespace App\Util;

/**
 * 开发者中心「收益与提现」：核心这边只做转发前的格式检查与回应整理，金额一律由商店计算
 *
 * 商店回来的每个栏位都按白名单、按类型重新整理：金额只收十进位字符串（原样保留，不经过浮点），
 * 链接只收 TRONSCAN 的地址与交易页，其余文字截断长度。前端一律当纯文字显示。
 */
final class StoreWithdraw
{
    private const STATUSES = ['pending', 'processing', 'paid', 'rejected'];
    private const REASONS = ['not_developer', 'paused', 'active', 'rate_unavailable', 'below_min'];

    /**
     * 金额输入：最多两位小数的正数（商店会再检查一次）
     */
    public static function amount(mixed $raw): ?string
    {
        if (!is_scalar($raw)) {
            return null;
        }
        $value = trim((string)$raw);
        return preg_match('/^\d{1,9}(\.\d{1,2})?$/D', $value) && (float)$value > 0 ? $value : null;
    }

    public static function quoteId(mixed $raw): ?string
    {
        $value = is_scalar($raw) ? trim((string)$raw) : '';
        return preg_match('/^[a-f0-9]{32}$/D', $value) ? $value : null;
    }

    /**
     * 收款地址只做最基本的清理（去空白、限长、只留 Base58 字元），真正的校验在商店
     */
    public static function address(mixed $raw): string
    {
        $value = is_scalar($raw) ? trim((string)$raw) : '';
        return strlen($value) <= 64 && preg_match('/^[1-9A-HJ-NP-Za-km-z]*$/D', $value) ? $value : '';
    }

    public static function info(array $data): array
    {
        $wallet = is_array($data['wallet'] ?? null) ? $data['wallet'] : null;
        $rate = is_array($data['rate'] ?? null) ? $data['rate'] : [];
        $reason = self::text($data['reason'] ?? '', 32);
        return [
            'eligible' => (bool)($data['eligible'] ?? false),
            'enabled' => (bool)($data['enabled'] ?? false),
            'can_withdraw' => (bool)($data['can_withdraw'] ?? false),
            'reason' => in_array($reason, self::REASONS, true) ? $reason : null,
            'chain' => self::text($data['chain'] ?? 'TRC20', 16) ?: 'TRC20',
            'balance' => self::decimal($data['balance'] ?? null, 2),
            'earnings_total' => self::decimal($data['earnings_total'] ?? null, 2),
            'withdrawn_total' => self::decimal($data['withdrawn_total'] ?? null, 2),
            'pending_total' => self::decimal($data['pending_total'] ?? null, 2),
            'withdrawable' => self::decimal($data['withdrawable'] ?? null, 2),
            'min_amount' => self::decimal($data['min_amount'] ?? null, 2),
            'fee_usdt' => self::decimal($data['fee_usdt'] ?? null, 2),
            'quote_ttl' => max(10, min(600, (int)($data['quote_ttl'] ?? 120))),
            'wallet' => $wallet === null ? null : self::wallet($wallet),
            'rate' => [
                'available' => (bool)($rate['available'] ?? false),
                'market' => self::decimal($rate['market'] ?? null, 6, true),
                'markup' => self::decimal($rate['markup'] ?? null, 2, true),
                'applied' => self::decimal($rate['applied'] ?? null, 4, true),
                'source' => self::text($rate['source'] ?? '', 32),
                'source_name' => self::text($rate['source_name'] ?? '', 64),
                'updated_at' => self::date($rate['updated_at'] ?? ''),
            ],
            'active' => is_array($data['active'] ?? null) ? self::withdrawal($data['active']) : null,
            'withdrawals' => self::rows($data['withdrawals'] ?? [], [self::class, 'withdrawal']),
        ];
    }

    public static function wallet(array $wallet): ?array
    {
        $address = self::address($wallet['address'] ?? '');
        if ($address === '') {
            return null;
        }
        return [
            'chain' => self::text($wallet['chain'] ?? 'TRC20', 16) ?: 'TRC20',
            'address' => $address,
            'masked' => strlen($address) > 14 ? substr($address, 0, 6) . '…' . substr($address, -6) : $address,
            'url' => self::tronscan('address', $address),
            'bound_at' => self::date($wallet['bound_at'] ?? ''),
        ];
    }

    public static function quote(array $data): array
    {
        $address = self::address($data['address'] ?? '');
        return [
            'quote_id' => self::quoteId($data['quote_id'] ?? '') ?? '',
            'expires_in' => max(1, min(600, (int)($data['expires_in'] ?? 120))),
            'chain' => self::text($data['chain'] ?? 'TRC20', 16) ?: 'TRC20',
            'address' => $address,
            'address_masked' => strlen($address) > 14 ? substr($address, 0, 6) . '…' . substr($address, -6) : $address,
            'amount' => self::decimal($data['amount'] ?? null, 2),
            'market_rate' => self::decimal($data['market_rate'] ?? null, 6),
            'markup' => self::decimal($data['markup'] ?? null, 2),
            'applied_rate' => self::decimal($data['applied_rate'] ?? null, 4),
            'usdt_gross' => self::decimal($data['usdt_gross'] ?? null, 2),
            'usdt_fee' => self::decimal($data['usdt_fee'] ?? null, 2),
            'usdt_net' => self::decimal($data['usdt_net'] ?? null, 2),
            'rate_source' => self::text($data['rate_source'] ?? '', 32),
            'rate_source_name' => self::text($data['rate_source_name'] ?? '', 64),
            'rate_updated_at' => self::date($data['rate_updated_at'] ?? ''),
            'withdrawable' => self::decimal($data['withdrawable'] ?? null, 2),
            'min_amount' => self::decimal($data['min_amount'] ?? null, 2),
        ];
    }

    public static function withdrawal(mixed $row): ?array
    {
        if (!is_array($row) || (int)($row['id'] ?? 0) <= 0) {
            return null;
        }
        $status = self::text($row['status'] ?? '', 16);
        $address = self::address($row['address'] ?? '');
        $proof = self::text($row['pay_proof'] ?? '', 128);
        $tx = self::txHash($proof);
        return [
            'id' => (int)$row['id'],
            'trade_no' => self::text($row['trade_no'] ?? '', 32),
            'status' => in_array($status, self::STATUSES, true) ? $status : 'pending',
            'amount' => self::decimal($row['amount'] ?? null, 2),
            'chain' => self::text($row['chain'] ?? '', 16),
            'address' => $address,
            'address_masked' => strlen($address) > 14 ? substr($address, 0, 6) . '…' . substr($address, -6) : $address,
            'rate_applied' => self::decimal($row['rate_applied'] ?? null, 4, true),
            'usdt_gross' => self::decimal($row['usdt_gross'] ?? null, 2, true),
            'usdt_fee' => self::decimal($row['usdt_fee'] ?? null, 2, true),
            'usdt_net' => self::decimal($row['usdt_net'] ?? null, 2, true),
            'reason' => self::text($row['reason'] ?? '', 255),
            'pay_proof' => $proof,
            'tx_url' => $tx !== '' ? self::tronscan('transaction', $tx) : '',
            'create_date' => self::date($row['create_date'] ?? ''),
            'handle_date' => self::date($row['handle_date'] ?? ''),
        ];
    }

    /**
     * 分页清单：{list, total, page, has_more}
     */
    public static function page(array $data, callable $row): array
    {
        $list = self::rows($data['list'] ?? [], $row);
        $total = max(0, (int)($data['total'] ?? count($list)));
        return ['list' => $list, 'total' => $total, 'page' => max(1, (int)($data['page'] ?? 1)), 'has_more' => (bool)($data['has_more'] ?? false)];
    }

    private static function rows(mixed $rows, callable $map): array
    {
        $out = [];
        foreach (is_array($rows) ? array_slice($rows, 0, 100) : [] as $row) {
            $item = $map($row);
            if ($item !== null) {
                $out[] = $item;
            }
        }
        return $out;
    }

    /**
     * 十进位字符串原样保留（只检查格式、补足小数位），格式不对给 0 或 null
     */
    private static function decimal(mixed $value, int $scale, bool $nullable = false): ?string
    {
        if (is_int($value)) {
            $value = (string)$value;
        }
        if (!is_string($value) || !preg_match('/^(-?)(\d{1,12})(?:\.(\d{1,8}))?$/D', trim($value), $m)) {
            return $nullable ? null : ($scale > 0 ? '0.' . str_repeat('0', $scale) : '0');
        }
        //商店给的位数就是这么多，补零或截掉多出来的位数（不四舍五入，也不经过浮点）
        $fraction = substr(str_pad($m[3] ?? '', $scale, '0'), 0, $scale);
        $out = (ltrim($m[2], '0') ?: '0') . ($scale > 0 ? '.' . $fraction : '');
        return $m[1] === '-' && trim($out, '0.') !== '' ? '-' . $out : $out;
    }

    private static function text(mixed $value, int $max): string
    {
        if (!is_scalar($value)) {
            return '';
        }
        $value = preg_replace('/[\x00-\x1F\x7F]/u', '', trim((string)$value)) ?? '';
        return mb_substr($value, 0, $max);
    }

    private static function date(mixed $value): string
    {
        $value = is_scalar($value) ? trim((string)$value) : '';
        return preg_match('/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/D', $value) ? $value : '';
    }

    private static function txHash(string $proof): string
    {
        $hash = str_starts_with(strtolower($proof), '0x') ? substr($proof, 2) : $proof;
        return preg_match('/^[0-9a-fA-F]{64}$/D', $hash) ? strtolower($hash) : '';
    }

    private static function tronscan(string $kind, string $value): string
    {
        return 'https://tronscan.org/#/' . $kind . '/' . rawurlencode($value);
    }
}
