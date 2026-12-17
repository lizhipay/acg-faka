<?php
declare(strict_types=1);

namespace App\Util\Mcp;

use Kernel\Exception\JSONException;

/**
 * 一组开发者中心的 MCP 工具：tools() 是 tools/list 里的定义，call() 执行（不是本组的工具返回 null）。
 *
 * 全部经由 \App\Service\App 以本站登录的应用商店账号中转，调用方（AI 工具）接触不到商店凭据。
 * 商店明确拒绝时原话照给（多为繁体中文，可以直接转述给用户），网络这类异常不带出内部信息。
 *
 * @package App\Util\Mcp
 */
abstract class Toolset
{
    /**
     * 上架状态
     */
    public const STATUS = [0 => "开发中", 1 => "已上架", 2 => "已驳回", 3 => "审核中"];

    /**
     * 最近一次提交（安装包或更新包）的审核状态
     */
    public const REVIEW = [0 => "暂未提交", 1 => "审核中", 2 => "审核通过", 3 => "已驳回"];

    /**
     * 插件类型
     */
    public const TYPES = [0 => "通用扩展", 1 => "支付扩展", 2 => "网站模版"];

    /**
     * 会员免费分组
     */
    public const GROUPS = [0 => "不参与会员免费", 1 => "专业版、企业版免费", 2 => "企业版免费"];

    /**
     * 各类型插件在本机的目录（相对站点根目录）
     */
    public const DIRS = [0 => "app/Plugin", 1 => "app/Pay", 2 => "app/View/User/Theme"];

    /**
     * 按 id 在自己名下找插件时，每页取多少、最多翻几页
     */
    private const PAGE_SIZE = 100;
    private const MAX_PAGES = 20;

    /**
     * @param \App\Service\App $app
     */
    public function __construct(protected \App\Service\App $app)
    {
    }

    /**
     * @return array
     */
    abstract public function tools(): array;

    /**
     * @param string $name
     * @param array $args
     * @return array|null
     * @throws JSONException
     */
    abstract public function call(string $name, array $args): ?array;

    /**
     * @return string[]
     */
    public function names(): array
    {
        return array_column($this->tools(), "name");
    }

    /**
     * 在自己名下找插件（开发者列表的那一行）：给了 plugin_key 就按关键词搜再精确比对，否则按 id 逐页找
     * @param int $id
     * @param string $key
     * @return array
     * @throws JSONException
     */
    public function findPlugin(int $id, string $key = ""): array
    {
        if ($key !== "") {
            $result = $this->store(fn() => $this->app->developerPlugins(["page" => 1, "limit" => self::PAGE_SIZE, "keyword" => $key]));
            foreach ((array)($result['rows'] ?? []) as $row) {
                if (is_array($row) && strcasecmp((string)($row['plugin_key'] ?? ""), $key) === 0 && ($id <= 0 || (int)($row['id'] ?? 0) === $id)) {
                    return $row;
                }
            }
            throw new JSONException("在你名下没找到 plugin_key 为 {$key} 的插件");
        }

        for ($page = 1; $page <= self::MAX_PAGES; $page++) {
            $result = $this->store(fn() => $this->app->developerPlugins(["page" => $page, "limit" => self::PAGE_SIZE]));
            $rows = (array)($result['rows'] ?? []);
            foreach ($rows as $row) {
                if (is_array($row) && (int)($row['id'] ?? 0) === $id) {
                    return $row;
                }
            }
            if (count($rows) < self::PAGE_SIZE) {
                break;
            }
        }
        throw new JSONException("在你名下没找到 id 为 {$id} 的插件");
    }

    /**
     * 自己名下的全部插件，id => 开发者列表的那一行
     * @param int $maxPages
     * @return array
     * @throws JSONException
     */
    protected function myPlugins(int $maxPages = 10): array
    {
        $plugins = [];
        for ($page = 1; $page <= $maxPages; $page++) {
            $result = $this->store(fn() => $this->app->developerPlugins(["page" => $page, "limit" => self::PAGE_SIZE]));
            $rows = (array)($result['rows'] ?? []);
            foreach ($rows as $row) {
                if (is_array($row) && (int)($row['id'] ?? 0) > 0) {
                    $plugins[(int)$row['id']] = $row;
                }
            }
            if (count($rows) < self::PAGE_SIZE) {
                break;
            }
        }
        return $plugins;
    }

    /**
     * 调商店：商店的提示原样抛出，网络这类异常统一成「暂时无法连接」
     * @param callable $call
     * @return array
     * @throws JSONException
     */
    protected function store(callable $call): array
    {
        try {
            $data = $call();
        } catch (JSONException $e) {
            throw $e;
        } catch (\Throwable) {
            throw new JSONException("应用商店暂时无法连接，请稍后再试");
        }
        return is_array($data) ? $data : [];
    }

    /**
     * 商店的插件名称、简介可能带网页标签：给 AI 的一律转成纯文字
     * @param mixed $value
     * @param int $max 0=不截断
     * @return string
     */
    protected static function plain(mixed $value, int $max = 0): string
    {
        $text = is_scalar($value) ? (string)$value : "";
        $text = trim(html_entity_decode(strip_tags($text), ENT_QUOTES | ENT_HTML5, "UTF-8"));
        return $max > 0 ? mb_substr($text, 0, $max) : $text;
    }

    /**
     * @param mixed $date
     * @return string Y-m-d H:i:s（商店时区 UTC+8），不合法或为空时是 ""
     */
    protected static function date(mixed $date): string
    {
        $date = is_scalar($date) ? trim((string)$date) : "";
        return preg_match('/^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?$/D', $date) && !str_starts_with($date, "0000") ? $date : "";
    }

    /**
     * @param mixed $value
     * @return int
     */
    protected static function count(mixed $value): int
    {
        return is_numeric($value) ? max(0, (int)$value) : 0;
    }
}
