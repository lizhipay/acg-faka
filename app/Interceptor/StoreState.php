<?php
declare(strict_types=1);

namespace App\Interceptor;


use App\Util\Client;
use App\Util\Merchant;
use Kernel\Annotation\Interceptor;
use Kernel\Annotation\InterceptorInterface;

/**
 * 店铺功能总开关（后台 其他设置 → 店铺与分站）：关闭后会员侧所有店铺页面与接口一律不可用。
 * 不看商户等级，只看开关；{@see Business}、{@see Store} 先过这一道再查等级。
 */
class StoreState implements InterceptorInterface
{
    public function handle(int $type): void
    {
        if (Merchant::enabled()) {
            return;
        }
        if ($type == Interceptor::TYPE_VIEW) {
            Client::redirect("/user/dashboard/index", lang(Merchant::CLOSED_MESSAGE));
        }
        header('content-type:application/json;charset=utf-8');
        exit(json_encode(["code" => 0, "msg" => lang(Merchant::CLOSED_MESSAGE)], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    }
}
