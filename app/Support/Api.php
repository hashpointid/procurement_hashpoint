<?php

namespace App\Support;

use Carbon\Carbon;
use Endroid\QrCode\QrCode;
use Endroid\QrCode\Writer\PngWriter;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

class Api
{
    public static function user(Request $r)
    {
        return $r->user();
    }

    public static function defaultPermissions(): array
    {
        return [
            'SUPER_ADMIN' => ['*' => ['create' => 1, 'read' => 1, 'update' => 1, 'delete' => 1, 'approve' => 1, 'export' => 1]],
            'REQUESTER' => [
                'dashboard' => ['read' => 1],
                'master' => ['read' => 1],
                'vendor_documents' => ['read' => 1],
                'purchase_requests' => ['create' => 1, 'read' => 1, 'update' => 1, 'delete' => 1],
                'material_requests' => ['create' => 1, 'read' => 1, 'update' => 1, 'delete' => 1],
                'stocks' => ['read' => 1],
                'purchase_orders' => ['read' => 1],
                'goods_receipts' => ['read' => 1],
                'notifications' => ['read' => 1, 'update' => 1],
            ],
            'BUYER' => [
                'dashboard' => ['read' => 1],
                'master' => ['create' => 1, 'read' => 1, 'update' => 1, 'delete' => 1, 'export' => 1],
                'vendor_documents' => ['create' => 1, 'read' => 1, 'update' => 1, 'delete' => 1, 'export' => 1],
                'purchase_requests' => ['create' => 1, 'read' => 1, 'update' => 1, 'delete' => 1, 'export' => 1],
                'rfqs' => ['create' => 1, 'read' => 1, 'update' => 1, 'delete' => 1, 'export' => 1],
                'purchase_orders' => ['create' => 1, 'read' => 1, 'update' => 1, 'export' => 1],
                'goods_receipts' => ['read' => 1, 'export' => 1],
                'material_requests' => ['create' => 1, 'read' => 1, 'update' => 1, 'delete' => 1, 'export' => 1],
                'stocks' => ['read' => 1, 'export' => 1],
                'evaluations' => ['create' => 1, 'read' => 1, 'update' => 1, 'delete' => 1, 'export' => 1],
                'reports' => ['read' => 1, 'export' => 1],
                'notifications' => ['read' => 1, 'update' => 1],
            ],
            'MANAGER' => [
                'dashboard' => ['read' => 1],
                'master' => ['read' => 1, 'export' => 1],
                'vendor_documents' => ['read' => 1, 'update' => 1],
                'purchase_requests' => ['read' => 1, 'approve' => 1, 'export' => 1],
                'rfqs' => ['read' => 1, 'export' => 1],
                'purchase_orders' => ['read' => 1, 'approve' => 1, 'export' => 1],
                'goods_receipts' => ['read' => 1, 'approve' => 1, 'export' => 1],
                'material_requests' => ['read' => 1, 'approve' => 1, 'export' => 1],
                'stocks' => ['read' => 1, 'export' => 1],
                'reports' => ['read' => 1, 'export' => 1],
                'evaluations' => ['read' => 1, 'export' => 1],
                'notifications' => ['read' => 1, 'update' => 1],
            ],
            'WAREHOUSE' => [
                'dashboard' => ['read' => 1],
                'purchase_orders' => ['read' => 1],
                'goods_receipts' => ['create' => 1, 'read' => 1, 'update' => 1, 'delete' => 1, 'approve' => 1, 'export' => 1],
                'material_requests' => ['read' => 1, 'update' => 1, 'approve' => 1, 'export' => 1],
                'stocks' => ['read' => 1, 'create' => 1, 'update' => 1, 'export' => 1],
                'notifications' => ['read' => 1, 'update' => 1],
            ],
            'DIRECTION' => [
                'dashboard' => ['read' => 1],
                'reports' => ['read' => 1, 'export' => 1],
                'purchase_orders' => ['read' => 1, 'approve' => 1, 'export' => 1],
                'purchase_requests' => ['read' => 1],
                'rfqs' => ['read' => 1],
                'material_requests' => ['read' => 1],
                'stocks' => ['read' => 1],
                'evaluations' => ['read' => 1, 'export' => 1],
                'notifications' => ['read' => 1, 'update' => 1],
            ],
        ];
    }

    public static function permissionMatrix(): array
    {
        $defaults = self::defaultPermissions();
        $stored = self::setting('permissions', []);
        if (! is_array($stored)) {
            $stored = [];
        }
        // Merge: stored overrides defaults, but missing modules/actions auto-filled from defaults.
        foreach ($defaults as $role => $modules) {
            if (! isset($stored[$role]) || ! is_array($stored[$role])) {
                $stored[$role] = $modules;

                continue;
            }
            foreach ($modules as $module => $actions) {
                if (! isset($stored[$role][$module]) || ! is_array($stored[$role][$module])) {
                    $stored[$role][$module] = $actions;

                    continue;
                }
                foreach ($actions as $action => $val) {
                    if (! array_key_exists($action, $stored[$role][$module])) {
                        $stored[$role][$module][$action] = $val;
                    }
                }
            }
        }

        return $stored;
    }

    public static function perm(Request $r, string $module, string $action)
    {
        $u = $r->user();
        if (! $u) {
            return response()->json(['error' => 'Unauthenticated'], 401);
        }
        if ($u->role === 'SUPER_ADMIN') {
            return null;
        }
        $perms = self::permissionMatrix();
        $m = $perms[$u->role] ?? (self::defaultPermissions()[$u->role] ?? []);
        $ok = (($m['*'][$action] ?? 0) || ($m[$module][$action] ?? 0));
        if (! $ok) {
            return response()->json(['error' => "Role {$u->role} tidak memiliki hak $action pada modul $module"], 403);
        }

        return null;
    }

    public static function setting(string $key, $default = null)
    {
        $r = DB::table('settings')->where('k', $key)->first();
        if (! $r) {
            return $default;
        }
        $v = json_decode($r->v, true);

        return $v === null ? $default : $v;
    }

    public static function setSetting(string $key, $value): void
    {
        DB::table('settings')->updateOrInsert(['k' => $key], ['v' => json_encode($value)]);
    }

    public static function audit(Request $r, string $action, ?string $entity, $entityId, $old, $new): void
    {
        try {
            $u = $r->user();
            DB::table('audit_logs')->insert([
                'user_id' => $u->id ?? null, 'user_name' => $u->name ?? '', 'role' => $u->role ?? '',
                'action' => $action, 'entity' => $entity, 'entity_id' => $entityId,
                'old_value' => $old ? json_encode($old) : null, 'new_value' => $new ? json_encode($new) : null,
                'ip' => $r->ip(), 'created_at' => now(), 'updated_at' => now(),
            ]);
        } catch (\Throwable $e) {
        }
    }

    public static function notifyUsers(array $ids, string $title, string $body, string $link = '', string $priority = 'normal', ?string $category = null): void
    {
        $ids = array_values(array_unique(array_filter($ids)));
        $now = now();
        foreach ($ids as $id) {
            DB::table('notifications')->insert([
                'user_id' => $id, 'title' => $title, 'body' => $body, 'priority' => $priority, 'category' => $category,
                'link' => $link, 'is_read' => 0, 'created_at' => $now, 'updated_at' => $now,
            ]);
        }
    }

    public static function notifyRole(string $role, string $title, string $body, string $link = '', string $priority = 'normal', ?string $category = null): void
    {
        $ids = DB::table('users')->where('role', $role)->where('is_active', 1)->pluck('id')->all();
        self::notifyUsers($ids, $title, $body, $link, $priority, $category);
    }

    public static function notifyRoles(array $roles, string $title, string $body, string $link = '', string $priority = 'normal', ?string $category = null): void
    {
        foreach ($roles as $role) {
            self::notifyRole($role, $title, $body, $link, $priority, $category);
        }
    }

    public static function notifyAll(string $title, string $body, string $link = '', string $priority = 'normal', ?string $category = null): void
    {
        $ids = DB::table('users')->where('is_active', 1)->pluck('id')->all();
        self::notifyUsers($ids, $title, $body, $link, $priority, $category);
    }

    public static function whatsappConfig(): array
    {
        $cfg = self::setting('whatsapp', []);

        return is_array($cfg) ? $cfg : [];
    }

    public static function normalizePhone(?string $phone): ?string
    {
        $p = preg_replace('/[^0-9+]/', '', (string) $phone);
        if ($p === '') {
            return null;
        }
        $p = ltrim($p, '+');
        if (str_starts_with($p, '0')) {
            $cc = preg_replace('/[^0-9]/', '', (string) (self::whatsappConfig()['country_code'] ?? '62'));
            $p = ($cc ?: '62').substr($p, 1);
        }

        return $p ?: null;
    }

    public static function sendWhatsApp(?string $phone, string $message): bool
    {
        $cfg = self::whatsappConfig();
        if (! ($cfg['enabled'] ?? false)) {
            return false;
        }
        $token = trim((string) ($cfg['token'] ?? ''));
        $target = self::normalizePhone($phone);
        if ($token === '' || $target === null || trim($message) === '') {
            return false;
        }

        $provider = strtolower((string) ($cfg['provider'] ?? 'fonnte'));
        $url = trim((string) ($cfg['api_url'] ?? ''));
        if ($url === '') {
            $url = $provider === 'fonnte' ? 'https://api.fonnte.com/send' : '';
        }
        if ($url === '') {
            return false;
        }

        try {
            if ($provider === 'fonnte') {
                $res = Http::timeout(10)->withHeaders([
                    'Authorization' => $token,
                ])->asForm()->post($url, [
                    'target' => $target,
                    'message' => $message,
                    'countryCode' => preg_replace('/[^0-9]/', '', (string) ($cfg['country_code'] ?? '62')) ?: '62',
                ]);

                return $res->successful();
            }

            // Generic webhook/provider: POST JSON {token,target,message}
            $res = Http::timeout(10)->withHeaders([
                'Authorization' => 'Bearer '.$token,
            ])->post($url, [
                'token' => $token,
                'target' => $target,
                'phone' => $target,
                'message' => $message,
            ]);

            return $res->successful();
        } catch (\Throwable $e) {
            return false;
        }
    }

    public static function notifyWhatsAppRoles(array $roles, string $message): void
    {
        $cfg = self::whatsappConfig();
        if (! ($cfg['enabled'] ?? false)) {
            return;
        }
        $users = DB::table('users')
            ->whereIn('role', $roles)
            ->where('is_active', 1)
            ->whereNotNull('phone')
            ->where('phone', '!=', '')
            ->select('id', 'name', 'phone', 'role')
            ->get();
        foreach ($users as $u) {
            self::sendWhatsApp($u->phone, $message);
        }
    }

    public static function nextNumber(string $kind): string
    {
        $formats = self::setting('numbering', []);
        $defaults = [
            'pr' => 'PR/{YYYY}/{MM}/{0001}',
            'rfq' => 'RFQ/{YYYY}/{MM}/{0001}',
            'po' => 'PO/{YYYY}/{MM}/{0001}',
            'grn' => 'GRN/{YYYY}/{MM}/{0001}',
            'mr' => 'MR/{YYYY}/{MM}/{0001}',
        ];
        $tpl = $formats[$kind] ?? ($defaults[$kind] ?? strtoupper($kind).'/{YYYY}/{MM}/{0001}');
        $year = now()->format('Y');
        $month = now()->format('m');
        $key = "$kind:$year";
        DB::table('numbering_counters')->insertOrIgnore(['k' => $key, 'v' => 0]);
        DB::table('numbering_counters')->where('k', $key)->increment('v');
        $seq = (int) DB::table('numbering_counters')->where('k', $key)->value('v');
        $out = str_replace(['{YYYY}', '{YY}', '{MM}'], [$year, substr($year, 2), $month], $tpl);
        $out = preg_replace_callback('/\{0+(\d*)\}/', function ($m) use ($seq) {
            $len = max(4, strlen($m[0]) - 2);

            return str_pad((string) $seq, $len, '0', STR_PAD_LEFT);
        }, $out);
        $out = str_replace('{SEQ}', str_pad((string) $seq, 4, '0', STR_PAD_LEFT), $out);

        return $out;
    }

    public static function page(Request $r): array
    {
        $page = max(1, (int) $r->query('page', 1));
        $limit = min(200, max(1, (int) $r->query('limit', 50)));

        return ['page' => $page, 'limit' => $limit, 'offset' => ($page - 1) * $limit];
    }

    public static function listResponse($rows, $total, $p)
    {
        return ['data' => $rows, 'total' => $total, 'page' => $p['page'], 'limit' => $p['limit'], 'totalPages' => max(1, (int) ceil($total / $p['limit']))];
    }

    public static function uploadDir(): string
    {
        $dir = storage_path('app/uploads');
        if (! is_dir($dir)) {
            mkdir($dir, 0777, true);
        }

        return $dir;
    }

    public static function storeUpload($file, string $subdir): array
    {
        $dir = self::uploadDir().'/'.$subdir;
        if (! is_dir($dir)) {
            mkdir($dir, 0777, true);
        }
        $ext = strtolower('.'.$file->getClientOriginalExtension());
        $name = (string) Str::uuid().$ext;
        $file->move($dir, $name);

        return ['path' => $subdir.'/'.$name, 'name' => $file->getClientOriginalName(), 'mime' => $file->getClientMimeType()];
    }

    public static function resolveUpload(?string $relPath): ?string
    {
        if (! $relPath) {
            return null;
        }
        $normalized = ltrim(str_replace('\\', '/', $relPath), '/');
        $base = realpath(self::uploadDir()) ?: self::uploadDir();
        $full = realpath(self::uploadDir().'/'.$normalized);
        if (! $full) {
            $full = self::uploadDir().'/'.$normalized;
        }
        $baseNorm = rtrim(str_replace('\\', '/', $base), '/');
        $fullNorm = str_replace('\\', '/', $full);
        if (strpos($fullNorm, $baseNorm.'/') !== 0 && $fullNorm !== $baseNorm) {
            return null;
        }

        return file_exists($fullNorm) ? $fullNorm : null;
    }

    public static function parseJson($v, $def = [])
    {
        if (is_array($v)) {
            return $v;
        } if (! $v) {
            return $def;
        } $d = json_decode($v, true);

        return is_array($d) ? $d : $def;
    }

    public static function qrDataUrl(?string $text, int $size = 160): ?string
    {
        if (! $text) {
            return null;
        }
        try {
            $writer = new PngWriter;
            $qr = new QrCode(
                data: $text,
                size: $size,
                margin: 1
            );
            $result = $writer->write($qr);

            return $result->getDataUri();
        } catch (\Throwable $e) {
            return null;
        }
    }

    public static function qrPayload(string $kind, ?string $number, $date = null): string
    {
        $ymd = '';
        if ($date) {
            try {
                $ymd = Carbon::parse($date)->format('Ymd');
            } catch (\Throwable $e) {
                $ymd = '';
            }
        }
        $num = preg_replace('/[^A-Za-z0-9]/', '', (string) $number);

        return "TTD|$kind|$num|$ymd";
    }
}
