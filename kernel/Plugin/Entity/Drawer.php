<?php
declare (strict_types=1);

namespace Kernel\Plugin\Entity;

use Kernel\Component\ToArray;
use Kernel\Util\Plugin;

/**
 * 后台详情抽屉的插件扩充（Hook::HACK_RECORD_DRAWER）。
 *
 * $drawer 是抽屉名：user（会员管理）、commodity（商品管理）。
 * $code 是一段 JS 对象字面量，可带 actions / quick / alerts / sections / tabs 五个插槽，写法见 wiki 的钩子文档。
 */
class Drawer
{
    use ToArray;

    public string $drawer;
    public string $code;
    public string $plugin;

    /**
     * @param string $drawer
     * @param string $code
     */
    public function __construct(string $drawer, string $code)
    {
        $this->drawer = $drawer;
        $this->code = $code;
        //订阅方不用自己报名字：钩子分发时当前插件名就在这里。前端用它给插件的分页编号、取 data.ext 里属于这个插件的那份数据
        $this->plugin = (string)(Plugin::$currentPluginName ?? '');
    }
}
