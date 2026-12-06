<?php
declare(strict_types=1);

use App\Util\AdminEntrance;
use Illuminate\Database\Capsule\Manager;
use Kernel\Annotation\Collector;
use Kernel\Consts\Base;
use Kernel\Container\Di;
use Kernel\Context\Request;
use Kernel\Exception\NotFoundException;
use Kernel\Plugin\Hook;
use Kernel\Util\Context;
use Kernel\Util\Plugin;
use Kernel\Util\RequestLogger;
use Kernel\Waf\Firewall;

date_default_timezone_set("Asia/Shanghai");
error_reporting(0);
const BASE_PATH = __DIR__ . "/../";
require(BASE_PATH . '/vendor/autoload.php');
require("Helper.php");

App\Util\Client::guardHost();

define("BASE_APP_SERVER", match ((int)config("store")['server']) {
    0 => App\Service\App::MAIN_SERVER,
    1 => App\Service\App::STANDBY_SERVER1,
    2 => App\Service\App::STANDBY_SERVER2,
    3 => App\Service\App::GENERAL_SERVER
});
define("APP_VERSION", config('app')['version']);

session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'httponly' => true,
    'samesite' => 'Lax',
    'secure' => App\Util\Client::isSecureRequest(),
]);
session_name("ACG-SHOP");

try {
    preg_match('/\/item\/(\d+)/', $_GET['s'] ?? "/", $_item);
    preg_match('/\/cat\/(\d+|recommend)/', $_GET['s'] ?? "/", $_cat);

    if (isset($_item[1]) && is_numeric($_item[1])) {
        $_GET['s'] = "/user/index/item";
        $_GET['mid'] = $_item[1];
    }

    if (isset($_cat[1]) && (is_numeric($_cat[1]) || $_cat[1] == "recommend")) {
        $_GET['s'] = "/user/index/index";
        $_GET['cid'] = $_cat[1];
    }

    $routeSegments = explode("/", (string)($_GET['s'] ?? ''));
    // Only the canonical spelling is routable. Silently trimming " callback" into "callback" let
    // whitespace variants slip past path-based guards in front of PHP (nginx/WAF rules) while still
    // dispatching to the same action, so a segment with surrounding whitespace is a 404 instead.
    foreach ($routeSegments as $seg) {
        if ($seg !== trim($seg)) {
            throw new NotFoundException("404 Not Found");
        }
    }
    $routePath = implode("/", array_filter($routeSegments, static fn(string $seg): bool => $seg !== ''));
    // A backslash is a PHP namespace separator once the segments are joined into a controller
    // class below ("Admin\Authentication/login" dispatches to App\Controller\Admin\Authentication),
    // but every "/"-based route check (AdminEntrance, plugins, interceptors) sees a different first
    // segment. No legitimate route contains one, so reject it here before any of those checks run.
    if (str_contains($routePath, "\\")) {
        throw new NotFoundException("404 Not Found");
    }
    if ($routePath === '') {
        $routePath = "user/index/index";
    }
    $_GET['s'] = $routePath;
    // File-card download link /download/<token>: the path stays as it is (plugins that act on
    // storefront routes must not see a shop page); only the controller is pinned further down.
    $_download = preg_match('~^download/([a-f0-9]{48})$~D', $routePath, $_downloadMatch) === 1;
    if ($_download) {
        $_GET['token'] = $_downloadMatch[1];
    }
    Context::set(\Kernel\Context\Interface\Request::class, new Request());
    if (trim($routePath, "/") == 'admin') {
        header('location:' . "/admin/authentication/login");
        exit;
    }

    $s = explode("/", trim((string)$routePath, '/'));
    Context::set(Base::ROUTE, "/" . implode("/", $s));
    Context::set(Base::LOCK, (string)file_get_contents(BASE_PATH . "/kernel/Install/Lock"));
    Context::set(Base::IS_INSTALL, file_exists(BASE_PATH . '/kernel/Install/Lock'));
    Context::set(Base::OPCACHE, extension_loaded("Zend OPcache") || extension_loaded("opcache"));
    Context::set(Base::STORE_STATUS, file_exists(BASE_PATH . "/kernel/Plugin.php"));
    Context::set(Base::LANGUAGE, \Kernel\Util\Lang::detect());

    $count = count($s);
    $controller = "App\\Controller";
    $ends = end($s);

    if (strtolower($s[0]) == "plugin") {
        $controller = "App";
        Plugin::$currentControllerPluginName = ucfirst(trim((string)$s[1]));
    }

    foreach ($s as $j => $x) {
        if ($j == ($count - 1)) {
            break;
        }
        if (strtolower($s[0]) == "plugin" && $j == 2) {
            $controller .= "\\Controller";
        }
        $controller .= '\\' . ucfirst(trim($x));
    }

    $parameter = explode('.', $ends);

    $action = array_shift($parameter);

    if ($_download) {
        $controller = \App\Controller\User\Download::class;
        $action = "file";
    }

    $_GET["_PARAMETER"] = Firewall::inst()->xssKiller($parameter);

    $capsule = new Manager();
    $db_config = config('database');
    $db_config['options'][PDO::ATTR_PERSISTENT] = true;

    $capsule->addConnection($db_config);

    $capsule->setAsGlobal();

    $capsule->bootEloquent();

    if (Context::get(Base::STORE_STATUS) && Context::get(Base::IS_INSTALL)) {
        require("Plugin.php");
        Hook::inst()->load();
        hook(\App\Consts\Hook::KERNEL_INIT);
        AdminEntrance::guard();
    }

    if (!headers_sent()) {
        header("X-Content-Type-Options: nosniff");
        header("X-Frame-Options: SAMEORIGIN");
        header("Referrer-Policy: strict-origin-when-cross-origin");
        header("Content-Security-Policy: frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
        if (\App\Util\Csp::enabled()) {
            header(\App\Util\Csp::header() . ": " . \App\Util\Csp::policy());
        }
    }

    RequestLogger::logCurrentRequest(Context::get(\Kernel\Context\Interface\Request::class));

    if (strtolower(trim((string)Context::get(Base::ROUTE), '/')) === '404.html') {
        try {
            $originUri = explode('?', (string)($_SERVER['REQUEST_URI'] ?? ''))[0];
            $notFoundUri = $originUri !== '' ? $originUri : '/404.html';
            hook(\App\Consts\Hook::HTTP_NOT_FOUND, $notFoundUri);
        } catch (Throwable $ignored) {
        }
        exit(feedback("404 Not Found", 200));
    }

    if (!class_exists($controller)) {
        throw new NotFoundException("404 Not Found");
    }

    $controllerInstance = new $controller;

    if (!method_exists($controllerInstance, $action)) {
        throw new NotFoundException("404 Not Found");
    }

    Collector::instance()->classParse($controllerInstance, function (\ReflectionAttribute $attribute) {
        $attribute->newInstance();
    });

    Collector::instance()->methodParse($controllerInstance, $action, function (\ReflectionAttribute $attribute) {
        $attribute->newInstance();
    });

    Di::instance()->inject($controllerInstance);

    $parameters = Collector::instance()->getMethodParameters($controllerInstance, $action, $_REQUEST);
    hook(\App\Consts\Hook::CONTROLLER_CALL_BEFORE, $controllerInstance, $action);
    $result = call_user_func_array([$controllerInstance, $action], $parameters);
    hook(\App\Consts\Hook::CONTROLLER_CALL_AFTER, $controllerInstance, $action, $result);
    hook(\App\Consts\Hook::HTTP_ROUTE_RESPONSE, $routePath, $result);

    if ($result === null) {
        return;
    }

    if (!is_scalar($result)) {
        header('content-type:application/json;charset=utf-8');
        echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    } else {
        $hasContentType = false;
        foreach (headers_list() as $responseHeader) {
            if (str_starts_with(strtolower($responseHeader), 'content-type:')) {
                $hasContentType = true;
                break;
            }
        }
        if (!$hasContentType) {
            header("Content-type: text/html; charset=utf-8");
        }
        echo $result;
    }
} catch (Throwable $e) {
    if ($e instanceof NotFoundException) {
        try {
            $notFoundRoute = RequestLogger::maskDownloadTokens((string)(Context::get(Base::ROUTE) ?? ($_GET['s'] ?? '')));
            hook(\App\Consts\Hook::HTTP_NOT_FOUND, $notFoundRoute);
        } catch (Throwable $ignored) {
        }
        exit(feedback("404 Not Found"));
    } elseif ($e instanceof \Kernel\Exception\ParameterMissException) {
        header('content-type:application/json;charset=utf-8');
        exit(json_encode(["code" => $e->getCode(), "msg" => lang($e->getMessage())], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    } elseif ($e instanceof \Kernel\Exception\JSONException) {
        header('content-type:application/json;charset=utf-8');
        exit(json_encode(["code" => $e->getCode(), "msg" => lang($e->getMessage())], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    } elseif ($e instanceof \Kernel\Exception\ViewException) {
        header("Content-type: text/html; charset=utf-8");
        exit(feedback($e->getFile() . "<br>" . $e->getMessage(), 500));
    } elseif ($e instanceof \Illuminate\Database\QueryException) {
        //QueryException 的消息里带着整条 SQL 和全部绑定值（联系方式、查单密码、IP……），会原样落进错误日志。
        //只留驱动给的错误原因（SQLSTATE + 哪一列出错）和带 ? 占位的 SQL：看得出是哪张表，又不带用户数据。
        $reason = $e->getPrevious() ? $e->getPrevious()->getMessage() : "SQLSTATE[" . $e->getCode() . "]";
        exit(feedback($e->getFile() . ":" . $e->getLine() . "<br>" . $reason . " (SQL: " . $e->getSql() . ")", 500));
    } else {
        exit(feedback($e->getFile() . ":" . $e->getLine() . "<br>" . $e->getMessage(), 500));
    }
}
