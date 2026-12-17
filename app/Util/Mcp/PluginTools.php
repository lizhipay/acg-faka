<?php
declare(strict_types=1);

namespace App\Util\Mcp;

use Kernel\Exception\JSONException;

/**
 * 单个插件：看完整状态（get_plugin）、改简介（set_description）。
 *
 * @package App\Util\Mcp
 */
final class PluginTools extends Toolset
{
    /**
     * 简介字数上限（商店 /developer/descriptionSet）
     */
    public const DESCRIPTION_MAX = 255;

    /**
     * @return array
     */
    public function tools(): array
    {
        return [
            [
                "name" => "get_plugin",
                "description" => "查看自己名下某个插件的完整状态：上架状态、最近一次提交的审核状态、驳回原因（Markdown 原文，审核员写的）、版本、价格、会员免费分组、是否私有、有效的手动授权数，以及点赞、评论、待处理的问题回报和功能建议、平均评分与评分人数、未读通知数。返回的 next_step 用大白话写了现在该做什么，可以直接转述给用户。plugin_id 和 plugin_key 二选一（刚用 create_plugin 建好、还不知道 id 时用 plugin_key）。",
                "inputSchema" => [
                    "type" => "object",
                    "properties" => [
                        "plugin_id" => ["type" => "integer", "minimum" => 1, "description" => "插件 id（来自 list_plugins 或 create_plugin 的返回）"],
                        "plugin_key" => ["type" => "string", "pattern" => "^[A-Za-z][A-Za-z0-9_]{3,31}$", "description" => "插件标识，例如 HelloWorld；不知道 id 时用它"],
                    ],
                ],
            ],
            [
                "name" => "set_description",
                "description" => "修改自己插件在应用商店显示的简介。1-255 字，可以换行，纯文本（网页标签会被商店去掉），不能包含表情符号等四字节字符。任何上架状态都能改，不需要重新提交审核。商店会先做内容审核，不通过时会返回原因；内容和现在一样、或同一个插件当天已成功修改 10 次，也会被拒绝。改之前先把新简介给用户确认。",
                "inputSchema" => [
                    "type" => "object",
                    "properties" => [
                        "plugin_id" => ["type" => "integer", "minimum" => 1, "description" => "插件 id（来自 list_plugins）"],
                        "description" => ["type" => "string", "minLength" => 1, "maxLength" => self::DESCRIPTION_MAX, "description" => "新的简介，1-255 字，可换行"],
                    ],
                    "required" => ["plugin_id", "description"],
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
            "get_plugin" => $this->get($args),
            "set_description" => $this->describe($args),
            default => null,
        };
    }

    /**
     * @param array $args
     * @return array
     * @throws JSONException
     */
    private function get(array $args): array
    {
        $id = Args::id($args, "plugin_id", false);
        $key = Args::string($args, "plugin_key");
        if ($id <= 0 && $key === "") {
            throw new JSONException("请给 plugin_id 或 plugin_key 其中一个");
        }
        if ($key !== "" && !preg_match('/^[A-Za-z][A-Za-z0-9_]{3,31}$/D', $key)) {
            throw new JSONException("plugin_key 格式不正确：字母开头，只能有英文字母、数字和下划线，4-32 位");
        }

        $row = $this->findPlugin($id, $key);
        $pluginId = (int)$row['id'];
        $type = (int)($row['type'] ?? 0);
        $group = (int)($row['group'] ?? 0);
        $status = (int)($row['status'] ?? 0);
        $review = (int)($row['audit_review_status'] ?? 0);
        $pluginKey = (string)($row['plugin_key'] ?? "");
        $icon = trim((string)($row['icon'] ?? ""));

        $data = [
            "id" => $pluginId,
            "plugin_key" => $pluginKey,
            "plugin_name" => self::plain($row['plugin_name'] ?? ""),
            "type" => $type,
            "type_label" => self::TYPES[$type] ?? "未知",
            "local_dir" => (self::DIRS[$type] ?? self::DIRS[0]) . "/" . $pluginKey,
            "version" => (string)($row['version'] ?? ""),
            "price" => round(max(0, (float)($row['price'] ?? 0)), 2),
            "group" => $group,
            "group_label" => self::GROUPS[$group] ?? "未知",
            "description" => self::plain($row['description'] ?? ""),
            "web_site" => (string)($row['web_site'] ?? ""),
            "icon" => $icon === "" || preg_match('#^https?://#i', $icon) ? $icon : \App\Service\App::APP_URL . "/" . ltrim($icon, "/"),
            "status" => $status,
            "status_label" => self::STATUS[$status] ?? "未知",
            "audit_review_status" => $review,
            "audit_review_label" => self::REVIEW[$review] ?? "未知",
            "rejected" => $status === 2 || $review === 3,
            "error_reason" => trim((string)($row['error_reason'] ?? "")),
            "next_step" => self::nextStep($status, $review),
        ];

        //点赞、评论这些来自商店的互动汇总；那边暂时不可用时其余信息照给
        try {
            $summary = $this->store(fn() => $this->app->social("authorSummary"));
            $stats = [];
            foreach ((array)($summary['list'] ?? []) as $item) {
                if (is_array($item) && (int)($item['plugin_id'] ?? 0) === $pluginId) {
                    $stats = $item;
                    break;
                }
            }
            $data['private'] = (bool)($stats['private'] ?? false);
            $data['grants'] = self::count($stats['grants'] ?? 0);
            $data['feedback'] = [
                "likes" => self::count($stats['likes'] ?? 0),
                "comments" => self::count($stats['comments'] ?? 0),
                "open" => self::count($stats['open'] ?? 0),
                "rating" => round(min(5, max(0, (float)($stats['rating'] ?? 0))), 1),
                "rating_count" => self::count($stats['rating_count'] ?? 0),
                "unread" => self::count($stats['unread'] ?? 0),
            ];
        } catch (JSONException $e) {
            $data['private'] = null;
            $data['grants'] = null;
            $data['feedback'] = null;
            $data['feedback_note'] = "评论、评分与私有状态暂时取不到（" . $e->getMessage() . "），其余信息不受影响";
        }

        return $data;
    }

    /**
     * @param array $args
     * @return array
     * @throws JSONException
     */
    private function describe(array $args): array
    {
        $id = Args::id($args, "plugin_id");
        $raw = $args['description'] ?? null;
        if (!is_string($raw)) {
            throw new JSONException("description 必须是字符串");
        }
        $description = Args::text($raw);
        $length = mb_strlen($description);
        if ($length < 1) {
            throw new JSONException("简介不能为空");
        }
        if ($length > self::DESCRIPTION_MAX) {
            throw new JSONException("简介最多 " . self::DESCRIPTION_MAX . " 个字（现在是 {$length} 个字），请精简后再试");
        }
        if (Args::hasFourByte($description)) {
            throw new JSONException("简介不能包含表情符号等四字节字符（商店存不下），请删掉后再试");
        }

        $data = $this->store(fn() => $this->app->developerDescriptionSet(["id" => $id, "description" => $description]));
        $saved = is_scalar($data['description'] ?? null) ? (string)$data['description'] : $description;
        return ["message" => "简介已更新", "plugin_id" => $id, "description" => $saved];
    }

    /**
     * 现在该做什么（对照商店的状态表：status=2 与 status=1+审核驳回是两种不同的「被驳回」）
     * @param int $status
     * @param int $review
     * @return string
     */
    private static function nextStep(int $status, int $review): string
    {
        return match ($status) {
            0 => "还在开发中：在本机写好插件后，用 upload_install_kit 打包上传并提交审核。",
            3 => "正在审核，等审核结果就好（审核中不能再提交）。之后再用 get_plugin 查看结果。",
            2 => "首次上架被驳回：先看 error_reason 里的驳回原因，改好后用 upload_install_kit 重新提交（不需要新建插件）。",
            1 => match ($review) {
                1 => "已上架；最近一次提交的更新包正在审核，等结果就好。",
                3 => "已上架，但最近一次更新被驳回：先看 error_reason，改好后用 submit_update 重新提交更新。",
                default => "已上架。发布新版本用 submit_update；也可以用 set_price 改价、set_description 改简介、grant_plugin 授权给指定用户。",
            },
            default => "",
        };
    }
}
