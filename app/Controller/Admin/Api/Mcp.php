<?php
declare(strict_types=1);

namespace App\Controller\Admin\Api;

use App\Controller\Base\API\Manage;
use App\Interceptor\ManageSession;
use App\Interceptor\Owner;
use App\Interceptor\Waf;
use App\Model\ManageLog;
use App\Util\Client;
use App\Util\McpAccess;
use Kernel\Annotation\Interceptor;
use Kernel\Exception\JSONException;

/**
 * MCP 访问秘钥管理（后台会话保护）。
 *
 * 供开发者中心页面读取/重置/开关 MCP 接入秘钥。秘钥存于 config/mcp.php，
 * 与 config/store.php 同构、同在被 git 忽略的 /config 目录；读写都走 App\Util\McpAccess（Claude 插件的一键接入共用）。
 *
 * @package App\Controller\Admin\Api
 */
//MCP access_key 是「免会话即可读取插件真实凭据 / 操作开发者商店」的高价值机密，明文经 info() 返回，
//必须收敛到站长(type==0)本人：加 Owner 墙，堵住任意管理员档位读取/轮换/开关秘钥的暴露面（F-11）。
#[Interceptor([Waf::class, ManageSession::class, Owner::class], Interceptor::TYPE_API)]
class Mcp extends Manage
{
    /**
     * Claude 插件提供一键接入的类（插件实现 connected(): bool 与 link(): string）
     */
    private const CLAUDE_BRIDGE = "\\App\\Plugin\\Claude\\Core\\DevMcp";

    /**
     * @return array
     */
    public function info(): array
    {
        return $this->json(data: $this->payload(McpAccess::config()));
    }

    /**
     * 生成/重置访问秘钥（重置即刻吊销旧秘钥）。
     * @return array
     * @throws JSONException
     */
    public function reset(): array
    {
        $data = McpAccess::generate();

        ManageLog::log($this->getManage(), "重置了MCP访问秘钥(v{$data['key_version']})");

        return $this->json(200, "新的访问秘钥已生成", $this->payload($data));
    }

    /**
     * 启用/停用 MCP 接口（保留秘钥）。
     * @return array
     * @throws JSONException
     */
    public function toggle(): array
    {
        $cfg = McpAccess::config();
        if (empty($cfg['access_key'])) {
            throw new JSONException("请先生成访问秘钥");
        }

        $enabled = !((bool)($cfg['enabled'] ?? false));
        McpAccess::write(["enabled" => $enabled]);

        ManageLog::log($this->getManage(), ($enabled ? "启用" : "停用") . "了MCP接口");

        $cfg['enabled'] = $enabled;
        return $this->json(200, $enabled ? "已启用" : "已停用", $this->payload($cfg));
    }

    /**
     * 组装前端展示数据。
     * @param array $cfg
     * @return array
     */
    private function payload(array $cfg): array
    {
        $url = Client::getUrl() . McpAccess::endpointPath();
        return [
            "configured" => !empty($cfg['access_key']),
            "enabled" => (bool)($cfg['enabled'] ?? false),
            "url" => $url,
            "access_key" => (string)($cfg['access_key'] ?? ""),
            "created_at" => (string)($cfg['created_at'] ?? ""),
            "key_version" => (int)($cfg['key_version'] ?? 0),
            "https" => str_starts_with($url, "https://"),
            "claude" => $this->claude(),
        ];
    }

    /**
     * Claude 插件的一键接入：插件已安装并在运行、给得出本站页面的链接时才显示。
     * 插件没装、停用、出错都只当没有，开发者中心不能被插件拖垮
     * @return array {installed, connected, link}
     */
    private function claude(): array
    {
        $hidden = ["installed" => false, "connected" => false, "link" => ""];
        try {
            $class = self::CLAUDE_BRIDGE;
            $file = BASE_PATH . "/app/Plugin/Claude/Config/Config.php";
            if (!class_exists($class) || !is_file($file)) {
                return $hidden;
            }
            $config = require $file;
            if (!is_array($config) || (int)($config['STATUS'] ?? 0) !== 1) {
                return $hidden;
            }
            $link = method_exists($class, "link") ? $this->sameSiteLink((string)$class::link()) : "";
            if ($link === "") {
                return $hidden;
            }
            $connected = method_exists($class, "connected") && $class::connected() === true;
            return ["installed" => true, "connected" => $connected, "link" => $link];
        } catch (\Throwable) {
            //插件出错时整块不显示
            return $hidden;
        }
    }

    /**
     * 插件给的链接只收本站页面：相对路径原样，本站的完整网址转成路径，其余一律不要
     * @param string $link
     * @return string
     */
    private function sameSiteLink(string $link): string
    {
        $link = trim($link);
        if ($link === "" || strlen($link) > 512 || preg_match('/[\x00-\x20\x7f\\\\]/', $link)) {
            return "";
        }
        if (preg_match('#^https?://#i', $link)) {
            $parts = parse_url($link);
            $site = parse_url(Client::getUrl());
            if (!is_array($parts) || !is_array($site) || isset($parts['user']) || isset($parts['pass'])
                || strcasecmp((string)($parts['host'] ?? ""), (string)($site['host'] ?? "")) !== 0
                || ($parts['port'] ?? null) !== ($site['port'] ?? null)) {
                return "";
            }
            $link = ($parts['path'] ?? "/") . (isset($parts['query']) ? "?" . $parts['query'] : "") . (isset($parts['fragment']) ? "#" . $parts['fragment'] : "");
        }
        return str_starts_with($link, "/") && !str_starts_with($link, "//") ? $link : "";
    }
}
