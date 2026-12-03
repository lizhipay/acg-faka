<?php
declare(strict_types=1);

namespace App\Controller\User;

use App\Controller\Base\View\User;
use App\Interceptor\UserSession;
use App\Interceptor\Waf;
use App\Model\UserGroup;
use App\Util\Client;
use Kernel\Annotation\Interceptor;

#[Interceptor([Waf::class, UserSession::class])]
class Agent extends User
{
    /**
     * @throws \ReflectionException
     * @throws \Kernel\Exception\ViewException
     */
    public function member(): string
    {
        if (!\App\Util\Merchant::memberVisible($this->getUser())) {
            Client::redirect("/user/dashboard/index", lang("推广功能已关闭"));
        }
        return $this->theme("我的下级", "AGENT_MEMBER", "Agent/Member.html");
    }

    /**
     * 推广中心:推广链接/人数 + 分成收益统计 + 商品预计收益表(表格走 /user/api/promote/data)
     * 收益口径与下单结算一致:成交价 - 按我的会员等级计算的拿货价 = 我的分成(硬币入账);按比例分成时见 App\Util\Promotion
     * @throws \ReflectionException
     * @throws \Kernel\Exception\ViewException
     */
    public function promote(): string
    {
        if (!\App\Util\Promotion::enabled()) {
            Client::redirect("/user/dashboard/index", lang("推广功能已关闭"));
        }

        $user = $this->getUser();
        $monthStart = date("Y-m-01 00:00:00");
        $data = [];

        $data['share_url'] = Client::getUrl() . "?from=" . $user->id;
        $data['children'] = \App\Model\User::query()->where("pid", $user->id)->count();

        //已退款订单(#1145)不再计入推广订单与分成
        $orders = \App\Model\Order::query()->where("from", $user->id)->where("status", 1)->unrefunded();
        $data['promote_orders'] = (clone $orders)->count();
        $data['promote_total'] = sprintf("%.2f", (float)(clone $orders)->sum("divide_amount"));
        $data['promote_month'] = sprintf("%.2f", (float)(clone $orders)->where("create_time", ">=", $monthStart)->sum("divide_amount"));
        $data['recent'] = (clone $orders)->with(['commodity'])->orderBy("id", "desc")->limit(8)->get();

        $data['group'] = UserGroup::get((float)$user->recharge);

        //分成算法（#1207）：主题按它切换规则说明；老主题不认这几个变量，照旧显示差价说明
        $data['promote_mode'] = \App\Util\Promotion::mode();
        $data['promote_trigger'] = \App\Util\Promotion::trigger();
        $data['promote_ratio'] = \App\Util\Promotion::display(\App\Util\Promotion::defaultRatio());

        return $this->theme("推广中心", "AGENT_PROMOTE", "Agent/Promote.html", $data);
    }
}
