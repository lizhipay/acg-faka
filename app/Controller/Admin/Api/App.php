<?php
declare(strict_types=1);

namespace App\Controller\Admin\Api;

use App\Interceptor\ManageSession;
use App\Interceptor\Owner;
use App\Interceptor\Waf;
use App\Model\ManageLog;
use App\Util\Client;
use App\Util\Opcache;
use App\Util\PluginPacker;
use App\Util\StoreCache;
use App\Util\StoreGithubTickets;
use App\Util\StoreMedia;
use App\Util\StoreProfile;
use App\Util\StoreWithdraw;
use App\Util\Str;
use App\Util\Throttle;
use Kernel\Annotation\Inject;
use Kernel\Annotation\Interceptor;
use Kernel\Exception\JSONException;

#[Interceptor([Waf::class, ManageSession::class, Owner::class], Interceptor::TYPE_API)]
class App extends Manage
{
    #[Inject]
    private \App\Service\App $app;

    /**
     * localPlugin() 的本次请求内缓存：类型:标识 => {install, version}
     * @var array
     */
    private array $localPlugins = [];

    /**
     * 跟着商店账户走的缓存：登录、改资料、购买、授权变动之后要作废
     */
    private const ACCOUNT_CACHES = ['service', 'recommend', 'storefront'];

    /**
     * 购买要等付完款才在商店生效，这段时间里账户相关的数据每次都去商店取（秒）
     */
    private const PURCHASE_HOLD = 900;

    /**
     * @return array
     */
    public function versions(): array
    {
        return $this->json(200, "ok", $this->versionList());
    }

    /**
     * 版本列表（全部版本与更新说明）。每次打开后台都会查一次：10 分钟内直接用本地这份，
     * 过期了先用旧的、回应送出后再去商店刷新；商店连不上时继续用上一份（最多 7 天）
     * @return array
     * @throws \Throwable
     */
    private function versionList(): array
    {
        return StoreCache::remember('versions', ["node" => \App\Service\App::APP_URL], 600, 86400, function (): array {
            $versions = $this->app->getVersions();
            if (!isset($versions[0]['version'])) {
                throw new JSONException("应用商店请求错误");
            }
            return $versions;
        }, 604800);
    }

    /**
     * @return array
     */
    public function latest(): array
    {
        $versions = $this->versionList();
        $latestVersion = $versions[0]['version'];
        $local = config("app")['version'];
        $latest = $latestVersion == $local;
        return $this->json(200, 'ok', ["local" => $local, "latest" => $latest, "version" => $latestVersion]);
    }

    /**
     * @return array
     */
    public function update(): array
    {
        $this->app->update();
        return $this->json(200, "升级完成");
    }

    /**
     * @return array
     */
    public function ad(): array
    {
        //控制台公告：所有站长看到的都一样，10 分钟内用本地这份，商店连不上时继续用上一份
        return $this->json(200, "ok", StoreCache::remember('ad', ["node" => \App\Service\App::APP_URL], 600, 86400, fn(): array => $this->app->ad(), 259200));
    }


    /**
     * @throws JSONException
     */
    public function init(): array
    {
        $config = (array)config("store");
        if (!$config['app_key'] || !$config["app_id"]) {
            throw new JSONException("未登录");
        }
        return $this->json(200, "ok");
    }

    /**
     * @return array
     */
    public function captcha(): array
    {
        $type = (string)$_GET['type'];
        $captcha = $this->app->captcha($type);
        return $this->json(200, "ok", $captcha);
    }

    /**
     * @throws JSONException
     */
    public function register(): array
    {
        if (!$_POST['username'] || !$_POST['password'] || !$_POST['captcha'] || !$_POST['cookie']) {
            throw new JSONException("所有选项都不能为空");
        }
        $register = $this->app->register((string)$_POST['username'], (string)$_POST['password'], (string)$_POST['captcha'], (array)$_POST['cookie']);
        $this->saveStoreLogin($register);
        return $this->json(200, "success");
    }

    /**
     * @throws JSONException
     */
    public function login(): array
    {
        if (!$_POST['username'] || !$_POST['password']) {
            throw new JSONException("所有选项都不能为空");
        }
        $login = $this->app->login($_POST['username'], $_POST['password']);
        $this->saveStoreLogin($login);
        return $this->json(200, "success");
    }

    private function saveStoreLogin(array $login): void
    {
        setConfig([
            "app_id" => $login["id"],
            "app_key" => $login["key"],
        ], BASE_PATH . "/config/store.php");
        Opcache::invalidate(BASE_PATH . "/config/store.php");
        StoreCache::forget(self::ACCOUNT_CACHES);
    }

    public function githubStart(): array
    {
        $this->requirePost();
        $purpose = $this->request->unsafePost('purpose');
        $host = Client::getHost();
        $ticket = match ($purpose) {
            'login' => $this->app->githubTicket($host),
            'bind' => $this->app->profile('githubTicket', ['purpose' => 'bind', 'origin_host' => $host]),
            default => throw new JSONException("参数错误")
        };
        return $this->json(200, "ok", StoreGithubTickets::remember($ticket, $purpose));
    }

    public function githubPoll(): array
    {
        $this->requirePost();
        $id = StoreProfile::githubPublicId($this->request->unsafePost('public_id'));
        if ($id === null) {
            throw new JSONException("参数错误");
        }
        $ticket = StoreGithubTickets::find($id);
        if (!$ticket) {
            return $this->json(200, "ok", ['status' => 'expired']);
        }
        $data = $this->app->githubPoll($id, $ticket['secret']);
        if (in_array($data['status'] ?? null, ['done', 'failed', 'expired'], true) && !StoreGithubTickets::consume($ticket)) {
            return $this->json(200, "ok", ['status' => 'expired']);
        }
        $result = StoreProfile::githubPoll($data, $ticket['purpose'], $ticket['secret']);
        if ($result['status'] === 'done' && $result['purpose'] === 'login') {
            $this->saveStoreLogin($data);
        } elseif ($result['status'] === 'done') {
            StoreCache::forget(['service']);
        }
        return $this->json(200, "ok", $result);
    }

    /**
     * @return array
     */
    public function plugins(): array
    {
        $owner = -1;
        if (isset($_POST['equal-owner'])) {
            $owner = (int)$_POST['equal-owner'];
        }
        $keywords = (string)$_POST['keywords'];

        $data = [
            "owner" => $owner,
            "page" => (int)$_POST['page'],
            "limit" => (int)$_POST['limit'],
            "group" => (int)$_POST['group']
        ];

        if ($keywords) {
            $data['keywords'] = urldecode($keywords);
        }

        //按作者筛选：0/空表示不限，别塞进去白白改了签名参数
        $authorId = (int)($_POST['author_id'] ?? 0);
        if ($authorId > 0) {
            $data['author_id'] = $authorId;
        }

        //排序：表格组件每次都会附一个空的 sort，默认排序同样不传，
        //保证没选排序时签给商店的参数跟以前一字不差（旧版商店也就看不到这个参数）
        $sort = is_string($_POST['sort'] ?? null) ? $_POST['sort'] : '';
        if ($sort !== 'default' && preg_match('/^[a-z_]{1,24}$/D', $sort)) {
            $data['sort'] = $sort;
        }

        $plugins = $this->app->plugins($data);

        //判断自己是否安装（商店橱窗 storefront() 用同一段）
        foreach ($plugins['rows'] as $index => $plugin) {
            $plugins['rows'][$index] = $this->localPlugin($plugin);
        }

        //应用商店条目来自官方远端：只翻展示用的名称与简介，plugin_key 不动。
        //记成 meta 而不是 dyn——它不是站长录入的内容，不该被「清理废弃词条」当成商品残留反复删掉再重翻
        $plugins['rows'] = \Kernel\Util\Lang::transList($plugins['rows'], ['plugin_name', 'description'], 'meta');

        $json = $this->json(data: [
            "list" => $plugins['rows'],
            "total" => $plugins['count']
        ]);

        $json['user'] = $plugins['user'];
        $json['purchase'] = $plugins['purchase'];

        //商店支持排序才会回传 sorts（可选排序）与 sort（实际生效的排序），旧版商店没有，
        //前端据此决定显不显示排序下拉框
        if (is_array($plugins['sorts'] ?? null)) {
            $json['sorts'] = array_values(array_filter($plugins['sorts'], static fn($key) => is_string($key) && preg_match('/^[a-z_]{1,24}$/D', $key)));
        }
        if (is_string($plugins['sort'] ?? null) && preg_match('/^[a-z_]{1,24}$/D', $plugins['sort'])) {
            $json['sort'] = $plugins['sort'];
        }
        return $this->pluginAvatars($json);
    }

    /**
     * 作者下拉框的数据源。商店那边只返回有已上架插件的作者（当前 11 个，不分页），
     * 这里转成前端字典要的 {id, name} 结构，顺带挡掉字段缺失的脏数据。
     * @return array
     */
    public function authors(): array
    {
        //这是个筛选框的数据源，不是主流程：商店没这个接口、或临时抽风时
        //只当"没有作者可筛"处理，前端据此不显示下拉框，绝不能把应用商店页面带崩
        try {
            //公开名单，各站一样：一小时内用本地这份
            $authors = StoreCache::remember('authors', ["node" => \App\Service\App::APP_URL], 3600, 86400, fn(): array => $this->app->authors(), 259200);
        } catch (\Throwable $e) {
            return $this->json(200, "ok", []);
        }

        $list = [];
        foreach ($authors as $author) {
            $id = (int)($author['id'] ?? 0);
            $username = trim((string)($author['username'] ?? ''));
            if ($id <= 0 || $username === '') {
                continue;
            }
            $list[] = ["id" => $id, "name" => $username, "avatar" => StoreProfile::avatar($author['avatar'] ?? null)];
        }
        return $this->json(200, "ok", $list);
    }

    /**
     * 控制台「每日推荐」：第一格企业版，后面最多 8 个官方付费插件/主题（首次上架 7 天内的置顶）；本机已是企业版时整块不显示。
     * 只排除买过的：本地已经装了的照样推荐（主人 12-16 定）。没登录商店也照样推荐，前端会提示登录后排除已购买的。
     * @return array
     * @throws JSONException
     */
    public function recommend(): array
    {
        try {
            //按账户、按天推荐：10 分钟内用本地这份；购买、换账户、授权变动时作废
            $data = StoreCache::remember('recommend', StoreCache::account() + ["date" => date('Y-m-d')], 600, 21600, fn(): array => $this->app->recommend(8), 21600);
        } catch (\Throwable) {
            throw new JSONException("应用商店暂时无法连接");
        }

        $enterprise = is_array($data['enterprise'] ?? null) ? $data['enterprise'] : null;
        if ((isset($data['level']) && (int)$data['level'] === 1) || !$enterprise) {
            return $this->json(200, "ok", ["hidden" => true]);
        }

        $list = [];
        foreach ((array)($data['rows'] ?? []) as $row) {
            if (!is_array($row)) {
                continue;
            }
            $id = (int)($row['id'] ?? 0);
            $type = (int)($row['type'] ?? -1);
            $key = (string)($row['plugin_key'] ?? '');
            //plugin_key 会带进商店页的购买窗口，只认合法的类名
            if ($id <= 0 || !in_array($type, [0, 2], true) || !preg_match('/^[A-Za-z_][A-Za-z0-9_]{0,63}$/D', $key)) {
                continue;
            }
            $icon = trim((string)($row['icon'] ?? ''));
            $list[] = [
                "id" => $id,
                "plugin_key" => $key,
                "plugin_name" => (string)($row['plugin_name'] ?? ''),
                "description" => (string)($row['description'] ?? ''),
                "icon" => $icon === '' ? '' : \App\Service\App::APP_URL . "/" . ltrim($icon, "/"),
                "price" => round(max(0, (float)($row['price'] ?? 0)), 2),
                "type" => $type,
                "group" => (int)($row['group'] ?? 0),
                "fresh" => (bool)($row['fresh'] ?? false)
            ] + $this->pluginAvatars($row, onlyAvatars: true);
            if (count($list) >= 8) {
                break;
            }
        }

        $date = (string)($data['date'] ?? '');
        return $this->json(200, "ok", [
            "hidden" => false,
            "login" => (bool)($data['login'] ?? false),
            "date" => preg_match('/^\d{4}-\d{2}-\d{2}$/D', $date) ? $date : '',
            "enterprise" => [
                //本机是专业版才说「升级」；其余（含账号在别的机器有授权）一律按「开通」，不显示「重新开通」
                "mode" => ($enterprise['mode'] ?? '') === "upgrade" ? "upgrade" : "new",
                "price" => round(max(0, (float)($enterprise['price'] ?? 0)), 2),
                "origin" => round(max(0, (float)($enterprise['origin'] ?? 0)), 2),
                "discount" => round(max(0, (float)($enterprise['discount'] ?? 0)), 2)
            ],
            "list" => \Kernel\Util\Lang::transList($list, ['plugin_name', 'description'], 'meta')
        ]);
    }

    /**
     * 插件市场的商店橱窗：企业版横幅数据，加上新上架、热销、最受好评三排（每排最多 8 个）。
     * 每个条目和 plugins() 一样补上本机安装状态、本机版本与完整图标地址，名称简介走同一套翻译；
     * 商店不可用时回 code 503，前端整块不显示
     * @return array
     * @throws JSONException
     */
    public function storefront(): array
    {
        //各排只放官方插件（主人 12-16 定）：多要一些再挑出官方的。
        //商店给的原始数据按账户缓存 3 分钟（点赞、评分、购买、换账户时作废），本机安装状态与翻译每次现算
        $data = StoreCache::remember('storefront', StoreCache::account(), 180, 3600, function (): array {
            $data = $this->app->social("storefront", ["limit" => 20], true);
            //新上架的官方插件不到 3 个时，改用「官方应用」按最新上架排序来补；补不上前端整排不显示
            if ($this->officialCount((array)($data['fresh'] ?? [])) < 3) {
                try {
                    $plugins = $this->app->plugins(["owner" => 1, "page" => 1, "limit" => 20, "group" => 0, "sort" => "newest"], [
                        \GuzzleHttp\RequestOptions::CONNECT_TIMEOUT => 3,
                        \GuzzleHttp\RequestOptions::TIMEOUT => 6
                    ]);
                    $data['fresh_fallback'] = (array)($plugins['rows'] ?? []);
                } catch (\Throwable) {
                    // 商店慢或旧版不支持排序时就不补
                }
            }
            return $data;
        }, 3600);
        $enterprise = is_array($data['enterprise'] ?? null) ? $data['enterprise'] : [];
        $level = $enterprise['level'] ?? null;
        $result = [
            "enterprise" => [
                //null＝本机没有授权；0＝专业版；1＝企业版
                "level" => is_numeric($level) ? min(1, max(0, (int)$level)) : null,
                "has_enterprise" => (bool)($enterprise['has_enterprise'] ?? false),
                "price" => round(max(0, (float)($enterprise['price'] ?? 0)), 2),
                "origin" => round(max(0, (float)($enterprise['origin'] ?? 0)), 2),
                "discount" => round(max(0, (float)($enterprise['discount'] ?? 0)), 2),
                "mode" => ($enterprise['mode'] ?? '') === "upgrade" ? "upgrade" : "new",
                "included_count" => max(0, (int)($enterprise['included_count'] ?? 0)),
                "included_value" => round(max(0, (float)($enterprise['included_value'] ?? 0)), 2)
            ] + $this->enterpriseCategory($enterprise)
        ];
        foreach (['fresh', 'hot', 'top_rated'] as $shelf) {
            $result[$shelf] = $this->storefrontRows((array)($data[$shelf] ?? []));
        }
        if (count($result['fresh']) < 3 && is_array($data['fresh_fallback'] ?? null)) {
            $fallback = $this->storefrontRows($data['fresh_fallback']);
            if (count($fallback) > count($result['fresh'])) {
                $result['fresh'] = $fallback;
            }
        }
        return $this->json(200, "ok", $result);
    }

    /**
     * 一排里有几个官方插件（与 storefrontRows() 的挑法相同，只数数）
     * @param array $rows
     * @return int
     */
    private function officialCount(array $rows): int
    {
        $count = 0;
        foreach ($rows as $row) {
            if (is_array($row) && (int)($row['id'] ?? 0) > 0 && (int)(is_array($row['user'] ?? null) ? ($row['user']['official'] ?? 0) : 0) === 1) {
                $count++;
            }
        }
        return $count;
    }

    /**
     * 企业版整类（所有作者、付费与免费），只有新版商店会给。
     * 字段齐全且前后一致才透传；否则什么都不加，页面照旧只显示官方插件的数字与原本的文案。
     * @param array $enterprise
     * @return array
     */
    private function enterpriseCategory(array $enterprise): array
    {
        $keys = ["category_count", "category_paid_count", "category_free_count", "category_official_paid_count", "category_third_party_paid_count", "category_paid_value"];
        foreach ($keys as $key) {
            if (!isset($enterprise[$key]) || !is_numeric($enterprise[$key])) {
                return [];
            }
        }
        $total = max(0, (int)$enterprise['category_count']);
        $paid = max(0, (int)$enterprise['category_paid_count']);
        $free = max(0, (int)$enterprise['category_free_count']);
        $official = max(0, (int)$enterprise['category_official_paid_count']);
        $thirdParty = max(0, (int)$enterprise['category_third_party_paid_count']);
        if ($total <= 0 || $paid + $free !== $total || $official + $thirdParty !== $paid) {
            return [];
        }
        return [
            "category_count" => $total,
            "category_paid_count" => $paid,
            "category_free_count" => $free,
            "category_official_paid_count" => $official,
            "category_third_party_paid_count" => $thirdParty,
            "category_paid_value" => round(max(0, (float)$enterprise['category_paid_value']), 2)
        ];
    }

    /**
     * 橱窗一排：只留官方插件，最多 8 个；补上本机状态、统计和翻译
     * @param array $rows
     * @return array
     */
    private function storefrontRows(array $rows): array
    {
        $list = [];
        foreach ($rows as $row) {
            if (!is_array($row) || (int)($row['id'] ?? 0) <= 0) {
                continue;
            }
            $user = is_array($row['user'] ?? null) ? $row['user'] : [];
            if ((int)($user['official'] ?? 0) !== 1) {
                continue;
            }
            $stats = is_array($row['stats'] ?? null) ? $row['stats'] : [];
            $row = $this->localPlugin($row);
            $row['stats'] = $this->socialCounters($stats) + ["liked" => (bool)($stats['liked'] ?? false)];
            $list[] = $row;
            if (count($list) >= 8) {
                break;
            }
        }
        return \Kernel\Util\Lang::transList($list, ['plugin_name', 'description'], 'meta');
    }

    /**
     * 插件互动：列表上每个插件的点赞、评分、评论数（一次最多 100 个），外加未读通知数。
     * 这是附加信息，商店慢时很快放弃；商店不可用时返回 code=503，前端整块不显示
     * @return array
     * @throws JSONException
     */
    public function socialStats(): array
    {
        $ids = $this->socialIds($_POST['ids'] ?? '', 100);
        if (!$ids) {
            return $this->json(200, "ok", ["stats" => new \stdClass(), "unread" => 0]);
        }
        $data = $this->app->social("stats", ["ids" => implode(",", $ids)], true);
        $stats = [];
        foreach ((array)($data['stats'] ?? []) as $id => $row) {
            $id = (int)$id;
            if (!is_array($row) || !in_array($id, $ids, true)) {
                continue;
            }
            //private：私有插件（只有授权或买过的人收得到），列表上标「私有」
            $stats[$id] = $this->socialCounters($row) + ["liked" => (bool)($row['liked'] ?? false), "private" => (bool)($row['private'] ?? false)];
        }
        return $this->json(200, "ok", [
            "stats" => $stats ?: new \stdClass(),
            "unread" => max(0, (int)($data['unread'] ?? 0))
        ]);
    }

    /**
     * 插件互动：抽屉顶部的插件信息、统计和自己的状态
     * @return array
     * @throws JSONException
     */
    public function socialDetail(): array
    {
        $data = $this->app->social("detail", ["plugin_id" => $this->socialId("plugin_id")]);
        $plugin = is_array($data['plugin'] ?? null) ? $data['plugin'] : [];
        $author = is_array($plugin['author'] ?? null) ? $plugin['author'] : [];
        $me = is_array($data['me'] ?? null) ? $data['me'] : [];
        $info = [
            "id" => (int)($plugin['id'] ?? 0),
            "plugin_key" => (string)($plugin['plugin_key'] ?? ''),
            "plugin_name" => (string)($plugin['plugin_name'] ?? ''),
            "icon" => $this->socialIcon($plugin['icon'] ?? ''),
            "description" => (string)($plugin['description'] ?? ''),
            "version" => (string)($plugin['version'] ?? ''),
            "type" => (int)($plugin['type'] ?? 0),
            "price" => round(max(0, (float)($plugin['price'] ?? 0)), 2),
            "group" => (int)($plugin['group'] ?? 0),
            "update_content" => (string)($plugin['update_content'] ?? ''),
            "update_date" => $this->socialDate($plugin['update_date'] ?? ''),
            "shelf_date" => $this->socialDate($plugin['shelf_date'] ?? ''),
            "web_site" => (string)($plugin['web_site'] ?? ''),
            "private" => (bool)($plugin['private'] ?? false),
            "author" => [
                "name" => mb_substr((string)($author['name'] ?? ''), 0, 64),
                "avatar" => StoreProfile::avatar($author['avatar'] ?? null),
                "official" => (bool)($author['official'] ?? false)
            ]
        ];
        return $this->json(200, "ok", [
            "plugin" => \Kernel\Util\Lang::transList([$info], ['plugin_name', 'description'], 'meta')[0],
            "stats" => $this->socialStatBlock(is_array($data['stats'] ?? null) ? $data['stats'] : []),
            "me" => [
                "liked" => (bool)($me['liked'] ?? false),
                "rating" => min(5, max(0, (int)($me['rating'] ?? 0))),
                "can_comment" => (bool)($me['can_comment'] ?? false),
                "can_rate" => (bool)($me['can_rate'] ?? false),
                "is_author" => (bool)($me['is_author'] ?? false),
                "is_official" => (bool)($me['is_official'] ?? false),
                //留言没过审核被暂停发言时到什么时候；这时不能评论，原因写在 reason 里
                "muted_until" => $this->socialDate($me['muted_until'] ?? '') ?: null,
                "reason" => mb_substr(trim((string)($me['reason'] ?? '')), 0, 200)
            ]
        ]);
    }

    /**
     * 插件互动：主评论列表（置顶的在第一页最前；focus 所在的整串排第一页最前）
     * @return array
     * @throws JSONException
     */
    public function socialComments(): array
    {
        [$page, $limit] = $this->socialPage(20, 50);
        $query = [
            "plugin_id" => $this->socialId("plugin_id"),
            "page" => $page,
            "limit" => $limit,
            "sort" => ($_POST['sort'] ?? '') === 'hot' ? 'hot' : 'new'
        ];
        $kind = $_POST['kind'] ?? '';
        if (is_scalar($kind) && in_array((string)$kind, ['0', '1', '2'], true)) {
            $query['kind'] = (int)$kind;
        }
        $focus = $this->socialId("focus", false);
        if ($focus > 0) {
            $query['focus'] = $focus;
        }
        $data = $this->app->social("comments", $query);
        $list = [];
        foreach ((array)($data['list'] ?? []) as $row) {
            if ($thread = $this->socialThread($row)) {
                $list[] = $thread;
            }
        }
        return $this->json(200, "ok", [
            "list" => $list,
            "total" => max(0, (int)($data['total'] ?? 0)),
            "page" => $page,
            "limit" => $limit,
            "has_more" => (bool)($data['has_more'] ?? false),
            "focus_thread" => max(0, (int)($data['focus_thread'] ?? 0))
        ]);
    }

    /**
     * 插件互动：展开某条主评论的回复（旧到新）
     * @return array
     * @throws JSONException
     */
    public function socialReplies(): array
    {
        [$page, $limit] = $this->socialPage(10, 50);
        $data = $this->app->social("replies", ["comment_id" => $this->socialId("comment_id"), "page" => $page, "limit" => $limit]);
        $list = [];
        foreach ((array)($data['list'] ?? []) as $row) {
            if ($reply = $this->socialReply($row)) {
                $list[] = $reply;
            }
        }
        return $this->json(200, "ok", [
            "list" => $list,
            "total" => max(0, (int)($data['total'] ?? 0)),
            "page" => $page,
            "limit" => $limit,
            "has_more" => (bool)($data['has_more'] ?? false)
        ]);
    }

    /**
     * 插件互动：发表评论或回复。正文走 base64（content_b64 + unsafePost）原样带到商店：
     * 不经过 $_POST 的全局清洗（会把 < 和引号转成实体），也不会被 WAF 规则把含 select、../ 的正文整条拦掉
     * @return array
     * @throws JSONException
     */
    public function socialComment(): array
    {
        $images = StoreMedia::ids($_POST['images'] ?? null);
        $data = ["plugin_id" => $this->socialId("plugin_id"), "content" => $this->socialContent($images !== [])];
        //没有附图时请求与旧版完全相同，旧商店照常接收
        if ($images) {
            $data['images'] = implode(',', $images);
        }
        $replyTo = $this->socialId("reply_to", false);
        if ($replyTo > 0) {
            $data['reply_to'] = $replyTo;
        } else {
            $kind = (int)($_POST['kind'] ?? 0);
            $data['kind'] = in_array($kind, [0, 1, 2], true) ? $kind : 0;
        }
        $result = $this->app->social("comment", $data);
        StoreCache::forget(['storefront']);
        $comment = $result['comment'] ?? null;
        //发表成功但商店回的结构不对时不报错，前端会重新拉列表
        return $this->json(200, "ok", ["comment" => $replyTo > 0 ? $this->socialReply($comment) : $this->socialThread($comment)]);
    }

    /**
     * 插件互动：上传评论截图（发言前先传，发言时带上 images）。图片走 unsafePost，不经过全局清洗
     * @return array
     * @throws JSONException
     */
    public function socialUpload(): array
    {
        if ($this->request->method() !== 'POST') {
            throw new JSONException("请求方式不正确");
        }
        $data = $this->app->social("upload", ["image" => StoreMedia::image($this->request->unsafePost('image'))]);
        return $this->json(200, "ok", StoreMedia::upload($data));
    }

    /**
     * 插件互动：移除截图（自己上传的，或自己插件下的）
     * @return array
     * @throws JSONException
     */
    public function socialImageRemove(): array
    {
        $this->app->social("imageRemove", ["id" => $this->socialId("id")]);
        return $this->json(200, "ok", ["ok" => true]);
    }

    /**
     * 插件互动：删除自己的评论或回复
     * @return array
     * @throws JSONException
     */
    public function socialDelete(): array
    {
        $this->app->social("delete", ["comment_id" => $this->socialId("comment_id")]);
        StoreCache::forget(['storefront']);
        return $this->json(200, "ok", ["ok" => true]);
    }

    /**
     * 插件互动：点赞／取消点赞
     * @return array
     * @throws JSONException
     */
    public function socialLike(): array
    {
        $data = $this->app->social("like", ["plugin_id" => $this->socialId("plugin_id")]);
        StoreCache::forget(['storefront']);
        return $this->json(200, "ok", [
            "liked" => (bool)($data['liked'] ?? false),
            "likes" => max(0, (int)($data['likes'] ?? 0))
        ]);
    }

    /**
     * 插件互动：评分 1-5，0 为撤回
     * @return array
     * @throws JSONException
     */
    public function socialRate(): array
    {
        $score = $_POST['score'] ?? '';
        if (!is_scalar($score) || !in_array((string)$score, ['0', '1', '2', '3', '4', '5'], true)) {
            throw new JSONException("参数错误");
        }
        $data = $this->app->social("rate", ["plugin_id" => $this->socialId("plugin_id"), "score" => (int)$score]);
        StoreCache::forget(['storefront']);
        //只转评分相关的三项：商店没给的不补 0，免得前端拿 0 盖掉点赞、评论数
        $stats = is_array($data['stats'] ?? null) ? $data['stats'] : null;
        return $this->json(200, "ok", [
            "rating" => min(5, max(0, (int)($data['rating'] ?? 0))),
            "stats" => $stats === null ? null : array_intersect_key($this->socialStatBlock($stats), ["rating" => 1, "rating_count" => 1, "dist" => 1])
        ]);
    }

    /**
     * 插件互动：置顶／取消置顶（作者或官方）
     * @return array
     * @throws JSONException
     */
    public function socialPin(): array
    {
        $this->app->social("pin", ["comment_id" => $this->socialId("comment_id"), "value" => $this->socialSwitch("value")]);
        return $this->json(200, "ok", ["ok" => true]);
    }

    /**
     * 插件互动：标记已处理／取消（作者或官方）
     * @return array
     * @throws JSONException
     */
    public function socialResolve(): array
    {
        $this->app->social("resolve", ["comment_id" => $this->socialId("comment_id"), "value" => $this->socialSwitch("value")]);
        return $this->json(200, "ok", ["ok" => true]);
    }

    /**
     * 插件互动：我的通知
     * @return array
     * @throws JSONException
     */
    public function socialNotices(): array
    {
        [$page, $limit] = $this->socialPage(20, 50);
        $query = ["page" => $page, "limit" => $limit];
        if (($_POST['unread'] ?? '') === '1') {
            $query['unread'] = 1;
        }
        $data = $this->app->social("notices", $query);
        $list = [];
        foreach ((array)($data['list'] ?? []) as $row) {
            if (!is_array($row) || (int)($row['id'] ?? 0) <= 0 || !in_array($type = (int)($row['type'] ?? 0), [1, 2, 3], true)) {
                continue;
            }
            $plugin = is_array($row['plugin'] ?? null) ? $row['plugin'] : [];
            $list[] = [
                "id" => (int)$row['id'],
                "type" => $type,
                "plugin" => [
                    "id" => (int)($plugin['id'] ?? 0),
                    "name" => (string)($plugin['name'] ?? ''),
                    "icon" => $this->socialIcon($plugin['icon'] ?? '')
                ],
                "comment_id" => max(0, (int)($row['comment_id'] ?? 0)),
                "thread_id" => max(0, (int)($row['thread_id'] ?? 0)),
                "actor" => array_intersect_key($this->socialUser($row['actor'] ?? null), ["name" => 1, "role" => 1, "hue" => 1, "avatar" => 1]),
                "summary" => mb_substr((string)($row['summary'] ?? ''), 0, 200),
                "is_read" => (bool)($row['is_read'] ?? false),
                "create_date" => $this->socialDate($row['create_date'] ?? '')
            ];
        }
        return $this->json(200, "ok", [
            "list" => \Kernel\Util\Lang::transList($list, ['plugin.name'], 'meta'),
            "total" => max(0, (int)($data['total'] ?? 0)),
            "unread" => max(0, (int)($data['unread'] ?? 0)),
            "page" => $page,
            "limit" => $limit,
            "has_more" => (bool)($data['has_more'] ?? false)
        ]);
    }

    /**
     * 插件互动：通知标为已读（指定的，或 all=1 全部）
     * @return array
     * @throws JSONException
     */
    public function socialNoticeRead(): array
    {
        if (($_POST['all'] ?? '') === '1') {
            $query = ["all" => 1];
        } else {
            $ids = $this->socialIds($_POST['ids'] ?? '', 100);
            if (!$ids) {
                throw new JSONException("参数错误");
            }
            $query = ["ids" => implode(",", $ids)];
        }
        $data = $this->app->social("noticeRead", $query);
        //账户信息里带着未读数
        StoreCache::forget(['service']);
        return $this->json(200, "ok", ["unread" => max(0, (int)($data['unread'] ?? 0))]);
    }

    /**
     * 插件互动：开发者中心用，自己所有插件的评论、待处理、评分与未读
     * @return array
     * @throws JSONException
     */
    public function socialAuthorSummary(): array
    {
        $data = $this->app->social("authorSummary", [], true);
        $list = [];
        foreach ((array)($data['list'] ?? []) as $row) {
            if (!is_array($row) || ($id = (int)($row['plugin_id'] ?? 0)) <= 0) {
                continue;
            }
            $list[] = ["plugin_id" => $id] + $this->socialCounters($row) + [
                "open" => max(0, (int)($row['open'] ?? 0)),
                "unread" => max(0, (int)($row['unread'] ?? 0)),
                //私有模式与有效的手动授权数（旧版商店没有这两项时按否、0）
                "private" => (bool)($row['private'] ?? false),
                "grants" => max(0, (int)($row['grants'] ?? 0))
            ] + $this->pluginAvatars($row, onlyAvatars: true);
        }
        return $this->json(200, "ok", ["list" => $list] + $this->pluginAvatars($data, onlyAvatars: true));
    }

    /**
     * 表单里的编号清单（"1,2,3" 或数组）→ 去重的正整数，最多 $max 个
     * @param mixed $raw
     * @param int $max
     * @return int[]
     */
    private function socialIds(mixed $raw, int $max): array
    {
        if (is_array($raw)) {
            $raw = implode(",", array_filter($raw, 'is_scalar'));
        }
        $ids = [];
        foreach (explode(",", is_scalar($raw) ? (string)$raw : '') as $part) {
            $part = trim($part);
            if ($part === '' || strlen($part) > 10 || !ctype_digit($part) || (int)$part <= 0) {
                continue;
            }
            $ids[(int)$part] = (int)$part;
            if (count($ids) >= $max) {
                break;
            }
        }
        return array_values($ids);
    }

    /**
     * @param string $key
     * @param bool $required 选填的没给或不合法时返回 0
     * @return int
     * @throws JSONException
     */
    private function socialId(string $key, bool $required = true): int
    {
        $value = $_POST[$key] ?? '';
        $value = is_scalar($value) ? trim((string)$value) : '';
        if ($value !== '' && strlen($value) <= 10 && ctype_digit($value) && (int)$value > 0) {
            return (int)$value;
        }
        if ($required) {
            throw new JSONException("参数错误");
        }
        return 0;
    }

    /**
     * @param string $key
     * @return int 0 或 1
     * @throws JSONException
     */
    private function socialSwitch(string $key): int
    {
        $value = $_POST[$key] ?? '';
        if (!is_scalar($value) || !in_array((string)$value, ['0', '1'], true)) {
            throw new JSONException("参数错误");
        }
        return (int)$value;
    }

    /**
     * @param int $defaultLimit
     * @param int $maxLimit
     * @return int[] [page, limit]
     */
    private function socialPage(int $defaultLimit, int $maxLimit): array
    {
        $page = is_scalar($_POST['page'] ?? null) ? (int)$_POST['page'] : 1;
        $limit = is_scalar($_POST['limit'] ?? null) ? (int)$_POST['limit'] : $defaultLimit;
        return [min(max(1, $page), 10000), $limit < 1 ? $defaultLimit : min($limit, $maxLimit)];
    }

    /**
     * 评论正文：解 base64，按商店同一套规则整理，限 1-500 字
     * @return string
     * @throws JSONException
     */
    private function socialContent(bool $optional = false): string
    {
        $text = $this->base64Text('content_b64');
        $length = mb_strlen($text);
        if ($length < 1 && $optional) {
            return '';
        }
        if ($length < 1) {
            throw new JSONException("请输入评论内容");
        }
        if ($length > 500) {
            throw new JSONException("评论最多 500 个字");
        }
        return $text;
    }

    /**
     * 自由文本的 base64 通道：前端把 UTF-8 文字转成 base64 放在 $field，这里用 unsafePost 原样取回再解码，
     * 绕开 $_POST 的全局清洗（会改掉 < 和引号）和 WAF 规则（会把含 select、../ 的正文整条拦掉）。
     * 整理规则与商店一致：统一换行、去控制字符、连续空行最多一行、去掉首尾空白
     * @param string $field
     * @return string
     * @throws JSONException
     */
    private function base64Text(string $field): string
    {
        $b64 = $this->request->unsafePost($field);
        $b64 = is_string($b64) ? trim($b64) : '';
        $raw = strlen($b64) <= 8192 ? base64_decode($b64, true) : false;
        if ($raw === false || !mb_check_encoding($raw, 'UTF-8')) {
            throw new JSONException("内容编码不正确，请刷新后重试");
        }
        $text = str_replace(["\r\n", "\r"], "\n", $raw);
        $text = (string)preg_replace('/[\x{0}-\x{9}\x{B}-\x{1F}\x{7F}-\x{9F}]/u', '', $text);
        return trim((string)preg_replace("/\n{3,}/", "\n\n", $text));
    }

    /**
     * 统计块：抽屉顶部与评分接口共用
     * @param array $stats
     * @return array
     */
    private function socialStatBlock(array $stats): array
    {
        $dist = [];
        $raw = is_array($stats['dist'] ?? null) ? array_values($stats['dist']) : [];
        for ($i = 0; $i < 5; $i++) {
            $dist[] = max(0, (int)($raw[$i] ?? 0));
        }
        return $this->socialCounters($stats) + [
            "threads" => max(0, (int)($stats['threads'] ?? 0)),
            "open" => max(0, (int)($stats['open'] ?? 0)),
            "dist" => $dist
        ];
    }

    /**
     * @param array $row
     * @return array
     */
    private function socialCounters(array $row): array
    {
        return [
            "likes" => max(0, (int)($row['likes'] ?? 0)),
            "comments" => max(0, (int)($row['comments'] ?? 0)),
            "rating" => round(min(5, max(0, (float)($row['rating'] ?? 0))), 1),
            "rating_count" => max(0, (int)($row['rating_count'] ?? 0))
        ];
    }

    /**
     * 评论里的发言者。商店只给遮罩后的名字和头像色相，不给 user_id
     * @param mixed $user
     * @return array
     */
    private function socialUser(mixed $user): array
    {
        $user = is_array($user) ? $user : [];
        $role = (int)($user['role'] ?? 0);
        return [
            "name" => mb_substr(trim((string)($user['name'] ?? '')), 0, 64),
            "role" => in_array($role, [0, 1, 2], true) ? $role : 0,
            "hue" => (((int)($user['hue'] ?? 0)) % 360 + 360) % 360,
            "avatar" => StoreProfile::avatar($user['avatar'] ?? null),
            "rating" => min(5, max(0, (int)($user['rating'] ?? 0))),
            "is_me" => (bool)($user['is_me'] ?? false),
            "enterprise" => $role !== 2 && ($user['enterprise'] ?? false) === true
        ];
    }

    /**
     * @param mixed $row
     * @return array|null
     */
    private function socialReply(mixed $row): ?array
    {
        if (!is_array($row) || (int)($row['id'] ?? 0) <= 0) {
            return null;
        }
        $to = is_array($row['reply_to'] ?? null) ? $row['reply_to'] : null;
        $can = is_array($row['can'] ?? null) ? $row['can'] : [];
        return [
            "id" => (int)$row['id'],
            "parent_id" => max(0, (int)($row['parent_id'] ?? 0)),
            "content" => (string)($row['content'] ?? ''),
            "create_date" => $this->socialDate($row['create_date'] ?? ''),
            "user" => $this->socialUser($row['user'] ?? null),
            "images" => StoreMedia::images($row['images'] ?? null),
            "reply_to" => $to === null ? null : [
                "name" => mb_substr(trim((string)($to['name'] ?? '')), 0, 64),
                "avatar" => StoreProfile::avatar($to['avatar'] ?? null),
                "role" => in_array((int)($to['role'] ?? 0), [0, 1, 2], true) ? (int)$to['role'] : 0
            ],
            "state" => ($row['state'] ?? '') === 'hidden' ? 'hidden' : 'visible',
            "can" => ["reply" => (bool)($can['reply'] ?? false), "delete" => (bool)($can['delete'] ?? false)]
        ];
    }

    /**
     * @param mixed $row
     * @return array|null
     */
    private function socialThread(mixed $row): ?array
    {
        if (!is_array($row) || (int)($row['id'] ?? 0) <= 0) {
            return null;
        }
        $kind = (int)($row['kind'] ?? 0);
        $can = is_array($row['can'] ?? null) ? $row['can'] : [];
        $replies = [];
        foreach ((array)($row['replies_preview'] ?? []) as $reply) {
            if (count($replies) < 10 && ($reply = $this->socialReply($reply))) {
                $replies[] = $reply;
            }
        }
        return [
            "id" => (int)$row['id'],
            "kind" => in_array($kind, [0, 1, 2], true) ? $kind : 0,
            "content" => (string)($row['content'] ?? ''),
            "create_date" => $this->socialDate($row['create_date'] ?? ''),
            "user" => $this->socialUser($row['user'] ?? null),
            "images" => StoreMedia::images($row['images'] ?? null),
            "pinned" => (bool)($row['pinned'] ?? false),
            "resolved" => (bool)($row['resolved'] ?? false),
            "reply_count" => max(0, (int)($row['reply_count'] ?? 0)),
            "state" => ($row['state'] ?? '') === 'hidden' ? 'hidden' : 'visible',
            "replies_preview" => $replies,
            "can" => [
                "reply" => (bool)($can['reply'] ?? false),
                "delete" => (bool)($can['delete'] ?? false),
                "pin" => (bool)($can['pin'] ?? false),
                "resolve" => (bool)($can['resolve'] ?? false)
            ]
        ];
    }

    private function pluginAvatars(array $row, bool $onlyAvatars = false): array
    {
        $fields = $onlyAvatars ? [] : $row;
        if (array_key_exists('avatar', $row)) {
            $fields['avatar'] = StoreProfile::avatar($row['avatar']);
        }
        foreach (['user', 'author'] as $key) {
            if (is_array($row[$key] ?? null) && array_key_exists('avatar', $row[$key])) {
                $fields[$key]['avatar'] = StoreProfile::avatar($row[$key]['avatar']);
            }
        }
        return $fields;
    }

    /**
     * 商店的插件条目补上本机状态：装没装（install）、本机版本（local_version），图标补成商店完整地址。
     * plugin_key 会拼进目录路径，不是合法标识的一律当作没安装
     * @param array $plugin
     * @return array
     */
    private function localPlugin(array $plugin): array
    {
        $plugin = $this->pluginAvatars($plugin);
        $type = $plugin['type'] ?? null;
        $local = $type == 0 ? $this->localInfo(0, (string)($plugin['plugin_key'] ?? ''))
            : ($type == 1 ? $this->localInfo(1, (string)($plugin['plugin_key'] ?? ''))
                : ($type == 2 ? $this->localInfo(2, (string)($plugin['plugin_key'] ?? '')) : null));
        if ($local === null) {
            return $plugin;
        }
        if ($local["version"] !== null) {
            $plugin['local_version'] = $local["version"];
        }
        $plugin['install'] = $local["install"];
        $plugin['icon'] = \App\Service\App::APP_URL . "/" . ($plugin['icon'] ?? '');
        return $plugin;
    }

    /**
     * 本机有没有装这个插件 / 支付插件 / 模板，装了的话是哪个版本。只读 Info.php 或模板声明，不加载配置表单；
     * 同一个插件可能同时出现在橱窗的几排里，按类型+标识只查一次（只在这次请求内）
     * @param int $type 0 通用插件、1 支付插件、2 模板
     * @param string $key 会拼进目录路径，不是合法标识的一律当作没安装
     * @return array{install: int, version: mixed}
     */
    private function localInfo(int $type, string $key): array
    {
        $cacheKey = $type . ":" . $key;
        if (isset($this->localPlugins[$cacheKey])) {
            return $this->localPlugins[$cacheKey];
        }
        if ($type === 2) {
            $installPath = BASE_PATH . "/app/View/User/Theme/{$key}";
            $infoFile = $installPath . "/Config.php";
        } else {
            $installPath = BASE_PATH . ($type === 1 ? "/app/Pay/{$key}" : "/app/Plugin/{$key}");
            $infoFile = $installPath . "/Config/Info.php";
        }
        $installed = preg_match('/^[A-Za-z0-9_-]+$/D', $key) && is_dir($installPath) && file_exists($infoFile);
        $version = null;
        if ($installed && $type === 2) {
            //主题的 Config.php 声明的是接口，同一请求里再 require 一次会直接致命错误，交给自动加载（与 Helper 相同）
            $namespace = "App\\View\\User\\Theme\\{$key}\\Config";
            if (interface_exists($namespace)) {
                $version = $namespace::INFO["VERSION"] ?? null;
            }
        } elseif ($installed) {
            $config = require($infoFile);
            if (is_array($config)) {
                $version = $type === 0 ? ($config[\App\Consts\Plugin::VERSION] ?? null) : ($config["version"] ?? null);
            }
        }
        return $this->localPlugins[$cacheKey] = ["install" => $installed ? 1 : 0, "version" => $version];
    }

    /**
     * 商店给的图标是相对路径，与 plugins() 一样补成商店的完整地址
     * @param mixed $icon
     * @return string
     */
    private function socialIcon(mixed $icon): string
    {
        $icon = is_scalar($icon) ? trim((string)$icon) : '';
        if ($icon === '' || preg_match('#^https?://#i', $icon)) {
            return $icon;
        }
        return \App\Service\App::APP_URL . "/" . ltrim($icon, "/");
    }

    /**
     * @param mixed $date
     * @return string Y-m-d H:i:s（商店时区 UTC+8），不合法时为空
     */
    private function socialDate(mixed $date): string
    {
        $date = is_scalar($date) ? trim((string)$date) : '';
        return preg_match('/^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?$/D', $date) && !str_starts_with($date, '0000') ? $date : '';
    }

    /**
     * 插件更新提示：本机的通用插件、支付插件、模板各有几个能更新，外加商店的插件目录（前端存进 localStorage）。
     * 目录 2 分钟内直接用；过期了先回旧的，回应送出后由一个请求（文件锁）去商店刷新；从来没取过（或升级后被清掉）时当场取
     * @return array
     */
    public function getUpdates(): array
    {
        $file = BASE_PATH . "/runtime/plugin/store.cache";
        $update = BASE_PATH . "/runtime/plugin/update.cache";
        clearstatcache(true, $file);
        $mtime = is_file($file) ? (int)filemtime($file) : 0;
        $counts = $mtime > 0 ? json_decode((string)@file_get_contents($update), true) : null;
        if (is_array($counts) && isset($counts['generalPlugin'], $counts['payPlugin'], $counts['themePlugin'])) {
            $counts = [
                'generalPlugin' => (int)$counts['generalPlugin'],
                'payPlugin' => (int)$counts['payPlugin'],
                'themePlugin' => (int)$counts['themePlugin']
            ];
            if ($mtime + 120 > time()) {
                StoreCache::mark('plugin-updates', 'hit');
                return array_merge($this->json(200, "ok"), $counts);
            }
            StoreCache::defer('plugin-updates', fn() => $this->refreshUpdates(true));
            StoreCache::mark('plugin-updates', 'stale');
            $appStore = (array)json_decode((string)@file_get_contents($file), true) ?: [];
            return array_merge($this->json(200, "ok", $appStore), $counts);
        }
        $fresh = $this->refreshUpdates(false);
        if ($fresh === null) {
            //别的请求正在取，这次先不显示更新数
            StoreCache::mark('plugin-updates', 'busy');
            return $this->json(200, "ok");
        }
        StoreCache::mark('plugin-updates', 'miss');
        return array_merge($this->json(200, "ok", $fresh[0]), $fresh[1]);
    }

    /**
     * 到商店取插件目录、算出各类能更新的数量，写回 store.cache / update.cache。
     * 同一时间只有一个请求在做（文件锁）；本机版本只读各自的 Info.php / 模板声明，不加载配置表单
     * @param bool $background 回应送出后的刷新：拿到锁时目录已被别的请求刷新过就不再取；失败时 2 分钟后再试
     * @return array|null [目录, 更新数]；别的请求正在刷新时为 null
     * @throws \Throwable
     */
    private function refreshUpdates(bool $background): ?array
    {
        $file = BASE_PATH . "/runtime/plugin/store.cache";
        $update = BASE_PATH . "/runtime/plugin/update.cache";
        $lock = StoreCache::lock('plugin-updates');
        if ($lock === null) {
            return null;
        }
        try {
            clearstatcache(true, $file);
            if ($background && is_file($file) && (int)filemtime($file) + 120 > time()) {
                return null;
            }
            try {
                $plugins = $this->app->plugins([
                    "type" => -1,
                    "page" => 1,
                    "limit" => 1000,
                    "group" => 0,
                ]);
            } catch (\Throwable $e) {
                //商店连不上：把旧目录的时间往后挪，2 分钟内照旧用它，不让每个请求都去等一次超时
                if ($background && is_file($file)) {
                    @touch($file);
                }
                throw $e;
            }

            //appStroe缓存
            $appStore = (array)json_decode((string)@file_get_contents($file), true) ?: [];

            $generalPlugin = 0;
            $themePlugin = 0;
            $payPlugin = 0;

            foreach ((array)($plugins['rows'] ?? []) as $plugin) {
                $appStore[$plugin['plugin_key']] = [
                    "icon" => $plugin['icon'],
                    "name" => $plugin['plugin_name'],
                    "version" => $plugin['version'],
                    "update_content" => $plugin['update_content'],
                    "id" => $plugin['id'],
                    "type" => $plugin['type']  // 0 = 通用插件，2 = 模版 , 1 = 支付插件
                ];

                $type = (int)$plugin['type'];
                $local = in_array($type, [0, 1, 2], true) ? $this->localInfo($type, (string)$plugin['plugin_key']) : null;
                //模板的声明加载不了时不算（与以前读模板配置失败时一致）
                if (!$local || !$local['install'] || ($type === 2 && $local['version'] === null) || $local['version'] === $plugin['version']) {
                    continue;
                }
                if ($type === 0) {
                    $generalPlugin++;
                } elseif ($type === 1) {
                    $payPlugin++;
                } else {
                    $themePlugin++;
                }
            }

            $updateData = ['generalPlugin' => $generalPlugin, 'payPlugin' => $payPlugin, 'themePlugin' => $themePlugin];
            //目录最后写：别的请求看到目录变新时，更新数一定已经是新的
            StoreCache::put($update, (string)json_encode($updateData));
            StoreCache::put($file, (string)json_encode($appStore));
            return [$appStore, $updateData];
        } finally {
            StoreCache::unlock($lock);
        }
    }

    /**
     * @return array
     */
    public function delUpdates(): array
    {
        $file = BASE_PATH . "/runtime/plugin/store.cache";
        unlink($file);
        return $this->json(200, "ok");
    }

    /**
     * @return array
     */
    public function purchase(): array
    {
        $purchase = $this->app->purchase((int)$_POST['type'], (int)$_POST['plugin_id'], (int)$_POST['payType']);
        //付完款等级、已购才会变：之后一段时间账户信息、推荐、橱窗每次都去商店取
        StoreCache::forget(self::ACCOUNT_CACHES, self::PURCHASE_HOLD);
        return $this->json(200, "下单成功", $purchase);
    }

    /**
     * @return array
     */
    public function install(): array
    {
        $this->app->installPlugin((string)$_POST['plugin_key'], (int)$_POST['type'], (int)$_POST['plugin_id']);
        ManageLog::log($this->getManage(), "安装了应用({$_POST['plugin_key']})");
        return $this->json(200, "安装完成");
    }

    /**
     * @return array
     */
    public function upgrade(): array
    {
        $this->app->updatePlugin((string)$_POST['plugin_key'], (int)$_POST['type'], (int)$_POST['plugin_id']);
        ManageLog::log($this->getManage(), "更新了应用({$_POST['plugin_key']})");
        return $this->json(200, "更新完成");
    }

    /**
     * @return array
     */
    public function uninstall(): array
    {
        //卸载插件
        $pluginKey = (string)$_POST['plugin_key'];
        $type = (int)$_POST['type'];

        //正在使用的网站模板不能卸载：uninstallPlugin 是直接删目录，
        //删掉当前启用的模板会让前台立刻白屏，且无法从后台恢复
        if ($type == 2) {
            $inUse = [
                'user_theme' => 'PC模板',
                'user_mobile_theme' => '手机模板',
                'user_center_theme' => 'PC会员中心',
                'user_center_mobile_theme' => '手机会员中心',
            ];
            foreach ($inUse as $configKey => $label) {
                if ((string)\App\Model\Config::get($configKey) === $pluginKey) {
                    throw new JSONException("该模板正被「{$label}」使用，请先切换到其它模板再卸载");
                }
            }
        }

        if ($type == 0) {
            _plugin_stop($pluginKey);
        }

        $this->app->uninstallPlugin($pluginKey, $type);

        ManageLog::log($this->getManage(), "卸载了应用({$pluginKey})");
        return $this->json(200, "卸载完成");
    }

    /**
     * 开发者插件
     * @return array
     */
    public function developerPlugins(): array
    {
        $query = [
            "page" => (int)$_POST['page'],
            "limit" => (int)$_POST['limit']
        ];

        //搜索条件：keyword 模糊搜索，其余三项是枚举。空值不下发，避免把"不筛选"当成筛选 0
        //表格搜索栏的值多带一层编码，和 plugins() 一样要再解一次，否则中文关键字永远搜不到
        $keyword = trim(urldecode((string)($_POST['keyword'] ?? '')));
        if ($keyword !== '') {
            $query['keyword'] = $keyword;
        }
        foreach (['status', 'type', 'audit_review_status'] as $field) {
            $value = (string)($_POST[$field] ?? '');
            if ($value !== '' && ctype_digit($value)) {
                $query[$field] = (int)$value;
            }
        }

        $plugins = $this->app->developerPlugins($query);

        foreach ($plugins['rows'] as &$plugin) {
            $plugin = $this->pluginAvatars($plugin);
            $plugin['icon'] = \App\Service\App::APP_URL . "/{$plugin['icon']}";
        }
        unset($plugin);

        //开发者中心列表同样是远端插件元数据
        $plugins['rows'] = \Kernel\Util\Lang::transList($plugins['rows'], ['plugin_name', 'description'], 'meta');

        $json = $this->json(data: [
            "list" => $plugins['rows'],
            "total" => $plugins['count']
        ]);
        $json['user'] = $plugins['user'];
        return $this->pluginAvatars($json);
    }

    /**
     * 开发者中心状态胶囊与概况上的数字：每种状态只向商店要总数（各取 1 条、同时发出），
     * 不再把整份插件列表（最多 2000 条）拉回来在本机数。筛选条件与胶囊点下去时列表用的相同
     * @return array
     * @throws JSONException
     */
    public function developerCounts(): array
    {
        return $this->json(200, "ok", $this->developerCall(fn() => $this->app->developerCounts([
            "all" => [],
            "live" => ["status" => 1],
            "draft" => ["status" => 0],
            "review" => ["status" => 3],
            "rejected" => ["status" => 2],
            "update-review" => ["status" => 1, "audit_review_status" => 1],
            "update-rejected" => ["status" => 1, "audit_review_status" => 3]
        ])));
    }


    /**
     * 创建插件
     * @return array
     * @throws JSONException
     */
    public function developerCreatePlugin(): array
    {
        $file = $this->uploadedPath($_POST['icon'] ?? null, ['/assets/cache'], ['png', 'jpg', 'jpeg', 'gif', 'webp']);
        if ($file === null || filesize($file) > 2097152 || @getimagesize($file) === false) {
            throw new JSONException("请上传图标");
        }
        $_POST['icon'] = file_get_contents($file);
        return $this->json(200, "创建成功", $this->app->developerCreatePlugin($_POST));
    }

    /**
     * 只认上传目录(/assets/cache,上传接口去重时可能回传旧目录或会员目录的路径)里副档名相符的档案。路径来自前端,
     * 不限制的话可以借它读取站内任意档案送去商店,安装包、更新包两处还会把它删掉
     * @param mixed $path
     * @param string[] $dirs
     * @param string[] $extensions
     * @return string|null 真实路径
     */
    private function uploadedPath(mixed $path, array $dirs, array $extensions): ?string
    {
        if (!is_string($path) || $path === '' || str_contains($path, "\0")) {
            return null;
        }
        $real = realpath(BASE_PATH . '/' . ltrim($path, '/'));
        if ($real === false || !is_file($real) || !in_array(strtolower(pathinfo($real, PATHINFO_EXTENSION)), $extensions, true)) {
            return null;
        }
        foreach ($dirs as $dir) {
            $base = realpath(BASE_PATH . $dir);
            if ($base !== false && str_starts_with($real, $base . DIRECTORY_SEPARATOR)) {
                return $real;
            }
        }
        return null;
    }

    /**
     * @throws JSONException
     */
    public function developerCreateKit(): array
    {
        $file = (string)($_POST['resource'] ?? '');

        if ($file === '') {
            //没传压缩包 = 走服务端自动打包（开发者中心的默认方式）
            $_POST['resource'] = $this->autoPackage(
                (int)($_POST['id'] ?? 0),
                trim((string)($_POST['version'] ?? '')),
                false
            );
            unset($_POST['version']);
            return $this->json(200, "提交成功", $this->app->developerCreateKit($_POST));
        }

        $file = $this->uploadedPath($file, ['/assets/cache'], ['zip']);
        if ($file === null) {
            throw new JSONException("请重新上传插件包");
        }
        //上传安装包
        $upload = $this->app->upload([
            [
                'name' => 'file',
                'contents' => fopen($file, 'r'),
                'filename' => 'file.zip'
            ]
        ]);
        //删除本地安装包
        unlink($file);
        //需要审核的安装包临时存放地址
        $_POST['resource'] = $upload['path'];
        unset($_POST['version']);
        return $this->json(200, "提交成功", $this->app->developerCreateKit($_POST));
    }

    /**
     * 从本机插件目录现打一个包并直传商店，返回商店的临时 path。
     *
     * 开发者原本要自己 zip 好再上传，很容易出事：忘了删 Config.php（把自己的
     * 密钥和启用状态发给所有用户）、把日志一起打进去、把插件文件夹本身也打进去、
     * 或者包内版本号和填的版本号对不上被审核打回。这些现在全部由服务端保证。
     *
     * @param string $version 非空则先写回插件自己的版本文件再打包，保证两者一致
     * @param bool $isUpdate true=更新包（剔除 Config.php），false=安装包（Config.php 清空成 return [];）
     * @throws JSONException
     */
    private function autoPackage(int $pluginId, string $version, bool $isUpdate): string
    {
        $plugin = PluginPacker::resolveFromStore($this->app, $pluginId);
        $type = (int)$plugin['type'];
        $key = (string)$plugin['plugin_key'];
        $dir = PluginPacker::sourceDir($key, $type);

        if ($version !== '') {
            PluginPacker::syncVersion($dir, $type, $version);
        }

        $bytes = PluginPacker::pack($dir, $type, $key, $isUpdate);

        $upload = $this->app->upload([
            [
                'name' => 'file',
                'contents' => $bytes,
                'filename' => 'file.zip'
            ]
        ]);

        $path = (string)($upload['path'] ?? '');
        if ($path === '') {
            throw new JSONException("插件包上传失败，商店未返回路径");
        }
        return $path;
    }

    /**
     * @return array
     */
    public function developerDeletePlugin(): array
    {
        $result = $this->app->developerDeletePlugin($_POST);
        //自己的插件可能就在橱窗、推荐里
        StoreCache::forget(['storefront', 'recommend']);
        return $this->json(200, "删除成功", $result);
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function developerUpdatePlugin(): array
    {
        $file = (string)($_POST['audit_resource'] ?? '');

        if ($file === '') {
            //没传压缩包 = 服务端自动打包。版本号同时写回插件的 Info，
            //包内版本与 audit_version 必定一致，不会再被审核以「版本不符」打回
            $_POST['audit_resource'] = $this->autoPackage(
                (int)($_POST['id'] ?? 0),
                trim((string)($_POST['audit_version'] ?? '')),
                true
            );
            return $this->json(200, "提交成功", $this->app->developerUpdatePlugin($_POST));
        }

        $file = $this->uploadedPath($file, ['/assets/cache'], ['zip']);
        if ($file === null) {
            throw new JSONException("请重新上传插件包");
        }
        //上传更新包
        $upload = $this->app->upload([
            [
                'name' => 'file',
                'contents' => fopen($file, 'r'),
                'filename' => 'file.zip'
            ]
        ]);
        //删除本地更新包
        unlink($file);
        //需要审核的安装包临时存放地址
        $_POST['audit_resource'] = $upload['path'];
        return $this->json(200, "提交成功", $this->app->developerUpdatePlugin($_POST));
    }

    /**
     * @return array
     */
    public function developerPluginPriceSet(): array
    {
        $result = $this->app->developerPluginPriceSet($_POST);
        StoreCache::forget(['storefront', 'recommend']);
        return $this->json(200, "新的定价已生效", $result);
    }

    /**
     * 开发者中心：修改自己插件的简介（最多 255 字，可换行，商店会先做内容审核）。
     * 简介和评论一样走 base64 通道，换行、引号、尖括号原样送到商店；商店的提示（繁中）原样给前端
     * @return array
     * @throws JSONException
     */
    public function developerDescriptionSet(): array
    {
        $id = $this->socialId("id");
        $description = $this->base64Text("description_b64");
        $length = mb_strlen($description);
        if ($length < 1) {
            throw new JSONException("请输入简介");
        }
        if ($length > 255) {
            throw new JSONException("简介最多 255 个字");
        }
        try {
            $data = $this->app->developerDescriptionSet(["id" => $id, "description" => $description]);
        } catch (JSONException $e) {
            throw $e;
        } catch (\Throwable) {
            throw new JSONException("应用商店暂时无法连接");
        }
        StoreCache::forget(['storefront', 'recommend']);
        $saved = is_array($data) && is_scalar($data['description'] ?? null) ? (string)$data['description'] : $description;
        return $this->json(200, "简介已更新", ["description" => $saved]);
    }

    /**
     * 开发者中心：把自己的插件手动授权给某个商店用户。
     * 用户名、备注走 base64 通道原样送到商店；到期日为空＝永久，否则 Y-m-d。
     * 对方已经有授权时商店要先确认：这里统一回 code 409（带商店的原话），前端问过后带 confirm=1 再发＝再给一份（另一台服务器）
     * @return array
     * @throws JSONException
     */
    public function developerGrant(): array
    {
        $pluginId = $this->socialId("plugin_id");
        $username = $this->base64Text("username_b64");
        if ($username === '') {
            throw new JSONException("请输入用户名");
        }
        if (mb_strlen($username) > 64 || preg_match('/\s/u', $username)) {
            throw new JSONException("用户名格式不正确");
        }
        $expire = is_scalar($_POST['expire_date'] ?? null) ? trim((string)$_POST['expire_date']) : '';
        if ($expire !== '' && (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $expire, $date) || !checkdate((int)$date[2], (int)$date[3], (int)$date[1]))) {
            throw new JSONException("到期日期不正确");
        }
        $note = $this->base64Text("note_b64");
        if (mb_strlen($note) > 128) {
            throw new JSONException("备注最多 128 个字");
        }
        $confirm = ($_POST['confirm'] ?? '') === '1' ? 1 : 0;
        $data = $this->developerCall(fn() => $this->app->developerGrant([
            "plugin_id" => $pluginId,
            "username" => $username,
            "expire_date" => $expire,
            "note" => $note,
            "confirm" => $confirm
        ]));
        $grant = $this->grantRow(is_array($data['grant'] ?? null) ? $data['grant'] : $data);
        return $this->json(200, "已授权", ["grant" => $grant]);
    }

    /**
     * 开发者中心：某个插件的手动授权记录（分页）
     * @return array
     * @throws JSONException
     */
    public function developerGrants(): array
    {
        $pluginId = $this->socialId("plugin_id");
        [$page, $limit] = $this->socialPage(10, 50);
        $data = $this->developerCall(fn() => $this->app->developerGrants(["plugin_id" => $pluginId, "page" => $page, "limit" => $limit]));
        $list = [];
        foreach ((array)($data['list'] ?? []) as $row) {
            $grant = $this->grantRow($row);
            if ($grant) {
                $list[] = $grant;
            }
        }
        $total = max(0, (int)($data['total'] ?? count($list)));
        return $this->json(200, "ok", [
            "list" => $list,
            "total" => $total,
            "page" => $page,
            "has_more" => isset($data['has_more']) ? (bool)$data['has_more'] : $page * $limit < $total,
            //商店顺带给了插件当前是否私有时一并交给前端，没给就是 null
            "private" => isset($data['private']) ? (bool)$data['private'] : null
        ]);
    }

    /**
     * 开发者中心：撤销一条手动授权，对方立即失去使用权
     * @return array
     * @throws JSONException
     */
    public function developerGrantRevoke(): array
    {
        $grantId = $this->socialId("grant_id");
        $this->developerCall(fn() => $this->app->developerGrantRevoke(["grant_id" => $grantId]));
        return $this->json(200, "已撤销授权");
    }

    /**
     * 开发者中心：私有模式开关。私有的插件不在应用商店上架，只有手动授权或买过的人能在「已订阅」里看到
     * @return array
     * @throws JSONException
     */
    public function developerPrivateSet(): array
    {
        $pluginId = $this->socialId("plugin_id");
        $value = $this->socialSwitch("value");
        $data = $this->developerCall(fn() => $this->app->developerPrivateSet(["plugin_id" => $pluginId, "value" => $value]));
        StoreCache::forget(['storefront', 'recommend']);
        $private = isset($data['private']) ? (bool)$data['private'] : $value === 1;
        return $this->json(200, $private ? "已设为私有" : "已取消私有", ["private" => $private]);
    }

    /**
     * 开发者中心「收益与提现」：概况（余额、可提现、收款地址、汇率、进行中的那一笔、最近的提现）。
     * 金额全由商店计算，这里只整理格式；旧版商店没有这组接口时回 WITHDRAW_UNSUPPORTED，前端据此隐藏或说明
     * @return array
     * @throws JSONException
     */
    public function developerWithdrawInfo(): array
    {
        return $this->json(200, "ok", StoreWithdraw::info($this->withdrawCall("withdrawInfo")));
    }

    /**
     * 绑定 TRC20 收款地址：只能绑一次（商店端之后不让本人修改），所以要再输入一次后台登录密码
     * @return array
     * @throws JSONException
     */
    public function developerWithdrawBind(): array
    {
        $address = StoreWithdraw::address($_POST['address'] ?? '');
        $confirm = StoreWithdraw::address($_POST['confirm_address'] ?? '');
        if ($address === '') {
            throw new JSONException("请填写正确的 TRC20 收款地址", 40001);
        }
        $manage = $this->confirmOwnerPassword();
        $data = $this->withdrawCall("withdrawBind", ["address" => $address, "confirm_address" => $confirm]);
        StoreCache::forget(['service']);
        $wallet = is_array($data['wallet'] ?? null) ? StoreWithdraw::wallet($data['wallet']) : null;
        ManageLog::log($manage, "绑定开发者提现收款地址 " . ($wallet['masked'] ?? '') . "（TRC20）");
        return $this->json(200, "收款地址已绑定", ["wallet" => $wallet]);
    }

    /**
     * 提现报价：金额（人民币）→ 套用汇率、换算 USDT、手续费、实际到账（商店计算，报价短时间内有效）
     * @return array
     * @throws JSONException
     */
    public function developerWithdrawQuote(): array
    {
        $amount = StoreWithdraw::amount($_POST['amount'] ?? '');
        if ($amount === null) {
            throw new JSONException("请输入正确的金额（最多两位小数）", 40002);
        }
        return $this->json(200, "ok", StoreWithdraw::quote($this->withdrawCall("withdrawQuote", ["amount" => $amount])));
    }

    /**
     * 提交提现申请：把报价编号与报价上的金额原样送回，商店按当下重算，有任何不同就拒绝
     * @return array
     * @throws JSONException
     */
    public function developerWithdrawApply(): array
    {
        $quoteId = StoreWithdraw::quoteId($_POST['quote_id'] ?? '');
        if ($quoteId === null) {
            throw new JSONException("报价已失效，请重新确认金额", 40901);
        }
        $amount = StoreWithdraw::amount($_POST['amount'] ?? '');
        $net = StoreWithdraw::amount($_POST['usdt_net'] ?? '');
        if ($amount === null || $net === null) {
            throw new JSONException("送出的金额和报价不一致，请重新确认", 40902);
        }
        $data = $this->withdrawCall("withdrawApply", ["quote_id" => $quoteId, "amount" => $amount, "usdt_net" => $net]);
        //账户信息里带着开发者余额
        StoreCache::forget(['service']);
        $row = StoreWithdraw::withdrawal($data['withdraw'] ?? null);
        $duplicate = (bool)($data['duplicate'] ?? false);
        $manage = $this->getManage();
        if ($row && !$duplicate && $manage) {
            ManageLog::log($manage, "申请开发者提现 {$row['trade_no']}：¥{$row['amount']}，实收 {$row['usdt_net']} USDT");
        }
        return $this->json(200, $duplicate ? "这笔申请已经送出" : "提现申请已送出", ["withdraw" => $row, "duplicate" => $duplicate]);
    }

    /**
     * 我的提现记录（分页）
     * @return array
     * @throws JSONException
     */
    public function developerWithdrawList(): array
    {
        [$page, $limit] = $this->socialPage(10, 50);
        return $this->json(200, "ok", StoreWithdraw::page($this->withdrawCall("withdrawList", ["page" => $page, "limit" => $limit]), [StoreWithdraw::class, 'withdrawal']));
    }

    /**
     * 提现调商店：商店的提示与错误码原样给前端；其他异常一律当「暂时无法连接」
     * @param string $action
     * @param array $data
     * @return array
     * @throws JSONException
     */
    private function withdrawCall(string $action, array $data = []): array
    {
        try {
            return $this->app->withdraw($action, $data);
        } catch (JSONException $e) {
            throw $e;
        } catch (\Throwable) {
            throw new JSONException("应用商店暂时无法连接", \App\Service\App::WITHDRAW_UNAVAILABLE);
        }
    }

    /**
     * 再确认一次后台登录密码（绑定收款地址这类改了就不能自己改回来的操作）；10 分钟内最多错 5 次
     * @return \App\Model\Manage
     * @throws JSONException
     */
    private function confirmOwnerPassword(): \App\Model\Manage
    {
        $manage = $this->getManage();
        if (!$manage) {
            throw new JSONException("登录状态已失效，请重新登录");
        }
        $key = "withdrawpwd:{$manage->id}";
        if (Throttle::reached($key, 5)) {
            throw new JSONException("密码错误次数过多，请 10 分钟后再试", 42901);
        }
        //密码只从 POST 读（不走 $_REQUEST），全局清洗前的原文交给 verifyPassword 兼容旧密码
        $password = (string)$this->request->post('password');
        if ($password === '') {
            throw new JSONException("请输入后台登录密码", 40310);
        }
        if (!Str::verifyPassword((string)$manage->password, (string)$manage->salt, $password, (string)$this->request->unsafePost('password'))) {
            Throttle::tooMany($key, 5, 600);
            try {
                ManageLog::log($manage, "绑定开发者提现收款地址失败：登录密码错误");
            } catch (\Throwable) {
            }
            throw new JSONException("后台登录密码不正确", 40310);
        }
        Throttle::clear($key);
        return $manage;
    }

    /**
     * 开发者中心调商店：商店的提示原样给前端，网络这类异常统一成「暂时无法连接」，不把内部信息带出去
     * @param callable $call
     * @return array
     * @throws JSONException
     */
    private function developerCall(callable $call): array
    {
        try {
            $data = $call();
        } catch (JSONException $e) {
            throw $e;
        } catch (\Throwable) {
            throw new JSONException("应用商店暂时无法连接");
        }
        return is_array($data) ? $data : [];
    }

    /**
     * 一条手动授权：到期日为空或在 2099 年以后都当作永久
     * @param mixed $row
     * @return array|null
     */
    private function grantRow(mixed $row): ?array
    {
        //列表每条用 id，授权成功回的是 grant_id
        if (!is_array($row) || ($id = (int)($row['grant_id'] ?? $row['id'] ?? 0)) <= 0) {
            return null;
        }
        $target = is_array($row['target'] ?? null) ? $row['target'] : [];
        $username = $target['username'] ?? $row['username'] ?? '';
        $expire = $this->socialDate($row['expire_date'] ?? '');
        $license = is_array($row['license'] ?? null) ? $row['license'] : null;
        return [
            "id" => $id,
            "username" => mb_substr(is_scalar($username) ? (string)$username : '', 0, 64),
            "expire_date" => $expire !== '' && (int)substr($expire, 0, 4) < 2099 ? substr($expire, 0, 10) : '',
            "note" => mb_substr(is_scalar($row['note'] ?? null) ? (string)$row['note'] : '', 0, 128),
            "create_date" => $this->socialDate($row['create_date'] ?? ''),
            //1 有效、2 已撤销；没给时按有效
            "status" => (int)($row['status'] ?? 1) === 2 ? 2 : 1,
            "revoke_date" => $this->socialDate($row['revoke_date'] ?? ''),
            //对方那边的授权：还在不在、绑没绑到服务器（IP 商店已打码）
            "license" => $license === null ? null : [
                "exists" => (bool)($license['exists'] ?? false),
                "bound" => (bool)($license['bound'] ?? false),
                "server_ip" => mb_substr(is_scalar($license['server_ip'] ?? null) ? (string)$license['server_ip'] : '', 0, 64)
            ]
        ];
    }


    /**
     * @return array
     */
    public function purchaseRecords(): array
    {
        return $this->json(data: ["list" => $this->app->purchaseRecords((int)$_GET['plugin_id'])]);
    }

    /**
     * @return array
     */
    public function unbind(): array
    {
        $this->app->unbind((int)$_POST['auth_id']);
        StoreCache::forget(self::ACCOUNT_CACHES);
        return $this->json(200, "绑定授权成功");
    }

    /**
     * 一键授权至本机：先给计划，前端确认后逐条调 unbind / bindLevel（#1144）
     * @return array
     */
    public function rebindPlan(): array
    {
        $plan = $this->app->rebindPlan();
        foreach ($plan['plugins'] as &$plugin) {
            $plugin['icon'] = $this->socialIcon($plugin['icon']);
        }
        unset($plugin);
        return $this->json(data: $plan);
    }

    /**
     * @throws JSONException
     */
    public function setServer(): array
    {
        $server = (int)$_POST['server'];
        $config = config("store");
        $config['server'] = $server;
        $path = BASE_PATH . "/config/store.php";
        setConfig($config, $path);
        Opcache::invalidate($path);
        StoreCache::forget(self::ACCOUNT_CACHES);
        return $this->json(200, "线路切换成功");
    }

    /**
     * @return array
     */
    public function levels(): array
    {
        return $this->json(data: ["list" => $this->app->levels()]);
    }

    /**
     * @return array
     */
    public function bindLevel(): array
    {
        $this->app->bindLevel((int)$_POST['auth_id']);
        StoreCache::forget(self::ACCOUNT_CACHES);
        return $this->json(200, "绑定授权成功");
    }

    /**
     * @return array
     */
    public function service(): array
    {
        //每次整页打开后台都会调（右上角的商店账户）。1 分钟内直接用本地这份，10 分钟内先用旧的、回应送出后再刷新；
        //商店明确回错（例如登录失效）时旧数据作废，连不上时最多再用 1 小时
        $data = StoreCache::remember('service', StoreCache::account(), 60, 600, fn(): array => (array)$this->app->service(), 3600,
            static fn(\Throwable $e): bool => $e instanceof JSONException && $e->getMessage() !== "应用商店请求错误");
        return $this->json(data: StoreProfile::service($data));
    }

    public function profile(): array
    {
        return $this->profileCall("info");
    }

    public function profileNickname(): array
    {
        return $this->profileCall("nickname");
    }

    public function profileAvatar(): array
    {
        return $this->profileCall("avatar");
    }

    public function profileAvatarRemove(): array
    {
        return $this->profileCall("avatarRemove");
    }

    public function profileGithub(): array
    {
        return $this->profileCall("github");
    }

    public function profileGithubUnbind(): array
    {
        return $this->profileCall("githubUnbind");
    }

    public function profileSetPassword(): array
    {
        return $this->profileCall("setPassword");
    }

    private function requirePost(): void
    {
        if ($this->request->method() !== 'POST') {
            throw new JSONException("请求方式不正确");
        }
    }

    /**
     * @throws JSONException
     */
    private function profileCall(string $action): array
    {
        $this->requirePost();
        $data = match ($action) {
            'nickname' => ['nickname' => StoreProfile::nickname($this->request->unsafePost('nickname'))],
            'avatar' => ['image' => StoreProfile::image($this->request->unsafePost('image'))],
            'setPassword' => ['password' => StoreProfile::password($this->request->post('password'))],
            default => []
        };
        $result = $this->app->profile($action, $data);
        //昵称、头像、GitHub、密码改过之后，账户信息里的显示名和头像要重新取
        if ($action !== 'info') {
            StoreCache::forget(['service']);
        }
        return $this->json(200, "ok", StoreProfile::response($action, $result));
    }


    /**
     * @return array
     */
    public function editPassword(): array
    {
        $this->app->editPassword($_POST);
        //勾了「踢除其他登录」时本机也要重新登录
        StoreCache::forget(self::ACCOUNT_CACHES);
        return $this->json();
    }
}