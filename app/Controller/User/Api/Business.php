<?php
declare(strict_types=1);

namespace App\Controller\User\Api;


use App\Controller\Base\API\User;
use App\Interceptor\StoreState;
use App\Interceptor\UserSession;
use App\Interceptor\Waf;
use App\Model\Bill;
use App\Model\BusinessLevel;
use App\Model\Config;
use App\Util\Date;
use App\Util\ServiceLink;
use App\Util\Validation;
use Illuminate\Database\Capsule\Manager as DB;
use Kernel\Annotation\Interceptor;
use Kernel\Context\Interface\Request;
use Kernel\Exception\JSONException;
use Kernel\Exception\RuntimeException;
use Kernel\Waf\Filter;

#[Interceptor([Waf::class, UserSession::class, StoreState::class], Interceptor::TYPE_API)]
class Business extends User
{

    /**
     * @return array
     * @throws JSONException
     */
    public function purchase(): array
    {
        $levelId = (int)$_POST['levelId'];
        if ($levelId <= 0) {
            throw new JSONException("请选择要购买的等级");
        }

        // 用余额开通商户等级同属资金操作：开启了资金二次验证的会员需先过 TOTP（窗口内免重复）。
        \App\Util\FundGuard::assert($this->getUser());

        $userId = (int)$this->getUser()->id;
        DB::transaction(function () use ($levelId, $userId) {
            $observedUser = \App\Model\User::query()
                ->select(['id', 'business_level'])
                ->find($userId);
            if (!$observedUser) {
                throw new JSONException("用户不存在");
            }
            $currentLevelId = (int)$observedUser->business_level;

            // Updating business_level touches both its old and new secondary
            // index entries. Lock both level rows in ascending order before
            // the user, matching BusinessLevel::del() on either side.
            $levelIds = array_values(array_unique(array_filter(
                [$currentLevelId, $levelId],
                static fn(int $id): bool => $id > 0
            )));
            sort($levelIds, SORT_NUMERIC);
            $lockedLevels = BusinessLevel::query()
                ->whereIn('id', $levelIds)
                ->orderBy('id')
                ->lockForUpdate()
                ->get()
                ->keyBy('id');
            $level = $lockedLevels->get($levelId);
            if (!$level) {
                throw new JSONException("该等级不存在");
            }

            $user = \App\Model\User::query()->lockForUpdate()->find($userId);
            if (!$user) {
                throw new JSONException("用户不存在");
            }
            if ((int)$user->business_level !== $currentLevelId) {
                throw new JSONException("您的商户等级已发生变化，请刷新后重试");
            }
            if ($currentLevelId === (int)$level->id) {
                throw new JSONException("不能购买已有等级或比自己更低的等级");
            }

            $businessLevel = $currentLevelId > 0
                ? $lockedLevels->get($currentLevelId)
                : null;
            if ($businessLevel && $businessLevel->price >= $level->price) {
                throw new JSONException("不能购买已有等级或比自己更低的等级");
            }

            //扣费
            Bill::create($user, $level->price, Bill::TYPE_SUB, "购买商户等级", 0);
            $user->business_level = $level->id;
            $user->save();
            //新建店铺
            if (!\App\Model\Business::query()->where("user_id", $user->id)->first()) {
                $business = new \App\Model\Business();
                $business->user_id = $user->id;
                $business->create_time = Date::current();
                $business->master_display = 1;
                $business->save();
            }
        });

        return $this->json(200, "开通成功");
    }

    /**
     * @param Request $request
     * @return array
     * @throws JSONException
     * @throws RuntimeException
     */
    public function saveConfig(Request $request): array
    {
        $post = $request->post(flags: Filter::NORMAL);
        $level = $this->businessValidation();

        if (empty($_POST['shop_name'])) {
            throw new JSONException("店铺名称不能为空");
        }

        if (empty($_POST['title'])) {
            throw new JSONException("网站标题不能为空");
        }

        $business = \App\Model\Business::query()->where("user_id", $this->getUser()->id)->first();

        if (!$business) {
            throw new JSONException("无权限");
        }

        $cname = Config::get("cname");
        $configDomain = (array)explode(",", Config::get("domain"));

        if (!$business->subdomain && $_POST['subdomain']) {
            if (!in_array($_POST['suffix'], $configDomain)) {
                throw new JSONException("不支持该域名后缀");
            }
            $business->subdomain = trim(trim((string)$_POST['subdomain']), ".") . "." . $_POST['suffix'];

            if ($business->subdomain == $cname) {
                throw new JSONException("禁止使用CNAME域名");
            }
        }

        if (!$business->topdomain && $_POST['topdomain']) {
            $_POST['topdomain'] = trim($_POST['topdomain']);

            if ($level->top_domain != 1) {
                throw new JSONException("您当前不支持绑定顶级域名");
            }

            if (!Validation::domain($_POST['topdomain'])) {
                throw new JSONException("您绑定的域名格式不正确");
            }

            if (\App\Model\Business::query()->where("topdomain", $_POST['topdomain'])->first()) {
                throw new JSONException($_POST['topdomain'] . " 已被别人绑定过啦");
            }

            if ($_POST['topdomain'] == $cname) {
                throw new JSONException("禁止使用CNAME域名");
            }

            if (in_array($_POST['topdomain'], $configDomain)) {
                throw new JSONException("禁止使用主站域名");
            }

            $business->topdomain = $_POST['topdomain'];
        }

        //这些栏位只收文字
        foreach (['shop_name', 'title', 'notice'] as $scalarField) {
            if (array_key_exists($scalarField, $_POST) && !is_scalar($_POST[$scalarField])) {
                throw new JSONException("提交内容格式不正确");
            }
        }
        $business->shop_name = $_POST['shop_name'];
        $business->title = $_POST['title'];
        $business->notice = $post['notice'];
        //没这两栏的模板不会提交它们，缺键时保持原值，别把别的模板里填好的客服清空
        if (array_key_exists('service_qq', $_POST)) {
            $business->service_qq = ServiceLink::qq((string)$request->unsafePost('service_qq'));
        }
        if (array_key_exists('service_url', $_POST)) {
            $business->service_url = ServiceLink::normalize((string)$request->unsafePost('service_url'));
        }
        $business->master_display = (int)$_POST['master_display'];

        $business->save();

        return $this->json(200, "保存成功");
    }


    /**
     * @return array
     * @throws JSONException
     */
    public function unbind(): array
    {
        $this->businessValidation();
        $type = (int)$_POST['type'];
        $business = \App\Model\Business::query()->where("user_id", $this->getUser()->id)->first(); //店铺信息
        if ($type == 0) {
            $business->subdomain = null;
        } else {
            $business->topdomain = null;
        }
        $business->save();
        return $this->json(200, "解绑成功");
    }
}
