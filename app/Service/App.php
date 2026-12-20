<?php
declare(strict_types=1);

namespace App\Service;

use Kernel\Annotation\Bind;

/**
 * Interface App
 * @package App\Service
 */
#[Bind(class: \App\Service\Bind\App::class)]
interface App
{
    /**
     * 应用商店地址
     */
    const APP_URL = BASE_APP_SERVER;
    const MAIN_SERVER = "https://tencent.3rd.mcycdn.com";
    const STANDBY_SERVER1 = "https://byte.3rd.mcycdn.com";
    const STANDBY_SERVER2 = "https://standby.acgshe.com";
    const GENERAL_SERVER = "https://aliyun.3rd.mcycdn.com";

    /**
     * @return array
     */
    public function getVersions(): array;

    /**
     * 升级
     */
    public function update(): void;

    /**
     *
     */
    public function upload(array $data): array;


    /**
     * @return array
     */
    public function ad(): array;

    /**
     *
     */
    public function install(): void;


    /**
     * @param string $type
     * @return array
     */
    public function captcha(string $type): array;

    /**
     * @param string $username
     * @param string $password
     * @param string $captcha
     * @param array $cookie
     * @return array
     */
    public function register(string $username, string $password, string $captcha, array $cookie): array;

    /**
     * @param string $username
     * @param string $password
     * @return array
     */
    public function login(string $username, string $password): array;

    public function githubTicket(string $originHost): array;

    public function githubPoll(string $publicId, string $secret): array;

    /**
     * @param array $data
     * @param array $options 额外的请求选项（如更短的超时）
     * @return array
     */
    public function plugins(array $data, array $options = []): array;

    /**
     * 应用商店里有已上架插件的作者名单，用于「按作者筛选」
     * @return array
     */
    public function authors(): array;

    /**
     * 控制台「每日推荐」：没登录商店也能调，登录了会去掉已购买的
     * @param int $limit 要几个（商店最多给 8 个）
     * @return array {login, level, date, enterprise, rows}
     */
    public function recommend(int $limit): array;

    /**
     * 插件互动（点赞、评分、评论、通知）在商店不可用时的错误码：旧版商店没有这组接口、连不上、回的不是 JSON
     */
    const SOCIAL_UNAVAILABLE = 503;

    /**
     * 插件互动，对应商店 /store/social/{action}
     * 商店不可用时抛 code=SOCIAL_UNAVAILABLE（前端据此安静降级）；商店明确拒绝时原样抛商店的提示（code 0）
     * @param string $action stats|detail|comments|replies|comment|delete|like|rate|pin|resolve|notices|noticeRead|authorSummary|storefront
     * @param array $data 已校验的表单参数，数组参数先转成逗号分隔的字符串（签名只认表单参数）
     * @param bool $quick 列表统计这类附加信息：商店慢时尽快放弃，不拖住页面
     * @return array
     */
    public function social(string $action, array $data = [], bool $quick = false): array;

    /**
     * @param string $action info|nickname|avatar|avatarRemove|githubTicket|github|githubUnbind|setPassword
     */
    public function profile(string $action, array $data = []): array;

    /**
     * @param int $type
     * @param int $pluginId
     * @param int $payType
     * @return array
     */
    public function purchase(int $type, int $pluginId, int $payType): array;

    /**
     * @return array
     */
    public function levels(): array;

    /**
     * @param int $authId
     * @return array
     */
    public function bindLevel(int $authId): array;

    /**
     * @param string $key
     * @param int $type
     * @param int $pluginId
     * @return void
     */
    public function installPlugin(string $key, int $type, int $pluginId): void;

    /**
     * @param string $key
     * @param int $type
     * @param int $pluginId
     */
    public function updatePlugin(string $key, int $type, int $pluginId): void;

    /**
     * @param string $key
     * @param int $type
     */
    public function uninstallPlugin(string $key, int $type): void;

    /**
     * @param int $pluginId
     * @return array
     */
    public function purchaseRecords(int $pluginId): array;

    /**
     * @param int $authId
     * @return array
     */
    public function unbind(int $authId): array;

    /**
     * 一键授权至本机的计划：哪些授权能直接转到本机、哪些要手动选（#1144）
     * @return array
     */
    public function rebindPlan(): array;

    /**
     * @param array $data
     * @return array
     */
    public function developerPlugins(array $data): array;

    /**
     * 开发者中心各状态的插件数（每种筛选只向商店要总数）
     * @param array $filters 名称 => 筛选条件，如 ["live" => ["status" => 1]]
     * @return array 名称 => 数量
     */
    public function developerCounts(array $filters): array;

    /**
     * @param array $data
     * @return array
     */
    public function developerCreatePlugin(array $data): array;

    /**
     * @param array $data
     * @return array
     */
    public function developerCreateKit(array $data): array;

    /**
     * 删除自己的插件
     * @param array $data
     * @return array
     */
    public function developerDeletePlugin(array $data): array;

    /**
     * @param array $data
     * @return array
     */
    public function developerUpdatePlugin(array $data): array;

    /**
     * @param array $data
     * @return array
     */
    public function developerPluginPriceSet(array $data): array;

    /**
     * 修改自己插件的简介，对应商店 /developer/descriptionSet
     * @param array $data {id, description}
     * @return array {description}
     */
    public function developerDescriptionSet(array $data): array;

    /**
     * 把自己的插件手动授权给某个用户，对应商店 /developer/grant。
     * 对方已有授权、需要确认时抛 code 409 的 JSONException（消息是商店的原话）
     * @param array $data {plugin_id, username, expire_date, note, confirm}
     * @return array
     */
    public function developerGrant(array $data): array;

    /**
     * 某个插件的手动授权记录，对应商店 /developer/grants
     * @param array $data {plugin_id, page, limit}
     * @return array {list, total, has_more?}
     */
    public function developerGrants(array $data): array;

    /**
     * 撤销一条手动授权，对应商店 /developer/grantRevoke
     * @param array $data {grant_id}
     * @return array
     */
    public function developerGrantRevoke(array $data): array;

    /**
     * 私有模式开关，对应商店 /developer/privateSet
     * @param array $data {plugin_id, value}
     * @return array {private?}
     */
    public function developerPrivateSet(array $data): array;

    /**
     * 开发者提现：商店没有这组接口（旧版商店）时的错误码
     */
    const WITHDRAW_UNSUPPORTED = 404;

    /**
     * 开发者提现：连不上商店、回的不是 JSON 时的错误码
     */
    const WITHDRAW_UNAVAILABLE = 503;

    /**
     * 开发者提现（USDT-TRC20），对应商店 /developer/{action}。金额全由商店计算，这里只转发
     * 商店拒绝时原样抛商店的提示与错误码（见商店 App\Service\Withdraw\Code）
     * @param string $action withdrawInfo|withdrawBind|withdrawQuote|withdrawApply|withdrawList
     * @param array $data 已校验的表单参数
     * @return array
     */
    public function withdraw(string $action, array $data = []): array;


    /**
     * @return array
     */
    public function service(): array;


    /**
     * @param array $data
     * @return array
     */
    public function editPassword(array $data): array;
}