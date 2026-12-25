<?php
declare (strict_types=1);

namespace Kernel\Waf;

use Kernel\Cache\Cache;
use Kernel\Component\Singleton;
use Kernel\Exception\RuntimeException;

class Firewall
{
    private const BARE_AMPERSAND = '/&(?!#[0-9]{1,7};?|#[xX][0-9a-fA-F]{1,6};?|[a-zA-Z][a-zA-Z0-9]{1,31};)/';

    /**
     * 「惰性纯文本」：HTMLPurifier 对它逐字节原样返回，跳过净化器结果完全相同（差分测试逐码位验证过）。
     * 排除：< > &、所有控制符（含 \r，会被归一成 \n）、DEL 与 C1、BOM、非字符、无效 UTF-8。
     * \n 只在 PHP_EOL 为 \n 时算惰性——Windows 上净化器会把 \n 改写成 \r\n。
     */
    private const INERT_TEXT = '/^[\t\x20-\x25\x27-\x3B\x3D\x3F-\x7E\x{A0}-\x{D7FF}\x{E000}-\x{FDCF}\x{FDF0}-\x{FEFE}\x{FF00}-\x{FFFD}\x{10000}-\x{1FFFD}\x{20000}-\x{2FFFD}\x{30000}-\x{3FFFD}\x{40000}-\x{4FFFD}\x{50000}-\x{5FFFD}\x{60000}-\x{6FFFD}\x{70000}-\x{7FFFD}\x{80000}-\x{8FFFD}\x{90000}-\x{9FFFD}\x{A0000}-\x{AFFFD}\x{B0000}-\x{BFFFD}\x{C0000}-\x{CFFFD}\x{D0000}-\x{DFFFD}\x{E0000}-\x{EFFFD}\x{F0000}-\x{FFFFD}\x{100000}-\x{10FFFD}]*$/Du';

    private const INERT_TEXT_LF = '/^[\t\n\x20-\x25\x27-\x3B\x3D\x3F-\x7E\x{A0}-\x{D7FF}\x{E000}-\x{FDCF}\x{FDF0}-\x{FEFE}\x{FF00}-\x{FFFD}\x{10000}-\x{1FFFD}\x{20000}-\x{2FFFD}\x{30000}-\x{3FFFD}\x{40000}-\x{4FFFD}\x{50000}-\x{5FFFD}\x{60000}-\x{6FFFD}\x{70000}-\x{7FFFD}\x{80000}-\x{8FFFD}\x{90000}-\x{9FFFD}\x{A0000}-\x{AFFFD}\x{B0000}-\x{BFFFD}\x{C0000}-\x{CFFFD}\x{D0000}-\x{DFFFD}\x{E0000}-\x{EFFFD}\x{F0000}-\x{FFFFD}\x{100000}-\x{10FFFD}]*$/Du';

    /** libxml 对超长文本节点会截断（10MB），远低于它的才走快速路径 */
    private const INERT_MAX_BYTES = 1048576;

    private ?string $ampersandToken = null;

    use Singleton;

    private array $rule = [];

    private ?\HTMLPurifier $HTMLPurifier = null;

    private Cache $cache;

    public function __construct()
    {
        if (!is_dir(BASE_PATH . "/runtime/waf")) mkdir(BASE_PATH . "/runtime/waf", 0777, true);
        $this->cache = new Cache(BASE_PATH . "/runtime/waf/PACKET", Cache::OPTIONS_STRING);
    }

    private function HTMLPurifierInit(): void
    {
        if ($this->HTMLPurifier) {
            return;
        }

        $config = \HTMLPurifier_Config::createDefault();

        $config->set('Cache.SerializerPath', BASE_PATH . "/runtime/waf");
        $config->set('Cache.SerializerPermissions', 0755);
        $config->set('Cache.DefinitionImpl', 'Serializer');

        $config->set('HTML.DefinitionID', 'firewall.html');
        $config->set('HTML.DefinitionRev', 2);

        $config->set('Filter.Custom', [IgnoreStyleTagFilter::make()]);

        //圆角/阴影/渐变/flex 等纯视觉 CSS（#952）。必须在下面任何 getDefinition() 之前：配置一旦定稿就改不了
        ModernCss::configure($config);

        $config->getDefinition('URI')->addFilter(URISchemeFilter::make(), $config);

        if ($def = $config->maybeGetRawHTMLDefinition()) {
            $def->addElement(
                'video',
                'Block',
                'Flow',
                'Common',
                array(
                    'poster' => 'URI',
                    'controls' => 'Bool#controls',
                    'width' => 'Text',
                    'height' => 'Text',
                    'src' => 'URI'
                )
            );
            $def->addElement(
                'source',
                'Block',
                'Flow',
                'Common',
                array(
                    'src*' => 'URI',
                    'type' => 'Text'
                )
            );
            $def->addElement(
                'marquee',
                'Block',
                'Flow',
                'Common',
                array(
                    'behavior' => 'Enum#scroll,slide,alternate',
                    'direction' => 'Enum#left,right,up,down',
                    'scrollamount' => 'Number',
                    'scrolldelay' => 'Number',
                    'loop' => 'Number',
                    'bgcolor' => 'Text',
                    'width' => 'Text',
                    'height' => 'Text'
                )
            );
            $def->addElement(
                'iframe',
                'Block',
                'Flow',
                'Common',
                array(
                    'src*' => 'URI',
                    'scrolling' => 'Enum#yes,no,auto',
                    'border' => 'Text',
                    'frameborder' => 'Text',
                    'framespacing' => 'Text',
                    'allowfullscreen' => 'Bool',
                    'sandbox' => 'Text',
                    'width' => 'Text',
                    'height' => 'Text',
                    'allow' => 'Text'
                )
            );
            $def->addAttribute('div', 'data-w-e-type', 'Text');
            $def->addAttribute('div', 'data-w-e-is-void', 'Bool');
            $def->addAttribute('a', 'target', 'Text');
            $def->addAttribute('img', 'width', 'Text');
            $def->addAttribute('img', 'height', 'Text');

            foreach (['section', 'article', 'aside', 'nav', 'header', 'footer', 'main', 'figure', 'figcaption'] as $html5Block) {
                $def->addElement($html5Block, 'Block', 'Flow', 'Common');
            }
            $def->addElement('details', 'Block', 'Flow', 'Common', ['open' => 'Bool#open']);
            $def->addElement('summary', 'Block', 'Inline', 'Common');
            $def->addElement('mark', 'Inline', 'Inline', 'Common');
            $def->addElement('time', 'Inline', 'Inline', 'Common', ['datetime' => 'Text']);

            $def->addElement('button', 'Inline', 'Flow', 'Common', ['type' => 'Enum#button', 'disabled' => 'Bool#disabled']);
        }

        $this->HTMLPurifier = new \HTMLPurifier($config);
        ModernCss::install($config);
    }

    public function check(callable $callable): void
    {
        $path = BASE_PATH . "/kernel/Waf/Rule";
        $this->rule["POST"] = json_decode(file_get_contents($path . "/post.json"), true);
        $this->rule["URL"] = json_decode(file_get_contents($path . "/url.json"), true);
        $this->rule["ARG"] = json_decode(file_get_contents($path . "/args.json"), true);
        $this->rule["COOKIE"] = json_decode(file_get_contents($path . "/cookie.json"), true);

        $getPara = self::fullyDecode(http_build_query($_GET));
        foreach ($this->rule["ARG"] as $key => $value) {
            if (preg_match("#" . $value[1] . "#i", $getPara)) {
                $callable($value);
                return;
            }
        }

        foreach ($this->rule["URL"] as $key => $value) {
            if (preg_match("#" . $value[1] . "#i", $getPara)) {
                $callable($value);
                return;
            }
        }

        $postPara = self::fullyDecode(http_build_query($_POST));
        foreach ($this->rule["POST"] as $key => $value) {
            if (preg_match("#" . $value[1] . "#i", $postPara)) {
                $callable($value);
                return;
            }
        }

        $cookiePara = self::fullyDecode(http_build_query($_COOKIE));
        foreach ($this->rule["COOKIE"] as $key => $value) {
            if (preg_match("#" . $value[1] . "#i", $cookiePara)) {
                $callable($value);
                return;
            }
        }
    }

    /**
     * 反复 urldecode 直到稳定（最多 5 轮），再交给黑名单匹配。
     * 否则双重/多重编码（如 %253Cscript%253E）只被解一次、绕过规则，却在下游被二次解码还原。
     */
    private static function fullyDecode(string $input): string
    {
        for ($i = 0; $i < 5 && str_contains($input, '%'); $i++) {
            $decoded = urldecode($input);
            if ($decoded === $input) {
                break;
            }
            $input = $decoded;
        }
        return $input;
    }

    private function getCache(string $input): mixed
    {
        return $this->xssKillerLiteral($input);
    }

    public function xssKillerLiteral(mixed $input): mixed
    {
        if (is_array($input)) {
            $cleanedArray = [];
            foreach ($input as $key => $value) {
                $cleanedArray[$key] = $this->xssKillerLiteral($value);
            }
            return $cleanedArray;
        }
        if (!is_string($input)) {
            return $input;
        }

        $token = $this->ampersandToken();
        $shielded = (string)preg_replace(self::BARE_AMPERSAND, $token, $input);
        //绝大多数请求值（路由、数字、UA、Cookie、中文关键词）是惰性纯文本：净化器对它原样返回，不必初始化净化器
        if ($this->isInertText($shielded)) {
            return str_replace($token, '&', $shielded);
        }

        $this->HTMLPurifierInit();
        $cleaned = $this->HTMLPurifier->purify($shielded);
        return str_replace($token, '&', $cleaned);
    }

    /**
     * 只认能证明净化器原样返回的文本，拿不准的一律交给净化器。
     * 纯空白不算：libxml 会丢弃某些位置上的空白文本节点；带 STYLE-TAG 占位符字样的也不算（交给 postFilter 自己判断）。
     */
    private function isInertText(string $text): bool
    {
        if ($text === '') {
            return true;
        }
        $length = strlen($text);
        if ($length > self::INERT_MAX_BYTES || strspn($text, " \t\n") === $length || str_contains($text, '[STYLE-TAG:')) {
            return false;
        }
        return preg_match(PHP_EOL === "\n" ? self::INERT_TEXT_LF : self::INERT_TEXT, $text) === 1;
    }

    private function ampersandToken(): string
    {
        return $this->ampersandToken ??= 'wafamp' . bin2hex(random_bytes(8)) . 'end';
    }

    public function xssKillerLegacy(mixed $input): mixed
    {
        if (is_array($input)) {
            $cleanedArray = [];
            foreach ($input as $key => $value) {
                $cleanedArray[$key] = $this->xssKillerLegacy($value);
            }
            return $cleanedArray;
        }
        if (!is_string($input)) {
            return $input;
        }

        $this->HTMLPurifierInit();
        return $this->HTMLPurifier->purify(urldecode(str_replace("+", "%2B", $input)));
    }

    public function xssKiller(mixed $input): mixed
    {
        if (is_array($input)) {
            $cleanedArray = [];
            foreach ($input as $key => $value) {
                $key = $this->sanitizeKey($key);
                if (is_string($value)) {
                    $cleanedArray[$key] = $this->getCache($value);
                } elseif (is_array($value)) {
                    $cleanedArray[$key] = $this->xssKiller($value);
                } else {
                    $cleanedArray[$key] = $value;
                }
            }
            return $cleanedArray;
        } elseif (is_string($input)) {
            return $this->getCache($input);
        } else {
            return $input;
        }
    }

    public function filterContent(mixed $input, int $flags): mixed
    {
        if (is_null($input)) {
            return null;
        }

        if (is_array($input)) {
            $cleanedArray = [];
            foreach ($input as $key => $value) {
                $key = $this->sanitizeKey($key);
                if (is_string($value)) {
                    $cleanedArray[$key] = $this->filter($value, $flags);
                } elseif (is_array($value)) {
                    $cleanedArray[$key] = $this->filterContent($value, $flags);
                } else {
                    $cleanedArray[$key] = $value;
                }
            }
            return $cleanedArray;
        } else {
            return $this->filter($input, $flags);
        }
    }

    public function filter(mixed $content, int $flags): mixed
    {
        if (is_string($content)) {
            $content = trim($content);
            if ($flags & Filter::STRING_UNSIGNED) {
                $content = htmlspecialchars(strip_tags($content), ENT_QUOTES, 'UTF-8');
            }
        }
        if ($flags & Filter::INTEGER) {
            $content = (int)$content;
        }
        if ($flags & Filter::FLOAT) {
            $content = (float)$content;
        }
        if ($flags & Filter::BOOLEAN) {
            $content = (bool)$content;
        }
        return $content;
    }

    private function sanitizeKey(mixed $key): mixed
    {
        if (!is_string($key)) {
            return $key;
        }
        return preg_replace('/[\x00-\x1F\x7F<>"\'\\\\]/', '', $key);
    }
}
