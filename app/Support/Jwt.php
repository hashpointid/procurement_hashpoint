<?php
namespace App\Support;

class Jwt {
    public static function secret(): string {
        $secret = (string) env('JWT_SECRET', '');
        if ($secret !== '') {
            return $secret;
        }
        // Fallback aman: turunan dari APP_KEY (jangan pakai default publik).
        $appKey = (string) config('app.key', '');
        if ($appKey !== '') {
            return 'jwt-'.hash('sha256', $appKey);
        }
        throw new \RuntimeException('JWT_SECRET / APP_KEY belum dikonfigurasi.');
    }
    public static function sign(array $payload): string {
        $head = self::b64url(json_encode(['alg'=>'HS256','typ'=>'JWT']));
        $payload['iat'] = time();
        $payload['exp'] = time() + 8*3600;
        $body = self::b64url(json_encode($payload));
        $sig = self::b64url(hash_hmac('sha256', "$head.$body", self::secret(), true));
        return "$head.$body.$sig";
    }
    public static function verify(?string $token): ?array {
        if (!$token) return null;
        $parts = explode('.', $token);
        if (count($parts) !== 3) return null;
        [$h,$b,$s] = $parts;
        $expected = self::b64url(hash_hmac('sha256', "$h.$b", self::secret(), true));
        if (!hash_equals($expected, $s)) return null;
        $payload = json_decode(base64_decode(strtr($b, '-_', '+/')), true);
        if (!$payload || ($payload['exp'] ?? 0) < time()) return null;
        return $payload;
    }
    private static function b64url(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
}
