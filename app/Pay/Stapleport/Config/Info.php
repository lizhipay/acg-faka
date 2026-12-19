<?php
declare(strict_types=1);

use App\Consts\Pay;

return [
    'name' => 'Stapleport Collect',
    'version' => '0.1.0',
    'author' => 'Stapleport',
    'website' => 'https://collect.stapleport.com/',
    'description' => '商品订单，需自托管 Collect EPay。测试链不发货。',
    'options' => ['usdt' => 'USDT · BSC', 'usdsp' => 'USDSP · 测试链，不发货'],
    'callback' => [
        Pay::IS_SIGN => true,
        Pay::IS_STATUS => true,
        Pay::FIELD_STATUS_KEY => 'trade_status',
        Pay::FIELD_STATUS_VALUE => 'TRADE_SUCCESS',
        Pay::FIELD_ORDER_KEY => 'out_trade_no',
        Pay::FIELD_AMOUNT_KEY => 'cny',
        Pay::FIELD_RESPONSE => 'success'
    ]
];
