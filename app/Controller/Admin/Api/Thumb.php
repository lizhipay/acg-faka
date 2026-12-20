<?php
declare(strict_types=1);

namespace App\Controller\Admin\Api;

use App\Controller\Base\API\Manage;
use App\Interceptor\ManageSession;
use App\Util\Thumbnail;
use Kernel\Annotation\Interceptor;

#[Interceptor(ManageSession::class, Interceptor::TYPE_API)]
class Thumb extends Manage
{
    /**
     * 后台列表里的商品图、分类图标第一次显示时来这里：生成缩略图后跳到它的静态地址（之后列表接口直接给静态地址，不再经过 PHP）；
     * 不适合缩的跳回原图。只认本站上传目录里的 JPG、PNG、WebP、GIF，其余一律 404
     * @return string
     */
    public function image(): string
    {
        $target = Thumbnail::make($this->request->get('src'));
        if ($target === null) {
            http_response_code(404);
            return '';
        }
        //跳转本身不缓存：缩略图被清掉后不会一直指向不存在的文件
        header('Cache-Control: no-store');
        header('Location: ' . $target, true, 302);
        return '';
    }
}
