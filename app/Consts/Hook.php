<?php
declare(strict_types=1);

namespace App\Consts;

interface Hook
{
    const ADMIN_VIEW_FOOTER = 0x1;

    const ADMIN_VIEW_BODY = 0x10201;

    const ADMIN_VIEW_HEADER = 0x2;

    const ADMIN_VIEW_MENU = 0x3;

    const ADMIN_VIEW_NAV = 0x4;

    const ADMIN_VIEW_USER_HEADER = 0x10002;

    const ADMIN_VIEW_USER_FOOTER = 0x9;

    const ADMIN_VIEW_USER_TOOLBAR = 0x10;

    const ADMIN_VIEW_USER_TABLE = 0x8;

    const ADMIN_VIEW_COMMODITY_TABLE = 0x5;

    const ADMIN_VIEW_COMMODITY_FOOTER = 0x6;

    const ADMIN_VIEW_COMMODITY_TOOLBAR = 0x7;

    const ADMIN_VIEW_CATEGORY_TOOLBAR = 0x701;

    const ADMIN_VIEW_CATEGORY_TABLE = 0x702;

    const ADMIN_VIEW_CATEGORY_POST = 0x703;

    const ADMIN_VIEW_ORDER_TABLE = 0x11;

    const ADMIN_VIEW_ORDER_FOOTER = 0x12;

    const ADMIN_VIEW_ORDER_TOOLBAR = 0x13;

    const ADMIN_VIEW_CARD_TOOLBAR = 0x801;
    const ADMIN_VIEW_CARD_FOOTER = 0x802;

    const ADMIN_VIEW_CONFIG_TOOLBAR = 0x14;

    const ADMIN_API_PLUGIN_SAVE_CONFIG = 0x15;

    const USER_API_ORDER_TRADE_BEGIN = 0x16;

    const USER_API_ORDER_TRADE_AFTER = 0x17;

    /**
     * 订单付款成功之后。传参 \App\Model\Commodity $commodity, \App\Model\Order $order, \App\Model\Pay $pay
     *
     * 发货被风控挂起（USER_API_ORDER_DELIVERY_BEGIN 判了 REVIEW）时也会触发，此时订单是「已付款、待发货」；
     * 审核放行时核心会重跑付款成功流程，**同一笔订单会再触发一次**。挂起那次触发期间，
     * `\App\Util\Context::get('order.delivery_held')` 等于该订单 id（见 CONTEXT_DELIVERY_HELD）。
     * 通知类照常处理即可；向上游下单、交付类的订阅方必须在挂起时跳过，并自己按订单防重。
     * 旧核心没有这个标记，取到的是 null。
     */
    const USER_API_ORDER_PAY_AFTER = 0x18;

    /** USER_API_ORDER_PAY_AFTER 在「发货被挂起」那次触发期间，App\Util\Context 里这个键等于订单 id；插件请写字面量以兼容旧核心 */
    public const CONTEXT_DELIVERY_HELD = 'order.delivery_held';

    const USER_API_ORDER_TRADE_PAY_BEGIN = 0x171;

    const USER_API_RECHARGE_AFTER = 0x18191;

    const USER_API_AUTH_REGISTER_BEGIN = 0x19;

    const USER_API_AUTH_REGISTER_AFTER = 0x20;

    const USER_API_AUTH_LOGIN_BEGIN = 0x21;

    const USER_API_AUTH_LOGIN_AFTER = 0x22;

    const USER_API_AUTH_LOGIN_FAIL = 0x23;

    const ADMIN_API_AUTH_LOGIN_AFTER = 0x61;

    const ADMIN_API_AUTH_LOGIN_FAIL = 0x62;

    const KERNEL_INIT = 0x30;

    const CONTROLLER_CALL_BEFORE = 0x31;

    const CONTROLLER_CALL_AFTER = 0X32;

    const RENDER_VIEW = 0x33;

    const USER_VIEW_AUTH_LOGIN_BUTTON = 0x41;

    const USER_VIEW_AUTH_REGISTER_BUTTON = 0x42;

    const ADMIN_VIEW_AUTH_LOGIN_FORM = 0x60;

    const USER_VIEW_SECURITY_NAV = 0x43;

    const USER_VIEW_PERSONAL_FORM = 0x44;

    const ADMIN_VIEW_COMMODITY_POST = 0x45;

    const USER_VIEW_COMMODITY_POST = 0x46;

    const HTTP_ROUTE_RESPONSE = 0x47;

    const HTTP_NOT_FOUND = 0x48;

    const USER_VIEW_INDEX_HEADER = 0x10001;

    const USER_VIEW_INDEX_BODY = 0x10003;

    const USER_VIEW_INDEX_FOOTER = 0x10004;

    const USER_API_INDEX_CATEGORY_LIST = 0x49;

    const USER_API_INDEX_COMMODITY_LIST = 0x50;

    const USER_API_INDEX_COMMODITY_DETAIL_INFO = 0x51;

    const USER_API_INDEX_TRADE_CALC_AMOUNT = 0x52;

    const USER_API_INDEX_PAY_LIST = 0x53;

    const USER_API_INDEX_QUERY_LIST = 0x54;

    const USER_API_INDEX_QUERY_SECRET = 0x55;

    const USER_API_PURCHASE_RECORD_LIST = 0x56;

    const USER_VIEW_MENU = 0x57;

    /**
     * 充值页的支付方式列表（/user/api/recharge/pay），出口翻译之前。传参 array &$list
     *
     * 与 USER_API_INDEX_PAY_LIST 同构：每项 {id, name, icon, handle}，订阅方按需删项即可。
     * 列表只管「看不看得到」，真正的拦截要在 USER_API_RECHARGE_TRADE_BEGIN 里做。
     */
    const USER_API_RECHARGE_PAY_LIST = 0x58;

    /** 支付接口列表的工具栏（3.8.7）。返回或输出按钮 HTML */
    const ADMIN_VIEW_PAY_TOOLBAR = 0x901;

    /**
     * 后台支付接口列表（/admin/api/pay/data）输出之前（3.8.7）。传参 array &$list
     *
     * 每项是一行支付接口，订阅方可以往行里补自己的字段，配合 HACK_ROUTE_TABLE_COLUMNS 加列。
     */
    const ADMIN_API_PAY_LIST = 0x902;

    /**
     * 支付接口保存之前（3.8.7）。传参 array &$map, ?\App\Model\Pay $payment, bool $created
     *
     * 跑在保存事务里、字段白名单校验之前。用 HACK_SUBMIT_FORM / HACK_SUBMIT_TAB 往支付接口表单里加的字段，
     * 必须在这里从 $map 里 unset 掉，否则核心会以「未授权字段」拒绝保存。抛 JSONException 可以拦下保存。
     * 列表里的行内开关也走这个接口，只带改动的字段：没带自己的字段就不要动自己的数据。
     * 新建时 $payment 是 null。事务里不能执行 DDL。
     */
    const ADMIN_API_PAY_SAVE_BEFORE = 0x903;

    /**
     * 支付接口已写入、事务提交之前（3.8.7）。传参 \App\Model\Pay $payment, bool $created, array $post
     *
     * $post 是 ADMIN_API_PAY_SAVE_BEFORE 之前的原始提交，插件在这里落自己的字段；抛异常会让整次保存回滚。
     */
    const ADMIN_API_PAY_SAVE_AFTER = 0x904;

    /** 支付接口被物理删除、事务提交之前（归档不触发，3.8.7）。传参 int[] $ids */
    const ADMIN_API_PAY_DELETE_AFTER = 0x905;

    const USER_VIEW_HEADER_NAV = 0x88;

    const USER_VIEW_QUERY_TRADE_NO = 0x89;

    const USER_VIEW_HEADER = 0x128;

    const USER_VIEW_BODY = 0x129;

    const USER_VIEW_FOOTER = 0x130;

    const USER_GLOBAL_VIEW_HEADER = 0x228;

    const USER_GLOBAL_VIEW_BODY = 0x229;

    const USER_GLOBAL_VIEW_FOOTER = 0x230;

    const WAF_INTERCEPT = 0x289;

    const SERVICE_SMTP_SEND_BEFORE = 0x3000;

    const SERVICE_SMTP_SEND_SUCCESS = 0x3001;

    const SERVICE_SMTP_SEND_ERROR = 0x3002;

    const SERVICE_PAY_CALLBACK_FAIL = 0x3010;

    const USER_API_TICKET_CREATE_AFTER = 0x2100;

    const USER_API_TICKET_REPLY_AFTER = 0x2101;

    const ADMIN_API_TICKET_REPLY_AFTER = 0x2102;

    const ORDER_MANUAL_DELIVERY_AFTER = 0x2200;

    /**
     * 订单退款完成（事务已提交，#1145）。传参 \App\Model\Order $order（refund_status=1），
     * array $result {refunded 退回余额的金额, vigor 扣回的元气, clawed 已扣回的硬币 [{role,user_id,amount}], skipped 站长确认不扣回的}
     */
    const ORDER_REFUND_AFTER = 0x2201;

    /**
     * 店铺共享下单成功之后、订单落库之前，跑在付款事务里（#1167）。
     * 传参 \App\Model\Order $order, \App\Model\Commodity $commodity, \App\Model\Shared $shared, array $result
     * $shared 是实际成交的店铺：3.8.8 起主货源拒单、由插件改从别的货源出货时（见 ORDER_SHARED_TRADE_FAILOVER），是那一家。
     *
     * $result：trade_no 上游订单号（V4 协议没有，为空串）；delivery_status 上游回报的发货状态，旧版上游不回报时为 null。
     * 此时 $order->secret 是上游返回的内容，delivery_status 是 1。订阅方要接手发货就改这两个字段：
     * delivery_status 改成 0 = 由订阅方稍后补发，核心这一单不发「发货提醒」邮件。
     * 这里抛异常会让整个付款回滚，订阅方要自己兜住。插件请写字面量以兼容旧核心。
     */
    const ORDER_SHARED_TRADE_AFTER = 0x2202;

    /** Bind\Shared::trade 把上游下单结果放进 App\Util\Context 的键，供 Order::orderSuccess 取用 */
    public const CONTEXT_SHARED_TRADE = 'shared.trade_result';

    /*
     * 对接商品换货源（3.8.8 起）。三个点位都传一个 \App\Entity\SharedFailover（按引用），
     * 订阅方接手成功就调它的 cover() / deliver()，什么都不做 = 照旧。插件请写字面量以兼容旧核心。
     * 只有「确定没成交」才会触发：超时、回应看不懂这类说不准的情况照旧挂起，预选卡订单不触发。
     */

    /**
     * 下单前，主货源库存不够这一单（或查库存失败）。$failover->stage = stock，
     * net 是本单实收、rent 是主货源进价。订阅方确认别的货源够货就 cover(库存, 本单进价)，
     * 核心按这个进价记成本、做亏本校验后照常建单；没人 cover 就照旧报「库存不足」或原来的错误。
     */
    const ORDER_SHARED_STOCK_SHORT = 0x2203;

    /**
     * 付款后，主货源明确拒单（SharedTradeFailure::REJECTED）。跑在付款事务里。
     * 订阅方在别的货源成交就 deliver(发货内容, 实际成交的店铺)，之后的 ORDER_SHARED_TRADE_AFTER
     * 收到的是这家店铺；别的货源也说不准有没有成交时，订阅方抛 SharedTradeFailure（UNCERTAIN），
     * 核心按原规则挂起。都不行就什么都不做，核心照旧处理主货源的拒单。
     * 后台重新取货时，主货源重下仍被拒也会触发这一点。
     */
    const ORDER_SHARED_TRADE_FAILOVER = 0x2204;

    /**
     * 后台「重新向上游取货」，在核心去主货源查单之前。当初把这单交给别的货源、
     * 结果说不准而挂起的订阅方，要在这里去那家货源查回或补下（同一个请求号），成交就 deliver()；
     * 不是自己经手的订单不要动，核心会接着走主货源。
     */
    const ORDER_SHARED_RETRY_BEFORE = 0x2205;

    /* ───────────── 风控 / 人工审核 ─────────────
     *
     * 全部按引用传 `\App\Entity\RiskContext $risk`。订阅方**改对象、返回 null**；
     * 千万不要返回 bool —— 派发器遇到 bool 会短路整条链，后面的订阅方一个都不会跑。
     *
     * 核心在钩子返回后读 $risk->action：
     *   DENY   抛 JSONException($risk->message(兜底文案))
     *   REVIEW 走各场景自己的挂起分支（见各插入点注释）
     *   LIMIT  由订阅方自己给该身份挂软约束，核心不做特殊处理
     *
     * 注意：`hook()` 的变参是**按引用**接收的，实参必须是变量。
     * 传字面量、数组字面量或函数返回值会直接 500。
     */

    /** 注册：全部校验通过、$user 已装配但**尚未落库**。传参 RiskContext $risk, \App\Model\User $user */
    const USER_API_AUTH_REGISTER_VALIDATED = 0x2300;

    /** 找回密码：**验证码校验之前**（拒绝时不消耗掉用户的邮件/短信验证码）。传参 RiskContext $risk, string $account */
    const USER_API_AUTH_PASSWORD_BEGIN = 0x2301;

    /** 充值下单：金额与通道校验之后、下单之前。传参 RiskContext $risk, \App\Model\User $user, array $map */
    const USER_API_RECHARGE_TRADE_BEGIN = 0x2302;

    /** 提现申请：绑定校验通过、落库之前。传参 RiskContext $risk, \App\Model\User $user, array $map */
    const USER_API_CASH_SUBMIT_BEGIN = 0x2303;

    /** 工单创建：进入 Service 之前。传参 RiskContext $risk, mixed $user, array $map */
    const USER_API_TICKET_CREATE_BEGIN = 0x2304;

    /**
     * 发货之前（订单已支付，卡密尚未交出）。传参 RiskContext $risk, \App\Model\Order $order, \App\Model\Commodity $commodity
     *
     * 这是**唯一**能在卡密交出去之前把货扣下的位置，一处插入覆盖全部支付路径。
     * REVIEW 表示「钱照收、卡先不发」：delivery_status 留 0、secret 换成提示文案，
     * 也就是手动发货商品在付款到发货之间的形态。
     */
    const USER_API_ORDER_DELIVERY_BEGIN = 0x2305;

    /**
     * 后台审批提现（通过/驳回），在事务内、提现记录已加行锁之后再广播一次
     * 插件可在此最终确认这笔提现能否被处理（例如对应的链上打款任务是否已在进行中），抛异常即中止审批
     * @param \App\Model\Cash $cash 已加锁的提现记录
     * @param int $status 目标状态：1=通过，2=驳回
     */
    const ADMIN_API_CASH_DECIDE_LOCKED = 0x2306;

    /**
     * 会员专属价：给某一位会员计价时触发，列表、详情、结账、分站拿货价、推广差价、对接下游都走这里。
     * 传参 \App\Entity\CustomPrice $price（按引用）。订阅方按 $price->for->userId 查自己的规则，有就调
     * $price->unit() / category() / sku()，没有就什么都不做；游客不触发。
     *
     * 列表页每件商品触发一次、下单会触发好几次，规则要一次查好放在 App\Util\Context 里，不要逐件查库。
     * 这里抛出的异常会中止计价：列表退回原价，下单会失败，不会按错的价格成交。
     * 旧核心没有这个常量：订阅时写 0x2307，旧核心上永远不会触发，插件要自己提示站长升级。
     */
    const SERVICE_ORDER_PRICE = 0x2307;

    public const HACK_ROUTE_TABLE_COLUMNS = 0x2005;
    public const HACK_ROUTE_TABLE_SEARCH = 0x2006;

    /**
     * 后台详情抽屉（会员管理、商品管理单击一行滑出的那个）的插件扩充。
     * 返回 \Kernel\Plugin\Entity\Drawer('user' | 'commodity', JS 对象字面量)->toArray()，
     * 对象可带 actions（「更多」选单）、quick（快捷功能）、alerts（提醒）、sections（概览区块）、tabs（新分页）。
     * 旧核心没有这个常数：订阅时写 0x2007，旧核心上只是不出现。
     */
    public const HACK_RECORD_DRAWER = 0x2007;

    /**
     * 会员详情抽屉取完数据之后。传参 int $id, array &$ext, array $data（只读）, bool $owner（看的人是不是站长）。
     * 插件把自己的数据放进 $ext['插件名']，前端在抽屉扩充的 api.ext 里拿到；抛异常只丢掉插件数据，抽屉照常打开。
     */
    public const ADMIN_API_USER_DETAIL = 0x2008;

    /** 商品详情抽屉取完数据之后。传参同 ADMIN_API_USER_DETAIL（$id 是商品 ID） */
    public const ADMIN_API_COMMODITY_DETAIL = 0x2009;
    public const HACK_SUBMIT_FORM = 0x9038;
    public const HACK_SUBMIT_TAB = 0x9039;

    public const SERVICE_SHOP_GET_ITEM_STOCK = 0x8000;

    /**
     * 商品发生变更（新增/修改/删除/上下架/批量设置/对接同步）。
     *
     * 核心此前没有任何商品写侧钩子，而商品的批量启停、批量设置、批量删除走的都是
     * 查询构造器的 update()/delete()，Eloquent 模型事件不会触发，插件无从感知。
     * 这里统一在「事务提交之后」广播受影响的商品 id，让订阅方自己去算差量。
     *
     * @param int[]      $ids     受影响的商品 id
     * @param string     $action  create|update|delete|status|batch|sync
     * @param mixed|null $before  单个商品修改前的模型（仅 save 路径提供，其余为 null）
     */
    public const COMMODITY_CHANGE_AFTER = 0x8100;

    /**
     * 卡密池发生变更，即自动发货商品的库存变了。
     *
     * 同样在事务提交之后广播，参数给的是「受影响的商品 id」而不是卡密 id ——
     * 订阅方关心的是哪个商品的库存动了，卡密本身是实现细节。
     *
     * @param int[]  $commodityIds 受影响的商品 id
     * @param string $reason       import|edit|lock|unlock|sell|delete|order
     */
    public const CARD_CHANGE_AFTER = 0x8101;

    /**
     * 收集插件需要放行的 CSP 外部源。
     *
     * 插件要加载第三方脚本、样式、字体、iframe 时用它声明域名，不必改内核、也不必
     * 往开源程序里写死任何域名：
     *
     *   #[Hook(point: \App\Consts\Hook::CSP_SOURCE_ALLOW)]
     *   public function CSP_SOURCE_ALLOW(array &$sources): void
     *   {
     *       $sources['script-src'][] = 'https://example.com';
     *   }
     *
     * 只有 script-src / style-src / font-src / img-src / connect-src / frame-src /
     * media-src / worker-src 可扩展；每一项必须是带主机名的源，'unsafe-inline'、裸 *、
     * 裸协议一律会被丢弃——否则一个插件就能把整条策略废掉。
     */
    public const CSP_SOURCE_ALLOW = 0x8102;

    /**
     * 商品分类即将被删除（在删除事务内、分类行落地删除之前广播）。
     *
     * 分类引用不一定是外键：插件常把 category_id 塞在自己的序列化配置里，核心的
     * 通用扫描看不见。以前的做法是**核心直接伸手去读某个插件的表**，还把插件名写死在
     * 后台提示里——公开版用户会看到一个自己根本没装的插件名（issue #918）。
     * 现在改成谁的引用谁自己清。
     *
     *   #[Hook(point: \App\Consts\Hook::CATEGORY_DELETE_BEFORE)]
     *   public function CATEGORY_DELETE_BEFORE(array $categoryIds): void
     *   {
     *       // 删掉/清空自己表里指向这些分类的行
     *   }
     *
     * **订阅方抛异常不会阻断删除**：核心会记日志并继续。站长要删分类，插件没有否决权。
     *
     * @param int[] $categoryIds 本次会被删除的全部分类 id（含未被显式选中的下级分类）
     */
    public const CATEGORY_DELETE_BEFORE = 0x8103;

    public const LANG_MISS = 0x9100;
}