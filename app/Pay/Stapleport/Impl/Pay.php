<?php
declare(strict_types=1);

namespace App\Pay\Stapleport\Impl;

use App\Entity\PayEntity;
use App\Pay\Base;
use Kernel\Exception\JSONException;

final class Pay extends Base implements \App\Pay\Pay
{
    public function trade(): PayEntity
    {
        try {
            [$url, $snapshot] = (new Gateway())->create($this);
        } catch (\Throwable) {
            throw new JSONException('Collect 无法创建商品支付单，请核对网关、通道和报价配置');
        }
        $entity = new PayEntity();
        $entity->setType(self::TYPE_REDIRECT);
        $entity->setUrl($url);
        $entity->setOption(['stapleport' => $snapshot]);
        return $entity;
    }
}
