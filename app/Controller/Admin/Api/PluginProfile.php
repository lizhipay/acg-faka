<?php
declare(strict_types=1);

namespace App\Controller\Admin\Api;

use App\Controller\Base\API\Manage;
use App\Interceptor\ManageSession;
use App\Interceptor\Owner;
use App\Interceptor\Waf;
use App\Model\ManageLog;
use Kernel\Annotation\Interceptor;
use Kernel\Util\HookProfiler;

/**
 * 外挂耗时取样（外挂列表页的「效能分析」）：开始/停止取样、读取各外挂在钩子上的耗时汇总。
 * 只给站长：取样期间每个请求都会多写一次汇总文件。
 */
#[Interceptor([Waf::class, ManageSession::class, Owner::class], Interceptor::TYPE_API)]
class PluginProfile extends Manage
{
    public function status(): array
    {
        $status = HookProfiler::status();
        foreach ($status['plugins'] as &$row) {
            $row['name'] = self::displayName((string)$row['plugin']);
        }
        unset($row);
        return $this->json(data: $status);
    }

    /** 外挂的显示名（Info.php 的 NAME），读不到就用目录名 */
    private static function displayName(string $plugin): string
    {
        if (!preg_match('/^[A-Za-z0-9_]+$/', $plugin)) {
            return $plugin;
        }
        $info = BASE_PATH . '/app/Plugin/' . $plugin . '/Config/Info.php';
        if (!is_file($info)) {
            return $plugin;
        }
        try {
            $data = (array)require($info);
            return (string)($data[\App\Consts\Plugin::NAME] ?? $plugin) ?: $plugin;
        } catch (\Throwable $e) {
            return $plugin;
        }
    }

    public function start(): array
    {
        $minutes = (int)($_POST['minutes'] ?? 10);
        HookProfiler::clear();
        $until = HookProfiler::start($minutes);
        ManageLog::log($this->getManage(), "开始外挂耗时取样（" . max(1, min(HookProfiler::MAX_MINUTES, $minutes)) . " 分钟）");
        return $this->json(200, "已开始取样", ['until' => $until]);
    }

    public function stop(): array
    {
        HookProfiler::stop();
        return $this->json(200, "已停止取样");
    }

    public function clear(): array
    {
        HookProfiler::clear();
        return $this->json(200, "已清空");
    }
}
