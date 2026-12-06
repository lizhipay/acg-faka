<?php
declare(strict_types=1);

namespace App\Model;


use App\Util\Client;
use Illuminate\Database\Eloquent\Model;

/**
 * @property int $id
 * @property int $user_id
 * @property string $shop_name
 * @property string $title
 * @property string $notice
 * @property string $service_qq
 * @property string $service_url
 * @property string $subdomain
 * @property string $topdomain
 * @property string $create_time
 * @property int $master_display
 * @property int $premium 全店默认加价百分比（0=不加价）
 * @property int $premium_rounding 全店默认加价取整，见 UserCommodity::ROUNDING_*
 */
class Business extends Model
{
    /**
     * @var string
     */
    protected $table = "business";

    /**
     * @var bool
     */
    public $timestamps = false;

    /**
     * @var array
     */
    protected $casts = ['id' => 'integer', 'user_id' => 'integer', 'master_display' => 'integer', 'premium' => 'integer', 'premium_rounding' => 'integer'];

    /**
     * @return Business|mixed
     */
    public static function get(): ?Business
    {
        //店铺功能关闭：分站域名当主站访问
        if (!\App\Util\Merchant::enabled()) {
            return null;
        }
        $domain = Client::getDomain();
        return self::query()->where("subdomain", $domain)->first() ?? self::query()->where("topdomain", $domain)->first();
    }

    /**
     * @return bool
     */
    public static function state(): bool
    {
        if (!\App\Util\Merchant::enabled()) {
            return false;
        }
        $domain = Client::getDomain();
        return self::query()->where("subdomain", $domain)->exists() || self::query()->where("topdomain", $domain)->exists();
    }


    public function user(): ?\Illuminate\Database\Eloquent\Relations\HasOne
    {
        return $this->hasOne(User::class, "id", "user_id");
    }

    public function sells(Commodity $commodity): bool
    {
        $owner = (int)$commodity->owner;
        if ($owner === $this->user_id) {
            return true;
        }

        if ($owner !== 0 || $this->master_display === 0 || (int)$commodity->substation_disable === 1) {
            return false;
        }

        if (UserCommodity::query()->where("user_id", $this->user_id)->where("commodity_id", $commodity->id)->where("status", 0)->exists()) {
            return false;
        }

        return !UserCategory::query()->where("user_id", $this->user_id)->where("category_id", $commodity->category_id)->where("status", 0)->exists();
    }
}