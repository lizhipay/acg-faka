<?php
declare(strict_types=1);

namespace App\Controller\Admin\Api;


use App\Controller\Base\API\Manage;
use App\Entity\Query\Get;
use App\Interceptor\ManageSession;
use App\Interceptor\Owner;
use App\Model\ManageLog;
use App\Model\PriceTemplate;
use App\Model\Shared;
use App\Service\Image;
use App\Service\Query;
use App\Util\Date;
use App\Util\Ini;
use App\Util\Str;
use Illuminate\Database\Capsule\Manager as DB;
use Kernel\Annotation\Inject;
use Kernel\Annotation\Interceptor;
use Kernel\Context\Interface\Request;
use Kernel\Exception\JSONException;
use Kernel\Waf\Filter;

//对接店铺=上游货源凭据(app_key)配置，改域名会外带真实密钥，收敛到站长(type==0)本人（F-12，联动 F-29）
#[Interceptor([ManageSession::class, Owner::class], Interceptor::TYPE_API)]
class Store extends Manage
{

    private const REMOTE_ITEM_TREE_LIMIT = 10000;
    private const CATEGORY_MODE_LOCAL = 0;
    private const CATEGORY_MODE_REMOTE = 1;
    /** 同步远端商品单批的时间预算（秒），远低于 nginx / CDN 常见的 60~100 秒超时（#1213） */
    private const SYNC_BATCH_SECONDS = 15;
    private const SYNC_BATCH_LIMIT = 200;

    private ?\HTMLPurifier $remoteContentPurifier = null;

    #[Inject]
    private Query $query;

    #[Inject]
    private \App\Service\Shared $shared;

    #[Inject]
    private Image $image;

    /**
     * @param mixed $value
     * @return int
     * @throws JSONException
     */
    private function sharedId(mixed $value): int
    {
        if ($value === null || $value === '') {
            return 0;
        }
        if (!is_scalar($value) || !preg_match('/^\d+$/D', trim((string)$value))) {
            throw new JSONException('共享店铺 ID 格式不正确');
        }
        $id = (int)$value;
        if ($id < 1 || $id > 4294967295) {
            throw new JSONException('共享店铺 ID 超出有效范围');
        }
        return $id;
    }

    /**
     * Validate and normalize the remote store base URL before it is used by
     * the shared-store client. Credentials and URL fragments must never be
     * accepted as part of the persisted address.
     *
     * @param mixed $value
     * @return string
     * @throws JSONException
     */
    private function sharedDomain(mixed $value): string
    {
        if (!is_scalar($value)) {
            throw new JSONException('店铺地址格式不正确');
        }
        $domain = trim((string)$value);
        if ($domain === '' || strlen($domain) > 128 || preg_match('/[\x00-\x20\x7F\\\\]/', $domain)) {
            throw new JSONException('店铺地址必须是 128 个字符以内的 HTTP(S) 地址');
        }

        $parts = parse_url($domain);
        if (
            !is_array($parts)
            || !isset($parts['scheme'], $parts['host'])
            || !in_array(strtolower((string)$parts['scheme']), ['http', 'https'], true)
            || isset($parts['user'])
            || isset($parts['pass'])
            || isset($parts['query'])
            || isset($parts['fragment'])
        ) {
            throw new JSONException('店铺地址必须是完整的 HTTP(S) 地址，且不能包含账号、查询参数或锚点');
        }

        $host = trim((string)$parts['host'], '[]');
        $isIp = filter_var($host, FILTER_VALIDATE_IP) !== false;
        $isHostname = preg_match(
            '/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/iD',
            $host
        ) === 1;
        if (!$isIp && !$isHostname) {
            throw new JSONException('店铺地址中的域名或 IP 不正确');
        }

        $port = isset($parts['port']) ? (int)$parts['port'] : null;
        if ($port !== null && ($port < 1 || $port > 65535)) {
            throw new JSONException('店铺地址端口不正确');
        }

        $path = (string)($parts['path'] ?? '');
        $decodedPath = rawurldecode($path);
        if (
            preg_match('/[\x00-\x20\x7F\\\\]/', $decodedPath)
            || preg_match('~(?:^|/)(?:\.{1,2})(?:/|$)~', $decodedPath)
        ) {
            throw new JSONException('店铺地址路径不正确');
        }
        $path = $path === '/' ? '' : rtrim($path, '/');

        $scheme = strtolower((string)$parts['scheme']);
        $normalizedHost = str_contains($host, ':') ? "[{$host}]" : strtolower($host);
        $normalized = $scheme . '://' . $normalizedHost . ($port === null ? '' : ":{$port}") . $path;
        if (strlen($normalized) > 128 || filter_var($normalized, FILTER_VALIDATE_URL) === false) {
            throw new JSONException('店铺地址格式不正确');
        }
        return $normalized;
    }

    /**
     * @param mixed $value
     * @return string
     * @throws JSONException
     */
    private function sharedAppId(mixed $value): string
    {
        if (!is_scalar($value)) {
            throw new JSONException('商户 ID 格式不正确');
        }
        $appId = trim((string)$value);
        if (!preg_match('/^[A-Za-z0-9._:@-]{1,32}$/D', $appId)) {
            throw new JSONException('商户 ID 必须是 1–32 位字母、数字或 . _ : @ -');
        }
        return $appId;
    }

    /**
     * @param mixed $value
     * @return string
     * @throws JSONException
     */
    private function sharedAppKey(mixed $value): string
    {
        if (!is_scalar($value)) {
            throw new JSONException('商户密钥格式不正确');
        }
        $appKey = (string)$value;
        if (preg_match('/^[^\s\x00-\x1F\x7F]{1,64}$/uD', $appKey) !== 1) {
            throw new JSONException('商户密钥必须是 1–64 位且不能包含空白或控制字符');
        }
        return $appKey;
    }

    /**
     * Normalize the identity fields returned by a remote shared store before
     * they are persisted or rendered in either admin layout.
     *
     * @return array{name: string, balance: float}
     * @throws JSONException
     */
    private function sharedConnectResult(mixed $connect): array
    {
        if (!is_array($connect) || !is_scalar($connect['shopName'] ?? null) || !is_numeric($connect['balance'] ?? null)) {
            throw new JSONException('远端店铺返回的数据格式不正确');
        }

        $name = trim(strip_tags((string)$connect['shopName']));
        $nameLength = function_exists('mb_strlen') ? mb_strlen($name, 'UTF-8') : strlen($name);
        $balance = (float)$connect['balance'];
        if ($name === '' || $nameLength > 128 || preg_match('/[\x00-\x1F\x7F]/u', $name)) {
            throw new JSONException('远端店铺名称格式不正确');
        }
        if (!is_finite($balance) || $balance < 0 || $balance > 999999999999.99) {
            throw new JSONException('远端店铺余额格式不正确');
        }
        return ['name' => $name, 'balance' => round($balance, 2)];
    }

    /**
     * @return int[]
     * @throws JSONException
     */
    private function sharedIds(mixed $value): array
    {
        if (!is_array($value) || $value === []) {
            throw new JSONException('请至少选择一个共享店铺');
        }
        $ids = [];
        foreach ($value as $candidate) {
            $id = $this->sharedId($candidate);
            if ($id < 1) {
                throw new JSONException('共享店铺 ID 格式不正确');
            }
            $ids[$id] = $id;
        }
        $ids = array_values($ids);
        if (count($ids) > 100) {
            throw new JSONException('单次最多移除 100 个共享店铺');
        }
        sort($ids, SORT_NUMERIC);
        return $ids;
    }

    /**
     * @return resource|null 已有任务持锁时返回 null
     * @throws JSONException
     */
    private function tryAcquireSyncLock(int $id)
    {
        if ($id < 1 || !is_dir(BASE_PATH . '/runtime')) {
            throw new JSONException('同步任务锁初始化失败');
        }
        $handle = @fopen(BASE_PATH . "/runtime/shared-store-sync-{$id}.lock", 'c');
        if ($handle === false) {
            throw new JSONException('同步任务锁初始化失败');
        }
        if (!@flock($handle, LOCK_EX | LOCK_NB)) {
            fclose($handle);
            return null;
        }
        return $handle;
    }

    /**
     * @return resource
     * @throws JSONException
     */
    private function acquireSyncLock(int $id)
    {
        return $this->tryAcquireSyncLock($id) ?? throw new JSONException('该店铺已有同步或维护任务正在执行，请稍后重试');
    }

    private function syncProgressPath(int $id): string
    {
        return BASE_PATH . "/runtime/shared-store-sync-{$id}.json";
    }

    /**
     * 分批同步的进度（#1213）。cursor 是最后处理完的商品 ID；current 是正在处理的商品，
     * 处理完清零——锁空着它却不是 0，说明上一个请求死在这个商品上了。
     */
    private function syncProgress(int $id): ?array
    {
        $raw = @file_get_contents($this->syncProgressPath($id));
        $data = is_string($raw) ? json_decode($raw, true) : null;
        if (!is_array($data)) {
            return null;
        }
        $progress = [];
        foreach (['total', 'cursor', 'processed', 'success', 'failed', 'current', 'started_at', 'updated_at'] as $key) {
            $value = $data[$key] ?? 0;
            $progress[$key] = is_int($value) && $value > 0 ? $value : 0;
        }
        $progress['done'] = ($data['done'] ?? false) === true;
        return $progress;
    }

    /**
     * @throws JSONException
     */
    private function saveSyncProgress(int $id, array $progress): void
    {
        $path = $this->syncProgressPath($id);
        $temp = $path . '.tmp';
        if (@file_put_contents($temp, json_encode($progress)) === false || !@rename($temp, $path)) {
            @unlink($temp);
            throw new JSONException('同步进度写入失败，请检查 runtime 目录权限');
        }
    }

    private function syncProgressView(?array $progress): ?array
    {
        if ($progress === null) {
            return null;
        }
        return [
            'total' => $progress['total'],
            'processed' => $progress['processed'],
            'success' => $progress['success'],
            'failed' => $progress['failed'],
            'done' => $progress['done'],
            'started_at' => $progress['started_at'],
            'updated_at' => $progress['updated_at']
        ];
    }

    /** @param resource $handle */
    private function releaseSyncLock($handle): void
    {
        if (!is_resource($handle)) {
            return;
        }
        @flock($handle, LOCK_UN);
        fclose($handle);
    }

    /**
     * Return only the fields needed by the tree picker. Full remote product
     * records are never sent back to the browser and therefore cannot be
     * modified client-side before import.
     *
     * @throws JSONException
     */
    private function remoteItemTree(mixed $groups, int &$skippedItems): array
    {
        if (!is_array($groups) || count($groups) > 200) {
            throw new JSONException('远端商品分类数据格式不正确或数量过多');
        }

        $skippedItems = 0;
        $result = [];
        $total = 0;
        $seenIds = [];
        $seenCodes = [];
        foreach ($groups as $group) {
            if (!is_array($group) || !is_scalar($group['name'] ?? null) || !is_array($group['children'] ?? null)) {
                throw new JSONException('远端商品分类结构不正确');
            }
            $name = $this->remoteName($group['name'], 128, '商品分类名称');

            $children = [];
            foreach ($group['children'] as $item) {
                try {
                    if (!is_array($item)) {
                        throw new JSONException('远端商品记录格式不正确');
                    }
                    $id = $this->positiveRemoteItemId($item['id'] ?? null);
                    $code = $this->remoteItemCode($item['code'] ?? $item['id'] ?? null);
                    $itemName = $this->remoteName($item['name'] ?? null, 255, '商品名称');
                    if (isset($seenIds[$id]) || isset($seenCodes[$code])) {
                        throw new JSONException('远端商品 ID 或编号重复');
                    }
                } catch (JSONException) {
                    $skippedItems++;
                    continue;
                }

                if ($total >= self::REMOTE_ITEM_TREE_LIMIT) {
                    throw new JSONException('远端商品数量超过单次可展示上限 ' . self::REMOTE_ITEM_TREE_LIMIT);
                }
                $seenIds[$id] = true;
                $seenCodes[$code] = true;
                $children[] = ['id' => $id, 'name' => $itemName, 'code' => $code];
                $total++;
            }
            $result[] = ['id' => 0, 'name' => $name, 'children' => $children];
        }
        return $result;
    }

    /**
     * 远端「名称」类文本的归一与校验：**去标签 → 折叠控制字符/空白 → trim → 量长度**。
     *
     * 商品树（列表）与入库以前各写了一套，口径正好相反：树是 `strip_tags` **之后**量
     * 长度，入库是把**原始串**（含 HTML）丢给 remoteText 量。于是给商品名套彩色
     * HTML 的上游（`<span style="background-image:linear-gradient(...);-webkit-...">名字</span>`
     * 光包装就两百多字符）会出现「列表里能选、点入库全部报 name 内容不正确」——
     * 3.7.0 对接 3.0 的线上报障就是这个。名称只有一套口径，两边都必须走这里。
     *
     * 控制字符与空白折叠**不带 /u**：非法 UTF-8 会让带 /u 的 preg_replace 直接返回
     * null，整个名字变空串。ASCII 控制字节不可能出现在合法 UTF-8 的多字节序列里，
     * 按字节替换是安全的。合法性另外用 mb_check_encoding 显式判，免得脏字节流到
     * utf8mb4 列上炸成一条看不懂的数据库错误。
     *
     * @throws JSONException
     */
    private function remoteName(mixed $value, int $max, string $label): string
    {
        if (!is_scalar($value)) {
            throw new JSONException("远端{$label}格式不正确");
        }

        $text = trim((string)preg_replace(['/[\x00-\x1F\x7F]+/', '/\s+/'], ' ', strip_tags((string)$value)));

        if ($text === '') {
            throw new JSONException("远端{$label}不能为空");
        }
        if (!mb_check_encoding($text, 'UTF-8')) {
            throw new JSONException("远端{$label}不是合法的 UTF-8 文本");
        }

        $length = mb_strlen($text, 'UTF-8');
        if ($length > $max) {
            throw new JSONException("远端{$label}过长（去除 HTML 标签后 {$length} 字，上限 {$max} 字）");
        }

        return $text;
    }

    /** @throws JSONException */
    private function positiveRemoteItemId(mixed $value): int
    {
        if (is_int($value)) {
            $id = $value;
        } elseif (is_string($value) && ctype_digit(trim($value))) {
            $id = (int)trim($value);
        } else {
            throw new JSONException('远端商品 ID 格式不正确');
        }
        if ($id < 1 || $id > 4294967295) {
            throw new JSONException('远端商品 ID 超出有效范围');
        }
        return $id;
    }

    /** @throws JSONException */
    private function remoteItemCode(mixed $value): string
    {
        if (!is_scalar($value)) {
            throw new JSONException('远端商品编号格式不正确');
        }
        $code = trim((string)$value);
        if ($code === '' || strlen($code) > 64 || preg_match('/[\x00-\x20\x7F]/', $code)) {
            throw new JSONException('远端商品编号必须是 1–64 位且不能包含空白或控制字符');
        }
        return $code;
    }

    /** @throws JSONException */
    private function binaryFlag(mixed $value, string $label): int
    {
        if (!is_scalar($value) || !in_array((string)$value, ['0', '1'], true)) {
            throw new JSONException("{$label}参数不正确");
        }
        return (int)$value;
    }

    /** @throws JSONException */
    private function remoteCategoryName(mixed $value): string
    {
        if (!is_scalar($value)) {
            throw new JSONException('远端商品分类名称格式不正确');
        }
        $name = trim((string)$value);
        if (
            $name === ''
            || !mb_check_encoding($name, 'UTF-8')
            || mb_strlen($name, 'UTF-8') > 128
            || preg_match('/[\x00-\x1F\x7F]/u', $name)
            || strip_tags($name) !== $name
        ) {
            throw new JSONException('远端商品分类名称不正确');
        }
        return $name;
    }

    /**
     * Resolve the destination category while the caller's transaction is
     * active. New remote categories are serialized through the first shared
     * store row, then checked again so concurrent imports cannot create the
     * same system category twice.
     *
     * @throws JSONException
     */
    private function importCategory(
        int $categoryMode,
        int $categoryId,
        ?string $remoteCategoryName,
        string $date,
        bool &$created
    ): \App\Model\Category
    {
        $created = false;
        if ($categoryMode === self::CATEGORY_MODE_LOCAL) {
            $category = \App\Model\Category::query()
                ->where('owner', 0)
                ->where('id', $categoryId)
                ->lockForUpdate()
                ->first();
            if (!$category) {
                throw new JSONException('商品分类不存在或不属于系统');
            }
            return $category;
        }

        $existing = \App\Model\Category::query()
            ->where('owner', 0)
            ->where('name', $remoteCategoryName)
            ->orderBy('id')
            ->first(['id']);
        if ($existing) {
            $category = \App\Model\Category::query()
                ->where('owner', 0)
                ->where('name', $remoteCategoryName)
                ->whereKey((int)$existing->id)
                ->lockForUpdate()
                ->first();
            if ($category) {
                return $category;
            }
        }

        Shared::query()->orderBy('id')->lockForUpdate()->first(['id']);
        $category = \App\Model\Category::query()
            ->where('owner', 0)
            ->where('name', $remoteCategoryName)
            ->orderBy('id')
            ->lockForUpdate()
            ->first();
        if ($category) {
            return $category;
        }

        $category = new \App\Model\Category();
        $category->name = $remoteCategoryName;
        $category->sort = 0;
        $category->create_time = $date;
        $category->owner = 0;
        $category->status = 1;
        $category->hide = 0;
        $category->pid = null;
        if (!$category->save()) {
            throw new JSONException('远端商品分类创建失败');
        }
        $created = true;
        return $category;
    }

    /** @throws JSONException */
    private function remoteText(array $item, string $field, int $maxLength, bool $required = false): string
    {
        if (isset($item[$field]) && !is_scalar($item[$field])) {
            throw new JSONException("远端商品字段 {$field} 格式不正确");
        }
        $value = trim((string)($item[$field] ?? ''));
        //三种失败分开报：这条报错是站长排障时唯一的线索，"内容不正确"什么也没说，
        //上一次线上报障（3.7.0 对接 3.0）就是靠不出这句话才查了半天
        if ($required && $value === '') {
            throw new JSONException("远端商品字段 {$field} 不能为空");
        }
        $length = mb_strlen($value, 'UTF-8');
        if ($length > $maxLength) {
            throw new JSONException("远端商品字段 {$field} 过长（{$length} 字，上限 {$maxLength} 字）");
        }
        if (preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', $value)) {
            throw new JSONException("远端商品字段 {$field} 含控制字符");
        }
        return $value;
    }

    /** @throws JSONException */
    private function remoteInteger(array $item, string $field, int $min, int $max, int $default = 0): int
    {
        $value = $item[$field] ?? $default;
        if (is_int($value)) {
            $integer = $value;
        } elseif (is_string($value) && preg_match('/^-?\d+$/D', trim($value))) {
            $integer = (int)trim($value);
        } elseif (is_float($value) && floor($value) === $value) {
            $integer = (int)$value;
        } else {
            throw new JSONException("远端商品字段 {$field} 必须是整数");
        }
        if ($integer < $min || $integer > $max) {
            throw new JSONException("远端商品字段 {$field} 超出有效范围");
        }
        return $integer;
    }

    /** @throws JSONException */
    private function remoteAmount(array $item, string $field, float $max = 99999999.99, float $default = 0): float
    {
        $value = $item[$field] ?? $default;
        if (!is_numeric($value)) {
            throw new JSONException("远端商品字段 {$field} 必须是数字");
        }
        $amount = (float)$value;
        if (!is_finite($amount) || $amount < 0 || $amount > $max) {
            throw new JSONException("远端商品字段 {$field} 超出有效范围");
        }
        return $amount;
    }

    /** @throws JSONException */
    private function remoteWidget(mixed $widget): string
    {
        if (is_string($widget)) {
            if (strlen($widget) > 65535) {
                throw new JSONException('远端商品控件配置过大');
            }
            $widgets = json_decode($widget, true);
            $validJson = json_last_error() === JSON_ERROR_NONE;
        } elseif (is_array($widget)) {
            $widgets = $widget;
            $validJson = true;
        } else {
            throw new JSONException('远端商品控件配置格式不正确');
        }
        if (!$validJson || !is_array($widgets) || count($widgets) > 32) {
            throw new JSONException('远端商品控件配置不是有效 JSON 或数量过多');
        }

        $clean = [];
        foreach ($widgets as $entry) {
            if (!is_array($entry)) {
                throw new JSONException('远端商品控件字段格式不正确');
            }
            $name = is_scalar($entry['name'] ?? null) ? trim((string)$entry['name']) : '';
            $type = is_scalar($entry['type'] ?? null) ? trim((string)$entry['type']) : '';
            if (!preg_match('/^[A-Za-z][A-Za-z0-9_]{0,31}$/D', $name) || !in_array($type, ['text', 'password', 'number', 'select', 'checkbox', 'radio', 'textarea'], true)) {
                throw new JSONException('远端商品控件名称或类型不正确');
            }
            $plain = static function (mixed $value, int $max, string $label): string {
                if (!is_scalar($value)) {
                    throw new JSONException("远端商品控件{$label}格式不正确");
                }
                $text = trim(strip_tags((string)$value));
                if (mb_strlen($text, 'UTF-8') > $max || preg_match('/[\x00-\x1F\x7F]/u', $text)) {
                    throw new JSONException("远端商品控件{$label}内容不正确");
                }
                return $text;
            };
            $htmlText = static fn(mixed $value, int $max, string $label): string => htmlspecialchars(
                $plain($value, $max, $label),
                ENT_QUOTES | ENT_SUBSTITUTE | ENT_HTML5,
                'UTF-8'
            );
            $regex = $plain($entry['regex'] ?? '', 128, '正则');
            if ($regex !== '' && @preg_match('/' . $regex . '/u', '') === false) {
                throw new JSONException('远端商品控件正则表达式不正确');
            }

            $dictSource = $plain($entry['dict'] ?? '', 4096, '选项');
            $dict = [];
            foreach ($dictSource === '' ? [] : explode(',', $dictSource) as $pair) {
                if (count($dict) >= 100) {
                    throw new JSONException('远端商品控件选项过多');
                }
                $parts = explode('=', $pair, 2);
                if (count($parts) !== 2) {
                    throw new JSONException('远端商品控件选项格式不正确');
                }
                $label = $htmlText($parts[0], 64, '选项名称');
                $value = $htmlText($parts[1], 64, '选项值');
                if ($label === '' || $value === '') {
                    throw new JSONException('远端商品控件选项不能为空');
                }
                $dict[] = $label . '=' . $value;
            }
            $clean[] = [
                'cn' => $htmlText($entry['cn'] ?? '', 64, '标题'),
                'name' => $name,
                'placeholder' => $htmlText($entry['placeholder'] ?? '', 128, '提示'),
                'type' => $type,
                'regex' => $regex,
                'error' => $htmlText($entry['error'] ?? '', 128, '错误提示'),
                'dict' => implode(',', $dict),
            ];
        }
        $json = json_encode($clean, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (!is_string($json) || strlen($json) > 65535) {
            throw new JSONException('远端商品控件配置无法安全保存');
        }
        return $json;
    }

    private function purifier(): \HTMLPurifier
    {
        if ($this->remoteContentPurifier) {
            return $this->remoteContentPurifier;
        }
        $cachePath = BASE_PATH . '/runtime/shared-store-purifier';
        if (!is_dir($cachePath) && !mkdir($cachePath, 0755, true) && !is_dir($cachePath)) {
            throw new JSONException('远端商品内容安全组件初始化失败');
        }
        $config = \HTMLPurifier_Config::createDefault();
        $config->set('Cache.SerializerPath', $cachePath);
        $config->set('Cache.SerializerPermissions', 0755);
        $config->set('HTML.Allowed', 'p,br,strong,b,em,i,u,s,del,blockquote,ul,ol,li,h1,h2,h3,h4,h5,h6,hr,pre,code[class],a[href|title|target|rel],img[src|alt|title|width|height],table,thead,tbody,tr,th,td,div,span');
        $config->set('URI.AllowedSchemes', ['http' => true, 'https' => true]);
        $config->set('URI.DisableExternalResources', false);
        $config->set('HTML.TargetBlank', true);
        $config->set('HTML.Nofollow', true);
        $config->set('Attr.EnableID', false);
        $this->remoteContentPurifier = new \HTMLPurifier($config);
        return $this->remoteContentPurifier;
    }

    /** @throws JSONException */
    private function remoteAssetUrl(Shared $shared, mixed $value): string
    {
        if (!is_scalar($value)) {
            throw new JSONException('远端图片地址格式不正确');
        }
        $source = trim(html_entity_decode((string)$value, ENT_QUOTES | ENT_HTML5, 'UTF-8'));
        if ($source === '' || strlen($source) > 2048 || preg_match('/[\x00-\x20\x7F\\]/', $source)) {
            throw new JSONException('远端图片地址格式不正确');
        }
        try {
            $base = new \GuzzleHttp\Psr7\Uri(rtrim((string)$shared->domain, '/') . '/');
            $uri = \GuzzleHttp\Psr7\UriResolver::resolve($base, new \GuzzleHttp\Psr7\Uri($source));
        } catch (\Throwable) {
            throw new JSONException('远端图片地址格式不正确');
        }
        if (!in_array(strtolower($uri->getScheme()), ['http', 'https'], true) || $uri->getHost() === '' || $uri->getUserInfo() !== '') {
            throw new JSONException('远端图片地址只允许 HTTP(S)');
        }
        $this->assertRemoteAssetDestination($shared, $uri);
        $url = (string)$uri->withFragment('');
        if (strlen($url) > 2048) {
            throw new JSONException('远端图片地址过长');
        }
        return $url;
    }

    /**
     * A configured store may itself be on a private network, but that store
     * must not be able to redirect image localization toward another private
     * host (for example a cloud metadata endpoint).
     *
     * @throws JSONException
     */
    private function assertRemoteAssetDestination(Shared $shared, \Psr\Http\Message\UriInterface $uri): void
    {
        $base = new \GuzzleHttp\Psr7\Uri((string)$shared->domain);
        $host = strtolower(trim($uri->getHost(), '[]'));
        $baseHost = strtolower(trim($base->getHost(), '[]'));
        $port = $uri->getPort() ?? (strtolower($uri->getScheme()) === 'https' ? 443 : 80);
        $basePort = $base->getPort() ?? (strtolower($base->getScheme()) === 'https' ? 443 : 80);
        if ($host === $baseHost && $port === $basePort) {
            return;
        }
        if (!in_array($port, [80, 443], true)) {
            throw new JSONException('第三方图片地址只允许标准 HTTP(S) 端口');
        }

        $addresses = [];
        if (filter_var($host, FILTER_VALIDATE_IP) !== false) {
            $addresses[] = $host;
        } else {
            $records = @dns_get_record($host, DNS_A | DNS_AAAA);
            foreach (is_array($records) ? $records : [] as $record) {
                $address = $record['ip'] ?? $record['ipv6'] ?? null;
                if (is_string($address) && $address !== '') {
                    $addresses[$address] = $address;
                }
            }
        }
        if ($addresses === []) {
            throw new JSONException('第三方图片域名无法安全解析');
        }
        foreach ($addresses as $address) {
            if (filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
                throw new JSONException('第三方图片地址不能指向内网或保留地址');
            }
        }
    }

    /** @throws JSONException */
    private function remoteDescription(Shared $shared, string $html, bool $download): string
    {
        if (strlen($html) > 1048576) {
            throw new JSONException('远端商品说明超过 1MB，已阻止接入');
        }
        $document = new \DOMDocument('1.0', 'UTF-8');
        $previous = libxml_use_internal_errors(true);
        try {
            $loaded = $document->loadHTML(
                '<?xml encoding="UTF-8"><div data-shared-root="1">' . $html . '</div>',
                LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD | LIBXML_NONET
            );
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previous);
        }
        if (!$loaded) {
            throw new JSONException('远端商品说明无法解析');
        }
        foreach (iterator_to_array($document->getElementsByTagName('img')) as $image) {
            $source = $this->remoteAssetUrl($shared, $image->getAttribute('src'));
            if ($download) {
                $downloaded = $this->image->downloadRemoteImage($source);
                $source = (string)($downloaded[0] ?? '');
                if (!preg_match('#^/assets/cache/(?:general|user|\d+)/image/[A-Za-z0-9._/-]+$#i', $source)) {
                    throw new JSONException('远端商品图片本地化结果不正确');
                }
            }
            $image->setAttribute('src', $source);
        }
        $root = $document->getElementsByTagName('div')->item(0);
        if (!$root) {
            throw new JSONException('远端商品说明结构不正确');
        }
        $result = '';
        foreach ($root->childNodes as $node) {
            $result .= $document->saveHTML($node);
        }
        return $this->purifier()->purify($result);
    }

    /**
     * Validate a product freshly read from the configured remote store.
     * @throws JSONException
     */
    private function remoteItem(Shared $shared, array $item, string $requestedCode, bool $downloadImages): array
    {
        //与 remoteItemTree() 同一口径（去标签后再量长度）。这里以前量的是原始串，
        //名字带 HTML 包装的上游会「列表能选、入库全失败」。
        $name = $this->remoteName($item['name'] ?? null, 255, '商品名称');
        $description = $this->remoteDescription($shared, $this->remoteText($item, 'description', 1048576), $downloadImages);
        $coverSource = $this->remoteText($item, 'cover', 2048);
        $cover = '/favicon.ico';
        if ($coverSource !== '') {
            $coverUrl = $this->remoteAssetUrl($shared, $coverSource);
            if ($downloadImages) {
                $downloaded = $this->image->downloadRemoteImage($coverUrl);
                $cover = (string)($downloaded[0] ?? '');
                if (!preg_match('#^/assets/cache/(?:general|user|\d+)/image/[A-Za-z0-9._/-]+$#i', $cover)) {
                    throw new JSONException('远端商品封面本地化结果不正确');
                }
            } else {
                $cover = $coverUrl;
            }
        }

        $config = $item['config'] ?? '';
        if (is_array($config)) {
            $config = Ini::toConfig($config);
        } elseif (!is_scalar($config)) {
            throw new JSONException('远端商品价格配置格式不正确');
        } else {
            $config = (string)$config;
        }
        if (strlen($config) > 1048576) {
            throw new JSONException('远端商品价格配置过大');
        }

        $widget = $item['widget'] ?? '[]';
        if ($widget === '' || $widget === null) {
            $widget = '[]';
        }
        $widget = $this->remoteWidget($widget);

        $seckillStatus = $this->remoteInteger($item, 'seckill_status', 0, 1);
        $seckillStart = $this->remoteText($item, 'seckill_start_time', 32);
        $seckillEnd = $this->remoteText($item, 'seckill_end_time', 32);
        if ($seckillStatus === 1) {
            $startTime = \DateTimeImmutable::createFromFormat('Y-m-d H:i:s', $seckillStart);
            $endTime = \DateTimeImmutable::createFromFormat('Y-m-d H:i:s', $seckillEnd);
            if (!$startTime || !$endTime || $endTime <= $startTime) {
                throw new JSONException('远端商品秒杀时间不正确');
            }
        }

        return [
            'name' => $name,
            'description' => $description,
            'cover' => $cover,
            'code' => $requestedCode,
            'contact_type' => $this->remoteInteger($item, 'contact_type', 0, 3),
            'password_status' => $this->remoteInteger($item, 'password_status', 0, 1),
            'seckill_status' => $seckillStatus,
            'seckill_start_time' => $seckillStart,
            'seckill_end_time' => $seckillEnd,
            'draft_status' => $this->remoteInteger($item, 'draft_status', 0, 1),
            'draft_premium' => $this->remoteAmount($item, 'draft_premium'),
            'inventory_hidden' => $this->remoteInteger($item, 'inventory_hidden', 0, 1),
            'only_user' => $this->remoteInteger($item, 'only_user', 0, 1),
            'purchase_count' => $this->remoteInteger($item, 'purchase_count', 0, 4294967295),
            'minimum' => $this->remoteInteger($item, 'minimum', 0, 4294967295),
            'stock' => $this->remoteInteger($item, 'stock', 0, 2147483647),
            'widget' => $widget,
            'config' => $config,
            'price' => $this->remoteAmount($item, 'price'),
            'user_price' => $this->remoteAmount($item, 'user_price'),
        ];
    }

    /**
     * @return array
     */
    public function data(): array
    {
        \App\Util\Schema::ensureSharedCurrency();
        \App\Util\Schema::ensureSharedFactoryBase();
        $map = array_intersect_key($_POST, array_flip([
            'search-name',
            'search-domain',
            'equal-type',
        ]));
        $page = max(1, (int)$this->request->post('page'));
        $limit = (int)$this->request->post('limit');
        if (!in_array($limit, [15, 30], true)) {
            $limit = 15;
        }
        $get = new Get(Shared::class);
        $get->setPaginate($page, $limit);
        // Explicit columns make app_key impossible to serialize into either the
        // desktop table or the mobile snapshot, regardless of request filters.
        $get->setColumn('id', 'type', 'name', 'domain', 'app_id', 'create_time', 'balance', 'currency', 'currency_rate', 'factory_base');
        $get->setWhere($map);
        $data = $this->query->get($get);
        return $this->json(data: $data);
    }

    /**
     * 对方货币代码（ISO 风格，1–8 位大写字母/数字），空按 CNY
     * @throws JSONException
     */
    private function sharedCurrency(mixed $value): string
    {
        if ($value === null || $value === '') {
            return \App\Util\Currency::DEFAULT_CODE;
        }
        if (!is_scalar($value)) {
            throw new JSONException('对方货币格式不正确');
        }
        $currency = strtoupper(trim((string)$value));
        if (!preg_match('/^[A-Z0-9]{1,8}$/D', $currency)) {
            throw new JSONException('对方货币必须是 1–8 位字母或数字的货币代码');
        }
        return $currency;
    }

    /**
     * 结算汇率：1 对方货币 = ? 本站货币；空/0 = 按站点汇率自动
     * @throws JSONException
     */
    private function sharedCurrencyRate(mixed $value): string
    {
        if ($value === null || (is_scalar($value) && trim((string)$value) === '')) {
            return '0';
        }
        if (!is_scalar($value) || !is_numeric((string)$value)) {
            throw new JSONException('结算汇率必须是数字');
        }
        $rate = (float)$value;
        if (!is_finite($rate) || $rate < 0 || $rate > 999999999) {
            throw new JSONException('结算汇率超出有效范围');
        }
        if ($rate > 0 && $rate < 0.000001) {
            throw new JSONException('结算汇率过小，最低 0.000001');
        }
        return sprintf('%.6f', $rate);
    }


    /**
     * @return array
     * @throws JSONException
     */
    public function save(): array
    {
        \App\Util\Schema::ensureSharedCurrency();
        \App\Util\Schema::ensureSharedFactoryBase();
        $raw = $_POST;
        $allowed = ['id', 'type', 'domain', 'app_id', 'app_key', 'currency', 'currency_rate', 'factory_base'];
        foreach (array_keys($raw) as $field) {
            if (!is_string($field) || !in_array($field, $allowed, true)) {
                throw new JSONException('共享店铺保存请求包含未授权字段');
            }
        }

        $id = $this->sharedId($raw['id'] ?? null);
        $existing = $id > 0 ? Shared::query()->find($id) : null;
        if ($id > 0 && !$existing) {
            throw new JSONException('未找到该店铺');
        }

        $typeValue = $raw['type'] ?? $existing?->type;
        if (!is_scalar($typeValue) || !preg_match('/^[012]$/D', trim((string)$typeValue))) {
            throw new JSONException('共享协议不正确');
        }
        $type = (int)$typeValue;
        $domain = $this->sharedDomain($raw['domain'] ?? $existing?->domain);
        $appId = $this->sharedAppId($raw['app_id'] ?? $existing?->app_id);

        $currency = $this->sharedCurrency($raw['currency'] ?? $existing?->currency);
        $currencyRate = $this->sharedCurrencyRate($raw['currency_rate'] ?? $existing?->currency_rate);
        //新接入的店铺默认按账号拿货价；老店铺保持原来的选择，没传就不改
        $factoryBase = $this->binaryFlag($raw['factory_base'] ?? ($existing ? (int)($existing->factory_base ?? 0) : 1), '成本价基准');
        //选了无法按站点汇率自动换算的货币组合，必须现在就把结算汇率补上——
        //否则拉商品/估价时才报错，页面上会显得莫名其妙
        if (\App\Util\SharedCurrency::resolveFactor($currency, $currencyRate, \App\Util\Currency::code(), \App\Util\Currency::rate()) === null) {
            throw new JSONException(
                "对方货币 {$currency} 与本站 " . \App\Util\Currency::code()
                . " 之间没有可用的自动汇率，请填写结算汇率（1 {$currency} = ? " . \App\Util\Currency::code() . '）'
            );
        }

        $newAppKey = $raw['app_key'] ?? '';
        if (!is_scalar($newAppKey)) {
            throw new JSONException('商户密钥格式不正确');
        }
        // A new domain or protocol needs the merchant key entered again.
        if ($existing
            && (string)$newAppKey === ''
            && ((string)$existing->domain !== $domain || (int)$existing->type !== $type)) {
            throw new JSONException('更换店铺地址或协议时，请重新填写商户密钥');
        }
        // An empty secret on edit is an explicit keep-existing operation. The
        // current secret is only read on the server and is never sent to JS.
        $appKey = (string)$newAppKey === '' && $existing
            ? (string)$existing->app_key
            : $this->sharedAppKey($newAppKey);

        $duplicate = Shared::query()->where('domain', $domain);
        if ($id > 0) {
            $duplicate->where('id', '!=', $id);
        }
        if ($duplicate->exists()) {
            throw new JSONException('该店铺地址已经存在');
        }

        // All local input is valid before an external connection is attempted.
        // Use a generic failure message so a hostile remote response cannot echo
        // the submitted credential into JSON or DEBUG output.
        try {
            $connect = $this->shared->connect($domain, $appId, $appKey, $type);
        } catch (\Throwable) {
            throw new JSONException('连接失败，请检查店铺地址、共享协议和商户凭据');
        }
        $identity = $this->sharedConnectResult($connect);

        $store = $existing ?? new Shared();
        //换了地址或协议就等于换了一家上游，之前探明的协议代次立刻作废，
        //否则新上游会被按旧记忆直接走死路（见 Bind\Shared::protocolOf）
        if ($existing && ((string)$existing->domain !== $domain || (int)$existing->type !== $type)) {
            \App\Util\Schema::ensureSharedProtocol();
            $store->protocol = \App\Service\Bind\Shared::PROTOCOL_UNKNOWN;
        }
        $store->type = $type;
        $store->domain = $domain;
        $store->app_id = $appId;
        $store->app_key = $appKey;
        $store->name = $identity['name'];
        $store->balance = $identity['balance'];
        $store->currency = $currency;
        $store->currency_rate = $currencyRate;
        $store->factory_base = $factoryBase;
        if (!$existing) {
            $store->create_time = Date::current();
        }

        try {
            $saved = $store->save();
        } catch (\Throwable) {
            throw new JSONException('保存失败，请确认店铺地址未被其他记录占用');
        }
        if (!$saved) {
            throw new JSONException("保存失败，请检查信息填写是否完整");
        }

        ManageLog::log($this->getManage(), ($existing ? '[修改]' : '[新增]') . "共享店铺 ID：{$store->id}");
        return $this->json(200, '（＾∀＾）保存成功', ['id' => (int)$store->id]);
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function connect(): array
    {
        $id = $this->sharedId($_POST['id'] ?? null);
        if ($id < 1) {
            throw new JSONException('共享店铺 ID 格式不正确');
        }
        $shared = Shared::query()->find($id);

        if (!$shared) {
            throw new JSONException("未找到该店铺");
        }
        try {
            $connect = $this->shared->connect($shared->domain, $shared->app_id, $shared->app_key, $shared->type);
        } catch (\Throwable) {
            throw new JSONException('连接失败，请检查店铺地址、共享协议和商户凭据');
        }
        $identity = $this->sharedConnectResult($connect);
        $shared->name = $identity['name'];
        $shared->balance = $identity['balance'];
        if (!$shared->save()) {
            throw new JSONException('店铺连接成功，但缓存状态保存失败');
        }
        return $this->json(200, 'success');
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function items(): array
    {
        $id = $this->sharedId($_POST['id'] ?? null);
        if ($id < 1) {
            throw new JSONException('共享店铺 ID 格式不正确');
        }
        $shared = Shared::query()->find($id);

        if (!$shared) {
            throw new JSONException("未找到该店铺");
        }
        $skippedItems = 0;
        try {
            $items = $this->remoteItemTree($this->shared->items($shared), $skippedItems);
        } catch (JSONException $exception) {
            throw $exception;
        } catch (\Throwable) {
            throw new JSONException('远端商品列表读取失败');
        }
        $message = $skippedItems > 0
            ? "商品列表读取成功，已跳过 {$skippedItems} 条异常商品"
            : 'success';
        return $this->json(200, $message, $items);
    }

    private function remoteItemImportFailure(\Throwable $exception): string
    {
        if (!$exception instanceof JSONException) {
            return match (true) {
                $exception instanceof \TypeError,
                $exception instanceof \ValueError => '远端商品数据格式不兼容',
                $exception instanceof \GuzzleHttp\Exception\GuzzleException => '远端商品或图片读取失败，请检查货源连接后重试',
                $exception instanceof \Illuminate\Database\QueryException,
                $exception instanceof \PDOException => '商品保存失败，请检查数据库连接后重试',
                $exception instanceof \DOMException => '远端商品说明处理失败',
                default => '系统处理失败，请稍后重试'
            };
        }

        $message = trim((string)preg_replace(
            '/[\x00-\x1F\x7F]+/u',
            ' ',
            strip_tags($exception->getMessage())
        ));
        $message = (string)preg_replace([
            '/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/u',
            '/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{8,}/iu',
            '/\b(authorization|proxy-authorization|cookie|set-cookie)\b\s*[:=：]\s*[^,;，；\r\n]+/iu',
            '/(["\'])(app[-_ ]?key|api[-_ ]?key|password|passwd|secret|token|session[-_ ]?id)\1\s*:\s*(["\'])[^"\']*\3/iu',
            '/\b(app[-_ ]?key|api[-_ ]?key|password|passwd|secret|token|session[-_ ]?id)\b\s*[:=：]\s*[^\s,;，；&]+/iu'
        ], [
            '[JWT已隐藏]',
            '$1 [已隐藏]',
            '$1=[已隐藏]',
            '$1$2$1:"[已隐藏]"',
            '$1=[已隐藏]'
        ], $message);
        return $message === '' ? '入库失败，未返回具体原因' : mb_substr($message, 0, 200, 'UTF-8');
    }

    /**
     * @throws JSONException
     */
    public function addItem(Request $request): array
    {
        $map = $request->post(flags: Filter::NORMAL);

        $categoryMode = $this->binaryFlag($map['category_mode'] ?? self::CATEGORY_MODE_LOCAL, '分类导入模式');
        $categoryId = self::CATEGORY_MODE_LOCAL === $categoryMode
            ? $this->sharedId($map['category_id'] ?? null)
            : 0;
        $remoteCategoryName = self::CATEGORY_MODE_REMOTE === $categoryMode
            ? $this->remoteCategoryName($map['remote_category_name'] ?? null)
            : null;
        $storeId = $this->sharedId($_GET['storeId'] ?? null);
        if (
            $storeId < 1
            || (self::CATEGORY_MODE_LOCAL === $categoryMode && $categoryId < 1)
        ) {
            throw new JSONException('商品分类或共享店铺 ID 不正确');
        }
        $rawCodes = $map['item_codes'] ?? null;
        if (!is_array($rawCodes) || $rawCodes === [] || count($rawCodes) > 100) {
            throw new JSONException('单次必须选择 1–100 个远端商品');
        }
        $itemCodes = [];
        foreach ($rawCodes as $rawCode) {
            $code = $this->remoteItemCode($rawCode);
            $itemCodes[$code] = $code;
        }
        $itemCodes = array_values($itemCodes);

        $premiumRaw = $map['premium'] ?? '';
        if (is_scalar($premiumRaw) && trim((string)$premiumRaw) === '') {
            //加价留空视为不加价(#776)
            $premiumRaw = '0';
        }
        if (!is_scalar($premiumRaw) || !is_numeric((string)$premiumRaw)) {
            throw new JSONException('加价数额必须是数字');
        }
        $premium = (float)$premiumRaw;
        if (!is_finite($premium) || $premium < 0 || $premium > 99999999.99) {
            throw new JSONException('加价数额超出有效范围');
        }
        if (!is_scalar($map['premium_type'] ?? null) || !in_array((string)$map['premium_type'], ['0', '1', '2'], true)) {
            throw new JSONException('加价模式不正确');
        }
        $premiumType = (int)$map['premium_type'];

        //加价模板模式：加价规则整套来自模板，premium/premium_type 只作为占位落库
        $template = null;
        if ($premiumType === PriceTemplate::SHARED_PREMIUM_TYPE) {
            $templateId = (int)($map['premium_template'] ?? 0);
            $template = $templateId > 0 ? PriceTemplate::query()->find($templateId) : null;
            if (!$template) {
                throw new JSONException('请选择一个有效的加价模板');
            }
            $premium = 0.0;
        }
        $imageDownload = $this->binaryFlag($map['image_download'] ?? 0, '远端图片本地化') === 1;
        $shelves = $this->binaryFlag($map['shelves'] ?? 0, '立即上架');
        $sharedSync = $this->binaryFlag($map['shared_sync'] ?? 0, '远端信息同步');
        $sharedAmountSync = $this->binaryFlag($map['shared_amount_sync'] ?? 0, '远端价格同步');
        $sharedConfigSync = $this->binaryFlag($map['shared_config_sync'] ?? 0, '远端配置同步');
        $sharedLeaveMessageSync = $this->binaryFlag($map['shared_leave_message_sync'] ?? 0, '远端发货留言同步');
        $resumeImport = $this->binaryFlag($map['resume_import'] ?? 0, '断点续传') === 1;

        $shared = Shared::query()->find($storeId);

        if (!$shared) {
            throw new JSONException("未找到该店铺");
        }

        \App\Util\Schema::ensureCommoditySharedLeaveMessage();
        \App\Util\Schema::ensureSharedFactoryBase();
        $date = Date::current();
        $count = count($itemCodes);
        $success = 0;
        $error = 0;
        $results = [];

        foreach ($itemCodes as $itemCode) {
            try {
                if ($resumeImport && \App\Model\Commodity::query()
                    ->where('shared_id', $storeId)
                    ->where('shared_code', $itemCode)
                    ->exists()) {
                    $success++;
                    $results[] = ['success' => true, 'message' => '商品此前已完成入库'];
                    continue;
                }

                $remote = $this->shared->item($shared, $itemCode);
                if (!is_array($remote)) {
                    throw new JSONException('远端商品详情格式不正确');
                }
                $item = $this->remoteItem($shared, $remote, $itemCode, $imageDownload);
                $commodity = new \App\Model\Commodity();
                $commodity->name = $item['name'];
                $commodity->description = $item['description'];
                $commodity->cover = $item['cover'];

                $commodity->status = $shelves;
                $commodity->owner = 0;
                $commodity->create_time = $date;
                $commodity->api_status = 0;
                $commodity->code = strtoupper(Str::generateRandStr(16));
                $commodity->delivery_way = 1;
                $commodity->contact_type = $item['contact_type'];
                $commodity->password_status = $item['password_status'];
                $commodity->sort = 0;
                $commodity->coupon = 0;
                $commodity->shared_id = $storeId;
                $commodity->shared_code = $item['code'];
                $commodity->shared_premium = $premium;
                $commodity->shared_premium_type = $premiumType;
                $commodity->shared_premium_template = $template ? (int)$template->id : 0;
                $commodity->seckill_status = $item['seckill_status'];
                $commodity->shared_sync = $sharedSync;
                $commodity->shared_amount_sync = $sharedAmountSync;
                $commodity->shared_config_sync = $sharedConfigSync;
                $commodity->shared_leave_message_sync = $sharedLeaveMessageSync;
                if ($sharedLeaveMessageSync === 1) {
                    $commodity->leave_message = $this->shared->remoteLeaveMessage($remote);
                }

                if ($commodity->seckill_status == 1) {
                    $commodity->seckill_start_time = $item['seckill_start_time'];
                    $commodity->seckill_end_time = $item['seckill_end_time'];
                }

                $commodity->draft_status = $item['draft_status'];

                if ($commodity->draft_status) {
                    $commodity->draft_premium = $template
                        ? $template->markupExtra((float)$item['draft_premium'])
                        : $this->shared->AdjustmentAmount($premiumType, $premium, $item['draft_premium']);
                }

                //2022/01/05新增
                $commodity->inventory_hidden = $item['inventory_hidden'];
                $commodity->only_user = $item['only_user'];
                $commodity->purchase_count = $item['purchase_count'];
                $commodity->widget = $item['widget'];
                $commodity->minimum = $item['minimum'];
                //老上游 item() 里卡密商品的 stock 恒为 0，照抄会让刚接入的商品全部显示售罄（#1212）
                $commodity->stock = $this->shared->remoteStock($shared, $commodity, $item) ?? $item['stock'];

                $_config = Ini::toArray((string)$item['config']);
                //没配置参数的商品成本只能落在 factory_price 这一列（种类/SKU 商品的成本在 config 的 category_cost / sku_cost，
                //首次同步时写入）。按拿货价加价时它也是基准，所以在算价之前取。
                $cost = empty($_config['category']) ? $this->shared->remoteCost($shared, $commodity, $remote) : null;

                //该按拿货价加价却查不到：这个商品接入失败并说明原因，不拿上游售价顶替
                $factory = null;
                if ($template && $this->shared->usesFactoryBase($shared, $template)) {
                    $factory = $this->shared->factoryQuote($shared, $remote, $_config, $cost);
                    if ($factory === null) {
                        throw new JSONException('查不到这个商品的账号拿货价，无法按成本价基准加价。可以换一个加价模板，或在共享店铺关闭「成本价基准用账号拿货价」');
                    }
                }

                //自动加价
                $config = $template
                    ? $this->shared->AdjustmentTemplate(
                        $template,
                        (string)$item['config'],
                        (string)$item['price'],
                        (string)$item['user_price'],
                        '',
                        $factory
                    )
                    : $this->shared->AdjustmentPrice(
                        (string)$item['config'],
                        (string)$item['price'],
                        (string)$item['user_price'],
                        $premiumType,
                        $premium
                    );

                if (!empty($_config['sku_cost'])) {
                    unset($config['config']['sku_cost']);
                }

                if (!empty($_config['category_cost'])) {
                    unset($config['config']['category_cost']);
                }

                $commodity->config = Ini::toConfig($config['config']);
                $commodity->price = $config['price'];
                $commodity->factory_price = $cost ?? 0;
                $commodity->user_price = $config['user_price'];
                //模板可以顺带把各会员等级的价格一次配好，这是普通加价做不到的
                if (($config['level_price'] ?? '') !== '') {
                    $commodity->level_price = $config['level_price'];
                }

                $alreadyImported = false;
                $categoryCreated = false;
                DB::transaction(function () use (
                    $categoryMode,
                    $categoryId,
                    $remoteCategoryName,
                    $date,
                    $commodity,
                    $resumeImport,
                    &$alreadyImported,
                    &$categoryCreated
                ): void {
                    $source = Shared::query()
                        ->whereKey($commodity->shared_id)
                        ->lockForUpdate()
                        ->first(['id']);
                    if (!$source) {
                        throw new JSONException('共享店铺已失效');
                    }
                    if (\App\Model\Commodity::query()
                        ->where('shared_id', $commodity->shared_id)
                        ->where('shared_code', $commodity->shared_code)
                        ->lockForUpdate()
                        ->exists()) {
                        if ($resumeImport) {
                            $alreadyImported = true;
                            return;
                        }
                        throw new JSONException('该远端商品已经接入');
                    }
                    $category = $this->importCategory(
                        $categoryMode,
                        $categoryId,
                        $remoteCategoryName,
                        $date,
                        $categoryCreated
                    );
                    $commodity->category_id = (int)$category->id;
                    if (!$commodity->save()) {
                        throw new JSONException('商品保存失败');
                    }
                });
                if ((int)$commodity->id > 0) {
                    $ebIds = [(int)$commodity->id];
                    $ebAction = 'create';
                    $ebBefore = null;
                    hook(\App\Consts\Hook::COMMODITY_CHANGE_AFTER, $ebIds, $ebAction, $ebBefore);
                }
                $success++;
                $results[] = [
                    'success' => true,
                    'message' => match (true) {
                        $alreadyImported => '商品此前已完成入库',
                        $categoryCreated => "入库成功（已创建分类：{$remoteCategoryName}）",
                        default => '入库成功'
                    }
                ];
            } catch (\Throwable $exception) {
                $error++;
                $results[] = [
                    'success' => false,
                    'message' => $this->remoteItemImportFailure($exception)
                ];
            }
        }

        ManageLog::log($this->getManage(), "[店铺共享]进行了克隆商品({$shared->name})，总数量：{$count}，成功：{$success}，失败：{$error}");
        return $this->json(
            200,
            "拉取结束，总数量：{$count}，成功：{$success}，失败：{$error}",
            ['success' => $success, 'error' => $error, 'results' => $results]
        );
    }


    /**
     * 分批同步远端商品（#1213）：每个请求只跑一批（约 SYNC_BATCH_SECONDS 秒），进度记在 runtime，
     * 前端按 done 串行续批。几千个商品一次跑完要一两个小时，必然被网关超时掐断。
     * mode：start 从头开始；resume 用户从中断处继续（记一行日志）；continue 自动续下一批。
     * @param int $id
     * @return array
     * @throws JSONException
     */
    public function syncRemote(int $id): array
    {
        if ($id < 1 || !Shared::query()->whereKey($id)->exists()) {
            throw new JSONException('未找到该店铺');
        }
        $mode = $_POST['mode'] ?? 'start';
        if (!in_array($mode, ['start', 'resume', 'continue'], true)) {
            throw new JSONException('同步参数不正确');
        }
        $lock = $this->tryAcquireSyncLock($id);
        if ($lock === null) {
            return $this->json(200, '该店铺已有同步或维护任务正在执行，请稍后重试', ['busy' => true]);
        }
        try {
            $logName = "sync_remote_item_{$id}";
            $log = \Kernel\Util\Log::inst();
            if ($mode === 'start') {
                $total = \App\Model\Commodity::query()->where('shared_id', $id)->count();
                $progress = [
                    'total' => $total, 'cursor' => 0, 'processed' => 0, 'success' => 0, 'failed' => 0,
                    'current' => 0, 'started_at' => time(), 'updated_at' => time(), 'done' => false
                ];
                $log->clear($logName);
                $log->write("开始同步，共 {$total} 个商品", $logName);
            } else {
                $progress = $this->syncProgress($id) ?? throw new JSONException('没有可继续的同步任务，请重新开始同步');
                if ($progress['done']) {
                    return $this->json(200, null, $this->syncProgressView($progress));
                }
                if ($mode === 'resume') {
                    $log->write("从中断处继续同步，已处理 {$progress['processed']} / {$progress['total']}", $logName);
                }
                if ($progress['current'] > 0) {
                    //上个请求处理到这个商品时进程没了（比如被超时杀掉），跳过它，免得每次续跑都死在同一个商品上
                    $name = \App\Model\Commodity::query()->whereKey($progress['current'])->value('name');
                    $log->write(strip_tags((string)($name ?? "#{$progress['current']}")) . " -> 同步失败:上次处理到这个商品时请求中断，已跳过", $logName);
                    $progress['cursor'] = max($progress['cursor'], $progress['current']);
                    $progress['processed']++;
                    $progress['failed']++;
                    $progress['current'] = 0;
                }
            }

            $deadline = microtime(true) + self::SYNC_BATCH_SECONDS;
            $list = \App\Model\Commodity::query()
                ->where('shared_id', $id)
                ->where('id', '>', $progress['cursor'])
                ->orderBy('id')
                ->limit(self::SYNC_BATCH_LIMIT)
                ->get(['id', 'name']);
            foreach ($list as $e) {
                $progress['current'] = (int)$e->id;
                $progress['updated_at'] = time();
                $this->saveSyncProgress($id, $progress);
                $this->syncRemoteCommodity($e, $logName) ? $progress['success']++ : $progress['failed']++;
                $progress['cursor'] = (int)$e->id;
                $progress['processed']++;
                $progress['current'] = 0;
                if (microtime(true) >= $deadline) {
                    break;
                }
            }

            $progress['done'] = !\App\Model\Commodity::query()->where('shared_id', $id)->where('id', '>', $progress['cursor'])->exists();
            $progress['updated_at'] = time();
            $this->saveSyncProgress($id, $progress);
            if ($progress['done']) {
                $log->write("同步结束：共处理 {$progress['processed']} 个商品，成功 {$progress['success']} 个，失败 {$progress['failed']} 个", $logName);
            }
        } finally {
            $this->releaseSyncLock($lock);
        }
        return $this->json(200, null, $this->syncProgressView($progress));
    }

    private function syncRemoteCommodity(\App\Model\Commodity $commodity, string $logName): bool
    {
        $log = \Kernel\Util\Log::inst();
        $name = strip_tags((string)$commodity->name);
        try {
            $state = $this->shared->syncRemoteItem((int)$commodity->id);
            if ($state && $this->shared->priceSkipped()) {
                $log->write($name . " -> 价格未更新：查不到账号拿货价", $logName);
            } elseif ($state) {
                $log->write($name . " -> 同步成功", $logName);
            } else {
                $log->write($name . " -> 同步失败", $logName);
            }
            return $state;
        } catch (\Throwable $x) {
            $failure = trim((string)preg_replace('/[\x00-\x1F\x7F]/u', '', strip_tags($x->getMessage())));
            $log->write($name . " -> 同步失败:" . mb_substr($failure, 0, 200), $logName);
            return false;
        }
    }

    /**
     * @param int $id
     * @return array
     */
    public function getSyncRemoteLog(int $id): array
    {
        if ($id < 1 || !Shared::query()->whereKey($id)->exists()) {
            throw new JSONException('未找到该店铺');
        }
        $logName = "sync_remote_item_{$id}";
        $log = \Kernel\Util\Log::inst()->get($logName);
        return $this->json(data: ["log" => $log, "progress" => $this->syncProgressView($this->syncProgress($id))]);
    }


    /**
     * @param int $id
     * @return array
     */
    public function clearSyncRemoteLog(int $id): array
    {
        if ($id < 1 || !Shared::query()->whereKey($id)->exists()) {
            throw new JSONException('未找到该店铺');
        }
        $lock = $this->acquireSyncLock($id);
        try {
            $logName = "sync_remote_item_{$id}";
            \Kernel\Util\Log::inst()->clear($logName);
        } finally {
            $this->releaseSyncLock($lock);
        }
        return $this->json();
    }


    /**
     * @return array
     * @throws JSONException
     */
    public function del(): array
    {
        $ids = $this->sharedIds($_POST['list'] ?? null);
        $count = DB::transaction(function () use ($ids): int {
            $stores = Shared::query()->whereIn('id', $ids)->orderBy('id')->lockForUpdate()->get();
            if ($stores->count() !== count($ids)) {
                throw new JSONException('部分共享店铺不存在，请刷新页面后重试');
            }
            $deleted = 0;
            foreach ($stores as $store) {
                if (!$store->delete()) {
                    throw new JSONException('共享店铺移除失败，操作已回滚');
                }
                $deleted++;
            }
            return $deleted;
        });
        foreach ($ids as $id) {
            @unlink($this->syncProgressPath($id));
        }

        ManageLog::log($this->getManage(), "[店铺共享]删除操作，共计：{$count}，ID：" . implode(',', $ids));
        return $this->json(200, '（＾∀＾）移除成功');
    }
}
