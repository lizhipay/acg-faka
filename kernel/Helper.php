<?php
declare (strict_types=1);
# install symfony/var-dump to your project
# composer require symfony/var-dumper

// use namespace
use App\Util\Opcache;
use App\Util\Str;
use Kernel\Util\Plugin;
use Kernel\Util\View;
use Symfony\Component\VarDumper\Cloner\VarCloner;
use Symfony\Component\VarDumper\Dumper\CliDumper;
use Symfony\Component\VarDumper\Dumper\HtmlDumper as SymfonyHtmlDumper;

/**
 * Class HtmlDumper
 */
class HtmlDumper extends SymfonyHtmlDumper
{
    /**
     * Colour definitions for output.
     *
     * @var array
     */
    protected $styles = [
        'default' => 'background-color:#fff; color:#222; line-height:1.2em; font-weight:normal; font:12px Monaco, Consolas, monospace; word-wrap: break-word; white-space: pre-wrap; position:relative; z-index:100000',
        'num' => 'color:#a71d5d',
        'const' => 'color:#795da3',
        'str' => 'color:#df5000',
        'cchr' => 'color:#222',
        'note' => 'color:#a71d5d',
        'ref' => 'color:#a0a0a0',
        'public' => 'color:#795da3',
        'protected' => 'color:#795da3',
        'private' => 'color:#795da3',
        'meta' => 'color:#b729d9',
        'key' => 'color:#df5000',
        'index' => 'color:#a71d5d',
    ];
}

/**
 * Class Dumper
 */
class Dumper
{
    /**
     * Dump a value with elegance.
     *
     * @param mixed $value
     * @return void
     */
    public function dump($value)
    {
        if (class_exists(CliDumper::class)) {
            $dumper = 'cli' === PHP_SAPI ? new CliDumper : new HtmlDumper;
            $dumper->dump((new VarCloner)->cloneVar($value));
        } else {
            var_dump($value);
        }
    }
}

if (!function_exists('dd')) {
    /**
     * Dump the passed variables and end the script.
     *
     * @param mixed
     * @return void
     */
    function dd(...$args)
    {
        foreach ($args as $x) {
            (new Dumper)->dump($x);
        }
        die(1);
    }
}

if (!function_exists('dda')) {
    /**
     * Dump the passed array variables and end the script.
     *
     * @param mixed
     * @return void
     */
    function dda(...$args)
    {
        foreach ($args as $x) {
            (new Dumper)->dump($x->toArray());
        }
        die(1);
    }
}


if (!function_exists("config")) {
    /**
     * @param string $name
     * @return array
     */
    function config(string $name): array
    {
        $data = \Kernel\Util\Context::get("config_" . $name);
        if ($data) {
            return $data;
        }
        $file = BASE_PATH . '/config/' . $name . ".php";
        if (!file_exists($file)) {
            return [];
        }
        $data = require($file);
        \Kernel\Util\Context::set("config_" . $name, $data);
        return $data;
    }
}
if (!function_exists("setConfig")) {
    /**
     * @param array $data
     * @param string $file
     * @param bool $reset
     * @throws \Kernel\Exception\JSONException
     */
    function setConfig(array $data, string $file, bool $reset = false): void
    {
        $config = [];

        if (!$reset && is_file($file)) {
            $loaded = require $file;
            if (is_array($loaded)) {
                $config = $loaded;
            }
        }

        $config = array_replace($config, $data);

        $content = <<<PHP
<?php
declare(strict_types=1);

return %s;
PHP;

        $content = sprintf($content, var_export($config, true));

        if (file_put_contents($file, $content, LOCK_EX) === false) {
            throw new \Kernel\Exception\JSONException('没有文件写入权限');
        }

        Opcache::invalidate($file);
    }
}

if (!function_exists("di")) {
    /**
     * @param $object
     * @throws ReflectionException
     */
    function di(&$object)
    {
        $dependencies = config("dependencies");
        $ref = new \ReflectionClass($object);
        $reflectionProperties = $ref->getProperties();
        foreach ($reflectionProperties as $property) {
            $bs = $property->getAttributes();
            $bt = 0;
            foreach ($bs as $b) {
                if ($b->getName() == \Kernel\Annotation\Inject::class) {
                    $bt++;
                }
            }
            if ($bt == 0) {
                continue;
            }
            $reflectionProperty = new \ReflectionProperty($object, $property->getName());
            #拿到对象类型
            $type = $reflectionProperty->getType()->getName();
            $reflectionPropertiesAttributes = $reflectionProperty->getAttributes();
            foreach ($reflectionPropertiesAttributes as $propertiesAttribute) {
                $ins = $propertiesAttribute->newInstance();
                if ($ins instanceof \Kernel\Annotation\Inject) {
                    $service = $dependencies[$type];
                    if ($service) {
                        $obj = new $service;
                    } else {
                        $obj = new $type;
                    }
                    Closure::bind(function () use ($obj, $object, $property) {
                        $object->{$property->getName()} = $obj;
                    }, null, $object)();
                    di($obj);
                }
            }
        }
    }
}


if (!function_exists("dat")) {
    function dat(string $type, $value): float|object|int|bool|array|string
    {
        return match ($type) {
            "bool" => (boolean)$value,
            "int" => (integer)$value,
            "float" => (double)$value,
            "string" => (string)$value,
            "array" => (array)$value,
            "object" => (object)$value,
        };
    }
}
if (!function_exists("getLocalRouter")) {
    function getLocalRouter(): string
    {
        return \Kernel\Util\Context::get(\Kernel\Consts\Base::ROUTE);
    }
}

if (!function_exists("lang")) {
    /**
     * 翻译文本：当前语言=zh-cn 时零开销直返；miss 自动收集并回原文
     */
    function lang(?string $text, string $scene = "api"): string
    {
        if ($text === null || $text === "") {
            return (string)$text;
        }
        return \Kernel\Util\Lang::trans($text, $scene);
    }
}

if (!function_exists("t")) {
    /**
     * 模板翻译函数：#{t("中文")}
     */
    function t(?string $text): string
    {
        return lang($text, "tpl");
    }
}

if (!function_exists("active")) {
    /**
     * 菜单高亮：按路由前缀匹配，替代模板里的中文 $title 比较（国际化前置改造）。
     * $title 现在会被翻译，再拿它跟中文字面量比较，换语言后高亮就全失效了。
     *
     * @param string|string[] $prefix 路由前缀（如 /user/cash）；传数组表示任一命中即高亮，
     *                                用于一个入口聚合多个页面的场景（底部导航的「经营」「钱包」等）
     * @param string $class 命中时输出的内容，默认 active；各主题类名不同可自行传入
     */
    function active(string|array $prefix, string $class = "active"): string
    {
        $router = (string)getLocalRouter();
        foreach ((array)$prefix as $item) {
            if (str_starts_with($router, (string)$item)) {
                return $class;
            }
        }
        return "";
    }
}

if (!function_exists("lang_dict_script")) {
    /**
     * 非源语言时输出字典脚本标签：URL 带版本号，浏览器 immutable 强缓存
     */
    function lang_dict_script(): string
    {
        $lang = \Kernel\Util\Lang::get();
        if ($lang === \Kernel\Util\Lang::SOURCE) {
            return "";
        }
        return '<script src="/user/api/lang/dict?lang=' . $lang . '&v=' . \Kernel\Util\Lang::version() . '"></script>';
    }
}

if (!function_exists("lang_code")) {
    /**
     * 当前语言的 BCP-47 代码，供 <html lang="…"> 使用。
     * 站内一律小写存放（zh-cn / pt-br），这里把地区子标签还原成大写。
     */
    function lang_code(): string
    {
        return \Kernel\Util\Lang::tag(\Kernel\Util\Lang::get());
    }
}

if (!function_exists("lang_menu")) {
    /**
     * 语言切换器数据源：#{foreach lang_menu() as $l} ... #{/foreach}
     *
     * 每项 code / name / short / active。只含站长当前启用的语言——
     * 模板照着渲染就行，站长加语言、停用语言都不用再改模板。
     *
     * @return array<int, array{code:string,name:string,short:string,active:bool}>
     */
    function lang_menu(): array
    {
        return \Kernel\Util\Lang::menu();
    }
}

if (!function_exists("feedback")) {
    /**
     * 统一错误出口。
     *
     * @param string $value 错误信息；"404 Not Found" 走标准找不到页面
     * @param int $status 响应状态码：路由找不到是 404，其余未捕获异常是 500。
     *                    此前一律隐式 200——错误页照常渲染，但搜索引擎会把不存在的
     *                    地址当正常内容收录，健康检查与访问统计也永远看不到错误率。
     * @return string
     */
    function feedback(string $value, int $status = 404)
    {
        if ($value != "404 Not Found") {
            debug($value);
        }

        if (!headers_sent()) {
            http_response_code($status);
        }

        $value = lang($value);

        if (!DEBUG) {
            return View::render("404.html", ["msg" => "404 Not Found"]);
        }

        return "<!DOCTYPEhtml><htmllang='zh-CN'><head><meta name='viewport' content='width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no'><metacharset='utf-8'><title>{$value}</title></head><body style='margin: 0px;'><center style='color: #ffffff;background-color: #ff6f6f;padding-top: 18px;padding-bottom: 18px;font-size: 18px;'>{$value}</center></body></html>";
    }
}


if (!function_exists("hook")) {
    function hook(int $point, mixed &...$args)
    {
        $result = Plugin::hook($point, ...$args);
        //false 也是有效的决策结果（如 SMTP 钩子里表示“已处理但失败”），不能被当成空值吞掉
        if ($result !== null && $result !== "" && $result !== []) {
            return $result;
        }
    }
}

if (!function_exists("getHookNum")) {
    function getHookNum(int $point): int
    {
        return Plugin::getHookNum($point);
    }
}


if (!function_exists("debug")) {
    function debug(string $message): void
    {
        //放在 runtime/ 下：以前写在站点根目录的 runtime.log，滚动出来的 runtime.log.1 不以 .log 结尾，
        //伪静态的敏感后缀规则拦不住，会被当静态文件直接下载。runtime/ 整个目录本来就被拦。
        $directory = BASE_PATH . '/runtime/log';
        if (!is_dir($directory)) {
            @mkdir($directory, 0755, true);
        }
        $path = $directory . '/debug.log';
        //旧位置的残留挪进来，不留在站点根目录
        foreach (['/runtime.log' => '/debug.legacy.log', '/runtime.log.1' => '/debug.legacy.log.1'] as $legacy => $target) {
            if (is_file(BASE_PATH . $legacy) && !is_link(BASE_PATH . $legacy)) {
                @rename(BASE_PATH . $legacy, $directory . $target);
            }
        }
        //滚动：每个 500 都会追加这里，无上限会被免登录高频请求打满磁盘。超过 20MB 就滚动一份(只留最近一份历史)。
        if (@filesize($path) > 20 * 1024 * 1024) {
            @rename($path, $path . '.1');
        }
        file_put_contents($path, "[" . date("Y-m-d H:i:s", time()) . "]:" . $message . PHP_EOL, FILE_APPEND);
    }
}


if (!function_exists("maskSensitive")) {
    /**
     * 递归屏蔽数组中的敏感字段，用于日志脱敏，避免明文密钥/密码/令牌落盘。
     * 字段名匹配敏感模式时其值一律替换为 ***（不改变结构，仅隐去值）。
     * @param mixed $data
     * @return mixed
     */
    function maskSensitive(mixed $data): mixed
    {
        if (!is_array($data)) {
            return $data;
        }
        static $pattern = '/(pass|pwd|secret|token|cookie|authorization|salt|private_?key|public_?key|app_?secret|api_?key|mch_?key|md5_?key|(^|_)key$|(^|_)sign$)/i';
        //名字以 _key 结尾但本身是公开标识的字段，日志里要看得到（插件标识）
        static $public = ['plugin_key' => true];
        $masked = [];
        foreach ($data as $k => $v) {
            if (is_array($v)) {
                $masked[$k] = maskSensitive($v);
            } elseif (is_string($k) && $v !== null && $v !== '' && !isset($public[strtolower($k)]) && preg_match($pattern, $k)) {
                $masked[$k] = '***';
            } else {
                $masked[$k] = $v;
            }
        }
        return $masked;
    }
}


if (!function_exists("getPluginConfig")) {
    function getPluginConfig(string $name)
    {
        return require(BASE_PATH . '/app/Plugin/' . $name . '/Config/Config.php');
    }
}

if (!function_exists("PluginView")) {
    function PluginView(string $src, bool $debug = false): string
    {
        $route = explode("/", trim($_GET['s'], "/"));
        if (strtolower($route[0]) == "plugin") {
            $pluginName = ucfirst($route[1]);
            return "/app/Plugin/{$pluginName}/View/{$src}?v=" . Plugin::getPlugin($pluginName)[\App\Consts\Plugin::VERSION] . (!$debug ?: "&debug=" . Str::generateRandStr(16));
        }

        return "";
    }
}

if (!function_exists("Plugin")) {
    function Plugin(string $pluginName, string $src, bool $debug = false): string
    {
        return "/app/Plugin/{$pluginName}/{$src}?v=" . Plugin::getPlugin($pluginName)[\App\Consts\Plugin::VERSION] . (!$debug ?: "&debug=" . Str::generateRandStr(16));
    }
}


if (!function_exists("css")) {
    function css(array|string $resource, array|string|null $backup = null, bool $cdn = true): string
    {
        if (DEBUG && $backup !== null) {
            $resource = $backup;
        }
        $res = '';
        $debugRandom = DEBUG ? "&debug=" . Str::generateRandStr(8) : "";
        $cdnSupport = $cdn ? 'class="cdn-support"' : '';
        if (is_array($resource)) {
            foreach ($resource as $item) {
                $res .= sprintf('<link rel="stylesheet" href="%s" ' . $cdnSupport . '>', $item . (str_contains($item, "?") ? "&" : "?") . 'v=' . APP_VERSION . $debugRandom);
            }
        } else {
            $res = sprintf('<link rel="stylesheet" href="%s" ' . $cdnSupport . '>', $resource . (str_contains($resource, "?") ? "&" : "?") . 'v=' . APP_VERSION . $debugRandom);
        }
        return $res;
    }
}

if (!function_exists("js")) {
    function js(array|string $resource, array|string|null $backup = null, bool $cdn = true): string
    {
        if (DEBUG && $backup !== null) {
            $resource = $backup;
        }
        $res = '';
        $debugRandom = DEBUG ? "&debug=" . Str::generateRandStr(8) : "";
        $cdnSupport = $cdn ? ' class="cdn-support"' : '';
        if (is_array($resource)) {
            foreach ($resource as $item) {
                $res .= sprintf('<script src="%s" ' . $cdnSupport . '></script>', $item . (str_contains($item, "?") ? "&" : "?") . 'v=' . APP_VERSION . $debugRandom);
            }
        } else {
            $res = sprintf('<script src="%s" ' . $cdnSupport . '></script>', $resource . (str_contains($resource, "?") ? "&" : "?") . 'v=' . APP_VERSION . $debugRandom);
        }
        return $res;
    }
}


if (!function_exists('ready_get_value')) {

    /**
     * @param mixed $value
     * @return string|bool|null
     */
    function _ready_get_value(mixed $value): string|bool|null
    {
        if (is_int($value) || is_float($value) || is_bool($value)) {
            // 对于数字和布尔值，不添加双引号
            $value = var_export($value, true);
        } else {
            // Line breaks, quotes and tags must not end the inline script; numeric strings stay strings.
            $value = json_encode(
                is_array($value) ? $value : (string)$value,
                JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_INVALID_UTF8_SUBSTITUTE
            );
        }
        return $value;
    }
}


if (!function_exists("ready")) {
    function ready(string $resource, array $variable = []): string
    {
        $var = '';
        foreach ($variable as $key => $value) {
            $var .= "setVar('{$key}' , " . _ready_get_value($value) . ");";
        }
        return '<script>' . $var . 'ready("' . $resource . (str_contains($resource, "?") ? "&" : "?") . 'v=' . APP_VERSION . (DEBUG ? "&debug=" . Str::generateRandStr(8) : '') . '");</script>';
    }
}


if (!function_exists("set_script_var")) {
    function set_script_var(array $vars): string
    {
        $str = "<script>";
        foreach ($vars as $name => $var) {
            $str .= "setVar(\"{$name}\"," . _ready_get_value($var) . ");";
        }
        return $str . "</script>";
    }
}