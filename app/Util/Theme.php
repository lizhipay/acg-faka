<?php
declare(strict_types=1);

namespace App\Util;

/**
 * Class Theme
 * @package App\Util
 */
class Theme
{

    /**
     * @param string $name
     * @return array|null
     */
    public static function getConfig(string $name): ?array
    {
        try {
            $data = Context::get("theme_" . $name);
            if ($data) {
                return $data;
            }

            $interface = "\\App\\View\\User\\Theme\\{$name}\\Config";
            $submitJsPath = BASE_PATH . "/app/View/User/Theme/{$name}/Submit.js";

            if (!interface_exists($interface)) {
                return null;
            }

            $info = $interface::INFO;
            $info['KEY'] = $name;


            $ref = new \ReflectionClass($interface);
            $submit = $ref->getConstant("SUBMIT");

            if (!$submit) {
                $submit = [];
            }

            //获取配置。保存设置时已经废除过缓存，这里只在文件被别处改过时才刷新（前台每个页面都会走到这里）
            $setting = [];
            $settingPath = BASE_PATH . "/app/View/User/Theme/{$name}/Setting.php";
            Opcache::refresh($settingPath);

            if (file_exists($settingPath)) {
                $setting = (array)require($settingPath);
                foreach ($submit as $index => $item) {
                    if (isset($setting[$item['name']])) {
                        $submit[$index]['default'] = $setting[$item['name']];
                    }
                }
            }

            if (is_file($submitJsPath)) {
                $submit = file_get_contents($submitJsPath) ?: "";
            }

            $data = ["info" => $info, "theme" => $interface::THEME, "submit" => $submit, "setting" => $setting];
            Context::set("theme_" . $name, $data);
            return $data;
        } catch (\Throwable $e) {
            return null;
        }
    }

    /**
     * @return array
     */
    public static function getThemes(): array
    {
        $plug = [];
        foreach (self::directories() as $value) {
            $platformInfo = self::getConfig($value);
            if (!empty($platformInfo)) {
                $plug[] = $platformInfo;
            }
        }
        return $plug;
    }

    /**
     * 网站设置页的模板清单：只带下拉框和更新提示要用的几项（标识、名称、版本、作者、简介），
     * 不读设置表单（Submit.js 动辄几十 KB）和已保存的设置，这两样在打开某个模板的设置时再取
     * @return array [{info: {KEY, NAME, VERSION, AUTHOR, DESCRIPTION, WEB_SITE}}]
     */
    public static function getSummaries(): array
    {
        $list = [];
        foreach (self::directories() as $name) {
            $interface = "\\App\\View\\User\\Theme\\{$name}\\Config";
            try {
                if (!interface_exists($interface)) {
                    continue;
                }
                $info = (array)$interface::INFO;
            } catch (\Throwable $e) {
                continue;
            }
            $summary = ['KEY' => $name];
            foreach (['NAME', 'VERSION', 'AUTHOR', 'DESCRIPTION', 'WEB_SITE'] as $field) {
                if (array_key_exists($field, $info)) {
                    $summary[$field] = $info[$field];
                }
            }
            $list[] = ['info' => $summary];
        }
        return $list;
    }

    /**
     * @return string[]
     */
    private static function directories(): array
    {
        $path = BASE_PATH . '/app/View/User/Theme/';
        $dir = [];
        foreach (scandir($path) ?: [] as $item) {
            if ($item != '.' && $item != '..' && is_dir($path . $item)) {
                $dir[] = $item;
            }
        }
        return $dir;
    }
}