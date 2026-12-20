<?php
declare(strict_types=1);

namespace App\Controller\Admin;


use App\Controller\Base\View\Manage;
use App\Interceptor\ManageSession;
use App\Model\UserRecharge;
use Kernel\Annotation\Interceptor;
use Kernel\Exception\ViewException;

#[Interceptor(ManageSession::class)]
class User extends Manage
{
    /**
     * @throws ViewException
     */
    public function index(): string
    {

        //五个会员统计扫的是同一张表，一条查询取齐；COUNT(business_level) 只数非 NULL，与 whereNotNull 同口径
        $users = \App\Model\User::query()->toBase()->selectRaw(
            "COUNT(*) AS user_count, COUNT(`business_level`) AS business_count, SUM(`balance`) AS balance, SUM(`coin`) AS coin, SUM(`total_coin`) AS total_coin"
        )->first();
        $recharge = UserRecharge::query()->where("status", 1)->sum("amount");

        return $this->render("会员管理", "User/User.html", [
            "userCount" => number_format((int)$users->user_count),
            "businessCount" => number_format((int)$users->business_count),
            "balance" => \App\Util\Currency::symbol() . number_format((float)$users->balance, 2),
            "recharge" => number_format((float)$recharge, 2),
            "coin" => \App\Util\Currency::symbol() . number_format((float)$users->coin, 2),
            "totalCoin" => number_format((float)$users->total_coin, 2)
        ]);
    }


    /**
     * @throws ViewException
     */
    public function group(): string
    {
        return $this->render("会员等级", "User/Group.html");
    }

    /**
     * @throws ViewException
     */
    public function businessLevel(): string
    {
        return $this->render("商户等级", "User/BusinessLevel.html", [
            "feeVisible" => \App\Model\Config::cached('business_fee_hidden') !== '1',
        ]);
    }

    /**
     * @throws ViewException
     */
    public function bill(): string
    {
        return $this->render("账单管理", "User/Bill.html");
    }
}