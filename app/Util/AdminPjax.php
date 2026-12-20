<?php
declare(strict_types=1);

namespace App\Util;

/**
 * 后台 pjax 换页只替换 #pjax-container，客户端从不使用容器外的任何东西（侧栏、顶栏、<head>、页尾脚本、外框钩子的输出）。
 * 这种请求只渲染容器本身，省掉外框的渲染、外框钩子与传输；整页请求（刷新、新分页、pjax 失败后的硬跳转）照旧渲染完整页面。
 */
final class AdminPjax
{
    public const CONTAINER = '#pjax-container';

    public static function fragment(): bool
    {
        if (strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET')) !== 'GET') {
            return false;
        }
        if (empty($_SERVER['HTTP_X_PJAX'])) {
            return false;
        }
        //只认后台自己的容器；外挂页面里自建的 pjax 容器拿不到外框会坏掉，照旧给整页
        $container = trim((string)($_SERVER['HTTP_X_PJAX_CONTAINER'] ?? ''));
        return $container === self::CONTAINER;
    }
}
