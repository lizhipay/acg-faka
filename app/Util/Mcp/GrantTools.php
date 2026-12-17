<?php
declare(strict_types=1);

namespace App\Util\Mcp;

use Kernel\Exception\JSONException;

/**
 * 手动授权与私有模式：grant_plugin / list_grants / revoke_grant / set_private。
 *
 * 对应商店 /developer/grant、grants、grantRevoke、privateSet（核心 3.8.8 起），规则见商店 API_CHANGES 第十六节。
 *
 * @package App\Util\Mcp
 */
final class GrantTools extends Toolset
{
    /**
     * 授权备注字数上限（商店 GrantService::NOTE_MAX）
     */
    public const NOTE_MAX = 128;

    /**
     * 把免费或会员免费的插件设为私有前要先讲清楚的影响（与后台「授权与私有」窗口同一句）
     */
    private const PRIVATE_WARNING = "设为私有后，只有你手动授权或买过的人能看到、安装与验证；目前没有授权记录但已安装的站点，下次验证时会失效。";

    /**
     * @return array
     */
    public function tools(): array
    {
        return [
            [
                "name" => "grant_plugin",
                "description" => "把自己的插件授权给应用商店里的指定用户（按对方在商店的用户名）。只能授权已上架（status=1）的插件。期限：expire_date 留空或填 permanent 为永久，或填 YYYY-MM-DD（当天 23:59:59 到期，必须晚于现在）。授权后，对方在自己后台「应用商店 → 已订阅」里会看到这个插件，按「一键授权至本机」绑定到自己的服务器后就能安装。对方已经有这个插件的授权时，这次不会重复授权，而是返回 already_has=true：先问用户是否要再给对方一份（例如给他的另一台服务器），用户同意后再带 confirm=true 调用。每个作者每天最多授权 50 次。授权前先和用户确认对象和期限；记录可用 list_grants 查看、revoke_grant 撤销。",
                "inputSchema" => [
                    "type" => "object",
                    "properties" => [
                        "plugin_id" => ["type" => "integer", "minimum" => 1, "description" => "插件 id（来自 list_plugins）"],
                        "username" => ["type" => "string", "minLength" => 1, "maxLength" => 64, "description" => "对方在应用商店的用户名（精确匹配，不能有空白）"],
                        "expire_date" => ["type" => "string", "pattern" => "^(|permanent|\\d{4}-\\d{2}-\\d{2})$", "default" => "permanent", "description" => "到期日 YYYY-MM-DD；留空或 permanent 表示永久"],
                        "note" => ["type" => "string", "maxLength" => self::NOTE_MAX, "description" => "选填备注（单行，最多 128 字），例如对方的站点或用途"],
                        "confirm" => ["type" => "boolean", "default" => false, "description" => "对方已有授权、用户也同意再给一份时才传 true"],
                    ],
                    "required" => ["plugin_id", "username"],
                ],
            ],
            [
                "name" => "list_grants",
                "description" => "查看某个插件手动开出去的授权记录（新的在前）：被授权人、期限、备注、状态（有效/已撤销），以及对方是否已经把授权绑定到自己的服务器（服务器 IP 已打码）。也会带上这个插件现在是否私有。",
                "inputSchema" => [
                    "type" => "object",
                    "properties" => [
                        "plugin_id" => ["type" => "integer", "minimum" => 1, "description" => "插件 id（来自 list_plugins）"],
                        "status" => ["type" => "integer", "enum" => [1, 2], "description" => "选填：1=只看有效的，2=只看已撤销的；不填=全部"],
                        "page" => ["type" => "integer", "minimum" => 1, "default" => 1, "description" => "页码，从 1 开始"],
                        "limit" => ["type" => "integer", "minimum" => 1, "maximum" => 50, "default" => 20, "description" => "每页数量，最多 50"],
                    ],
                    "required" => ["plugin_id"],
                ],
            ],
            [
                "name" => "revoke_grant",
                "description" => "撤销一条手动授权（grant_id 来自 list_grants）：对方立即失去这个插件的使用权，不能恢复（要恢复只能重新授权）。撤销前务必先向用户确认是哪一条、给谁的。重复撤销同一条也会返回成功。",
                "inputSchema" => [
                    "type" => "object",
                    "properties" => [
                        "grant_id" => ["type" => "integer", "minimum" => 1, "description" => "授权记录 id（list_grants 返回的 grant_id）"],
                    ],
                    "required" => ["grant_id"],
                ],
            ],
            [
                "name" => "set_private",
                "description" => "开启或关闭插件的私有模式。私有插件不在应用商店展示，只有作者、官方人员和被授权或买过的人看得到、装得上、能更新；对私有插件，免费以及专业版/企业版免费都不再适用。任何上架状态都能设置。把免费或会员免费的插件设为私有时，这次不会直接生效，而是返回 needs_confirm=true 和影响说明：先讲给用户听，用户同意后再带 confirm=true 调用。",
                "inputSchema" => [
                    "type" => "object",
                    "properties" => [
                        "plugin_id" => ["type" => "integer", "minimum" => 1, "description" => "插件 id（来自 list_plugins）"],
                        "private" => ["type" => "boolean", "description" => "true=设为私有，false=取消私有"],
                        "confirm" => ["type" => "boolean", "default" => false, "description" => "用户已了解影响、同意设为私有时传 true"],
                    ],
                    "required" => ["plugin_id", "private"],
                ],
            ],
        ];
    }

    /**
     * @param string $name
     * @param array $args
     * @return array|null
     * @throws JSONException
     */
    public function call(string $name, array $args): ?array
    {
        return match ($name) {
            "grant_plugin" => $this->grant($args),
            "list_grants" => $this->grants($args),
            "revoke_grant" => $this->revoke($args),
            "set_private" => $this->setPrivate($args),
            default => null,
        };
    }

    /**
     * @param array $args
     * @return array
     * @throws JSONException
     */
    private function grant(array $args): array
    {
        $pluginId = Args::id($args, "plugin_id");
        $username = Args::string($args, "username");
        if ($username === "") {
            throw new JSONException("请提供 username（对方在应用商店的用户名）");
        }
        if (mb_strlen($username) > 64 || preg_match('/\s/u', $username)) {
            throw new JSONException("username 格式不正确：最多 64 个字，不能有空白");
        }
        $expire = $this->expireDate(Args::string($args, "expire_date"));
        $note = $this->note($args['note'] ?? "");
        $confirm = Args::flag($args, "confirm", false);

        try {
            $data = $this->store(fn() => $this->app->developerGrant([
                "plugin_id" => $pluginId,
                "username" => $username,
                "expire_date" => $expire,
                "note" => $note,
                "confirm" => $confirm ? 1 : 0,
            ]));
        } catch (JSONException $e) {
            //对方已经有授权：不当成失败，告诉 AI 先问用户
            if ($e->getCode() === 409 && !$confirm) {
                return [
                    "granted" => false,
                    "already_has" => true,
                    "message" => $e->getMessage(),
                    "hint" => "对方已经有这个插件的授权（买过、被赠送或之前授权过），这次没有重复授权。如果用户确认要再给对方一份（例如装在另一台服务器上），带 confirm=true 再调用一次。",
                ];
            }
            throw $e;
        }

        $grant = $this->grantRow((is_array($data['grant'] ?? null) ? $data['grant'] : $data) + ["note" => $note]);
        return [
            "granted" => true,
            "already_has" => false,
            "message" => "已授权给 {$username}",
            "grant" => $grant,
            "next_step" => "对方在自己后台「应用商店 → 已订阅」里会看到这个插件，按「一键授权至本机」绑定到自己的服务器后就能安装。",
        ];
    }

    /**
     * @param array $args
     * @return array
     * @throws JSONException
     */
    private function grants(array $args): array
    {
        $pluginId = Args::id($args, "plugin_id");
        [$page, $limit] = Args::page($args, 20, 50);
        $query = ["plugin_id" => $pluginId, "page" => $page, "limit" => $limit];
        $status = $args['status'] ?? null;
        if ($status !== null && $status !== "") {
            if (!(is_int($status) || is_string($status)) || !in_array((string)$status, ["1", "2"], true)) {
                throw new JSONException("status 只能是 1（有效）或 2（已撤销）");
            }
            $query['status'] = (int)$status;
        }

        $data = $this->store(fn() => $this->app->developerGrants($query));
        $list = [];
        foreach ((array)($data['list'] ?? []) as $row) {
            if ($grant = $this->grantRow($row)) {
                $list[] = $grant;
            }
        }
        $total = self::count($data['total'] ?? count($list));
        return [
            "plugin_id" => $pluginId,
            "total" => $total,
            "page" => $page,
            "has_more" => isset($data['has_more']) ? (bool)$data['has_more'] : $page * $limit < $total,
            "private" => isset($data['private']) ? (bool)$data['private'] : null,
            "grants" => $list,
        ];
    }

    /**
     * @param array $args
     * @return array
     * @throws JSONException
     */
    private function revoke(array $args): array
    {
        $grantId = Args::id($args, "grant_id");
        $data = $this->store(fn() => $this->app->developerGrantRevoke(["grant_id" => $grantId]));
        return [
            "message" => "已撤销授权，对方立即失去这个插件的使用权",
            "grant_id" => $grantId,
            "status" => 2,
            "revoke_date" => self::date($data['revoke_date'] ?? ""),
        ];
    }

    /**
     * @param array $args
     * @return array
     * @throws JSONException
     */
    private function setPrivate(array $args): array
    {
        $pluginId = Args::id($args, "plugin_id");
        if (!array_key_exists("private", $args) || $args['private'] === null || $args['private'] === "") {
            throw new JSONException("缺少参数 private（true=设为私有，false=取消私有）");
        }
        $private = Args::flag($args, "private", false);
        $confirm = Args::flag($args, "confirm", false);

        //免费的、专业版／企业版能免费用的插件一设私有，没有授权记录的已装站点就会失效：和后台一样先讲清楚
        if ($private && !$confirm) {
            $row = $this->findPlugin($pluginId);
            if ((float)($row['price'] ?? 0) <= 0 || in_array((int)($row['group'] ?? 0), [1, 2], true)) {
                return [
                    "applied" => false,
                    "needs_confirm" => true,
                    "warning" => self::PRIVATE_WARNING,
                    "hint" => "这个插件是免费的或会员免费的。先把上面的影响讲给用户听，用户同意后带 confirm=true 再调用。",
                ];
            }
        }

        $data = $this->store(fn() => $this->app->developerPrivateSet(["plugin_id" => $pluginId, "value" => $private ? 1 : 0]));
        $now = isset($data['private']) ? (bool)$data['private'] : $private;
        return [
            "applied" => true,
            "needs_confirm" => false,
            "private" => $now,
            "message" => $now ? "已设为私有" : "已取消私有",
        ];
    }

    /**
     * 到期日：空或 permanent＝永久（交给商店的是空字符串），否则必须是真实存在的 Y-m-d；是否晚于现在由商店判断
     * @param string $raw
     * @return string
     * @throws JSONException
     */
    private function expireDate(string $raw): string
    {
        if ($raw === "" || strcasecmp($raw, "permanent") === 0 || $raw === "永久") {
            return "";
        }
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $raw, $date) || !checkdate((int)$date[2], (int)$date[3], (int)$date[1])) {
            throw new JSONException("expire_date 格式不正确：填 YYYY-MM-DD（例如 2027-01-31），或留空、填 permanent 表示永久");
        }
        return $raw;
    }

    /**
     * 备注：按商店同一规则整理成单行纯文本，最多 NOTE_MAX 字
     * @param mixed $raw
     * @return string
     * @throws JSONException
     */
    private function note(mixed $raw): string
    {
        if ($raw === null) {
            return "";
        }
        if (!is_string($raw)) {
            throw new JSONException("note 必须是字符串");
        }
        $note = trim((string)preg_replace('/[\s\p{Z}]+/u', " ", Args::text(strip_tags($raw))));
        $length = mb_strlen($note);
        if ($length > self::NOTE_MAX) {
            throw new JSONException("备注最多 " . self::NOTE_MAX . " 个字（现在是 {$length} 个字）");
        }
        return $note;
    }

    /**
     * 一条授权记录。到期日为空或在 2099 年以后都算永久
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
        $username = $target['username'] ?? $row['username'] ?? "";
        $expire = substr(self::date($row['expire_date'] ?? ""), 0, 10);
        $permanent = $expire === "" || (int)substr($expire, 0, 4) >= 2099;
        $status = (int)($row['status'] ?? 1) === 2 ? 2 : 1;
        $license = is_array($row['license'] ?? null) ? $row['license'] : null;

        $result = [
            "grant_id" => $id,
            "username" => mb_substr(is_scalar($username) ? (string)$username : "", 0, 64),
            "permanent" => $permanent,
            "expire_date" => $permanent ? "" : $expire,
            "expired" => !$permanent && $expire < date("Y-m-d"),
            "note" => mb_substr(is_scalar($row['note'] ?? null) ? (string)$row['note'] : "", 0, 200),
            "status" => $status,
            "status_label" => $status === 2 ? "已撤销" : "有效",
            "create_date" => self::date($row['create_date'] ?? ""),
            "revoke_date" => self::date($row['revoke_date'] ?? ""),
        ];
        if ($license !== null) {
            $exists = (bool)($license['exists'] ?? false);
            $bound = $exists && (bool)($license['bound'] ?? false);
            $ip = mb_substr(is_scalar($license['server_ip'] ?? null) ? (string)$license['server_ip'] : "", 0, 64);
            $result['license'] = [
                "exists" => $exists,
                "bound" => $bound,
                "server_ip" => $ip,
                "label" => !$exists ? "授权已不存在" : ($bound ? "已绑定到对方的服务器" . ($ip !== "" ? " {$ip}" : "") : "对方还没绑定到自己的服务器"),
            ];
        }
        return $result;
    }
}
