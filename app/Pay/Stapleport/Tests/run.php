<?php
declare(strict_types=1);

use App\Controller\User\Api\Stapleport;
use App\Model\Order;
use App\Model\OrderOption;
use App\Pay\Stapleport\Impl\Gateway;
use App\Util\PayFactory;
use GuzzleHttp\Psr7\Response;
use Illuminate\Database\Capsule\Manager as DB;
use Kernel\Consts\Base;
use Kernel\Util\Context;

if (PHP_SAPI !== 'cli' || !is_file(($argv[1] ?? '') . '/gateway.js')) {
    exit(1);
}

define('BASE_PATH', dirname(__DIR__, 4) . '/');
require BASE_PATH . 'vendor/autoload.php';

function check(bool $ok, string $name): void
{
    if (!$ok) {
        throw new RuntimeException($name);
    }
    $GLOBALS['passed']++;
}

function gatewayCall(string $path, array $fields = []): array
{
    global $pipes;
    fwrite($pipes[0], json_encode(compact('path', 'fields'), JSON_THROW_ON_ERROR) . "\n");
    return json_decode((string)fgets($pipes[1]), true, 8, JSON_THROW_ON_ERROR);
}

final class TestTransport
{
    public static array $replace = [];

    public function request(string $method, string $url, array $options): Response
    {
        if (!str_starts_with($url, 'https://gateway.example.org/') || $method !== 'POST'
            || !$options['verify'] || $options['allow_redirects']
            || (str_ends_with($url, '/mapi.php') && ($options['form_params']['return_url'] ?? '') !== 'https://shop.example.org' . Gateway::BACK)) {
            throw new RuntimeException('Unexpected request');
        }
        $result = gatewayCall(parse_url($url, PHP_URL_PATH), $options['form_params']);
        return new Response(200, [], json_encode(self::$replace + $result, JSON_THROW_ON_ERROR));
    }
}

final class TestFirewall
{
    public static function inst(): self
    {
        return new self();
    }

    public function xssKiller(string $value): string
    {
        return $value;
    }
}

final class TestSchema
{
    public static function ensureOrderSharedError(): void
    {
    }
}

class_alias(TestTransport::class, 'GuzzleHttp\Client');
class_alias(TestFirewall::class, 'Kernel\Waf\Firewall');
class_alias(TestSchema::class, 'App\Util\Schema');

$passed = 0;
$pdo = new class('sqlite::memory:') extends PDO {
    public function exec(string $statement): int|false
    {
        return $statement === 'set session transaction isolation level serializable' ? 0 : parent::exec($statement);
    }
};
$db = new DB();
$db->addConnection(['driver' => 'sqlite', 'database' => ':memory:']);
$db->setAsGlobal();
$db->bootEloquent();
DB::connection()->setPdo($pdo);
$pdo->exec('CREATE TABLE pay (id INTEGER PRIMARY KEY, handle TEXT, code TEXT, pay_config_id INT);
    CREATE TABLE pay_config (id INTEGER PRIMARY KEY, handle TEXT, name TEXT, config TEXT, sort INT);
    CREATE TABLE "order" (id INTEGER PRIMARY KEY, trade_no TEXT UNIQUE, gateway_amount TEXT, pay_id INT, owner INT, status INT);
    CREATE TABLE order_option (id INTEGER PRIMARY KEY, order_id INT, option TEXT)');
DB::table('pay')->insert(['handle' => 'Stapleport', 'code' => 'usdt', 'pay_config_id' => 1]);
DB::table('pay_config')->insert(['handle' => 'Stapleport', 'name' => 'test', 'config' => '{"cny_rate":"7.2"}', 'sort' => 0]);
\App\Util\Context::set('_DB_CONFIG_callback_ip_whitelist', '0');
Context::set(Base::ROUTE, Gateway::PATH);
$_SERVER['REQUEST_METHOD'] = 'GET';
$orders = new class extends \App\Service\Bind\Order {
    public int $delivered = 0;

    public function orderSuccess(Order $order): string
    {
        $order->status = 1;
        $order->save();
        $this->delivered++;
        return 'ok';
    }
};
$controller = new Stapleport();
$inject = new ReflectionProperty($controller, 'orders');
$inject->setAccessible(true);
$inject->setValue($controller, $orders);
$plugins = (new \App\Service\Bind\Pay())->getPlugins();
check(in_array('Stapleport', array_column($plugins, 'handle'), true), 'discovery');
check(Gateway::quote('72.00', '7.2') === '10.00', 'exact conversion');
check(Gateway::quote('72.01', '7.2') === '10.01', 'round up');
check(Gateway::quote('0.01', '7.2') === '0.01', 'small amount');
foreach (['0', '7e1', '7.0000001', '-1', ''] as $rate) {
    try {
        Gateway::quote('1.00', $rate);
        throw new RuntimeException('bad rate accepted');
    } catch (UnexpectedValueException) {
        check(true, 'bad rate');
    }
}

putenv('EPAY_NETWORK=bsc');
putenv('EPAY_ORIGIN=https://gateway.example.org');
putenv('EPAY_PID=1234');
putenv('EPAY_NOTIFY_URL=https://shop.example.org' . Gateway::PATH);
putenv('EPAY_KEY=' . bin2hex(random_bytes(32)));
$start = static function () use ($argv) {
    global $pipes;
    $env = array_intersect_key(getenv(), array_flip([
        'PATH', 'EPAY_NETWORK', 'EPAY_ORIGIN', 'EPAY_PID', 'EPAY_NOTIFY_URL', 'EPAY_KEY'
    ]));
    return proc_open(['node', __DIR__ . '/gateway.mjs', $argv[1]], [['pipe', 'r'], ['pipe', 'w'], STDERR], $pipes, null, $env);
};
$process = $start();
try {
    $id = '123456789012345678';
    $plugin = PayFactory::make(\App\Model\Pay::find(1), $id, 72.01, 'https://shop.example.org/user/api/order/callback.' . $id,
        'https://shop.example.org/user/index/query?tradeNo=' . $id, '192.0.2.1');
    $entity = $plugin->trade();
    check($entity->getType() === \App\Pay\Pay::TYPE_REDIRECT, 'payment type');
    check($plugin->trade()->getUrl() === $entity->getUrl(), 'stable retry');
    foreach (['https://shop.example.org/user/api/rechargeNotification/callback.', 'https://shop.example.org/user/api/order/callbackTest.'] as $url) {
        $bad = clone $plugin;
        $bad->callbackUrl = $url . $id;
        try {
            $bad->trade();
            throw new RuntimeException('non-order accepted');
        } catch (\Kernel\Exception\JSONException) {
            check(true, 'wrong scope');
        }
    }
    TestTransport::$replace = ['payurl' => 'https://other.example.org/pay/' . str_repeat('a', 32)];
    try {
        $plugin->trade();
        throw new RuntimeException('external URL accepted');
    } catch (\Kernel\Exception\JSONException) {
        check(true, 'foreign redirect');
    }
    TestTransport::$replace = [];
    DB::table('order')->insert(['trade_no' => $id, 'gateway_amount' => '72.01', 'pay_id' => 1, 'owner' => 0, 'status' => 0]);
    OrderOption::create(1, $entity->getOption());
    DB::table('pay_config')->update(['config' => '{"cny_rate":"8"}']);
    Context::del('pay_profile_value_Stapleport_1');
    $page = ['url' => $entity->getUrl()];
    check(gatewayCall('checkout', $page)['back'] === '', 'pending checkout has no return');
    $uri = gatewayCall('tick')['notification'];
    check(str_starts_with($uri, Gateway::PATH . '?'), 'fixed callback');
    $back = gatewayCall('checkout', $page)['back'];
    check(str_starts_with($back, Gateway::BACK . '?'), 'paid checkout has return link');
    $_SERVER['REQUEST_URI'] = $back;
    check($controller->back() === '' && $orders->delivered === 0, 'browser does not deliver');
    check($controller->notify() === 'fail', 'return cannot notify');
    $_SERVER['REQUEST_URI'] = $back . '&money=0';
    check($controller->back() === 'fail', 'reject tampered back link');
    foreach ([$uri . '&money=10.01', str_replace('sign=', 'sign=1', $uri), str_replace('10.01', '1.01', $uri),
        str_replace($id, '223456789012345678', $uri), $uri . '&cny=72.01'] as $bad) {
        $_SERVER['REQUEST_URI'] = $bad;
        check($controller->notify() === 'fail', 'tampering');
    }
    $_SERVER['REQUEST_URI'] = $uri;
    $_SERVER['REQUEST_METHOD'] = 'POST';
    check($controller->notify() === 'fail', 'wrong method');
    $_SERVER['REQUEST_METHOD'] = 'GET';
    Context::set(Base::ROUTE, '/user/api/order/callback');
    check($controller->notify() === 'fail', 'wrong callback route');
    Context::set(Base::ROUTE, Gateway::PATH);
    $original = getenv('EPAY_KEY');
    putenv('EPAY_KEY=' . bin2hex(random_bytes(32)));
    check($controller->notify() === 'fail', 'different secret');
    putenv('EPAY_KEY=' . $original);
    putenv('EPAY_NETWORK=sp-testnet');
    check($controller->notify() === 'fail', 'test mode');
    putenv('EPAY_NETWORK=bsc');
    foreach ([['status' => 0], ['collect_status' => 'test_paid'], ['network' => 'sp-testnet'], ['token' => '0x0', 'chain_id' => 56],
        ['chain_id' => 78756], ['money' => '1.01'], ['pid' => 1235], ['trade_no' => str_repeat('1', 32)],
        ['out_trade_no' => '223456789012345678'], ['currency' => 'USDSP'], ['type' => 'usdsp']] as $bad) {
        TestTransport::$replace = $bad;
        check($controller->notify() === 'fail', 'reconciliation');
    }
    TestTransport::$replace = [];
    DB::table('order')->update(['gateway_amount' => '72.00']);
    check($controller->notify() === 'fail' && $orders->delivered === 0, 'changed CNY');
    DB::table('order')->update(['gateway_amount' => '72.01']);
    check($controller->notify() === 'success' && $orders->delivered === 1, 'first delivery');
    check($controller->notify() === 'success' && $orders->delivered === 1, 'retry after commit');
    $_SERVER['REQUEST_URI'] = str_replace('sign=', 'sign=0', $uri);
    check($controller->notify() === 'fail' && $orders->delivered === 1, 'invalid retry');
} finally {
    fclose($pipes[0]);
    fclose($pipes[1]);
    proc_close($process);
}
putenv('EPAY_NETWORK=sp-testnet');
$plugin->code = 'usdsp';
$process = $start();
try {
    $test = $plugin->trade()->getOption()['stapleport'];
    check($test['terms']['type'] === 'usdsp', 'testnet checkout');
    check(gatewayCall('tick')['notification'] === '', 'testnet sends no notification');
    check(gatewayCall('checkout', ['url' => $plugin->trade()->getUrl()])['back'] === '', 'no test return');
    check($orders->delivered === 1, 'no more deliveries');
} finally {
    fclose($pipes[0]);
    fclose($pipes[1]);
    proc_close($process);
}
echo "$passed checks passed\n";
