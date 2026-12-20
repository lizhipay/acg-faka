<?php
declare(strict_types=1);

namespace App\Service\Bind;

use App\Util\File;
use App\Util\Http;
use App\Util\StoreProfile;
use App\Util\Str;
use App\Util\Zip;
use GuzzleHttp\Client;
use GuzzleHttp\Cookie\CookieJar;
use GuzzleHttp\Exception\ConnectException;
use GuzzleHttp\Exception\GuzzleException;
use GuzzleHttp\RequestOptions;
use Psr\Http\Message\ResponseInterface;
use Kernel\Annotation\Inject;
use Kernel\Consts\Base;
use Kernel\Exception\JSONException;
use Kernel\Util\Context;
use Kernel\Util\Plugin;
use Kernel\Util\SQL;

/**
 * Class AppService
 * @package App\Service\Impl
 */
class App implements \App\Service\App
{

    #[Inject]
    private Client $client;

    /**
     * 连接（含 TLS 握手）最多等几秒。正常握手 1 秒内完成；卡住的握手几乎不会再成功
     * （开发站所在区网的代理会把约一半的握手拖到第 5 秒整才断开），3 秒就放弃，还来得及换条连接重试一次
     */
    private const CONNECT_TIMEOUT = 3;

    /**
     * 没另外指定时整个请求最多等几秒（连接 + 传输）。商店平时 1～2 秒内回应，这是兜底：再慢也不能一直占着 PHP 进程
     */
    private const TIMEOUT = 20;

    /**
     * 账户、版本、公告这类小请求的总超时
     */
    private const LIGHT = [RequestOptions::CONNECT_TIMEOUT => self::CONNECT_TIMEOUT, RequestOptions::TIMEOUT => 8];

    /**
     * 会改动商店数据的操作（购买、授权、提交插件、登录……）的总超时，给商店多一些处理时间
     */
    private const WRITE = [RequestOptions::CONNECT_TIMEOUT => self::CONNECT_TIMEOUT, RequestOptions::TIMEOUT => 30];

    /**
     * 发往商店的表单请求：补上默认的超时；连接或 TLS 握手就失败、请求一个字节都还没发出去时换条连接再试一次，
     * 这种重试对任何接口都不会造成重复执行
     * @param string $uri
     * @param array $options
     * @return ResponseInterface
     * @throws GuzzleException
     */
    private function send(string $uri, array $options): ResponseInterface
    {
        $options += [RequestOptions::CONNECT_TIMEOUT => self::CONNECT_TIMEOUT, RequestOptions::TIMEOUT => self::TIMEOUT];
        try {
            return $this->client->post(self::APP_URL . $uri, $options);
        } catch (ConnectException $e) {
            $context = $e->getHandlerContext();
            //6 解析域名失败、7 连不上、28 连接阶段超时、35 TLS 握手失败；request_size 为 0 说明请求还没发出去
            if (!in_array((int)($context['errno'] ?? 0), [6, 7, 28, 35], true) || ($context['request_size'] ?? null) !== 0) {
                throw $e;
            }
            return $this->client->post(self::APP_URL . $uri, $options);
        }
    }

    /**
     * @param string $uri
     * @param array $data
     * @param array|null $cookies
     * @param array $options 额外的 Guzzle 请求选项（如超时）
     * @return mixed
     * @throws JSONException
     */
    private function post(string $uri, array $data = [], ?array &$cookies = null, array $options = []): mixed
    {
        $res = $this->postForm($uri, $data, $cookies, $options);
        if ($res['code'] != 200) {
            throw new JSONException($res['msg']);
        }

        return $res['data'];
    }

    private function postForm(string $uri, array $data, ?array &$cookies = null, array $options = []): array
    {
        try {
            $form = [
                "form_params" => $data,
                "verify" => true
            ] + $options;
            if (is_array($cookies)) {
                $form["cookies"] = CookieJar::fromArray([
                    "GOLANG_ID" => $cookies['GOLANG_ID']
                ], parse_url(self::APP_URL)['host']);
            }
            $response = $this->send($uri, $form);
            if ($cookies !== null) {
                $cookie = implode(";", (array)$response->getHeader("Set-Cookie"));
                $explode = explode(";", $cookie);
                $cookies = [];
                foreach ($explode as $item) {
                    $it = explode("=", $item);
                    $cookies[trim((string)$it[0])] = trim((string)$it[1]);
                }
            }
            return (array)json_decode((string)$response->getBody()->getContents(), true);
        } catch (GuzzleException $e) {
            throw new JSONException("应用商店请求错误");
        }
    }

    /**
     * @param string $uri
     * @param array $data
     * @return mixed
     * @throws GuzzleException
     * @throws JSONException
     */
    private function storeRequest(string $uri, array $data = [], array $options = []): mixed
    {
        //没登录过商店时 config/store.php 可能不存在，这时按 appId=0 发，由商店当成未登录
        $store = config("store");
        $data['sign'] = Str::generateSignature($data, (string)($store["app_key"] ?? ""));
        $response = $this->send($uri, [
            "form_params" => $data,
            "headers" => ["appId" => (int)($store['app_id'] ?? 0), "appKey" => _plugin_get_hwid()],
            "verify" => true
        ] + $options);
        $res = (array)json_decode((string)$response->getBody()->getContents(), true);

        if (($res['code'] ?? 0) != 200) {
            throw new JSONException((string)($res['msg'] ?? "应用商店请求错误"));
        }
        return $res['data'] ?? null;
    }

    /**
     * @param string $uri
     * @param array $data
     * @return array|null
     * @throws GuzzleException
     */
    private function storeDownload(string $uri, array $data = []): ?string
    {
        $store = config("store");
        $data['sign'] = Str::generateSignature($data, (string)$store["app_key"]);

        $path = BASE_PATH . "/kernel/Install/OS/";
        if (!is_dir($path)) {
            mkdir($path, 0777, true);
        }
        $fileName = md5((string)time()) . ".zip";
        $fileHandle = fopen($path . $fileName, "w+");
        $response = $this->client->post(self::APP_URL . $uri, [
            "form_params" => $data,
            "verify" => true,
            "headers" => ["appId" => (int)$store['app_id'], "appKey" => _plugin_get_hwid()],
            RequestOptions::SINK => $fileHandle,
            RequestOptions::CONNECT_TIMEOUT => self::CONNECT_TIMEOUT,
            RequestOptions::TIMEOUT => 120
        ]);

        if ($response->getStatusCode() === 200) {
            return $fileName;
        }

        return null;
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function getVersions(): array
    {
        if (Context::get(Base::LOCK) == "") {
            file_put_contents(BASE_PATH . "/kernel/Install/Lock", Str::generateRandStr(32));
        }

        return (array)$this->post("/open/project/version", [
            "key" => "faka",
            "domain" => \App\Util\Client::getDomain(),
            "client_ip" => \App\Util\Client::getAddress()
        ], options: self::LIGHT);
    }

    /**
     * @param string $key
     * @param int $type 插件类型
     * @param int $pluginId
     * @throws GuzzleException
     * @throws JSONException
     * @throws \ReflectionException
     */
    public function installPlugin(string $key, int $type, int $pluginId): void
    {
        if (!preg_match('/^[A-Za-z0-9_-]+$/', $key)) {
            throw new \Kernel\Exception\JSONException("非法的插件标识");
        }
        //默认位置，通用插件
        $pluginPath = BASE_PATH . "/app/Plugin/{$key}/";
        $fileInit = file_exists($pluginPath . "/Config/Info.php");
        if ($type == 1) {
            //支付插件
            $pluginPath = BASE_PATH . "/app/Pay/{$key}/";
            $fileInit = file_exists($pluginPath . "/Config/Info.php");
        } elseif ($type == 2) {
            //网站模板
            $pluginPath = BASE_PATH . "/app/View/User/Theme/{$key}/";
            $fileInit = file_exists($pluginPath . "/Config.php");
        }

        if (!is_dir($pluginPath)) {
            mkdir($pluginPath, 0777, true);
        }

        if ($fileInit) {
            throw new JSONException("该插件已被安装，请勿重复安装");
        }

        $storeDownload = \_plugin_download($pluginId);
        if (!$storeDownload) {
            throw new JSONException(
                ($r = trim((string)($GLOBALS['__acg_err'] ?? ''))) !== ''
                    ? "安装失败：{$r}"
                    : "安装失败，请确认已授权且客户端为最新版本"
            );
        }
        //下载完成，开始安装
        $src = BASE_PATH . "/kernel/Install/OS/{$storeDownload}";
        if (!Zip::unzip($src, $pluginPath)) {
            throw new JSONException("安装失败，请检查是否有写入权限");
        }
        //安装完成，删除src
        unlink($src);
        //同名目录以前装过又卸载时，OPcache 里可能还留着旧文件
        $this->invalidateConfigFiles($pluginPath, $type);
        //判断目标目录是否有install.sqll
        $installSql = $pluginPath . "install.sql";
        if (file_exists($installSql)) {
            $database = config("database");
            SQL::import($installSql, $database['host'], $database['database'], $database['username'], $database['password'], $database['prefix'], isset($database['port']) ? (int)$database['port'] : null);
        }

        if ($type == 0) {
            //安装
            Plugin::runHookState($key, \Kernel\Annotation\Plugin::INSTALL);
        }

        //扩展自带词包：{扩展目录}/Lang/{语言}.json，装完立即入库
        \Kernel\Util\Lang::scanExtensionPacks();
    }

    /**
     * @param string $key
     * @param int $type
     * @param int $pluginId
     * @throws JSONException
     * @throws \ReflectionException
     * @throws \Throwable
     */
    public function updatePlugin(string $key, int $type, int $pluginId): void
    {
        if (!preg_match('/^[A-Za-z0-9_-]+$/', $key)) {
            throw new \Kernel\Exception\JSONException("非法的插件标识");
        }
        //默认位置，通用插件
        $pluginPath = BASE_PATH . "/app/Plugin/{$key}/";
        if ($type == 1) {
            //支付插件
            $pluginPath = BASE_PATH . "/app/Pay/{$key}/";
        } elseif ($type == 2) {
            //网站模板
            $pluginPath = BASE_PATH . "/app/View/User/Theme/{$key}/";
        }
        if (!is_dir($pluginPath)) {
            throw new JSONException("该插件还未安装，请先安装插件后再进行更新");
        }


        $wasRunning = false;
        if ($type == 0) {
            $current = Plugin::getPlugin($key, false);
            $wasRunning = (int)($current[\App\Consts\Plugin::PLUGIN_CONFIG]['STATUS'] ?? 0) === 1;
        }

        $storeDownload = \_plugin_download($pluginId, "update");
        if (!$storeDownload) {
            throw new JSONException(
                ($r = trim((string)($GLOBALS['__acg_err'] ?? ''))) !== ''
                    ? "更新失败：{$r}"
                    : "更新失败，请确认已授权且客户端为最新版本"
            );
        }

        if ($wasRunning) {
            \_plugin_stop($key);
        }

        try {
            //下载完成，开始安装
            $src = BASE_PATH . "/kernel/Install/OS/{$storeDownload}";
            if (!Zip::unzip($src, $pluginPath)) {
                throw new JSONException("更新失败，请检查是否有写入权限");
            }
            //更新完成，删除src
            unlink($src);
            //插件列表、设置页读取这些文件时不再强制废除 OPcache，换了文件要在这里废除，新版本号才会马上出现
            $this->invalidateConfigFiles($pluginPath, $type);
            //判断目标目录是否有update.sql
            $updateSql = $pluginPath . "update.sql";
            if (file_exists($updateSql)) {
                $database = config("database");
                SQL::import($updateSql, $database['host'], $database['database'], $database['username'], $database['password'], $database['prefix'], isset($database['port']) ? (int)$database['port'] : null);
            }

            if ($type == 0) {
                Plugin::runHookState($key, \Kernel\Annotation\Plugin::UPGRADE);
            } elseif ($type == 2) {
                //清空模版缓存
                $viewDir = realpath(BASE_PATH . "/runtime/view/");
                if ($viewDir) {
                    File::delDirectory($viewDir);
                }
            }

            //扩展自带词包可能随升级更新，按文件指纹重新导入变化的部分
            \Kernel\Util\Lang::scanExtensionPacks();

            $files = [BASE_PATH . '/runtime/plugin/store.cache', BASE_PATH . '/runtime/plugin/update.cache'];
            foreach ($files as $file) {
                if (is_file($file)) {
                    unlink($file);
                }
            }
        } catch (\Throwable $e) {
            //更新中途失败：尽力把插件拉回停之前的状态，拉不回也不能掩盖原始错误
            if ($wasRunning) {
                try {
                    \_plugin_start($key);
                } catch (\Throwable $ignored) {
                }
            }
            throw $e;
        }

        //之前在跑的恢复启动；之前没开的保持现状
        if ($wasRunning) {
            try {
                \_plugin_start($key);
            } catch (\Throwable $e) {
                throw new JSONException("插件已更新，但重新启动失败：" . $e->getMessage() . "。请到插件列表手动启动。");
            }
        }
    }

    /**
     * 插件、支付插件、模板的信息与配置文件（列表、设置页会读的那几个）
     * @param string $pluginPath 以 / 结尾
     * @param int $type
     */
    private function invalidateConfigFiles(string $pluginPath, int $type): void
    {
        $files = $type == 2
            ? ['Config.php', 'Setting.php']
            : ['Config/Info.php', 'Config/Submit.php', 'Config/Config.php'];
        \App\Util\Opcache::invalidate(...array_map(static fn(string $file): string => $pluginPath . $file, $files));
    }

    /**
     * 卸载
     * @param string $key
     * @param int $type
     */
    public function uninstallPlugin(string $key, int $type): void
    {
        if (!preg_match('/^[A-Za-z0-9_-]+$/', $key)) {
            throw new \Kernel\Exception\JSONException("非法的插件标识");
        }
        //默认位置，通用插件
        $pluginPath = BASE_PATH . "/app/Plugin/{$key}/";
        if ($type == 1) {
            //支付插件
            $pluginPath = BASE_PATH . "/app/Pay/{$key}/";
        } elseif ($type == 2) {
            //网站模板
            $pluginPath = BASE_PATH . "/app/View/User/Theme/{$key}/";
        }
        if (is_dir($pluginPath)) {
            //开始卸载
            File::delDirectory($pluginPath);
        }

        //连同该扩展带来的词条一起清掉，避免卸载后残留在词库里
        \Kernel\Util\Lang::forgetExtension($key);
    }

    /**
     * @throws GuzzleException
     * @throws JSONException
     */
    public function purchaseRecords(int $pluginId): array
    {
        return $this->storeRequest("/store/records", [
            "plugin_id" => $pluginId
        ]);
    }

    /**
     * @throws GuzzleException
     * @throws JSONException
     */
    public function unbind(int $authId): array
    {
        return $this->storeRequest("/store/unbind", [
            "auth_id" => $authId
        ], self::WRITE);
    }

    /**
     * 一键授权至本机（#1144）：列出「买过、但本机没授权」的插件和本机缺的专业版/企业版，
     * 每一项挑出要转过来的那条授权。只在不会挑错时才自动挑：
     * 只剩一条有效授权，或多条里只有一条的机器指纹就是本机（换了 IP 的同一台机器）。
     * 其余列为「需手动选择」，免得把站长其他网站正在用的授权转走。
     * @throws GuzzleException
     * @throws JSONException
     */
    public function rebindPlan(): array
    {
        //商店回来的指纹是 md5(机器指纹) 末 4 位打码，比对前 28 位
        $mine = substr(md5((string)_plugin_get_hwid()), 0, 28);
        $now = date("Y-m-d H:i:s");
        $pick = static function (array $records) use ($mine, $now): array {
            $alive = array_values(array_filter($records, static function ($record) use ($now): bool {
                $expire = (string)($record['expire_date'] ?? '');
                return $expire === '' || $expire > $now;
            }));
            if (!$alive) {
                return ['reason' => '授权已过期'];
            }
            $same = array_values(array_filter($alive, static fn($record): bool => str_starts_with((string)($record['app_key'] ?? ''), $mine)));
            $chosen = count($alive) === 1 ? $alive[0] : (count($same) === 1 ? $same[0] : null);
            if ($chosen === null) {
                return ['reason' => '有 ' . count($alive) . ' 条授权，无法判断要转移哪一条，请手动选择', 'records' => count($alive)];
            }
            return ['auth_id' => (int)$chosen['id'], 'from' => (string)($chosen['server_ip'] ?? '')];
        };

        $level = null;
        $service = $this->service();
        if (($service['level'] ?? null) === null && !empty($service['is_have_level'])) {
            $levels = $this->levels();
            $levels = is_array($levels['list'] ?? null) ? $levels['list'] : $levels;
            $top = max(array_map(static fn($row): int => (int)($row['level'] ?? 0), $levels ?: [['level' => 0]]));
            $candidates = array_values(array_filter($levels, static fn($row): bool => (int)($row['level'] ?? 0) === $top));
            $level = ['level' => $top, 'name' => $top === 1 ? '企业版' : '专业版'] + $pick($candidates);
        }

        $plugins = [];
        for ($page = 1; $page <= 20; $page++) {
            $result = $this->plugins(["owner" => -1, "group" => 8, "page" => $page, "limit" => 50]);
            $rows = is_array($result['rows'] ?? null) ? $result['rows'] : [];
            foreach ($rows as $row) {
                //和插件列表上的「解绑」按钮同一口径：付费、买过（有未过期授权）、本机没有授权
                if ((float)($row['price'] ?? 0) <= 0 || !empty($row['has']['has']) || empty($row['owned'])) {
                    continue;
                }
                $records = $this->purchaseRecords((int)$row['id']);
                $records = is_array($records['list'] ?? null) ? $records['list'] : $records;
                $plugins[] = [
                    'plugin_id' => (int)$row['id'],
                    'name' => strip_tags((string)($row['plugin_name'] ?? '')),
                    'icon' => (string)($row['icon'] ?? ''),
                ] + $pick(is_array($records) ? $records : []);
            }
            if (count($rows) < 50 || $page * 50 >= (int)($result['count'] ?? 0)) {
                break;
            }
        }

        return ['level' => $level, 'plugins' => $plugins];
    }

    /**
     * @throws GuzzleException
     * @throws JSONException
     */
    public function update(): void
    {
        $versions = $this->getVersions();
        $latestVersion = $versions[0]['version'];
        $localVersion = config("app")['version'];
        if ($latestVersion == $localVersion) {
            throw new JSONException("你已经是最新版本了");
        }

        $vrs = array_reverse($versions);
        $startVersion = 0;

        foreach ($vrs as $index => $vr) {
            if ($vr['version'] == $localVersion) {
                $startVersion = $index;
                break;
            }
        }

        foreach ($vrs as $key => $val) {
            if ($startVersion < $key) {
                //下载完成，写入到本地缓存目录
                $zipPath = BASE_PATH . '/kernel/Install/Update/' . $val['version'];

                //下载更新包
                //更新包可能放在别的下载站：连接多给一些时间，传输最多 10 分钟，不让升级请求无限期挂着
                if (!Http::download($val['update_url'], $zipPath . '/update.zip', options: [
                    RequestOptions::CONNECT_TIMEOUT => 10,
                    RequestOptions::TIMEOUT => 600
                ])) {
                    throw new JSONException("更新包下载失败");
                }

                if (!Zip::unzip($zipPath . '/update.zip', $zipPath)) {
                    throw new JSONException("ZIP解压缩失败，请检查程序是否有写入权限！");
                }

                //升级数据库
                $sql = $zipPath . '/update.sql';

                if (file_exists($sql)) {
                    //导入数据库
                    $database = config("database");
                    SQL::import($sql, $database['host'], $database['database'], $database['username'], $database['password'], $database['prefix'], isset($database['port']) ? (int)$database['port'] : null);
                }

                //升级程序，防止sql等命令错误，通过php代码来执行sql，新增时间：2022/04/07
                $ext = $zipPath . '/update.php';
                if (file_exists($ext)) {
                    require($ext);
                    $class = "\\Version" . str_replace(".", "", $val['version']) . "\\Update";
                    if (!class_exists($class)) {
                        throw new JSONException("更新主类未装载成功，请重试");
                    }
                    $updateObj = new $class();
                    if (!method_exists($updateObj, "handle")) {
                        throw new JSONException("更新子程序不存在，请重试");
                    }
                    $updateObj->handle();
                }

                //升级程序
                try {
                    File::copyDirectory($zipPath . '/file', BASE_PATH);
                } catch (\Exception $e) {
                    throw new JSONException($e->getMessage());
                }

                //升级完成，记录版本号
                setConfig(["version" => $val["version"]], BASE_PATH . "/config/app.php");
            }
        }
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function ad(): array
    {
        return (array)$this->post("/open/project/ad", ["key" => "faka"], options: self::LIGHT);
    }

    /**
     * @throws JSONException
     */
    public function install(): void
    {
        //只是向应用商店登记一次安装，失败无所谓。客户端默认不设超时，商店连不上时
        //会把整个安装请求拖到网关超时，安装页只剩「服务器返回了意外的响应」（#1219）
        $this->post("/open/project/install", ["key" => "faka"], options: [
            RequestOptions::CONNECT_TIMEOUT => 3,
            RequestOptions::TIMEOUT => 5,
        ]);
    }

    /**
     * @param string $type
     * @return array
     * @throws JSONException
     */
    public function captcha(string $type): array
    {
        $cookie = [];
        $result = (array)$this->post("/auth/captcha", [
            "type" => $type
        ], $cookie);
        $result["cookie"] = $cookie;
        return $result;
    }

    /**
     * @param string $username
     * @param string $password
     * @param string $captcha
     * @param array $cookie
     * @return array
     * @throws JSONException
     */
    public function register(string $username, string $password, string $captcha, array $cookie): array
    {
        return (array)$this->post("/auth/register", [
            "captcha" => $captcha,
            "username" => $username,
            "password" => $password
        ], $cookie, self::WRITE);
    }

    /**
     * @throws JSONException
     */
    public function login(string $username, string $password): array
    {
        return (array)$this->post("/auth/login", [
            "username" => $username,
            "password" => $password
        ], options: self::WRITE);
    }

    public function githubTicket(string $originHost): array
    {
        return $this->githubRequest("/auth/github/ticket", ["purpose" => "login", "origin_host" => $originHost]);
    }

    public function githubPoll(string $publicId, string $secret): array
    {
        return $this->githubRequest("/auth/github/poll", ["public_id" => $publicId, "secret" => $secret]);
    }

    private function githubRequest(string $uri, array $data): array
    {
        try {
            $res = $this->postForm($uri, $data, options: [
                RequestOptions::ALLOW_REDIRECTS => false,
                RequestOptions::CONNECT_TIMEOUT => 3,
                RequestOptions::TIMEOUT => 6
            ]);
        } catch (\Throwable) {
            throw new JSONException("应用商店请求错误");
        }
        return $this->githubResponse($res, $data['secret'] ?? '');
    }

    private function githubResponse(array $res, mixed ...$sensitive): array
    {
        if (!isset($res['code'])) {
            throw new JSONException("应用商店暂时无法连接", self::SOCIAL_UNAVAILABLE);
        }
        if (!in_array($res['code'], [200, '200'], true)) {
            $sensitive[] = $res['data']['secret'] ?? '';
            $sensitive[] = $res['data']['key'] ?? '';
            $msg = StoreProfile::message($res['msg'] ?? '', ...$sensitive);
            throw new JSONException($msg !== '' ? $msg : "应用商店请求错误");
        }
        return is_array($res['data'] ?? null) ? $res['data'] : [];
    }

    /**
     * @throws GuzzleException
     * @throws JSONException
     */
    public function plugins(array $data, array $options = []): array
    {
        return $this->storeRequest("/store/plugins", $data, $options);
    }

    /**
     * @throws GuzzleException
     * @throws JSONException
     */
    public function authors(): array
    {
        return (array)$this->storeRequest("/store/authors", [], self::LIGHT);
    }

    /**
     * @param int $limit
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function recommend(int $limit): array
    {
        //控制台每次打开都会调：商店慢或连不上时要尽快放弃，不能拖住这个请求
        return (array)$this->storeRequest("/store/recommend", ["limit" => $limit], [
            RequestOptions::CONNECT_TIMEOUT => 3,
            RequestOptions::TIMEOUT => 6
        ]);
    }

    /**
     * 插件互动：签名与 storeRequest 相同，但把「旧版商店没有这组接口、连不上、回的不是 JSON」统一成
     * SOCIAL_UNAVAILABLE，前端据此安静降级，不把这类错误当成业务提示弹给站长
     * @param string $action
     * @param array $data
     * @param bool $quick
     * @return array
     * @throws JSONException
     */
    public function social(string $action, array $data = [], bool $quick = false): array
    {
        if (!in_array($action, ['stats', 'detail', 'comments', 'replies', 'comment', 'delete', 'like', 'rate', 'pin', 'resolve', 'notices', 'noticeRead', 'authorSummary', 'storefront', 'upload', 'imageRemove'], true)) {
            throw new JSONException("参数错误");
        }
        //上传截图要经过商店重新编码，给足时间
        if ($action === 'upload') {
            return $this->socialRequest("/store/social/upload", $data, 5, 25);
        }
        return $this->socialRequest("/store/social/" . $action, $data, $quick ? 3 : 5, $quick ? 6 : 15);
    }

    /**
     * @throws JSONException
     */
    public function profile(string $action, array $data = []): array
    {
        $github = in_array($action, ['githubTicket', 'github', 'githubUnbind', 'setPassword'], true);
        if (!$github && !in_array($action, ['info', 'nickname', 'avatar', 'avatarRemove'], true)) {
            throw new JSONException("参数错误");
        }
        return $this->socialRequest("/store/profile/" . $action, $data, 5, 20, $github);
    }

    private function socialRequest(string $uri, array $data, int $connectTimeout, int $timeout, bool $github = false): array
    {
        $store = config("store");
        $data['sign'] = Str::generateSignature($data, (string)($store["app_key"] ?? ""));
        try {
            $headers = ["appId" => (int)($store['app_id'] ?? 0), "appKey" => _plugin_get_hwid()];
            $response = $this->send($uri, [
                "form_params" => $data,
                "headers" => $headers,
                "verify" => true,
                RequestOptions::CONNECT_TIMEOUT => $connectTimeout,
                RequestOptions::TIMEOUT => $timeout
            ] + ($github ? [RequestOptions::ALLOW_REDIRECTS => false] : []));
            $res = json_decode((string)$response->getBody()->getContents(), true);
        } catch (\Throwable) {
            $res = null;
        }
        if (!is_array($res) || !isset($res['code'])) {
            throw new JSONException("应用商店暂时无法连接", self::SOCIAL_UNAVAILABLE);
        }
        if ($github) {
            return $this->githubResponse($res, $data['password'] ?? '', $store['app_key'] ?? '', $headers['appKey'], $data['sign']);
        }
        if ((int)$res['code'] !== 200) {
            $msg = is_scalar($res['msg'] ?? null) ? trim((string)$res['msg']) : '';
            throw new JSONException($msg !== '' ? mb_substr($msg, 0, 200) : "应用商店请求错误");
        }
        return is_array($res['data'] ?? null) ? $res['data'] : [];
    }

    /**
     * @param array $data
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function developerPlugins(array $data): array
    {
        return $this->storeRequest("/developer/plugins", $data);
    }

    /**
     * 开发者中心各状态的插件数：每种筛选向商店要 1 条、只取总数，几个请求同时发出
     * @param array $filters 名称 => 筛选条件（与开发者插件列表的搜索参数相同）
     * @return array 名称 => 数量
     * @throws JSONException
     */
    public function developerCounts(array $filters): array
    {
        $store = config("store");
        $headers = ["appId" => (int)($store['app_id'] ?? 0), "appKey" => _plugin_get_hwid()];
        $promises = [];
        foreach ($filters as $name => $filter) {
            $data = ["page" => 1, "limit" => 1] + $filter;
            $data['sign'] = Str::generateSignature($data, (string)($store["app_key"] ?? ""));
            $promises[$name] = $this->client->postAsync(self::APP_URL . "/developer/plugins", [
                "form_params" => $data,
                "headers" => $headers,
                "verify" => true
            ] + self::LIGHT);
        }
        $counts = [];
        foreach (\GuzzleHttp\Promise\Utils::settle($promises)->wait() as $name => $result) {
            $res = ($result['state'] ?? '') === 'fulfilled' ? json_decode((string)$result['value']->getBody(), true) : null;
            if (!is_array($res) || !isset($res['code'])) {
                throw new JSONException("应用商店暂时无法连接");
            }
            if ((int)$res['code'] !== 200) {
                $msg = is_scalar($res['msg'] ?? null) ? trim((string)$res['msg']) : '';
                throw new JSONException($msg !== '' ? mb_substr($msg, 0, 200) : "应用商店请求错误");
            }
            if (!is_numeric($res['data']['count'] ?? null)) {
                throw new JSONException("应用商店请求错误");
            }
            $counts[$name] = max(0, (int)$res['data']['count']);
        }
        return $counts;
    }


    /**
     * @param array $data
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function developerCreatePlugin(array $data): array
    {
        return $this->storeRequest("/developer/create", $data, self::WRITE);
    }

    /**
     * @throws GuzzleException
     * @throws JSONException
     */
    public function purchase(int $type, int $pluginId, int $payType): array
    {
        return $this->storeRequest("/store/purchase", [
            "type" => $type,
            "payType" => $payType,
            "plugin_id" => $pluginId,
            "return" => \App\Util\Client::getUrl() . "/admin/store/home"
        ], self::WRITE);
    }

    /**
     * @param array $data
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function developerCreateKit(array $data): array
    {
        return $this->storeRequest("/developer/createKit", $data, self::WRITE);
    }


    /**
     * @throws GuzzleException
     * @throws JSONException
     */
    public function developerDeletePlugin(array $data): array
    {
        return $this->storeRequest("/developer/deletePlugin", $data, self::WRITE);
    }

    /**
     * @param array $data
     * @return array
     * @throws JSONException
     */
    public function upload(array $data): array
    {
        try {
            //插件包可能有几十 MB：连接照常 3 秒，传输给足 5 分钟，但不能没有上限
            $form = [
                "multipart" => $data,
                "verify" => true,
                RequestOptions::CONNECT_TIMEOUT => self::CONNECT_TIMEOUT,
                RequestOptions::TIMEOUT => 300
            ];
            $response = $this->client->post(self::APP_URL . "/open/project/upload", $form);
            $res = (array)json_decode((string)$response->getBody()->getContents(), true);
        } catch (GuzzleException $e) {
            throw new JSONException("应用商店连接失败");
        }
        if ($res['code'] != 200) {
            throw new JSONException($res['msg']);
        }
        return $res['data'];
    }

    /**
     * @param array $data
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function developerUpdatePlugin(array $data): array
    {
        return $this->storeRequest("/developer/createUpdate", $data, self::WRITE);
    }

    /**
     * @param array $data
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function developerPluginPriceSet(array $data): array
    {
        return $this->storeRequest("/developer/priceSet", $data, self::WRITE);
    }

    /**
     * @param array $data
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function developerDescriptionSet(array $data): array
    {
        //商店会先过一遍内容审核，给足时间；连不上时也别一直挂着
        return (array)$this->storeRequest("/developer/descriptionSet", $data, [
            RequestOptions::CONNECT_TIMEOUT => 5,
            RequestOptions::TIMEOUT => 30
        ]);
    }

    /**
     * 商店要求先确认（对方已经有这个插件的授权）时保留成 code 409，其余失败照 storeRequest 只带商店的原话
     * @param array $data
     * @return array
     * @throws JSONException
     */
    public function developerGrant(array $data): array
    {
        $store = config("store");
        $data['sign'] = Str::generateSignature($data, (string)($store["app_key"] ?? ""));
        try {
            $response = $this->client->post(self::APP_URL . "/developer/grant", [
                "form_params" => $data,
                "headers" => ["appId" => (int)($store['app_id'] ?? 0), "appKey" => _plugin_get_hwid()],
                "verify" => true,
                RequestOptions::CONNECT_TIMEOUT => 5,
                RequestOptions::TIMEOUT => 20
            ]);
            $res = json_decode((string)$response->getBody()->getContents(), true);
        } catch (\Throwable) {
            throw new JSONException("应用商店暂时无法连接");
        }
        if (!is_array($res) || !isset($res['code'])) {
            throw new JSONException("应用商店暂时无法连接");
        }
        if ((int)$res['code'] === 200) {
            return is_array($res['data'] ?? null) ? $res['data'] : [];
        }
        $msg = is_scalar($res['msg'] ?? null) ? mb_substr((string)$res['msg'], 0, 200) : '';
        if ((int)$res['code'] === 409 || preg_match('/已經擁有|已经拥有/u', $msg)) {
            throw new JSONException($msg !== '' ? $msg : "对方已经拥有这个插件的授权", 409);
        }
        throw new JSONException($msg !== '' ? $msg : "应用商店请求错误");
    }

    /**
     * @param array $data
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function developerGrants(array $data): array
    {
        return (array)$this->storeRequest("/developer/grants", $data, [
            RequestOptions::CONNECT_TIMEOUT => 5,
            RequestOptions::TIMEOUT => 15
        ]);
    }

    /**
     * @param array $data
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function developerGrantRevoke(array $data): array
    {
        return (array)$this->storeRequest("/developer/grantRevoke", $data, [
            RequestOptions::CONNECT_TIMEOUT => 5,
            RequestOptions::TIMEOUT => 15
        ]);
    }

    /**
     * @param array $data
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function developerPrivateSet(array $data): array
    {
        return (array)$this->storeRequest("/developer/privateSet", $data, [
            RequestOptions::CONNECT_TIMEOUT => 5,
            RequestOptions::TIMEOUT => 15
        ]);
    }

    /**
     * 开发者提现：签名与 storeRequest 相同；商店没有这组接口回 WITHDRAW_UNSUPPORTED，
     * 连不上或回的不是 JSON 回 WITHDRAW_UNAVAILABLE，商店拒绝时带上商店的错误码与原话
     * @param string $action
     * @param array $data
     * @return array
     * @throws JSONException
     */
    public function withdraw(string $action, array $data = []): array
    {
        if (!in_array($action, ['withdrawInfo', 'withdrawBind', 'withdrawQuote', 'withdrawApply', 'withdrawList'], true)) {
            throw new JSONException("参数错误");
        }
        $store = config("store");
        $data['sign'] = Str::generateSignature($data, (string)($store["app_key"] ?? ""));
        try {
            $response = $this->client->post(self::APP_URL . "/developer/" . $action, [
                "form_params" => $data,
                "headers" => ["appId" => (int)($store['app_id'] ?? 0), "appKey" => _plugin_get_hwid()],
                "verify" => true,
                "http_errors" => false,
                RequestOptions::CONNECT_TIMEOUT => 5,
                //报价时商店可能要先去取汇率（最多十几秒）
                RequestOptions::TIMEOUT => in_array($action, ['withdrawQuote', 'withdrawInfo'], true) ? 30 : 20
            ]);
            $status = $response->getStatusCode();
            $res = json_decode((string)$response->getBody()->getContents(), true);
        } catch (\Throwable) {
            throw new JSONException("应用商店暂时无法连接", self::WITHDRAW_UNAVAILABLE);
        }
        if ($status === 404) {
            throw new JSONException("应用商店暂未开放提现", self::WITHDRAW_UNSUPPORTED);
        }
        if (!is_array($res) || !isset($res['code'])) {
            throw new JSONException("应用商店暂时无法连接", self::WITHDRAW_UNAVAILABLE);
        }
        if ((int)$res['code'] !== 200) {
            $msg = is_scalar($res['msg'] ?? null) ? trim((string)$res['msg']) : '';
            $code = (int)$res['code'];
            //只转发商店提现接口自己的错误码（4xxxx/5xxxx），其余一律当一般错误；42002/42003 是核心前端的二次验证码，不能转
            $forward = $code >= 40000 && $code <= 59999 && !in_array($code, [42002, 42003], true);
            throw new JSONException($msg !== '' ? mb_substr($msg, 0, 200) : "应用商店请求错误", $forward ? $code : 0);
        }
        return is_array($res['data'] ?? null) ? $res['data'] : [];
    }

    /**
     * @param int $authId
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function bindLevel(int $authId): array
    {
        return $this->storeRequest("/store/bindLevel", ["auth_id" => $authId], self::WRITE);
    }


    /**
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function levels(): array
    {
        return $this->storeRequest("/store/levels");
    }

    /**
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function service(): array
    {
        return $this->storeRequest("/store/service", [], self::LIGHT);
    }


    /**
     * @param array $data
     * @return array
     * @throws GuzzleException
     * @throws JSONException
     */
    public function editPassword(array $data): array
    {
        return $this->storeRequest("/store/editPassword", $data, self::WRITE);
    }
}