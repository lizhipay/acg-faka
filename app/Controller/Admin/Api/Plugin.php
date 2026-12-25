<?php
declare(strict_types=1);

namespace App\Controller\Admin\Api;

use App\Consts\Hook;
use App\Controller\Base\API\Manage;
use App\Interceptor\ManageSession;
use App\Interceptor\Owner;
use App\Model\ManageLog;
use App\Util\AdminPassword;
use App\Util\ConfigSecret;
use App\Util\Theme;
use Kernel\Annotation\Interceptor;
use Kernel\Annotation\Post;
use Kernel\Context\Interface\Request;
use Kernel\Exception\JSONException;
use Kernel\Waf\Filter;

#[Interceptor([ManageSession::class, Owner::class], Interceptor::TYPE_API)]
class Plugin extends Manage
{
    /**
     * @return array
     */
    public function getPlugins(): array
    {
        //列表只带要显示的几项（PLUGIN_SUBMIT 换成 HAS_SUBMIT，配置只留 STATUS、top），表单和完整配置在打开配置时由 getPluginConfig 取
        $plugins = \Kernel\Util\Plugin::getSummaries();
        $appStore = (array)json_decode((string)file_get_contents(BASE_PATH . "/runtime/plugin/store.cache"), true);
        $path = BASE_PATH . "/app/Plugin/";

        //搜索不分大小写：插件名里 AI / USDT / Telegram 这类词大小写各异，
        //站长按小写打进去搜不到很反直觉
        $keywords = trim(urldecode((string)($_POST['keywords'] ?? '')));
        $status = $_POST['equal-status'];

        foreach ($plugins as $key => $plugin) {

            $plugins[$key]["id"] = $plugin[\App\Consts\Plugin::PLUGIN_NAME];
            if (!array_key_exists($plugins[$key]["id"], $appStore)) {
                $plugins[$key]['icon'] = "/favicon.ico";
            } else {
                $plugins[$key]['icon'] = \App\Service\App::APP_URL . $appStore[$plugins[$key]["id"]]['icon'];

                if ($plugin['VERSION'] !== $appStore[$plugin['PLUGIN_NAME']]["version"]) {
                    $plugins[$key]['HAVE_UPDATE'] = true;
                }
            }

            //判断文档是否存在
            if (is_dir($path . $plugins[$key]["id"] . "/Wiki")) {
                $plugins[$key]['wiki'] = "/admin/plugin/wiki?plugin={$plugins[$key]["id"]}";
            }

            if ($status !== "" && $status !== null) {
                //未运行
                if ((int)$plugin[\App\Consts\Plugin::PLUGIN_CONFIG]['STATUS'] != $status) {
                    unset($plugins[$key]);
                }
            }


            if ($keywords !== '') {
                //除了显示名与简介，插件标识也参与匹配：装过的人更习惯直接打 TranslationBot、Usdt 这种英文名
                $haystack = [
                    (string)($plugin[\App\Consts\Plugin::NAME] ?? ''),
                    (string)($plugin[\App\Consts\Plugin::DESCRIPTION] ?? ''),
                    (string)($plugin[\App\Consts\Plugin::PLUGIN_NAME] ?? ''),
                ];
                $hit = false;
                foreach ($haystack as $text) {
                    if ($text !== '' && mb_stripos($text, $keywords) !== false) {
                        $hit = true;
                        break;
                    }
                }
                if (!$hit) {
                    unset($plugins[$key]);
                }
            }
        }

        $plugins = array_values($plugins);

        usort($plugins, function ($a, $b) {
            $aTop = ($a['PLUGIN_CONFIG']['top'] ?? 0) == 1 ? 1 : 0;
            $bTop = ($b['PLUGIN_CONFIG']['top'] ?? 0) == 1 ? 1 : 0;
            return $bTop <=> $aTop;
        });

        usort($plugins, function ($a, $b) {
            return ($b['HAVE_UPDATE'] ?? false) <=> ($a['HAVE_UPDATE'] ?? false);
        });

        //插件名/简介来自各插件的 Info.php，属动态文案：翻译放在关键字筛选之后，
        //保证搜索仍按中文原文匹配
        $plugins = \Kernel\Util\Lang::transList($plugins, [
            \App\Consts\Plugin::NAME,
            \App\Consts\Plugin::DESCRIPTION,
        ], 'meta');

        return $this->json(200, 'success', ["list" => $plugins]);
    }

    /**
     * 插件列表点「配置」时才取：这一个插件的配置表单（PLUGIN_SUBMIT）与完整配置（PLUGIN_CONFIG）
     * @return array
     * @throws JSONException
     */
    public function getPluginConfig(): array
    {
        $id = $this->request->post("id");
        //只认插件目录下真实存在的目录名，拼进路径之前就排除了 ../ 这类写法
        if (!is_string($id) || $id === '' || !in_array($id, \Kernel\Util\File::scan(BASE_PATH . "/app/Plugin/"), true)) {
            throw new JSONException("插件不存在");
        }
        $plugin = \Kernel\Util\Plugin::getPlugin($id, false);
        if (!$plugin) {
            throw new JSONException("插件不存在");
        }
        $submit = $plugin[\App\Consts\Plugin::PLUGIN_SUBMIT];
        $config = (array)$plugin[\App\Consts\Plugin::PLUGIN_CONFIG];
        $fields = ConfigSecret::fields($submit);
        return $this->json(200, 'success', $this->utf8Safe([
            //密钥原文不下发浏览器，PLUGIN_SECRETS 只说明哪几个已经设置（字段名 => 表单里的类型）
            \App\Consts\Plugin::PLUGIN_SUBMIT => ConfigSecret::maskForm($submit, $config, $fields),
            \App\Consts\Plugin::PLUGIN_CONFIG => ConfigSecret::mask($config, $fields),
            'PLUGIN_SECRETS' => (object)ConfigSecret::stored($config, $fields),
        ]));
    }

    /**
     * 查看这个插件已设置的密钥：要再输一次后台登录密码
     * @return array
     * @throws JSONException
     */
    public function getPluginSecrets(): array
    {
        $id = $this->request->post("id");
        if (!is_string($id) || $id === '' || !in_array($id, \Kernel\Util\File::scan(BASE_PATH . "/app/Plugin/"), true)) {
            throw new JSONException("插件不存在");
        }
        $plugin = \Kernel\Util\Plugin::getPlugin($id, false);
        if (!$plugin) {
            throw new JSONException("插件不存在");
        }
        $manage = AdminPassword::confirm($this->getManage(), $this->request, "查看插件({$id})的密钥");
        ManageLog::log($manage, "查看了插件({$id})的密钥");
        $config = (array)$plugin[\App\Consts\Plugin::PLUGIN_CONFIG];
        $fields = ConfigSecret::fields($plugin[\App\Consts\Plugin::PLUGIN_SUBMIT]);
        return $this->json(200, 'success', $this->utf8Safe([
            'secrets' => (object)array_intersect_key($config, ConfigSecret::stored($config, $fields)),
        ]));
    }

    /**
     * 网站设置页打开某个模板的设置时才取：设置表单（submit）、已保存的设置（setting），
     * 以及完整的模板信息（info，表单脚本会读里面的图标清单之类）
     * @return array
     * @throws JSONException
     */
    public function getThemeConfig(): array
    {
        $id = $this->request->post("id");
        if (!is_string($id) || !preg_match('/^[A-Za-z][A-Za-z0-9_]{0,63}$/D', $id)) {
            throw new JSONException("模板不存在");
        }
        $theme = Theme::getConfig($id);
        if (empty($theme)) {
            throw new JSONException("模板不存在");
        }
        return $this->json(200, 'success', $this->utf8Safe([
            "info" => $theme['info'],
            "theme" => $theme['theme'],
            "submit" => $theme['submit'],
            "setting" => $theme['setting'],
        ]));
    }

    /**
     * 插件、模板文件里偶尔有不合法的 UTF-8，直接交给输出会整份编码失败、前端拿到空白：先替换掉
     * @param array $data
     * @return array
     */
    private function utf8Safe(array $data): array
    {
        $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        return is_string($json) ? (array)json_decode($json, true) : [];
    }

    /**
     * @param Request $request
     * @return array
     * @throws JSONException
     * @throws \ReflectionException
     * @throws \Throwable
     */
    public function setConfig(Request $request): array
    {
        $map = $request->post(flags: Filter::NORMAL);

        // 安全加固：插件配置键名仅允许 [A-Za-z0-9_]。攻击者曾把 PHP 代码藏进数组"键名"，
        // 经 var_export 落库、再由 _plugin_stop→_plugin_set_config 手写拼接重写时逃逸引号，
        // 造成配置文件代码注入 RCE。全站插件配置键（STATUS/top/...）均在此字符集内，故直接丢弃非法键名。
        $map = array_filter($map, static fn($k): bool => preg_match('/^[A-Za-z0-9_]+$/D', (string)$k) === 1, ARRAY_FILTER_USE_KEY);

        $id = $request->get("id") ?: $request->post("id");

        if (!$id) {
            throw new JSONException("插件不存在");
        }

        if (isset($map['id'])) {
            unset($map['id']);
        }

        $plugin = \Kernel\Util\Plugin::getPlugin($id, false);

        if (!$plugin) {
            throw new JSONException("插件不存在");
        }
        $config = (array)$plugin[\App\Consts\Plugin::PLUGIN_CONFIG];

        if (isset($map['STATUS'])) {
            if ((int)$config['STATUS'] == 0 && $map['STATUS'] == 1) {
                _plugin_start($id);
                ManageLog::log($this->getManage(), "启动了插件({$id})");
                return $this->json(200, "插件已启动");
            } else if ((int)$config['STATUS'] == 1 && $map['STATUS'] == 0) {
                _plugin_stop($id);
                ManageLog::log($this->getManage(), "停止了插件({$id})");
                return $this->json(200, "插件已停止");
            }
        }

        $fields = ConfigSecret::fields($plugin[\App\Consts\Plugin::PLUGIN_SUBMIT]);
        $values = [];
        foreach ($map as $k => $v) {
            $values[$k] = is_scalar($v) && !ConfigSecret::isLiteral((string)$k, $fields) ? urldecode((string)$v) : $v;
        }
        $cleared = $request->get("cleared");
        $values = ConfigSecret::restore($values, $config, $fields, is_string($cleared) ? explode(',', $cleared) : []);
        foreach ($values as $k => $v) {
            if (is_scalar($v) && urldecode((string)$map[$k]) !== (string)$v) {
                //留空的密钥补回了原值：保存钩子也要拿到它，写法和表单送来的一样（插件会自己再 urldecode 一次）
                $map[$k] = str_replace(['%', '+'], ['%25', '%2B'], (string)$v);
            }
        }
        $config = array_replace($config, $values);

        hook(Hook::ADMIN_API_PLUGIN_SAVE_CONFIG, $id, $map); //12/09-重写HOOK逻辑
        \Kernel\Util\Plugin::runHookState($id, \Kernel\Annotation\Plugin::SAVE_CONFIG, $id, $map);//2022/01/12新增插件保存配置逻辑，无需启用插件也可以hook

        $configFile = BASE_PATH . '/app/Plugin/' . $id . '/Config/Config.php';
        setConfig($config, $configFile);
        ManageLog::log($this->getManage(), "修改了插件({$id})的配置");
        return $this->json(200, '配置已生效');
    }

    /**
     * @return array
     * @throws JSONException
     */
    public function setThemeConfig(): array
    {
        $map = $this->request->post(flags: Filter::NORMAL);
        // 安全加固：同 setConfig，主题配置键名仅允许 [A-Za-z0-9_]，拦截键名注入。
        $map = array_filter($map, static fn($k): bool => preg_match('/^[A-Za-z0-9_]+$/D', (string)$k) === 1, ARRAY_FILTER_USE_KEY);
        $id = $this->request->get("id") ?: $this->request->post("id");

        if (!$id) {
            throw new JSONException("模板不存在");
        }

        if (isset($map['id'])) {
            unset($map['id']);
        }

        $theme = Theme::getConfig($id);
        if (empty($theme)) {
            throw new JSONException("模板不存在");
        }
        $config = $theme["setting"];
        foreach ($map as $k => $v) {
            $config[$k] = is_scalar($v) ? urldecode((string)$v) : $v;
        }
        setConfig($config, BASE_PATH . "/app/View/User/Theme/{$id}/Setting.php");
        ManageLog::log($this->getManage(), "修改了主题({$id})的配置");
        return $this->json(200, '模板设置已生效');
    }

    /**
     * 获取插件日志
     * @param string $handle
     * @return array
     */
    public function getPluginLog(#[Post] string $handle): array
    {
        $pluginLog = \App\Util\Plugin::getPluginLog($handle);
        return $this->json(200, 'success', ['log' => $pluginLog]);
    }

    /**
     * @param string $handle
     * @return array
     */
    public function ClearPluginLog(#[Post] string $handle): array
    {
        \App\Util\Plugin::ClearPluginLog($handle);
        ManageLog::log($this->getManage(), "清空了插件({$handle})的运行日志");
        return $this->json(200, 'success');
    }

}