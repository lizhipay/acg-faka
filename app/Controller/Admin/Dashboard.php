<?php
declare(strict_types=1);

namespace App\Controller\Admin;


use App\Controller\Base\View\Manage;
use App\Interceptor\ManageSession;
use App\Model\Config;
use Kernel\Annotation\Interceptor;

/**
 * Class Dashboard
 * @package App\Controller\Admin
 */
#[Interceptor(ManageSession::class)]
class Dashboard extends Manage
{
    /**
     * 仪表盘首页
     * @return string
     * @throws \Kernel\Exception\ViewException
     */
    public function index(): string
    {
        return  $this->render("控制台","Dashboard/Index.html");
    }

    /**
     * 手机「添加到主屏幕」用的应用清单。启动地址走安全入口，会话丢失后冷启动也进得来；只有登录后才取得到，不会对外暴露入口
     * @return string
     */
    public function manifest(): string
    {
        $entrance = strtolower(trim(trim((string)Config::get('admin_entrance')), '/'));
        $name = trim((string)Config::get('shop_name')) ?: lang('后台管理', 'tpl');
        $icon = static fn(int $size, string $purpose): array => [
            'src' => "/assets/admin/images/app/icon-{$size}.png",
            'sizes' => "{$size}x{$size}",
            'type' => 'image/png',
            'purpose' => $purpose,
        ];

        header('Content-Type: application/manifest+json; charset=utf-8');
        header('Cache-Control: private, no-cache');
        return (string)json_encode([
            'id' => '/admin',
            'name' => $name,
            'short_name' => $name,
            'start_url' => '/' . ($entrance ?: 'admin'),
            'scope' => '/',
            'display' => 'standalone',
            'icons' => [$icon(192, 'any'), $icon(512, 'any'), $icon(512, 'maskable')],
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
}