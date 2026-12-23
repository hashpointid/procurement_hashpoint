<?php

use App\Http\Controllers\Api\AuthController;
use App\Support\Api;
use App\Support\Reports;
use App\Support\Xlsx;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\Schema;

Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:10,1');
Route::get('/health', fn () => ['ok' => true, 'time' => now()->toISOString()]);
Route::get('/public/branding', function () {
    $c = Api::setting('company', []);
    return [
        'name' => $c['name'] ?? 'Procurement System',
        'logo_text' => $c['logo_text'] ?? 'CIN',
        'has_logo' => ! empty($c['logo_path']),
    ];
});
Route::get('/public/company-logo', function () {
    $c = Api::setting('company', []);
    $path = $c['logo_path'] ?? null;
    $full = Api::resolveUpload($path);
    if (! $full || ! is_file($full)) {
        return response()->json(['error' => 'Logo tidak ditemukan'], 404);
    }

    return response()->file($full);
});

Route::middleware('api.token')->group(function () {
    Route::get('/auth/me', [AuthController::class, 'me']);
    Route::post('/auth/logout', [AuthController::class, 'logout']);

    // ---------- Settings ----------
    Route::get('/settings', function (Request $r) {
        if ($r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $out = [];
        foreach (DB::table('settings')->get() as $row) {
            $out[$row->k] = json_decode($row->v, true);
        }
        if (isset($out['smtp']['pass'])) {
            $out['smtp']['pass_set'] = ! empty($out['smtp']['pass']);
            $out['smtp']['pass'] = '********';
        }
        if (isset($out['whatsapp']['token'])) {
            $out['whatsapp']['token_set'] = ! empty($out['whatsapp']['token']);
            $out['whatsapp']['token'] = '********';
        }
        // Auto-merge RBAC defaults agar modul baru otomatis muncul.
        $out['permissions'] = Api::permissionMatrix();

        return $out;
    });
    Route::put('/settings/{key}', function (Request $r, $key) {
        $u = $r->user();
        if ($u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $value = $r->input('value');
        if ($key === 'evaluation_criteria') {
            $total = collect($value ?: [])->sum(fn ($c) => (float) ($c['weight'] ?? 0));
            if (abs($total - 100) > 0.001) {
                return response()->json(['error' => "Total bobot kriteria evaluasi harus 100% (saat ini $total%)"], 400);
            }
        }
        if ($key === 'smtp' && is_array($value) && ($value['pass'] ?? '') === '********') {
            $cur = Api::setting('smtp', []);
            $value['pass'] = $cur['pass'] ?? '';
        }
        if ($key === 'whatsapp' && is_array($value) && ($value['token'] ?? '') === '********') {
            $cur = Api::setting('whatsapp', []);
            $value['token'] = $cur['token'] ?? '';
        }
        $old = Api::setting($key, null);
        Api::setSetting($key, $value);
        Api::audit($r, 'UPDATE_SETTING', 'settings', null, [$key => $old], [$key => $key === 'smtp' ? array_merge($value, ['pass' => ! empty($value['pass']) ? '********' : '']) : $value]);

        return ['ok' => true, 'key' => $key, 'value' => $value];
    });

    Route::post('/settings/company/logo', function (Request $r) {
        $u = $r->user();
        if ($u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $r->validate(['logo' => 'required|file|mimes:png,jpg,jpeg,webp,svg|max:2048']);
        $file = $r->file('logo');
        $stored = Api::storeUpload($file, 'branding');
        $company = Api::setting('company', []);
        $company['logo_path'] = $stored['path'];
        $company['logo_name'] = $stored['name'];
        Api::setSetting('company', $company);
        Api::audit($r, 'UPLOAD_LOGO', 'settings', null, null, ['logo_path' => $stored['path']]);

        return response()->json(['ok' => true, 'company' => $company]);
    });

    Route::get('/settings/company/logo-file', function (Request $r) {
        $company = Api::setting('company', []);
        $path = $company['logo_path'] ?? null;
        $full = Api::resolveUpload($path);
        if (! $full || ! is_file($full)) {
            return response()->json(['error' => 'Logo tidak ditemukan'], 404);
        }

        return response()->file($full);
    });

    Route::delete('/settings/company/logo', function (Request $r) {
        $u = $r->user();
        if ($u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $company = Api::setting('company', []);
        $company['logo_path'] = null;
        $company['logo_name'] = null;
        Api::setSetting('company', $company);
        Api::audit($r, 'DELETE_LOGO', 'settings', null, null, null);

        return response()->json(['ok' => true]);
    });

    // ---------- System Changelogs ----------
    $syncSystemChangelogs = function () {
        $logs = DB::table('audit_logs')
            ->whereIn('entity', ['settings', 'users', 'system_changelogs'])
            ->orWhere('action', 'UPDATE_SETTING')
            ->orderByDesc('id')
            ->limit(100)
            ->get();

        foreach ($logs as $log) {
            $marker = '[AUTO-AUDIT:'.$log->id.']';
            $exists = DB::table('system_changelogs')->where('summary', 'like', '%'.$marker.'%')->exists();
            if ($exists) {
                continue;
            }

            // skip changelog CRUD noise
            if (($log->entity ?? '') === 'system_changelogs') {
                continue;
            }

            $entity = (string) ($log->entity ?? 'system');
            $action = strtoupper((string) ($log->action ?? 'UPDATE'));
            $newVal = json_decode((string) ($log->new_value ?? ''), true);
            $oldVal = json_decode((string) ($log->old_value ?? ''), true);

            $title = 'Perubahan sistem';
            $category = 'update';
            $type = 'patch';
            $changes = [];

            if ($entity === 'settings') {
                $key = is_array($newVal) ? (array_key_first($newVal) ?: (is_array($oldVal) ? array_key_first($oldVal) : null)) : null;
                $key = $key ?: 'settings';
                $map = [
                    'company' => ['title' => 'Perubahan pengaturan perusahaan', 'category' => 'update'],
                    'permissions' => ['title' => 'Perubahan matriks RBAC', 'category' => 'security'],
                    'approval' => ['title' => 'Perubahan aturan approval/workflow', 'category' => 'improvement'],
                    'numbering' => ['title' => 'Perubahan penomoran dokumen', 'category' => 'update'],
                    'smtp' => ['title' => 'Perubahan konfigurasi SMTP', 'category' => 'update'],
                    'whatsapp' => ['title' => 'Perubahan konfigurasi WhatsApp notifikasi', 'category' => 'improvement'],
                    'expiry' => ['title' => 'Perubahan pengaturan kadaluarsa dokumen', 'category' => 'update'],
                    'evaluation_criteria' => ['title' => 'Perubahan kriteria evaluasi vendor', 'category' => 'update'],
                    'tax_currency' => ['title' => 'Perubahan pengaturan pajak/mata uang', 'category' => 'update'],
                    'localization' => ['title' => 'Perubahan pengaturan lokalisasi', 'category' => 'update'],
                ];
                $meta = $map[$key] ?? ['title' => 'Perubahan pengaturan sistem ('.$key.')', 'category' => 'update'];
                $title = $meta['title'];
                $category = $meta['category'];
                $type = in_array($key, ['permissions', 'approval', 'whatsapp']) ? 'minor' : 'patch';
                $changes[] = 'Setting diubah: '.$key;
            } elseif ($entity === 'users') {
                $title = 'Perubahan data pengguna';
                $category = 'security';
                $type = 'patch';
                $target = is_array($newVal) ? ($newVal['email'] ?? $newVal['name'] ?? null) : null;
                $changes[] = 'Aksi user: '.$action.($target ? (' ('.$target.')') : '');
            } else {
                $changes[] = 'Aksi sistem: '.$action.' pada '.$entity;
            }

            $changes[] = 'Oleh: '.($log->user_name ?: 'System').' ('.$log->role.')';
            $changes[] = 'Waktu: '.((string) $log->created_at);

            DB::table('system_changelogs')->insert([
                'version' => null,
                'type' => $type,
                'category' => $category,
                'title' => $title,
                'summary' => $marker.' Otomatis dibuat dari audit log sistem.',
                'changes' => json_encode(array_values($changes)),
                'status' => 'published',
                'created_by' => $log->user_id ?? null,
                'created_by_name' => ($log->user_name ?: 'System').' (Auto)',
                'created_at' => $log->created_at ?? now(),
                'updated_at' => now(),
            ]);
        }
    };

    Route::get('/system-changelogs', function (Request $r) use ($syncSystemChangelogs) {
        try {
            $syncSystemChangelogs();
        } catch (Throwable $e) { /* jangan ganggu tampilan changelog */
        }
        $q = DB::table('system_changelogs')->orderByDesc('id');
        if ($r->query('type')) {
            $q->where('type', $r->query('type'));
        }
        if ($r->query('category')) {
            $q->where('category', $r->query('category'));
        }
        $rows = $q->limit(100)->get()->map(function ($row) {
            $row->changes = Api::parseJson($row->changes, []);

            return $row;
        });

        return ['data' => $rows];
    });
    Route::post('/system-changelogs', function (Request $r) {
        $u = $r->user();
        if ($u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $data = $r->validate([
            'version' => 'nullable|string|max:50',
            'type' => 'required|in:major,minor,patch',
            'category' => 'required|in:update,bugfix,improvement,security,other',
            'title' => 'required|string|max:200',
            'summary' => 'nullable|string',
            'changes' => 'nullable',
            'status' => 'nullable|string|max:30',
        ]);
        $changes = $data['changes'] ?? [];
        if (is_string($changes)) {
            $changes = array_values(array_filter(array_map('trim', preg_split('/\r?\n/', $changes))));
        }
        if (! is_array($changes)) {
            $changes = [];
        }
        $id = DB::table('system_changelogs')->insertGetId([
            'version' => $data['version'] ?? null,
            'type' => $data['type'],
            'category' => $data['category'],
            'title' => $data['title'],
            'summary' => $data['summary'] ?? null,
            'changes' => json_encode(array_values($changes)),
            'status' => $data['status'] ?? 'published',
            'created_by' => $u->id,
            'created_by_name' => $u->name,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $row = DB::table('system_changelogs')->where('id', $id)->first();
        $row->changes = Api::parseJson($row->changes, []);
        Api::audit($r, 'CREATE', 'system_changelogs', $id, null, ['title' => $row->title, 'type' => $row->type, 'category' => $row->category]);

        return response()->json($row, 201);
    });
    Route::delete('/system-changelogs/{id}', function (Request $r, $id) {
        $u = $r->user();
        if ($u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $old = DB::table('system_changelogs')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Changelog tidak ditemukan'], 404);
        }
        DB::table('system_changelogs')->where('id', $id)->delete();
        Api::audit($r, 'DELETE', 'system_changelogs', $id, $old, null);

        return ['ok' => true];
    });

    // ---------- Notifications ----------
    Route::get('/notifications', function (Request $r) {
        $uid = $r->user()->id;
        $limit = min(100, (int) $r->query('limit', 30));
        $q = DB::table('notifications')->where('user_id', $uid);
        if ($r->query('priority')) {
            $q->where('priority', $r->query('priority'));
        }
        $rows = $q->orderByRaw("CASE priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 WHEN 'low' THEN 4 ELSE 5 END")->orderByDesc('id')->limit($limit)->get();
        $unread = DB::table('notifications')->where('user_id', $uid)->where('is_read', 0)->count();
        $criticalUnread = DB::table('notifications')->where('user_id', $uid)->where('is_read', 0)->whereIn('priority', ['critical', 'high'])->count();

        return ['data' => $rows, 'unread' => $unread, 'critical_unread' => $criticalUnread];
    });
    Route::post('/notifications/{id}/read', function (Request $r, $id) {
        DB::table('notifications')->where('id', $id)->where('user_id', $r->user()->id)->update(['is_read' => 1, 'updated_at' => now()]);

        return ['ok' => true];
    });
    Route::post('/notifications/read-all', function (Request $r) {
        DB::table('notifications')->where('user_id', $r->user()->id)->update(['is_read' => 1, 'updated_at' => now()]);

        return ['ok' => true];
    });
    Route::post('/notifications/generate-expiry', function (Request $r) {
        $u = $r->user();
        if ($u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $created = 0;
        $cfg = Api::setting('expiry', ['yellow_days' => 60, 'notify_at' => [60, 30, 7]]);
        $docs = DB::table('vendor_documents as vd')->join('vendors as v', 'v.id', '=', 'vd.vendor_id')->where('vd.lifetime', 0)->whereNotNull('vd.expiry_date')->select('vd.*', 'v.name as vendor_name')->get();
        foreach ($docs as $doc) {
            $days = (int) floor((strtotime($doc->expiry_date.' 00:00:00') - strtotime(date('Y-m-d 00:00:00'))) / 86400);
            $due = $days < 0 || in_array($days, $cfg['notify_at'] ?? [60, 30, 7]) || ($days >= 0 && $days <= 7);
            if (! $due) {
                continue;
            }
            $title = $days < 0 ? 'Dokumen vendor telah kadaluarsa' : "Dokumen vendor kadaluarsa H-$days";
            $body = "Dokumen #{$doc->id} (".($doc->doc_number ?: '-').") milik {$doc->vendor_name} ".($days < 0 ? "telah kadaluarsa pada {$doc->expiry_date}" : "akan kadaluarsa pada {$doc->expiry_date} (H-$days)").'.';
            $exists = DB::table('notifications')->where('title', $title)->where('body', $body)->whereDate('created_at', date('Y-m-d'))->exists();
            if ($exists) {
                continue;
            }
            $prio = $days < 0 ? 'critical' : ($days <= 7 ? 'high' : 'normal');
            Api::notifyAll($title, $body, 'dokumen-vendor', $prio, 'dokumen');
            $created++;
        }
        Api::audit($r, 'GENERATE_EXPIRY_NOTIFICATIONS', 'notifications', null, null, ['created' => $created]);

        return ['ok' => true, 'created' => $created];
    });

    // ---------- Users ----------
    Route::get('/users', function (Request $r) {
        if ($r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }

        return DB::table('users as u')->leftJoin('departments as d', 'd.id', '=', 'u.dept_id')
            ->select('u.id', 'u.name', 'u.email', 'u.phone', 'u.role', 'u.dept_id', 'u.position', 'u.avatar_path', 'u.is_active', 'u.created_at', 'd.name as dept_name')->orderBy('u.id')->get();
    });
    Route::post('/users', function (Request $r) {
        if ($r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $b = $r->all();
        if (empty($b['email']) || empty($b['password'])) {
            return response()->json(['error' => 'Email & password wajib'], 400);
        }
        try {
            $id = DB::table('users')->insertGetId([
                'name' => $b['name'] ?? $b['email'], 'email' => strtolower(trim($b['email'])), 'phone' => $b['phone'] ?? null, 'password' => Hash::make((string) $b['password']),
                'role' => $b['role'] ?? 'REQUESTER', 'dept_id' => $b['dept_id'] ?? null, 'is_active' => ($b['is_active'] ?? 1) ? 1 : 0, 'position' => $b['position'] ?? '', 'created_at' => now(), 'updated_at' => now(),
            ]);
            Api::audit($r, 'CREATE', 'users', $id, null, ['email' => $b['email'], 'role' => $b['role'] ?? 'REQUESTER']);

            return response(['id' => $id], 201);
        } catch (Throwable $e) {
            return response()->json(['error' => $e->getMessage()], 400);
        }
    });
    Route::put('/users/{id}', function (Request $r, $id) {
        if ($r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $old = DB::table('users')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'User tidak ditemukan'], 404);
        }
        $b = $r->all();
        $deptId = (! array_key_exists('dept_id', $b) || $b['dept_id'] === '') ? $old->dept_id : ($b['dept_id'] === null ? null : $b['dept_id']);
        DB::table('users')->where('id', $id)->update([
            'name' => $b['name'] ?? $old->name, 'email' => $b['email'] ?? $old->email, 'phone' => array_key_exists('phone', $b) ? ($b['phone'] ?: null) : ($old->phone ?? null), 'role' => $b['role'] ?? $old->role,
            'dept_id' => $deptId, 'is_active' => array_key_exists('is_active', $b) ? ($b['is_active'] ? 1 : 0) : $old->is_active, 'position' => $b['position'] ?? $old->position, 'updated_at' => now(),
        ]);
        Api::audit($r, 'UPDATE', 'users', $id, $old, $b);

        return ['ok' => true];
    });
    Route::post('/users/{id}/reset-password', function (Request $r, $id) {
        if ($r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        if (! $r->input('password')) {
            return response()->json(['error' => 'Password baru wajib diisi'], 400);
        }
        DB::table('users')->where('id', $id)->update(['password' => Hash::make((string) $r->input('password')), 'updated_at' => now()]);
        Api::audit($r, 'RESET_PASSWORD', 'users', $id, null, null);

        return ['ok' => true];
    });
    Route::delete('/users/{id}', function (Request $r, $id) {
        if ($r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        if ((int) $r->user()->id === (int) $id) {
            return response()->json(['error' => 'Tidak dapat menghapus akun sendiri'], 400);
        }
        $old = DB::table('users')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'User tidak ditemukan'], 404);
        }
        DB::table('users')->where('id', $id)->delete();
        Api::audit($r, 'DELETE', 'users', $id, $old, null);

        return ['ok' => true];
    });

    Route::post('/users/{id}/avatar', function (Request $r, $id) {
        if ($r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $u = DB::table('users')->where('id', $id)->first();
        if (! $u) {
            return response()->json(['error' => 'User tidak ditemukan'], 404);
        }
        $r->validate(['avatar' => 'required|file|mimes:png,jpg,jpeg,webp|max:2048']);
        $stored = Api::storeUpload($r->file('avatar'), 'avatars');
        DB::table('users')->where('id', $id)->update(['avatar_path' => $stored['path'], 'updated_at' => now()]);
        Api::audit($r, 'UPLOAD_AVATAR', 'users', $id, null, ['avatar_path' => $stored['path']]);

        return ['ok' => true, 'avatar_path' => $stored['path']];
    });

    Route::get('/users/{id}/avatar-file', function (Request $r, $id) {
        $u = DB::table('users')->where('id', $id)->first();
        if (! $u || empty($u->avatar_path)) {
            return response()->json(['error' => 'Avatar tidak ditemukan'], 404);
        }
        $full = Api::resolveUpload($u->avatar_path);
        if (! $full || ! is_file($full)) {
            return response()->json(['error' => 'Avatar tidak ditemukan'], 404);
        }

        return response()->file($full);
    });

    Route::delete('/users/{id}/avatar', function (Request $r, $id) {
        if ($r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        DB::table('users')->where('id', $id)->update(['avatar_path' => null, 'updated_at' => now()]);
        Api::audit($r, 'DELETE_AVATAR', 'users', $id, null, null);

        return ['ok' => true];
    });

    // ---------- Audit ----------
    Route::get('/audit-logs', function (Request $r) {
        if ($r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $p = Api::page($r);
        $q = DB::table('audit_logs as a');
        if ($s = trim((string) $r->query('q', ''))) {
            $q->where(function ($w) use ($s) {
                $w->where('a.user_name', 'like', "%$s%")->orWhere('a.action', 'like', "%$s%")->orWhere('a.entity', 'like', "%$s%");
            });
        }
        if ($r->query('entity')) {
            $q->where('a.entity', $r->query('entity'));
        }
        $total = (clone $q)->count();
        $rows = $q->orderByDesc('a.id')->offset($p['offset'])->limit($p['limit'])->get()->map(function ($row) {
            $row->old_value = json_decode($row->old_value ?? 'null', true);
            $row->new_value = json_decode($row->new_value ?? 'null', true);

            return $row;
        });

        return Api::listResponse($rows, $total, $p);
    });

    // ---------- Simple Masters ----------
    $simpleMasters = [
        'vendor-types' => ['table' => 'vendor_types', 'search' => ['code', 'name', 'description']],
        'vendor-categories' => ['table' => 'vendor_categories', 'search' => ['code', 'name', 'description']],
        'procurement-categories' => ['table' => 'procurement_categories', 'search' => ['code', 'name']],
        'departments' => ['table' => 'departments', 'search' => ['code', 'name']],
        'doc-types' => ['table' => 'doc_types', 'search' => ['name']],
        'uom-units' => ['table' => 'uom_units', 'search' => ['code', 'name']],
        'payment-terms' => ['table' => 'payment_terms', 'search' => ['code', 'name', 'description']],
    ];
    foreach ($simpleMasters as $name => $cfg) {
        $table = $cfg['table'];
        $search = $cfg['search'];
        Route::get("/$name", function (Request $r) use ($table, $search) {
            if ($resp = Api::perm($r, 'master', 'read')) {
                return $resp;
            }
            $p = Api::page($r);
            $q = DB::table($table);
            if ($s = trim((string) $r->query('q', ''))) {
                $q->where(function ($w) use ($s, $search) {
                    foreach ($search as $i => $c) {
                        $i ? $w->orWhere($c, 'like', "%$s%") : $w->where($c, 'like', "%$s%");
                    }
                });
            }
            if ($r->query('status')) {
                $q->where('status', $r->query('status'));
            }
            $total = (clone $q)->count();
            $rows = $q->orderByDesc('id')->offset($p['offset'])->limit($p['limit'])->get();

            return Api::listResponse($rows, $total, $p);
        });
        Route::get("/$name/all", function (Request $r) use ($table) {
            if ($resp = Api::perm($r, 'master', 'read')) {
                return $resp;
            }

            return DB::table($table)->orderBy('name')->get();
        });
        Route::get("/$name/{id}", function (Request $r, $id) use ($table) {
            if ($resp = Api::perm($r, 'master', 'read')) {
                return $resp;
            } $row = DB::table($table)->where('id', $id)->first();
            if (! $row) {
                return response()->json(['error' => 'Data tidak ditemukan'], 404);
            }

            return response()->json($row);
        });
        Route::post("/$name", function (Request $r) use ($table) {
            if ($resp = Api::perm($r, 'master', 'create')) {
                return $resp;
            }
            $data = collect($r->all())->except(['id', 'created_at', 'updated_at'])->toArray();
            if (Schema::hasColumn($table, 'created_at')) {
                $data['created_at'] = now();
            }
            if (Schema::hasColumn($table, 'updated_at')) {
                $data['updated_at'] = now();
            }
            try {
                $id = DB::table($table)->insertGetId($data);
                $row = DB::table($table)->where('id', $id)->first();
                Api::audit($r, 'CREATE', $table, $id, null, $row);

                return response()->json($row, 201);
            } catch (Throwable $e) {
                return response()->json(['error' => $e->getMessage()], 400);
            }
        });
        Route::put("/$name/{id}", function (Request $r, $id) use ($table) {
            if ($resp = Api::perm($r, 'master', 'update')) {
                return $resp;
            }
            $old = DB::table($table)->where('id', $id)->first();
            if (! $old) {
                return response()->json(['error' => 'Data tidak ditemukan'], 404);
            }
            $data = collect($r->all())->except(['id', 'created_at', 'updated_at'])->toArray();
            if (Schema::hasColumn($table, 'updated_at')) {
                $data['updated_at'] = now();
            }
            DB::table($table)->where('id', $id)->update($data);
            $row = DB::table($table)->where('id', $id)->first();
            Api::audit($r, 'UPDATE', $table, $id, $old, $row);

            return $row;
        });
        Route::delete("/$name/{id}", function (Request $r, $id) use ($table) {
            if ($resp = Api::perm($r, 'master', 'delete')) {
                return $resp;
            }
            $old = DB::table($table)->where('id', $id)->first();
            if (! $old) {
                return response()->json(['error' => 'Data tidak ditemukan'], 404);
            }
            DB::table($table)->where('id', $id)->delete();
            Api::audit($r, 'DELETE', $table, $id, $old, null);

            return ['ok' => true];
        });
    }

    // ---------- Items ----------
    $canonicalUom = function ($raw) {
        $v = trim((string) ($raw ?? ''));
        if ($v === '') {
            return 'Pcs';
        }
        $row = DB::table('uom_units')->where('status', 'Aktif')->where(function ($w) use ($v) {
            $w->whereRaw('lower(name)=lower(?)', [$v])->orWhereRaw('lower(code)=lower(?)', [$v]);
        })->orderBy('id')->first();

        return $row ? $row->name : null;
    };
    $normalizeItemCode = function ($type, $categoryId, $rawCode, $excludeId = null) {
        $prefix = $type === 'Jasa' ? 'JSA' : 'BRG';
        if ($categoryId) {
            $cat = DB::table('procurement_categories')->where('id', $categoryId)->first();
            $cp = strtoupper(preg_replace('/[^A-Z0-9]/', '', strtoupper((string) ($cat->sku_prefix ?? ''))));
            $cp = substr($cp, 0, 6);
            if ($cp) {
                $prefix = $cp;
            }
        }
        $taken = function ($code) use ($excludeId) {
            $r = DB::table('items')->where('code', $code)->first();

            return $r && $r->id != $excludeId;
        };
        $nextAuto = function () use ($prefix, $taken) {
            $n = 1;
            while ($taken($prefix.'-'.str_pad((string) $n, 4, '0', STR_PAD_LEFT))) {
                $n++;
            }

            return $prefix.'-'.str_pad((string) $n, 4, '0', STR_PAD_LEFT);
        };
        $code = strtoupper(trim((string) ($rawCode ?? '')));
        if ($code === '') {
            return $nextAuto();
        }
        if (preg_match('/^([A-Z]{2,6})-(\d+)$/', $code, $m)) {
            $code = $prefix.'-'.$m[2];
        } elseif (preg_match('/^\d+$/', $code)) {
            $code = $prefix.'-'.str_pad($code, 4, '0', STR_PAD_LEFT);
        } elseif (strpos($code, $prefix.'-') !== 0) {
            $code = $prefix.'-'.$code;
        }
        if ($taken($code)) {
            return null;
        }

        return $code;
    };

    Route::get('/items', function (Request $r) {
        if ($resp = Api::perm($r, 'master', 'read')) {
            return $resp;
        }
        $p = Api::page($r);
        $q = DB::table('items as i')->leftJoin('procurement_categories as pc', 'pc.id', '=', 'i.category_id')->select('i.*', 'pc.name as category_name');
        if ($s = trim((string) $r->query('q', ''))) {
            $q->where(function ($w) use ($s) {
                $w->where('i.code', 'like', "%$s%")->orWhere('i.name', 'like', "%$s%");
            });
        }
        if ($r->query('type')) {
            $q->where('i.type', $r->query('type'));
        }
        if ($r->query('category_id')) {
            $q->where('i.category_id', $r->query('category_id'));
        }
        if ($r->query('status')) {
            $q->where('i.status', $r->query('status'));
        }
        $total = (clone $q)->count();
        $rows = $q->orderByDesc('i.id')->offset($p['offset'])->limit($p['limit'])->get();

        return Api::listResponse($rows, $total, $p);
    });
    Route::get('/items/autocomplete', function (Request $r) {
        if ($resp = Api::perm($r, 'master', 'read')) {
            return $resp;
        }
        $q = trim((string) $r->query('q', ''));
        if ($q === '') {
            return [];
        }

        return DB::table('items as i')->leftJoin('procurement_categories as pc', 'pc.id', '=', 'i.category_id')
            ->where('i.status', 'Aktif')->where(function ($w) use ($q) {
                $w->where('i.code', 'like', "%$q%")->orWhere('i.name', 'like', "%$q%");
            })
            ->select('i.id', 'i.code', 'i.name', 'i.type', 'i.uom', 'i.ref_price', 'pc.name as category_name')
            ->orderByRaw('CASE WHEN lower(i.code) LIKE lower(?) THEN 0 ELSE 1 END', [$q.'%'])->orderBy('i.code')->limit(10)->get();
    });
    Route::get('/items/all', function (Request $r) {
        if ($resp = Api::perm($r, 'master', 'read')) {
            return $resp;
        }

        return DB::table('items as i')->leftJoin('procurement_categories as pc', 'pc.id', '=', 'i.category_id')->where('i.status', 'Aktif')->select('i.*', 'pc.name as category_name')->orderBy('i.name')->get();
    });
    Route::post('/items', function (Request $r) use ($canonicalUom, $normalizeItemCode) {
        if ($resp = Api::perm($r, 'master', 'create')) {
            return $resp;
        }
        $b = $r->all();
        $type = $b['type'] ?? 'Barang';
        $code = $normalizeItemCode($type, $b['category_id'] ?? null, $b['code'] ?? null);
        if (! $code) {
            return response()->json(['error' => 'Kode Item "'.($b['code'] ?? '').'" sudah digunakan item lain (setelah penyesuaian prefix tipe). Gunakan nomor urut berbeda.'], 400);
        }
        $uom = $canonicalUom($b['uom'] ?? null);
        if (! $uom) {
            return response()->json(['error' => 'Satuan "'.($b['uom'] ?? '').'" bukan Satuan Standar aktif. Pilih dari daftar Satuan Standar (Master Data → Satuan Standar).'], 400);
        }
        $id = DB::table('items')->insertGetId(['code' => $code, 'name' => $b['name'], 'type' => $type, 'category_id' => $b['category_id'] ?? null, 'uom' => $uom, 'ref_price' => (float) ($b['ref_price'] ?? 0), 'spec' => $b['spec'] ?? '', 'status' => $b['status'] ?? 'Aktif', 'created_at' => now(), 'updated_at' => now()]);
        $row = DB::table('items')->where('id', $id)->first();
        Api::audit($r, 'CREATE', 'items', $id, null, $row);

        return response()->json($row, 201);
    });
    Route::put('/items/{id}', function (Request $r, $id) use ($canonicalUom, $normalizeItemCode) {
        if ($resp = Api::perm($r, 'master', 'update')) {
            return $resp;
        }
        $old = DB::table('items')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Item tidak ditemukan'], 404);
        }
        $b = $r->all();
        $newType = $b['type'] ?? $old->type;
        $code = $normalizeItemCode($newType, $b['category_id'] ?? $old->category_id, $b['code'] ?? $old->code, (int) $id);
        if (! $code) {
            return response()->json(['error' => 'Kode Item "'.($b['code'] ?? $old->code).'" sudah digunakan item lain (setelah penyesuaian prefix tipe).'], 400);
        }
        $uom = $canonicalUom($b['uom'] ?? $old->uom);
        if (! $uom) {
            return response()->json(['error' => 'Satuan "'.($b['uom'] ?? $old->uom).'" bukan Satuan Standar aktif. Pilih dari daftar Satuan Standar.'], 400);
        }
        DB::table('items')->where('id', $id)->update(['code' => $code, 'name' => $b['name'] ?? $old->name, 'type' => $newType, 'category_id' => $b['category_id'] ?? $old->category_id, 'uom' => $uom, 'ref_price' => (float) ($b['ref_price'] ?? $old->ref_price), 'spec' => $b['spec'] ?? $old->spec, 'status' => $b['status'] ?? $old->status, 'updated_at' => now()]);
        $row = DB::table('items')->where('id', $id)->first();
        Api::audit($r, 'UPDATE', 'items', $id, $old, $row);

        return $row;
    });
    Route::get('/items/{id}', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'master', 'read')) {
            return $resp;
        } $row = DB::table('items as i')->leftJoin('procurement_categories as pc', 'pc.id', '=', 'i.category_id')->where('i.id', $id)->select('i.*', 'pc.name as category_name')->first();
        if (! $row) {
            return response()->json(['error' => 'Item tidak ditemukan'], 404);
        }

        return response()->json($row);
    });
    Route::delete('/items/{id}', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'master', 'delete')) {
            return $resp;
        } $old = DB::table('items')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Item tidak ditemukan'], 404);
        } DB::table('items')->where('id', $id)->delete();
        Api::audit($r, 'DELETE', 'items', $id, $old, null);

        return ['ok' => true];
    });

    // ---------- Vendors ----------
    $vendorDetail = function ($id) {
        $v = DB::table('vendors as v')->leftJoin('vendor_types as vt', 'vt.id', '=', 'v.type_id')->where('v.id', $id)->select('v.*', 'vt.name as type_name')->first();
        if (! $v) {
            return null;
        }
        $v->category_ids = DB::table('vendor_category_map')->where('vendor_id', $id)->pluck('category_id')->values();
        $v->categories = DB::table('vendor_categories as vc')->join('vendor_category_map as m', 'm.category_id', '=', 'vc.id')->where('m.vendor_id', $id)->select('vc.*')->get();

        return $v;
    };
    Route::get('/vendors', function (Request $r) use ($vendorDetail) {
        if ($resp = Api::perm($r, 'master', 'read')) {
            return $resp;
        }
        $p = Api::page($r);
        $q = DB::table('vendors as v');
        if ($s = trim((string) $r->query('q', ''))) {
            $q->where(function ($w) use ($s) {
                $w->where('v.name', 'like', "%$s%")->orWhere('v.code', 'like', "%$s%")->orWhere('v.pic_name', 'like', "%$s%");
            });
        }
        if ($r->query('status')) {
            $q->where('v.status', $r->query('status'));
        }
        if ($r->query('type_id')) {
            $q->where('v.type_id', $r->query('type_id'));
        }
        if ($r->query('category_id')) {
            $q->whereExists(function ($sq) use ($r) {
                $sq->select(DB::raw(1))->from('vendor_category_map as m')->whereColumn('m.vendor_id', 'v.id')->where('m.category_id', $r->query('category_id'));
            });
        }
        $total = (clone $q)->count();
        $ids = $q->orderByDesc('v.id')->offset($p['offset'])->limit($p['limit'])->pluck('v.id');
        $rows = $ids->map(fn ($id) => $vendorDetail($id))->values();

        return Api::listResponse($rows, $total, $p);
    });
    Route::get('/vendors/all', function (Request $r) use ($vendorDetail) {
        if ($resp = Api::perm($r, 'master', 'read')) {
            return $resp;
        }
        $q = DB::table('vendors as v');
        if ($r->query('only_active')) {
            $q->where('v.status', 'Aktif');
        }

        return $q->orderBy('v.name')->pluck('v.id')->map(fn ($id) => $vendorDetail($id))->values();
    });
    Route::post('/vendors', function (Request $r) use ($vendorDetail) {
        if ($resp = Api::perm($r, 'master', 'create')) {
            return $resp;
        }
        $b = $r->all();
        $status = $b['status'] ?? 'Pending';
        $notes = trim((string) ($b['notes'] ?? ''));
        if (in_array($status, ['Blacklist', 'Non-Aktif']) && $notes === '') {
            return response()->json(['error' => 'Catatan wajib diisi jika vendor bermasalah (status Blacklist/Non-Aktif). Jelaskan case-nya.'], 400);
        }
        try {
            $code = $b['code'] ?? Api::nextNumber('vendor');
            $id = DB::table('vendors')->insertGetId(['code' => $code, 'name' => $b['name'], 'type_id' => $b['type_id'] ?? null, 'npwp' => $b['npwp'] ?? '', 'nib' => $b['nib'] ?? '', 'address' => $b['address'] ?? '', 'city_province' => $b['city_province'] ?? '', 'pic_name' => $b['pic_name'] ?? '', 'pic_position' => $b['pic_position'] ?? '', 'pic_phone' => $b['pic_phone'] ?? '', 'pic_email' => $b['pic_email'] ?? '', 'bank_name' => $b['bank_name'] ?? '', 'bank_account' => $b['bank_account'] ?? '', 'bank_holder' => $b['bank_holder'] ?? '', 'status' => $status, 'notes' => $notes, 'status_changed_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
            foreach (($b['category_ids'] ?? []) as $cid) {
                DB::table('vendor_category_map')->insertOrIgnore(['vendor_id' => $id, 'category_id' => $cid]);
            }
            $row = $vendorDetail($id);
            Api::audit($r, 'CREATE', 'vendors', $id, null, $row);

            return response()->json($row, 201);
        } catch (Throwable $e) {
            return response()->json(['error' => $e->getMessage()], 400);
        }
    });
    Route::put('/vendors/{id}', function (Request $r, $id) use ($vendorDetail) {
        if ($resp = Api::perm($r, 'master', 'update')) {
            return $resp;
        }
        $old = $vendorDetail($id);
        if (! $old) {
            return response()->json(['error' => 'Vendor tidak ditemukan'], 404);
        }
        $b = $r->all();
        $nextStatus = $b['status'] ?? $old->status;
        $nextNotes = array_key_exists('notes', $b) ? trim((string) $b['notes']) : ($old->notes ?? '');
        if (in_array($nextStatus, ['Blacklist', 'Non-Aktif']) && $nextNotes === '') {
            return response()->json(['error' => 'Catatan wajib diisi jika vendor bermasalah (status Blacklist/Non-Aktif). Jelaskan case-nya.'], 400);
        }
        $statusChanged = isset($b['status']) && $b['status'] !== $old->status;
        DB::table('vendors')->where('id', $id)->update([
            'name' => $b['name'] ?? $old->name, 'type_id' => $b['type_id'] ?? $old->type_id, 'npwp' => $b['npwp'] ?? $old->npwp, 'nib' => $b['nib'] ?? $old->nib, 'address' => $b['address'] ?? $old->address, 'city_province' => $b['city_province'] ?? $old->city_province,
            'pic_name' => $b['pic_name'] ?? $old->pic_name, 'pic_position' => $b['pic_position'] ?? $old->pic_position, 'pic_phone' => $b['pic_phone'] ?? $old->pic_phone, 'pic_email' => $b['pic_email'] ?? $old->pic_email,
            'bank_name' => $b['bank_name'] ?? $old->bank_name, 'bank_account' => $b['bank_account'] ?? $old->bank_account, 'bank_holder' => $b['bank_holder'] ?? $old->bank_holder,
            'status' => $nextStatus, 'notes' => $nextNotes, 'status_changed_at' => $statusChanged ? now() : $old->status_changed_at, 'updated_at' => now(),
        ]);
        if (array_key_exists('category_ids', $b)) {
            DB::table('vendor_category_map')->where('vendor_id', $id)->delete();
            foreach (($b['category_ids'] ?? []) as $cid) {
                DB::table('vendor_category_map')->insertOrIgnore(['vendor_id' => $id, 'category_id' => $cid]);
            }
        }
        $row = $vendorDetail($id);
        Api::audit($r, 'UPDATE', 'vendors', $id, $old, $row);

        return response()->json($row);
    });
    Route::get('/vendors/{id}', function (Request $r, $id) use ($vendorDetail) {
        if ($resp = Api::perm($r, 'master', 'read')) {
            return $resp;
        } $row = $vendorDetail($id);
        if (! $row) {
            return response()->json(['error' => 'Vendor tidak ditemukan'], 404);
        }

        return response()->json($row);
    });
    Route::delete('/vendors/{id}', function (Request $r, $id) use ($vendorDetail) {
        if ($resp = Api::perm($r, 'master', 'delete')) {
            return $resp;
        }
        $old = $vendorDetail($id);
        if (! $old) {
            return response()->json(['error' => 'Vendor tidak ditemukan'], 404);
        }
        DB::table('vendor_category_map')->where('vendor_id', $id)->delete();
        DB::table('vendors')->where('id', $id)->delete();
        Api::audit($r, 'DELETE', 'vendors', $id, $old, null);

        return ['ok' => true];
    });

    // ---------- Vendor Documents ----------
    $expiryBucket = function ($doc, $yellowDays = 60) {
        if ($doc->lifetime) {
            return ['label' => 'Seumur Hidup', 'color' => 'green', 'days' => null];
        }
        if (empty($doc->expiry_date)) {
            return ['label' => 'Tidak Ada Tanggal', 'color' => 'grey', 'days' => null];
        }
        $days = (int) floor((strtotime($doc->expiry_date.' 00:00:00') - strtotime(date('Y-m-d 00:00:00'))) / 86400);
        if ($days < 0) {
            return ['label' => 'Kadaluarsa', 'color' => 'red', 'days' => $days];
        }
        if ($days <= $yellowDays) {
            return ['label' => 'Mendekati Kadaluarsa', 'color' => 'yellow', 'days' => $days];
        }

        return ['label' => 'Aman', 'color' => 'green', 'days' => $days];
    };
    Route::get('/vendor-documents', function (Request $r) use ($expiryBucket) {
        if ($resp = Api::perm($r, 'vendor_documents', 'read')) {
            return $resp;
        }
        $cfg = Api::setting('expiry', ['yellow_days' => 60]);
        $p = Api::page($r);
        $q = DB::table('vendor_documents as vd')->join('vendors as v', 'v.id', '=', 'vd.vendor_id')->join('doc_types as dt', 'dt.id', '=', 'vd.doc_type_id');
        if ($s = trim((string) $r->query('q', ''))) {
            $q->where(function ($w) use ($s) {
                $w->where('v.name', 'like', "%$s%")->orWhere('vd.doc_number', 'like', "%$s%");
            });
        }
        if ($r->query('vendor_id')) {
            $q->where('vd.vendor_id', $r->query('vendor_id'));
        }
        if ($r->query('verification_status')) {
            $q->where('vd.verification_status', $r->query('verification_status'));
        }
        $total = (clone $q)->count();
        $rows = $q->select('vd.*', 'v.name as vendor_name', 'v.status as vendor_status', 'dt.name as doc_type_name', 'dt.is_required')->orderBy('vd.expiry_date')->orderByDesc('vd.id')->offset($p['offset'])->limit($p['limit'])->get()
            ->map(function ($row) use ($expiryBucket, $cfg) {
                $row->expiry = $expiryBucket($row, $cfg['yellow_days'] ?? 60);

                return $row;
            });

        return Api::listResponse($rows, $total, $p);
    });
    Route::get('/vendor-documents/monitoring', function (Request $r) use ($expiryBucket) {
        if ($resp = Api::perm($r, 'vendor_documents', 'read')) {
            return $resp;
        }
        $cfg = Api::setting('expiry', ['yellow_days' => 60]);
        $within = (int) $r->query('within_days', 60);
        $rows = DB::table('vendor_documents as vd')->join('vendors as v', 'v.id', '=', 'vd.vendor_id')->join('doc_types as dt', 'dt.id', '=', 'vd.doc_type_id')->where('vd.lifetime', 0)->whereNotNull('vd.expiry_date')->select('vd.*', 'v.name as vendor_name', 'dt.name as doc_type_name')->orderBy('vd.expiry_date')->get()
            ->map(function ($row) use ($expiryBucket, $cfg) {
                $row->expiry = $expiryBucket($row, $cfg['yellow_days'] ?? 60);

                return $row;
            })
            ->filter(fn ($r) => $r->expiry['days'] !== null && $r->expiry['days'] <= $within)->values();

        return $rows;
    });
    Route::post('/vendor-documents', function (Request $r) {
        if ($resp = Api::perm($r, 'vendor_documents', 'create')) {
            return $resp;
        }
        $b = $r->all();
        $lifetime = ($b['lifetime'] ?? 0) ? 1 : 0;
        $filePath = '';
        $fileName = '';
        $fileMime = '';
        if ($r->hasFile('file')) {
            $f = $r->file('file');
            $ext = strtolower((string) $f->getClientOriginalExtension());
            $mime = strtolower((string) $f->getClientMimeType());
            $allowedExt = ['pdf', 'jpg', 'jpeg', 'png'];
            $allowedMime = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg', 'application/octet-stream'];
            if (! in_array($ext, $allowedExt, true) || ($mime && ! in_array($mime, $allowedMime, true))) {
                return response()->json(['error' => 'Hanya file PDF/JPG/PNG yang diperbolehkan'], 400);
            }
            if ($f->getSize() > 5 * 1024 * 1024) {
                return response()->json(['error' => 'Ukuran file maksimal 5MB'], 400);
            }
            $stored = Api::storeUpload($f, 'vendor-docs');
            $filePath = $stored['path'];
            $fileName = $stored['name'];
            $fileMime = $stored['mime'];
        }
        $id = DB::table('vendor_documents')->insertGetId([
            'vendor_id' => $b['vendor_id'], 'doc_type_id' => $b['doc_type_id'], 'doc_number' => $b['doc_number'] ?? '', 'issue_date' => $b['issue_date'] ?? null,
            'expiry_date' => $lifetime ? null : ($b['expiry_date'] ?? null), 'lifetime' => $lifetime, 'file_path' => $filePath, 'file_name' => $fileName, 'file_mime' => $fileMime,
            'verification_status' => 'Menunggu Review', 'created_by' => $r->user()->id, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $row = DB::table('vendor_documents')->where('id', $id)->first();
        Api::audit($r, 'CREATE', 'vendor_documents', $id, null, $row);

        return response()->json($row, 201);
    });
    Route::get('/vendor-documents/{id}', function (Request $r, $id) use ($expiryBucket) {
        if ($resp = Api::perm($r, 'vendor_documents', 'read')) {
            return $resp;
        }
        $cfg = Api::setting('expiry', ['yellow_days' => 60]);
        $doc = DB::table('vendor_documents as vd')->join('vendors as v', 'v.id', '=', 'vd.vendor_id')->join('doc_types as dt', 'dt.id', '=', 'vd.doc_type_id')->where('vd.id', $id)->select('vd.*', 'v.name as vendor_name', 'dt.name as doc_type_name')->first();
        if (! $doc) {
            return response()->json(['error' => 'Dokumen tidak ditemukan'], 404);
        }
        $doc->expiry = $expiryBucket($doc, $cfg['yellow_days'] ?? 60);

        return response()->json($doc);
    });
    Route::put('/vendor-documents/{id}', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'vendor_documents', 'update')) {
            return $resp;
        }
        $old = DB::table('vendor_documents')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Dokumen tidak ditemukan'], 404);
        }
        $b = $r->all();
        $lifetime = ($b['lifetime'] ?? 0) ? 1 : 0;
        DB::table('vendor_documents')->where('id', $id)->update(['vendor_id' => $b['vendor_id'] ?? $old->vendor_id, 'doc_type_id' => $b['doc_type_id'] ?? $old->doc_type_id, 'doc_number' => $b['doc_number'] ?? $old->doc_number, 'issue_date' => $b['issue_date'] ?? $old->issue_date, 'expiry_date' => $lifetime ? null : ($b['expiry_date'] ?? $old->expiry_date), 'lifetime' => $lifetime, 'updated_at' => now()]);
        $row = DB::table('vendor_documents')->where('id', $id)->first();
        Api::audit($r, 'UPDATE', 'vendor_documents', $id, $old, $row);

        return $row;
    });
    Route::put('/vendor-documents/{id}/verify', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'vendor_documents', 'update')) {
            return $resp;
        }
        $old = DB::table('vendor_documents')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Dokumen tidak ditemukan'], 404);
        }
        DB::table('vendor_documents')->where('id', $id)->update(['verification_status' => $r->input('verification_status'), 'verifier_note' => $r->input('verifier_note', ''), 'updated_at' => now()]);
        $row = DB::table('vendor_documents')->where('id', $id)->first();
        Api::audit($r, 'VERIFY', 'vendor_documents', $id, $old, $row);

        return $row;
    });
    Route::delete('/vendor-documents/{id}', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'vendor_documents', 'delete')) {
            return $resp;
        } DB::table('vendor_documents')->where('id', $id)->delete();
        Api::audit($r, 'DELETE', 'vendor_documents', $id, null, null);

        return ['ok' => true];
    });
    Route::get('/vendor-documents/{id}/file', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'vendor_documents', 'read')) {
            return $resp;
        }
        $doc = DB::table('vendor_documents')->where('id', $id)->first();
        if (! $doc) {
            return response()->json(['error' => 'Dokumen tidak ditemukan'], 404);
        }
        $full = Api::resolveUpload($doc->file_path);
        if (! $full) {
            return response()->json(['error' => 'File tidak ditemukan'], 404);
        }

        return response()->download($full, $doc->file_name ?: basename($full));
    });
    Route::get('/attachments/{id}/file', function (Request $r, $id) {
        $att = DB::table('attachments')->where('id', $id)->first();
        if (! $att) {
            return response()->json(['error' => 'Lampiran tidak ditemukan'], 404);
        }
        $map = ['goods_receipt' => 'goods_receipts', 'purchase_order' => 'purchase_orders', 'purchase_request' => 'purchase_requests'];
        $mod = $map[$att->entity_type] ?? null;
        if (! $mod) {
            return response()->json(['error' => 'Lampiran tidak ditemukan'], 404);
        }
        if ($resp = Api::perm($r, $mod, 'read')) {
            return $resp;
        }
        $full = Api::resolveUpload($att->file_path);
        if (! $full) {
            return response()->json(['error' => 'File tidak ditemukan'], 404);
        }

        return response()->download($full, $att->file_name ?: basename($full));
    });

    // ---------- Warehouses / Stock ----------
    Route::get('/warehouses', function (Request $r) {
        $q = DB::table('warehouses')->orderBy('name');
        if ($r->query('only_active')) {
            $q->where('is_active', 1);
        }

        return ['data' => $q->get()];
    });
    Route::post('/warehouses', function (Request $r) {
        $u = $r->user();
        if (! in_array($u->role, ['SUPER_ADMIN'])) {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $data = $r->validate(['code' => 'nullable|string|max:50', 'name' => 'required|string|max:150', 'location' => 'nullable|string|max:255', 'pic' => 'nullable|string|max:150', 'is_active' => 'nullable']);
        $id = DB::table('warehouses')->insertGetId(['code' => $data['code'] ?? null, 'name' => $data['name'], 'location' => $data['location'] ?? null, 'pic' => $data['pic'] ?? null, 'is_active' => ($data['is_active'] ?? 1) ? 1 : 0, 'created_at' => now(), 'updated_at' => now()]);
        $row = DB::table('warehouses')->where('id', $id)->first();
        Api::audit($r, 'CREATE', 'warehouses', $id, null, $row);

        return response()->json($row, 201);
    });
    Route::put('/warehouses/{id}', function (Request $r, $id) {
        $u = $r->user();
        if (! in_array($u->role, ['SUPER_ADMIN'])) {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $old = DB::table('warehouses')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Gudang tidak ditemukan'], 404);
        }
        $data = $r->validate(['code' => 'nullable|string|max:50', 'name' => 'required|string|max:150', 'location' => 'nullable|string|max:255', 'pic' => 'nullable|string|max:150', 'is_active' => 'nullable']);
        DB::table('warehouses')->where('id', $id)->update(['code' => $data['code'] ?? null, 'name' => $data['name'], 'location' => $data['location'] ?? null, 'pic' => $data['pic'] ?? null, 'is_active' => ($data['is_active'] ?? 1) ? 1 : 0, 'updated_at' => now()]);
        $row = DB::table('warehouses')->where('id', $id)->first();
        Api::audit($r, 'UPDATE', 'warehouses', $id, $old, $row);

        return response()->json($row);
    });
    Route::delete('/warehouses/{id}', function (Request $r, $id) {
        $u = $r->user();
        if (! in_array($u->role, ['SUPER_ADMIN'])) {
            return response()->json(['error' => 'Hanya Super Admin'], 403);
        }
        $old = DB::table('warehouses')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Gudang tidak ditemukan'], 404);
        }
        $used = DB::table('purchase_requests')->where('warehouse_id', $id)->exists() || DB::table('goods_receipts')->where('warehouse_id', $id)->exists() || DB::table('stock_movements')->where('warehouse_id', $id)->exists();
        if ($used) {
            return response()->json(['error' => 'Gudang sudah dipakai transaksi/stok, tidak bisa dihapus. Nonaktifkan saja.'], 400);
        }
        DB::table('warehouses')->where('id', $id)->delete();
        Api::audit($r, 'DELETE', 'warehouses', $id, $old, null);

        return ['ok' => true];
    });

    Route::get('/stocks', function (Request $r) {
        if ($resp = Api::perm($r, 'stocks', 'read')) {
            return $resp;
        }
        $q = DB::table('warehouse_stocks as ws')
            ->join('warehouses as w', 'w.id', '=', 'ws.warehouse_id')
            ->join('items as i', 'i.id', '=', 'ws.item_id')
            ->select('ws.*', 'w.name as warehouse_name', 'w.code as warehouse_code', 'i.code as item_code', 'i.name as item_name', 'i.type as item_type', 'i.uom as uom');
        if ($r->query('warehouse_id')) {
            $q->where('ws.warehouse_id', $r->query('warehouse_id'));
        }
        if ($r->query('q')) {
            $term = '%'.strtolower($r->query('q')).'%';
            $q->where(function ($qq) use ($term) {
                $qq->whereRaw('LOWER(i.name) like ?', [$term])->orWhereRaw('LOWER(i.code) like ?', [$term]);
            });
        }

        return ['data' => $q->orderBy('w.name')->orderBy('i.name')->get()];
    });
    Route::get('/stock-movements', function (Request $r) {
        if ($resp = Api::perm($r, 'stocks', 'read')) {
            return $resp;
        }
        $q = DB::table('stock_movements as sm')
            ->join('warehouses as w', 'w.id', '=', 'sm.warehouse_id')
            ->join('items as i', 'i.id', '=', 'sm.item_id')
            ->leftJoin('users as u', 'u.id', '=', 'sm.created_by')
            ->select('sm.*', 'w.name as warehouse_name', 'i.code as item_code', 'i.name as item_name', 'i.type as item_type', 'u.name as created_by_name')
            ->orderByDesc('sm.id')->limit(200);
        if ($r->query('warehouse_id')) {
            $q->where('sm.warehouse_id', $r->query('warehouse_id'));
        }
        if ($r->query('item_id')) {
            $q->where('sm.item_id', $r->query('item_id'));
        }

        return ['data' => $q->get()];
    });
    Route::get('/stock-opnames', function (Request $r) {
        if ($resp = Api::perm($r, 'stocks', 'read')) {
            return $resp;
        }
        $q = DB::table('stock_opnames as so')
            ->join('warehouses as w', 'w.id', '=', 'so.warehouse_id')
            ->leftJoin('users as u', 'u.id', '=', 'so.created_by')
            ->select('so.*', 'w.name as warehouse_name', 'w.code as warehouse_code', 'u.name as created_by_name')
            ->orderByDesc('so.scheduled_date')->orderByDesc('so.id');
        if ($r->query('warehouse_id')) {
            $q->where('so.warehouse_id', $r->query('warehouse_id'));
        }
        if ($r->query('status')) {
            $q->where('so.status', $r->query('status'));
        }
        return ['data' => $q->get()];
    });
    Route::post('/stock-opnames', function (Request $r) {
        if ($resp = Api::perm($r, 'stocks', 'create')) {
            return $resp;
        }
        $b = $r->all();
        $warehouseId = $b['warehouse_id'] ?? null;
        $scheduledDate = $b['scheduled_date'] ?? null;
        if (! $warehouseId || ! $scheduledDate) {
            return response()->json(['error' => 'Gudang dan tanggal jadwal opname wajib diisi'], 422);
        }
        $wh = DB::table('warehouses')->where('id', $warehouseId)->where('is_active', 1)->first();
        if (! $wh) {
            return response()->json(['error' => 'Gudang tidak valid / tidak aktif'], 400);
        }
        $id = DB::table('stock_opnames')->insertGetId([
            'warehouse_id' => $warehouseId,
            'scheduled_date' => $scheduledDate, // bebas tanggal berapa saja
            'status' => 'Dijadwalkan',
            'notes' => trim((string) ($b['notes'] ?? '')) ?: null,
            'created_by' => $r->user()->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $row = DB::table('stock_opnames')->where('id', $id)->first();
        Api::audit($r, 'CREATE', 'stock_opnames', $id, null, $row);
        return response()->json($row, 201);
    });
    Route::put('/stock-opnames/{id}', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'stocks', 'update')) {
            return $resp;
        }
        $old = DB::table('stock_opnames')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Jadwal opname tidak ditemukan'], 404);
        }
        $b = $r->all();
        $warehouseId = $b['warehouse_id'] ?? $old->warehouse_id;
        $scheduledDate = $b['scheduled_date'] ?? $old->scheduled_date;
        $status = $b['status'] ?? $old->status;
        if (! in_array($status, ['Dijadwalkan', 'Selesai', 'Dibatalkan'], true)) {
            return response()->json(['error' => 'Status opname tidak valid'], 422);
        }
        $wh = DB::table('warehouses')->where('id', $warehouseId)->where('is_active', 1)->first();
        if (! $wh) {
            return response()->json(['error' => 'Gudang tidak valid / tidak aktif'], 400);
        }
        DB::table('stock_opnames')->where('id', $id)->update([
            'warehouse_id' => $warehouseId,
            'scheduled_date' => $scheduledDate,
            'status' => $status,
            'notes' => trim((string) ($b['notes'] ?? $old->notes ?? '')) ?: null,
            'completed_at' => $status === 'Selesai' ? ($old->completed_at ?: now()) : null,
            'updated_at' => now(),
        ]);
        $row = DB::table('stock_opnames')->where('id', $id)->first();
        Api::audit($r, 'UPDATE', 'stock_opnames', $id, $old, $row);
        return response()->json($row);
    });
    Route::delete('/stock-opnames/{id}', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'stocks', 'delete')) {
            return $resp;
        }
        $old = DB::table('stock_opnames')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Jadwal opname tidak ditemukan'], 404);
        }
        DB::table('stock_opnames')->where('id', $id)->delete();
        Api::audit($r, 'DELETE', 'stock_opnames', $id, $old, null);
        return response()->json(['ok' => true]);
    });

    Route::get('/items/{id}/tracking', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'stocks', 'read')) {
            return $resp;
        }
        $item = DB::table('items as i')
            ->leftJoin('procurement_categories as pc', 'pc.id', '=', 'i.category_id')
            ->where('i.id', $id)
            ->select('i.*', 'pc.name as category_name')
            ->first();
        if (! $item) {
            return response()->json(['error' => 'Item tidak ditemukan'], 404);
        }
        $warehouseId = $r->query('warehouse_id');

        $stocksQ = DB::table('warehouse_stocks as ws')
            ->join('warehouses as w', 'w.id', '=', 'ws.warehouse_id')
            ->where('ws.item_id', $id)
            ->select('ws.warehouse_id', 'w.name as warehouse_name', 'w.code as warehouse_code', 'ws.qty_on_hand', 'ws.updated_at')
            ->orderBy('w.name');
        if ($warehouseId) {
            $stocksQ->where('ws.warehouse_id', $warehouseId);
        }
        $stocks = $stocksQ->get();

        $prLines = DB::table('pr_items as pri')
            ->join('purchase_requests as pr', 'pr.id', '=', 'pri.pr_id')
            ->leftJoin('departments as d', 'd.id', '=', 'pr.dept_id')
            ->leftJoin('warehouses as wh', 'wh.id', '=', 'pr.warehouse_id')
            ->leftJoin('users as u', 'u.id', '=', 'pr.created_by')
            ->where('pri.item_id', $id)
            ->select('pri.id as pr_item_id', 'pri.qty', 'pri.uom', 'pri.est_price', 'pri.description as item_description', 'pri.review_note',
                'pr.id as pr_id', 'pr.number as pr_number', 'pr.request_date', 'pr.status as pr_status', 'pr.need_date', 'pr.warehouse_id',
                'd.name as dept_name', 'wh.name as warehouse_name', 'u.name as requester_name')
            ->orderByDesc('pr.request_date')->orderByDesc('pr.id')->get();

        $poLines = DB::table('po_items as poi')
            ->join('purchase_orders as po', 'po.id', '=', 'poi.po_id')
            ->leftJoin('vendors as v', 'v.id', '=', 'po.vendor_id')
            ->leftJoin('users as u', 'u.id', '=', 'po.created_by')
            ->where('poi.item_id', $id)
            ->select('poi.id as po_item_id', 'poi.qty', 'poi.uom', 'poi.unit_price', 'poi.line_total', 'poi.description as item_description',
                'po.id as po_id', 'po.number as po_number', 'po.order_date', 'po.status as po_status', 'po.pr_ids', 'po.rfq_id', 'po.grand_total',
                'v.name as vendor_name', 'u.name as created_by_name')
            ->orderByDesc('po.order_date')->orderByDesc('po.id')->get()
            ->map(function ($row) {
                $row->pr_ids = Api::parseJson($row->pr_ids, []);

                return $row;
            })->values();

        $grnLines = DB::table('grn_items as gi')
            ->join('goods_receipts as grn', 'grn.id', '=', 'gi.grn_id')
            ->join('po_items as poi', 'poi.id', '=', 'gi.po_item_id')
            ->join('purchase_orders as po', 'po.id', '=', 'grn.po_id')
            ->leftJoin('warehouses as wh', 'wh.id', '=', 'grn.warehouse_id')
            ->leftJoin('vendors as v', 'v.id', '=', 'po.vendor_id')
            ->leftJoin('users as u', 'u.id', '=', 'grn.created_by')
            ->where('poi.item_id', $id)
            ->select('gi.id as grn_item_id', 'gi.qty_received', 'gi.condition as item_condition',
                'grn.id as grn_id', 'grn.number as grn_number', 'grn.receipt_date', 'grn.condition as grn_condition', 'grn.warehouse_id', 'grn.po_id',
                'po.number as po_number', 'po.status as po_status', 'po.pr_ids',
                'wh.name as warehouse_name', 'v.name as vendor_name', 'u.name as receiver_name', 'grn.receiver_name as receiver_name_input')
            ->orderByDesc('grn.receipt_date')->orderByDesc('grn.id')->get()
            ->map(function ($row) {
                $row->pr_ids = Api::parseJson($row->pr_ids, []);

                return $row;
            })->values();

        $mrLines = DB::table('material_request_items as mri')
            ->join('material_requests as mr', 'mr.id', '=', 'mri.mr_id')
            ->leftJoin('warehouses as wh', 'wh.id', '=', 'mr.warehouse_id')
            ->leftJoin('users as u', 'u.id', '=', 'mr.created_by')
            ->where('mri.item_id', $id)
            ->select('mri.id as mr_item_id', 'mri.qty', 'mri.qty_issued', 'mri.uom', 'mri.description as item_description',
                'mr.id as mr_id', 'mr.number as mr_number', 'mr.request_date', 'mr.status as mr_status', 'mr.warehouse_id', 'mr.needed_date',
                'wh.name as warehouse_name', 'u.name as requester_name')
            ->orderByDesc('mr.request_date')->orderByDesc('mr.id')->get();

        $movementsQ = DB::table('stock_movements as sm')
            ->leftJoin('warehouses as w', 'w.id', '=', 'sm.warehouse_id')
            ->leftJoin('users as u', 'u.id', '=', 'sm.created_by')
            ->where('sm.item_id', $id)
            ->select('sm.*', 'w.name as warehouse_name', 'u.name as created_by_name')
            ->orderByDesc('sm.created_at')->orderByDesc('sm.id')->limit(200);
        if ($warehouseId) {
            $movementsQ->where('sm.warehouse_id', $warehouseId);
        }
        $movements = $movementsQ->get();

        // Build hierarchy: PR -> PO(s) -> GRN(s)
        $poById = collect($poLines)->keyBy('po_id');
        $posByPrId = [];
        foreach ($poLines as $po) {
            foreach (($po->pr_ids ?? []) as $prId) {
                $posByPrId[(int) $prId][] = $po;
            }
        }
        $grnsByPoId = [];
        foreach ($grnLines as $grn) {
            $grnsByPoId[(int) $grn->po_id][] = $grn;
        }

        $usedPoIds = [];
        $prTree = collect($prLines)->map(function ($pr) use ($posByPrId, $grnsByPoId, &$usedPoIds) {
            $pos = collect($posByPrId[(int) $pr->pr_id] ?? [])->unique('po_id')->values()->map(function ($po) use ($grnsByPoId, &$usedPoIds) {
                $usedPoIds[(int) $po->po_id] = true;
                $grns = collect($grnsByPoId[(int) $po->po_id] ?? [])->values();

                return [
                    'po_id' => $po->po_id,
                    'po_number' => $po->po_number,
                    'order_date' => $po->order_date,
                    'po_status' => $po->po_status,
                    'vendor_name' => $po->vendor_name,
                    'qty' => $po->qty,
                    'uom' => $po->uom,
                    'unit_price' => $po->unit_price,
                    'line_total' => $po->line_total,
                    'grns' => $grns,
                ];
            });

            return [
                'pr_id' => $pr->pr_id,
                'pr_number' => $pr->pr_number,
                'request_date' => $pr->request_date,
                'pr_status' => $pr->pr_status,
                'dept_name' => $pr->dept_name,
                'warehouse_name' => $pr->warehouse_name,
                'requester_name' => $pr->requester_name,
                'qty' => $pr->qty,
                'uom' => $pr->uom,
                'est_price' => $pr->est_price,
                'item_description' => $pr->item_description,
                'pos' => $pos,
            ];
        })->values();

        // POs not linked to any PR line for this item
        $orphanPos = collect($poLines)->filter(fn ($po) => ! isset($usedPoIds[(int) $po->po_id]))->map(function ($po) use ($grnsByPoId) {
            $grns = collect($grnsByPoId[(int) $po->po_id] ?? [])->values();

            return [
                'po_id' => $po->po_id,
                'po_number' => $po->po_number,
                'order_date' => $po->order_date,
                'po_status' => $po->po_status,
                'vendor_name' => $po->vendor_name,
                'qty' => $po->qty,
                'uom' => $po->uom,
                'unit_price' => $po->unit_price,
                'line_total' => $po->line_total,
                'pr_ids' => $po->pr_ids,
                'grns' => $grns,
            ];
        })->values();

        $firstDates = collect([
            collect($prLines)->min('request_date'),
            collect($poLines)->min('order_date'),
            collect($grnLines)->min('receipt_date'),
            collect($movements)->pluck('created_at')->map(fn ($d) => $d ? substr((string) $d, 0, 10) : null)->filter()->min(),
        ])->filter()->min();

        return response()->json([
            'item' => $item,
            'summary' => [
                'first_tracked_date' => $firstDates,
                'total_pr' => collect($prLines)->pluck('pr_id')->unique()->count(),
                'total_po' => collect($poLines)->pluck('po_id')->unique()->count(),
                'total_grn' => collect($grnLines)->pluck('grn_id')->unique()->count(),
                'total_mr' => collect($mrLines)->pluck('mr_id')->unique()->count(),
                'total_received_qty' => (float) collect($grnLines)->sum('qty_received'),
                'total_issued_qty' => (float) collect($mrLines)->sum('qty_issued'),
            ],
            'stocks' => $stocks,
            'tree' => [
                'prs' => $prTree,
                'orphan_pos' => $orphanPos,
            ],
            'mr_history' => $mrLines,
            'movements' => $movements,
        ]);
    });

    Route::post('/stock-movements/adjust', function (Request $r) {
        $u = $r->user();
        if ($u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Penyesuaian stok hanya dapat dilakukan oleh IT (Super Admin)'], 403);
        }
        $data = $r->validate(['warehouse_id' => 'required|integer', 'item_id' => 'required|integer', 'qty' => 'required|numeric', 'note' => 'nullable|string|max:500']);
        $qty = (float) $data['qty'];
        if ($qty == 0.0) {
            return response()->json(['error' => 'Qty penyesuaian tidak boleh 0'], 400);
        }
        $wh = DB::table('warehouses')->where('id', $data['warehouse_id'])->first();
        $item = DB::table('items')->where('id', $data['item_id'])->first();
        if (! $wh || ! $item) {
            return response()->json(['error' => 'Gudang/item tidak valid'], 400);
        }
        $stockError = null;
        DB::transaction(function () use ($r, $data, $qty, &$stockError) {
            $exists = DB::table('warehouse_stocks')->where('warehouse_id', $data['warehouse_id'])->where('item_id', $data['item_id'])->first();
            $current = (float) ($exists->qty_on_hand ?? 0);
            $next = $current + $qty;
            if ($next < 0) {
                $stockError = "Penyesuaian ditolak: stok akan menjadi minus. Stok saat ini: {$current}, perubahan: {$qty}.";

                return;
            }

            DB::table('stock_movements')->insert([
                'warehouse_id' => $data['warehouse_id'], 'item_id' => $data['item_id'], 'movement_type' => 'ADJUST', 'qty' => $qty,
                'ref_type' => 'ADJUSTMENT', 'ref_id' => null, 'ref_number' => null, 'note' => $data['note'] ?? null,
                'created_by' => $r->user()->id, 'created_at' => now(), 'updated_at' => now(),
            ]);
            if ($exists) {
                DB::table('warehouse_stocks')->where('id', $exists->id)->update(['qty_on_hand' => $next, 'updated_at' => now()]);
            } else {
                DB::table('warehouse_stocks')->insert(['warehouse_id' => $data['warehouse_id'], 'item_id' => $data['item_id'], 'qty_on_hand' => $next, 'created_at' => now(), 'updated_at' => now()]);
            }
        });
        if ($stockError) {
            return response()->json(['error' => $stockError], 400);
        }
        Api::audit($r, 'ADJUST_STOCK', 'warehouse_stocks', null, null, $data);

        return ['ok' => true];
    });

    // ---------- Material Requests (MR) ----------
    $mrDetail = function ($id) {
        $mr = DB::table('material_requests as mr')
            ->leftJoin('departments as d', 'd.id', '=', 'mr.dept_id')
            ->leftJoin('warehouses as wh', 'wh.id', '=', 'mr.warehouse_id')
            ->leftJoin('users as u', 'u.id', '=', 'mr.created_by')
            ->leftJoin('users as ap', 'ap.id', '=', 'mr.approved_by')
            ->where('mr.id', $id)
            ->select('mr.*', 'd.name as dept_name', 'wh.name as warehouse_name', 'wh.code as warehouse_code', 'u.name as creator_name', 'ap.name as approver_name')
            ->first();
        if (! $mr) {
            return null;
        }
        $mr->items = DB::table('material_request_items as mi')->leftJoin('items as i', 'i.id', '=', 'mi.item_id')
            ->where('mi.mr_id', $id)->orderBy('mi.id')->select('mi.*', 'i.code as item_code', 'i.name as item_name')->get();

        return $mr;
    };

    Route::get('/material-requests', function (Request $r) use ($mrDetail) {
        if ($resp = Api::perm($r, 'material_requests', 'read')) {
            return $resp;
        }
        $p = Api::page($r);
        $q = DB::table('material_requests as mr');
        $u = $r->user();
        if (! in_array($u->role, ['SUPER_ADMIN', 'WAREHOUSE', 'BUYER', 'MANAGER'])) {
            $q->where('mr.created_by', $u->id);
        }
        if ($s = trim((string) $r->query('q', ''))) {
            $q->where(function ($w) use ($s) {
                $w->where('mr.number', 'like', "%$s%")->orWhere('mr.notes', 'like', "%$s%")->orWhere('mr.requester_name', 'like', "%$s%");
            });
        }
        if ($r->query('status')) {
            $q->where('mr.status', $r->query('status'));
        }
        if ($r->query('warehouse_id')) {
            $q->where('mr.warehouse_id', $r->query('warehouse_id'));
        }
        $total = (clone $q)->count();
        $ids = $q->orderByDesc('mr.id')->offset($p['offset'])->limit($p['limit'])->pluck('mr.id');

        return Api::listResponse($ids->map(fn ($id) => $mrDetail($id))->values(), $total, $p);
    });
    Route::get('/material-requests/{id}', function (Request $r, $id) use ($mrDetail) {
        if ($resp = Api::perm($r, 'material_requests', 'read')) {
            return $resp;
        }
        $mr = $mrDetail($id);
        if (! $mr) {
            return response()->json(['error' => 'MR tidak ditemukan'], 404);
        }
        $u = $r->user();
        if (! in_array($u->role, ['SUPER_ADMIN', 'WAREHOUSE', 'BUYER', 'MANAGER']) && $mr->created_by != $u->id) {
            return response()->json(['error' => 'Tidak memiliki akses'], 403);
        }

        return response()->json($mr);
    });

    Route::get('/material-requests/{id}/print-data', function (Request $r, $id) use ($mrDetail) {
        if ($resp = Api::perm($r, 'material_requests', 'read')) {
            return $resp;
        }
        $mr = $mrDetail($id);
        if (! $mr) {
            return response()->json(['error' => 'MR tidak ditemukan'], 404);
        }
        $u = $r->user();
        if (! in_array($u->role, ['SUPER_ADMIN', 'WAREHOUSE', 'BUYER', 'MANAGER']) && $mr->created_by != $u->id) {
            return response()->json(['error' => 'Tidak memiliki akses'], 403);
        }
        $company = Api::setting('company', []);
        $requester = DB::table('users')->where('id', $mr->created_by)->first();
        $approver = $mr->approved_by ? DB::table('users')->where('id', $mr->approved_by)->first() : null;
        $mk = function ($user, $label, $date, $fallbackName = null, $fallbackPos = '') use ($mr) {
            $payload = Api::qrPayload('MR', $mr->number, $date ?: now());
            $base = ['label' => $label, 'date' => $date, 'qr_payload' => $payload, 'qr_code' => Api::qrDataUrl($payload), 'signed' => ! empty($date)];
            if ($user) {
                return array_merge($base, ['user_id' => $user->id, 'name' => $user->name, 'email' => $user->email ?? '', 'role' => $user->role ?? '', 'position' => $user->position ?? '']);
            }

            return array_merge($base, ['user_id' => null, 'name' => $fallbackName, 'email' => '', 'role' => '', 'position' => $fallbackPos]);
        };
        $requesterS = $requester
            ? $mk($requester, 'Diminta Oleh', $mr->request_date ?? $mr->created_at)
            : $mk(null, 'Diminta Oleh', $mr->request_date ?? $mr->created_at, $mr->requester_name ?: ($mr->creator_name ?? '-'), '');
        $approverS = null;
        if ($approver || in_array($mr->status, ['Disetujui', 'Selesai', 'Ditolak'])) {
            $label = $mr->status === 'Ditolak' ? 'Ditolak Oleh' : 'Disetujui / Diproses Oleh';
            $approverS = $approver
                ? $mk($approver, $label, $mr->approved_at)
                : $mk(null, $label, $mr->approved_at, $mr->approver_name ?? '-', '');
        }

        return response()->json([
            'company' => $company,
            'mr' => $mr,
            'signers' => array_values(array_filter([$requesterS, $approverS])),
            'printed_by' => ['id' => $u->id, 'name' => $u->name, 'position' => $u->position ?? ''],
            'printed_at' => now()->toIso8601String(),
        ]);
    });

    Route::post('/material-requests', function (Request $r) use ($mrDetail) {
        if ($resp = Api::perm($r, 'material_requests', 'create')) {
            return $resp;
        }
        $b = $r->all();
        $items = is_string($b['items'] ?? null) ? json_decode($b['items'], true) : ($b['items'] ?? []);
        if (! is_array($items) || count($items) == 0) {
            return response()->json(['error' => 'Minimal satu item MR'], 400);
        }
        $warehouseId = $b['warehouse_id'] ?? null;
        if (! $warehouseId) {
            return response()->json(['error' => 'Gudang wajib dipilih'], 400);
        }
        $wh = DB::table('warehouses')->where('id', $warehouseId)->where('is_active', 1)->first();
        if (! $wh) {
            return response()->json(['error' => 'Gudang tidak valid / tidak aktif'], 400);
        }
        $status = ($b['submit'] ?? '') == '1' ? 'Diajukan' : 'Draft';
        $number = Api::nextNumber('mr');
        $id = DB::transaction(function () use ($r, $b, $items, $status, $number, $warehouseId) {
            $id = DB::table('material_requests')->insertGetId([
                'number' => $number, 'request_date' => $b['request_date'] ?? date('Y-m-d'),
                'requester_id' => $r->user()->id, 'requester_name' => $b['requester_name'] ?? $r->user()->name,
                'dept_id' => $b['dept_id'] ?? null, 'warehouse_id' => $warehouseId,
                'needed_date' => $b['needed_date'] ?? null, 'status' => $status, 'notes' => $b['notes'] ?? null,
                'created_by' => $r->user()->id, 'created_at' => now(), 'updated_at' => now(),
            ]);
            foreach ($items as $i) {
                DB::table('material_request_items')->insert([
                    'mr_id' => $id, 'item_id' => $i['item_id'] ?? null, 'description' => $i['description'] ?? ($i['name'] ?? 'Item'),
                    'qty' => (float) ($i['qty'] ?? 0), 'uom' => $i['uom'] ?? 'Pcs', 'qty_issued' => 0, 'created_at' => now(), 'updated_at' => now(),
                ]);
            }

            return $id;
        });
        $row = $mrDetail($id);
        if ($status === 'Diajukan') {
            Api::notifyRoles(['WAREHOUSE', 'SUPER_ADMIN'], 'Material Request baru', "{$row->number} diajukan oleh {$row->requester_name}.", 'mr', 'normal', 'mr');
            Api::notifyWhatsAppRoles(['WAREHOUSE', 'MANAGER'], "*[Procurement]* Material Request baru: {$row->number} diajukan oleh {$row->requester_name} dan perlu diproses.");
        }
        Api::audit($r, 'CREATE', 'material_requests', $id, null, $row);

        return response()->json($row, 201);
    });
    Route::put('/material-requests/{id}', function (Request $r, $id) use ($mrDetail) {
        if ($resp = Api::perm($r, 'material_requests', 'update')) {
            return $resp;
        }
        $old = $mrDetail($id);
        if (! $old) {
            return response()->json(['error' => 'MR tidak ditemukan'], 404);
        }
        $u = $r->user();
        if ($old->created_by != $u->id && $u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Tidak memiliki akses'], 403);
        }
        if (! in_array($old->status, ['Draft', 'Ditolak']) && $u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya MR Draft/Ditolak yang dapat diubah'], 400);
        }
        $b = $r->all();
        $items = is_string($b['items'] ?? null) ? json_decode($b['items'], true) : ($b['items'] ?? []);
        $warehouseId = $b['warehouse_id'] ?? $old->warehouse_id;
        if (! $warehouseId) {
            return response()->json(['error' => 'Gudang wajib dipilih'], 400);
        }
        DB::transaction(function () use ($id, $b, $items, $warehouseId) {
            DB::table('material_requests')->where('id', $id)->update(['request_date' => $b['request_date'] ?? date('Y-m-d'), 'dept_id' => $b['dept_id'] ?? null, 'warehouse_id' => $warehouseId, 'needed_date' => $b['needed_date'] ?? null, 'notes' => $b['notes'] ?? null, 'updated_at' => now()]);
            if (is_array($items) && count($items) > 0) {
                DB::table('material_request_items')->where('mr_id', $id)->delete();
                foreach ($items as $i) {
                    DB::table('material_request_items')->insert(['mr_id' => $id, 'item_id' => $i['item_id'] ?? null, 'description' => $i['description'] ?? ($i['name'] ?? 'Item'), 'qty' => (float) ($i['qty'] ?? 0), 'uom' => $i['uom'] ?? 'Pcs', 'qty_issued' => 0, 'created_at' => now(), 'updated_at' => now()]);
                }
            }
        });
        $row = $mrDetail($id);
        Api::audit($r, 'UPDATE', 'material_requests', $id, $old, $row);

        return response()->json($row);
    });
    Route::post('/material-requests/{id}/submit', function (Request $r, $id) use ($mrDetail) {
        if ($resp = Api::perm($r, 'material_requests', 'update')) {
            return $resp;
        }
        $old = $mrDetail($id);
        if (! $old) {
            return response()->json(['error' => 'MR tidak ditemukan'], 404);
        }
        $u = $r->user();
        if ($old->created_by != $u->id && $u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Tidak memiliki akses'], 403);
        }
        if (! in_array($old->status, ['Draft', 'Ditolak'])) {
            return response()->json(['error' => 'Status MR tidak dapat diajukan'], 400);
        }
        DB::table('material_requests')->where('id', $id)->update(['status' => 'Diajukan', 'updated_at' => now()]);
        $row = $mrDetail($id);
        Api::notifyRoles(['WAREHOUSE', 'SUPER_ADMIN'], 'Material Request diajukan', "{$row->number} menunggu proses gudang.", 'mr', 'normal', 'mr');
        Api::notifyWhatsAppRoles(['WAREHOUSE', 'MANAGER'], "*[Procurement]* Material Request diajukan: {$row->number} menunggu proses/approval.");
        Api::audit($r, 'SUBMIT', 'material_requests', $id, $old, $row);

        return response()->json($row);
    });
    Route::post('/material-requests/{id}/approve', function (Request $r, $id) use ($mrDetail) {
        if ($resp = Api::perm($r, 'material_requests', 'approve')) {
            return $resp;
        }
        $u = $r->user();
        $old = $mrDetail($id);
        if (! $old) {
            return response()->json(['error' => 'MR tidak ditemukan'], 404);
        }
        if ($old->status !== 'Diajukan') {
            return response()->json(['error' => 'MR harus berstatus Diajukan'], 400);
        }
        DB::table('material_requests')->where('id', $id)->update(['status' => 'Disetujui', 'approved_by' => $u->id, 'approved_at' => now(), 'updated_at' => now()]);
        $row = $mrDetail($id);
        if ($row->created_by) {
            Api::notifyUsers([$row->created_by], 'MR disetujui', "{$row->number} disetujui. Menunggu pengeluaran barang dari gudang.", 'mr', 'normal', 'mr');
        }
        Api::audit($r, 'APPROVE', 'material_requests', $id, $old, $row);

        return response()->json($row);
    });
    Route::post('/material-requests/{id}/reject', function (Request $r, $id) use ($mrDetail) {
        if ($resp = Api::perm($r, 'material_requests', 'approve')) {
            return $resp;
        }
        $u = $r->user();
        $reason = trim((string) $r->input('reason', ''));
        if ($reason === '') {
            return response()->json(['error' => 'Alasan penolakan wajib diisi'], 400);
        }
        $old = $mrDetail($id);
        if (! $old) {
            return response()->json(['error' => 'MR tidak ditemukan'], 404);
        }
        if (! in_array($old->status, ['Diajukan', 'Disetujui'])) {
            return response()->json(['error' => 'Status MR tidak dapat ditolak'], 400);
        }
        DB::table('material_requests')->where('id', $id)->update(['status' => 'Ditolak', 'rejection_reason' => $reason, 'updated_at' => now()]);
        $row = $mrDetail($id);
        if ($row->created_by) {
            Api::notifyUsers([$row->created_by], 'MR ditolak', "{$row->number} ditolak: {$reason}", 'mr', 'high', 'mr');
        }
        Api::audit($r, 'REJECT', 'material_requests', $id, $old, $row);

        return response()->json($row);
    });
    Route::post('/material-requests/{id}/issue', function (Request $r, $id) use ($mrDetail) {
        if ($resp = Api::perm($r, 'material_requests', 'update')) {
            return $resp;
        }
        $u = $r->user();
        $old = $mrDetail($id);
        if (! $old) {
            return response()->json(['error' => 'MR tidak ditemukan'], 404);
        }
        if ($old->status !== 'Disetujui') {
            return response()->json(['error' => 'MR harus Disetujui sebelum dikeluarkan'], 400);
        }
        $payloadItems = $r->input('items', []);
        $map = collect(is_array($payloadItems) ? $payloadItems : [])->keyBy(fn ($x) => (int) ($x['id'] ?? $x['mr_item_id'] ?? 0));
        $items = DB::table('material_request_items')->where('mr_id', $id)->get();
        $planned = [];
        foreach ($items as $it) {
            $reqQty = (float) $it->qty;
            $issueQty = $map->has($it->id) ? (float) ($map->get($it->id)['qty_issued'] ?? $reqQty) : $reqQty;
            if ($issueQty < 0) {
                $issueQty = 0;
            }
            if ($issueQty > $reqQty) {
                $issueQty = $reqQty;
            }
            $planned[] = ['row' => $it, 'issue_qty' => $issueQty];
        }

        $stockError = null;
        DB::transaction(function () use ($r, $id, $old, $planned, &$stockError) {
            // Validasi stok tersedia (cegah stok minus)
            foreach ($planned as $p) {
                $it = $p['row'];
                $issueQty = (float) $p['issue_qty'];
                if ($issueQty <= 0 || ! $it->item_id || ! $old->warehouse_id) {
                    continue;
                }
                $stock = DB::table('warehouse_stocks')
                    ->where('warehouse_id', $old->warehouse_id)
                    ->where('item_id', $it->item_id)
                    ->first();
                $available = (float) ($stock->qty_on_hand ?? 0);
                if ($issueQty > $available) {
                    $itemName = $it->description ?: (DB::table('items')->where('id', $it->item_id)->value('name') ?? 'Item');
                    $stockError = "Stok tidak cukup untuk {$itemName}. Diminta/keluar: {$issueQty}, tersedia: {$available}.";

                    return;
                }
            }
            if ($stockError) {
                return;
            }
            foreach ($planned as $p) {
                $it = $p['row'];
                $issueQty = (float) $p['issue_qty'];
                DB::table('material_request_items')->where('id', $it->id)->update(['qty_issued' => $issueQty, 'updated_at' => now()]);
                if ($issueQty > 0 && $it->item_id && $old->warehouse_id) {
                    DB::table('stock_movements')->insert(['warehouse_id' => $old->warehouse_id, 'item_id' => $it->item_id, 'movement_type' => 'OUT', 'qty' => $issueQty, 'ref_type' => 'MR', 'ref_id' => $id, 'ref_number' => $old->number, 'note' => 'Pengeluaran MR '.$old->number, 'created_by' => $r->user()->id, 'created_at' => now(), 'updated_at' => now()]);
                    $exists = DB::table('warehouse_stocks')->where('warehouse_id', $old->warehouse_id)->where('item_id', $it->item_id)->first();
                    if ($exists) {
                        DB::table('warehouse_stocks')->where('id', $exists->id)->update(['qty_on_hand' => ((float) $exists->qty_on_hand) - $issueQty, 'updated_at' => now()]);
                    } else {
                        DB::table('warehouse_stocks')->insert(['warehouse_id' => $old->warehouse_id, 'item_id' => $it->item_id, 'qty_on_hand' => (0 - $issueQty), 'created_at' => now(), 'updated_at' => now()]);
                    }
                }
            }
            DB::table('material_requests')->where('id', $id)->update(['status' => 'Dikeluarkan', 'issued_by' => $r->user()->id, 'issued_at' => now(), 'updated_at' => now()]);
        });
        if ($stockError) {
            return response()->json(['error' => $stockError], 400);
        }
        $row = $mrDetail($id);
        if ($row->created_by) {
            Api::notifyUsers([$row->created_by], 'MR dikeluarkan', "{$row->number} sudah dikeluarkan oleh gudang.", 'mr', 'normal', 'mr');
        }
        Api::audit($r, 'ISSUE', 'material_requests', $id, $old, $row);

        return response()->json($row);
    });
    Route::delete('/material-requests/{id}', function (Request $r, $id) use ($mrDetail) {
        if ($resp = Api::perm($r, 'material_requests', 'delete')) {
            return $resp;
        }
        $old = $mrDetail($id);
        if (! $old) {
            return response()->json(['error' => 'MR tidak ditemukan'], 404);
        }
        $u = $r->user();
        if ($old->created_by != $u->id && $u->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Tidak memiliki akses'], 403);
        }
        if (! in_array($old->status, ['Draft', 'Ditolak'])) {
            return response()->json(['error' => 'Hanya MR Draft/Ditolak yang dapat dihapus'], 400);
        }
        DB::transaction(function () use ($id) {
            DB::table('material_request_items')->where('mr_id', $id)->delete();
            DB::table('material_requests')->where('id', $id)->delete();
        });
        Api::audit($r, 'DELETE', 'material_requests', $id, $old, null);

        return ['ok' => true];
    });

    // ---------- PR ----------
    $prDetail = function ($id) {
        $pr = DB::table('purchase_requests as pr')
            ->leftJoin('departments as d', 'd.id', '=', 'pr.dept_id')
            ->leftJoin('warehouses as wh', 'wh.id', '=', 'pr.warehouse_id')
            ->leftJoin('users as cu', 'cu.id', '=', 'pr.created_by')
            ->leftJoin('users as au', 'au.id', '=', 'pr.approved_by')
            ->leftJoin('users as rv', 'rv.id', '=', 'pr.reviewed_by')
            ->where('pr.id', $id)
            ->select('pr.*', 'd.name as dept_name', 'wh.name as warehouse_name', 'wh.code as warehouse_code', 'cu.name as creator_name', 'cu.position as creator_position', 'au.name as approver_name', 'au.position as approver_position', 'au.role as approver_role', 'rv.name as reviewer_name', 'rv.position as reviewer_position')
            ->first();
        if (! $pr) {
            return null;
        }
        $pr->items = DB::table('pr_items')->where('pr_id', $id)->orderBy('id')->get();
        $prItemIds = $pr->items->pluck('id')->map(fn ($v) => (int) $v)->all();
        $usedByPrItem = empty($prItemIds) ? collect() : DB::table('po_items as poi')
            ->join('purchase_orders as po', 'po.id', '=', 'poi.po_id')
            ->whereIn('poi.pr_item_id', $prItemIds)
            ->whereNotIn('po.status', ['Ditolak', 'Dibatalkan'])
            ->select('poi.pr_item_id', DB::raw('SUM(poi.qty) as used_qty'))
            ->groupBy('poi.pr_item_id')
            ->pluck('used_qty', 'pr_item_id');
        $pr->items = $pr->items->map(function ($it) use ($usedByPrItem) {
            $ordered = (float) ($usedByPrItem[$it->id] ?? 0);
            $it->qty_ordered = $ordered;
            $it->qty_remaining = max(0, (float) $it->qty - $ordered);

            return $it;
        })->values();
        $pr->total_estimate = collect($pr->items)->sum('line_total');
        $pr->linked_pos = DB::table('purchase_orders')
            ->select('id', 'number', 'order_date', 'status', 'pr_ids')
            ->orderByDesc('id')
            ->get()
            ->filter(function ($po) use ($id) {
                $ids = Api::parseJson($po->pr_ids ?? '[]', []);

                return in_array((int) $id, array_map('intval', $ids), true);
            })
            ->values()
            ->map(function ($po) {
                unset($po->pr_ids);

                return $po;
            });

        return $pr;
    };
    Route::get('/purchase-requests', function (Request $r) use ($prDetail) {
        if ($resp = Api::perm($r, 'purchase_requests', 'read')) {
            return $resp;
        }
        $p = Api::page($r);
        $q = DB::table('purchase_requests as pr');
        if ($r->user()->role === 'REQUESTER') {
            $q->where('pr.created_by', $r->user()->id);
        }
        if ($s = trim((string) $r->query('q', ''))) {
            $q->where(function ($w) use ($s) {
                $w->where('pr.number', 'like', "%$s%")->orWhere('pr.description', 'like', "%$s%");
            });
        }
        if ($r->query('status')) {
            $q->where('pr.status', $r->query('status'));
        }
        if ($r->query('dept_id')) {
            $q->where('pr.dept_id', $r->query('dept_id'));
        }
        if ($r->query('from')) {
            $q->where('pr.request_date', '>=', $r->query('from'));
        }
        if ($r->query('to')) {
            $q->where('pr.request_date', '<=', $r->query('to'));
        }
        $total = (clone $q)->count();
        $ids = $q->orderByDesc('pr.id')->offset($p['offset'])->limit($p['limit'])->pluck('pr.id');

        return Api::listResponse($ids->map(fn ($id) => $prDetail($id))->values(), $total, $p);
    });
    Route::get('/purchase-requests/{id}', function (Request $r, $id) use ($prDetail) {
        if ($resp = Api::perm($r, 'purchase_requests', 'read')) {
            return $resp;
        }
        $pr = $prDetail($id);
        if (! $pr) {
            return response()->json(['error' => 'PR tidak ditemukan'], 404);
        }
        if ($r->user()->role === 'REQUESTER' && (int) $pr->created_by !== (int) $r->user()->id) {
            return response()->json(['error' => 'Anda hanya dapat melihat PR milik sendiri'], 403);
        }

        return response()->json($pr);
    });
    Route::post('/purchase-requests', function (Request $r) use ($prDetail) {
        if ($resp = Api::perm($r, 'purchase_requests', 'create')) {
            return $resp;
        }
        $b = $r->all();
        $items = is_string($b['items'] ?? null) ? json_decode($b['items'], true) : ($b['items'] ?? []);
        if (! is_array($items) || count($items) == 0) {
            return response()->json(['error' => 'Minimal satu item PR'], 400);
        }
        $warehouseId = $b['warehouse_id'] ?? null;
        if (! $warehouseId) {
            return response()->json(['error' => 'Alokasi gudang wajib dipilih'], 400);
        }
        $wh = DB::table('warehouses')->where('id', $warehouseId)->where('is_active', 1)->first();
        if (! $wh) {
            return response()->json(['error' => 'Gudang tidak valid / tidak aktif'], 400);
        }
        $attachmentPath = '';
        $attachmentName = '';
        if ($r->hasFile('file')) {
            $r->validate(['file' => 'file|mimes:pdf,jpg,jpeg,png|max:5120']);
            $stored = Api::storeUpload($r->file('file'), 'pr-attachments');
            $attachmentPath = $stored['path'];
            $attachmentName = $stored['name'];
        }
        $status = ($b['submit'] ?? '') == '1' ? 'Menunggu Persetujuan' : 'Draft';
        $number = Api::nextNumber('pr');
        $pid = DB::transaction(function () use ($r, $b, $items, $attachmentPath, $attachmentName, $status, $number, $warehouseId) {
            $pid = DB::table('purchase_requests')->insertGetId([
                'number' => $number, 'request_date' => $b['request_date'] ?? date('Y-m-d'), 'dept_id' => $b['dept_id'] ?? null, 'warehouse_id' => $warehouseId, 'requester_id' => $r->user()->id,
                'requester_name' => $b['requester_name'] ?? $r->user()->name, 'need_date' => $b['need_date'] ?? null, 'priority' => $b['priority'] ?? 'Normal',
                'description' => $b['description'] ?? '', 'attachment_path' => $attachmentPath, 'attachment_name' => $attachmentName, 'status' => $status,
                'created_by' => $r->user()->id, 'created_at' => now(), 'updated_at' => now(),
            ]);
            foreach ($items as $i) {
                DB::table('pr_items')->insert(['pr_id' => $pid, 'item_id' => $i['item_id'] ?? null, 'description' => $i['description'] ?? '', 'qty' => (float) ($i['qty'] ?? 0), 'uom' => $i['uom'] ?? 'Pcs', 'est_price' => (float) ($i['est_price'] ?? 0), 'line_total' => (float) ($i['qty'] ?? 0) * (float) ($i['est_price'] ?? 0)]);
            }

            return $pid;
        });
        $row = $prDetail($pid);
        Api::audit($r, 'CREATE', 'purchase_requests', $pid, null, $row);
        if ($row->status === 'Menunggu Persetujuan') {
            $msg = "PR baru menunggu persetujuan: {$row->number} dari ".($row->dept_name ?: '-').' menunggu review/approval.';
            Api::notifyRoles(['MANAGER', 'BUYER', 'SUPER_ADMIN'], 'PR baru menunggu persetujuan', "{$row->number} dari ".($row->dept_name ?: '').' menunggu review.', 'pengadaan', 'high', 'pr');
            Api::notifyWhatsAppRoles(['MANAGER'], "*[Procurement]* {$msg}");
        }

        return response()->json($row, 201);
    });
    Route::put('/purchase-requests/{id}', function (Request $r, $id) use ($prDetail) {
        if ($resp = Api::perm($r, 'purchase_requests', 'update')) {
            return $resp;
        }
        $old = $prDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PR tidak ditemukan'], 404);
        }
        if (! in_array($old->status, ['Draft', 'Ditolak']) && $r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya PR Draft/Ditolak yang dapat diubah'], 400);
        }
        $b = $r->all();
        $warehouseId = $b['warehouse_id'] ?? $old->warehouse_id;
        if (! $warehouseId) {
            return response()->json(['error' => 'Alokasi gudang wajib dipilih'], 400);
        }
        $wh = DB::table('warehouses')->where('id', $warehouseId)->where('is_active', 1)->first();
        if (! $wh) {
            return response()->json(['error' => 'Gudang tidak valid / tidak aktif'], 400);
        }
        DB::transaction(function () use ($id, $old, $b, $warehouseId) {
            DB::table('purchase_requests')->where('id', $id)->update(['request_date' => $b['request_date'] ?? $old->request_date, 'dept_id' => $b['dept_id'] ?? $old->dept_id, 'warehouse_id' => $warehouseId, 'need_date' => $b['need_date'] ?? $old->need_date, 'priority' => $b['priority'] ?? $old->priority, 'description' => $b['description'] ?? $old->description, 'updated_at' => now()]);
            if (array_key_exists('items', $b) && is_array($b['items'])) {
                DB::table('pr_items')->where('pr_id', $id)->delete();
                foreach ($b['items'] as $i) {
                    DB::table('pr_items')->insert(['pr_id' => $id, 'item_id' => $i['item_id'] ?? null, 'description' => $i['description'] ?? '', 'qty' => (float) ($i['qty'] ?? 0), 'uom' => $i['uom'] ?? 'Pcs', 'est_price' => (float) ($i['est_price'] ?? 0), 'line_total' => (float) ($i['qty'] ?? 0) * (float) ($i['est_price'] ?? 0)]);
                }
            }
        });
        $row = $prDetail($id);
        Api::audit($r, 'UPDATE', 'purchase_requests', $id, $old, $row);

        return response()->json($row);
    });
    Route::delete('/purchase-requests/{id}', function (Request $r, $id) use ($prDetail) {
        if ($resp = Api::perm($r, 'purchase_requests', 'delete')) {
            return $resp;
        }
        $old = $prDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PR tidak ditemukan'], 404);
        }
        if (! in_array($old->status, ['Draft', 'Ditolak'])) {
            return response()->json(['error' => 'Hanya PR Draft/Ditolak yang dapat dihapus'], 400);
        }
        DB::transaction(function () use ($id) {
            DB::table('pr_items')->where('pr_id', $id)->delete();
            DB::table('purchase_requests')->where('id', $id)->delete();
        });
        Api::audit($r, 'DELETE', 'purchase_requests', $id, $old, null);

        return ['ok' => true];
    });
    $prTransition = function (Request $r, $id, $from, $to, $extra = []) use ($prDetail) {
        $old = $prDetail($id);
        if (! $old) {
            return [null, response()->json(['error' => 'PR tidak ditemukan'], 404)];
        }
        if (! in_array($old->status, $from)) {
            return [null, response()->json(['error' => "Status PR saat ini \"{$old->status}\", tidak dapat diubah ke \"$to\""], 400)];
        }
        DB::table('purchase_requests')->where('id', $id)->update([
            'status' => $to, 'rejection_reason' => $extra['reason'] ?? ($to === 'Disetujui' ? '' : $old->rejection_reason),
            'approved_by' => $to === 'Disetujui' ? $r->user()->id : $old->approved_by,
            'approved_at' => $to === 'Disetujui' ? now() : $old->approved_at,
            'updated_at' => now(),
        ]);
        $row = $prDetail($id);
        Api::audit($r, 'STATUS_'.strtoupper($to), 'purchase_requests', $id, $old, $row);

        return [$row, null];
    };
    Route::post('/purchase-requests/{id}/submit', function (Request $r, $id) use ($prTransition) {
        if ($resp = Api::perm($r, 'purchase_requests', 'update')) {
            return $resp;
        }
        [$row,$err] = $prTransition($r, $id, ['Draft', 'Ditolak'], 'Menunggu Persetujuan');
        if ($err) {
            return $err;
        }
        Api::notifyRoles(['MANAGER', 'BUYER', 'SUPER_ADMIN'], 'PR menunggu persetujuan', "{$row->number} menunggu review.", 'pengadaan', 'high', 'pr');
        Api::notifyWhatsAppRoles(['MANAGER'], "*[Procurement]* PR menunggu persetujuan: {$row->number} menunggu review/approval Manager.");

        return response()->json($row);
    });
    Route::post('/purchase-requests/{id}/approve', function (Request $r, $id) use ($prTransition, $prDetail) {
        if ($resp = Api::perm($r, 'purchase_requests', 'approve')) {
            return $resp;
        }
        $old = $prDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PR tidak ditemukan'], 404);
        }
        if ($old->created_by == $r->user()->id && $r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Tidak dapat menyetujui PR yang Anda buat sendiri (separation of duties)'], 403);
        }
        [$row,$err] = $prTransition($r, $id, ['Menunggu Persetujuan'], 'Disetujui');
        if ($err) {
            return $err;
        }
        if ($row->created_by) {
            Api::notifyUsers([$row->created_by], 'PR disetujui', "{$row->number} telah disetujui oleh {$r->user()->name}.", 'pr', 'normal', 'pr');
        }

        return response()->json($row);
    });
    Route::post('/purchase-requests/{id}/reject', function (Request $r, $id) use ($prTransition, $prDetail) {
        if ($resp = Api::perm($r, 'purchase_requests', 'approve')) {
            return $resp;
        }
        if (! $r->input('reason')) {
            return response()->json(['error' => 'Alasan penolakan wajib diisi'], 400);
        }
        $old = $prDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PR tidak ditemukan'], 404);
        }
        if ($old->created_by == $r->user()->id && $r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Tidak dapat menolak PR yang Anda buat sendiri (separation of duties)'], 403);
        }
        [$row,$err] = $prTransition($r, $id, ['Menunggu Persetujuan'], 'Ditolak', ['reason' => $r->input('reason')]);
        if ($err) {
            return $err;
        }
        if ($row->created_by) {
            $reason = trim((string) $r->input('reason', ''));
            Api::notifyUsers([$row->created_by], 'PR ditolak', "{$row->number} ditolak oleh {$r->user()->name}. Alasan: {$reason}", 'pr', 'high', 'pr');
        }

        return response()->json($row);
    });
    Route::post('/purchase-requests/{id}/review', function (Request $r, $id) use ($prDetail) {
        if ($resp = Api::perm($r, 'purchase_requests', 'approve')) {
            return $resp;
        }
        $old = $prDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PR tidak ditemukan'], 404);
        }
        $b = $r->all();
        $reviewNote = (string) ($b['review_note'] ?? ($old->review_note ?? ''));
        DB::transaction(function () use ($r, $id, $b, $reviewNote) {
            DB::table('purchase_requests')->where('id', $id)->update(['review_note' => $reviewNote, 'reviewed_by' => $r->user()->id, 'reviewed_at' => now(), 'updated_at' => now()]);
            if (is_array($b['items'] ?? null)) {
                foreach ($b['items'] as $it) {
                    if (isset($it['id'])) {
                        DB::table('pr_items')->where('id', $it['id'])->where('pr_id', $id)->update(['review_note' => (string) ($it['review_note'] ?? '')]);
                    }
                }
            }
        });
        $row = $prDetail($id);
        Api::audit($r, 'REVIEW', 'purchase_requests', $id, ['review_note' => $old->review_note], ['review_note' => $row->review_note]);

        return response()->json($row);
    });
    Route::get('/purchase-requests/{id}/attachment', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'purchase_requests', 'read')) {
            return $resp;
        }
        $pr = DB::table('purchase_requests')->where('id', $id)->first();
        if (! $pr) {
            return response()->json(['error' => 'PR tidak ditemukan'], 404);
        }
        $full = Api::resolveUpload($pr->attachment_path);
        if (! $full) {
            return response()->json(['error' => 'Lampiran tidak ditemukan'], 404);
        }

        return response()->download($full, $pr->attachment_name ?: basename($full));
    });
    Route::get('/purchase-requests/{id}/print-data', function (Request $r, $id) use ($prDetail) {
        if ($resp = Api::perm($r, 'purchase_requests', 'read')) {
            return $resp;
        }
        $pr = $prDetail($id);
        if (! $pr) {
            return response()->json(['error' => 'PR tidak ditemukan'], 404);
        }
        $company = Api::setting('company', []);
        $creator = $pr->created_by ? DB::table('users')->where('id', $pr->created_by)->first() : null;
        $approver = $pr->approved_by ? DB::table('users')->where('id', $pr->approved_by)->first() : null;
        $mk = function ($u, $label, $date, $fallbackName = null, $fallbackPos = '') use ($pr) {
            $payload = Api::qrPayload('PR', $pr->number, $date ?: now());
            $base = ['label' => $label, 'date' => $date, 'qr_payload' => $payload, 'qr_code' => Api::qrDataUrl($payload)];
            if ($u) {
                return array_merge($base, ['user_id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'role' => $u->role, 'position' => $u->position ?? '']);
            }

            return array_merge($base, ['user_id' => null, 'name' => $fallbackName, 'email' => '', 'role' => '', 'position' => $fallbackPos]);
        };
        $creatorS = $creator ? $mk($creator, 'Dibuat oleh (Pemohon)', $pr->created_at) : $mk(null, 'Dibuat oleh (Pemohon)', $pr->created_at, $pr->requester_name, $pr->creator_position ?? '');
        $approverS = $approver ? $mk($approver, 'Disetujui oleh', $pr->approved_at) : null;

        return ['company' => $company, 'pr' => $pr, 'signers' => array_values(array_filter([$creatorS, $approverS])), 'second_signer' => $approverS];
    });

    // ---------- RFQ ----------
    $rfqDetail = function ($id) {
        $r = DB::table('rfqs as r')->leftJoin('procurement_categories as pc', 'pc.id', '=', 'r.category_id')->where('r.id', $id)->select('r.*', 'pc.name as category_name')->first();
        if (! $r) {
            return null;
        }
        $r->pr_ids = Api::parseJson($r->pr_ids, []);
        $r->pr_numbers = ! empty($r->pr_ids) ? DB::table('purchase_requests')->whereIn('id', $r->pr_ids)->pluck('number')->values()->all() : [];
        $r->items = DB::table('rfq_items')->where('rfq_id', $id)->orderBy('id')->get();
        $r->vendors = DB::table('rfq_vendors as rv')->join('vendors as v', 'v.id', '=', 'rv.vendor_id')->where('rv.rfq_id', $id)->select('v.id', 'v.name', 'v.code', 'v.status', 'v.pic_email', 'rv.responded')->get();
        $r->offers = DB::table('rfq_offers')->where('rfq_id', $id)->orderBy('id')->get()->map(function ($o) {
            $o->items = DB::table('rfq_offer_items')->where('offer_id', $o->id)->get();
            $o->vendor_name = DB::table('vendors')->where('id', $o->vendor_id)->value('name');

            return $o;
        })->values();
        $r->awards = DB::table('awards')->where('rfq_id', $id)->get();

        return $r;
    };

    Route::get('/rfqs', function (Request $r) {
        if ($resp = Api::perm($r, 'rfqs', 'read')) {
            return $resp;
        }
        $p = Api::page($r);
        $q = DB::table('rfqs as r');
        if ($s = trim((string) $r->query('q', ''))) {
            $q->where('r.number', 'like', "%$s%");
        }
        if ($r->query('status')) {
            $q->where('r.status', $r->query('status'));
        }
        if ($r->query('category_id')) {
            $q->where('r.category_id', $r->query('category_id'));
        }
        $total = (clone $q)->count();
        $rows = $q->orderByDesc('r.id')->offset($p['offset'])->limit($p['limit'])->get()->map(function ($row) {
            $row->pr_ids = Api::parseJson($row->pr_ids, []);
            $row->invited_count = DB::table('rfq_vendors')->where('rfq_id', $row->id)->count();
            $row->offer_count = DB::table('rfq_offers')->where('rfq_id', $row->id)->count();

            return $row;
        });

        return Api::listResponse($rows, $total, $p);
    });
    Route::get('/rfqs/{id}', function (Request $r, $id) use ($rfqDetail) {
        if ($resp = Api::perm($r, 'rfqs', 'read')) {
            return $resp;
        } $row = $rfqDetail($id);
        if (! $row) {
            return response()->json(['error' => 'RFQ tidak ditemukan'], 404);
        }

        return response()->json($row);
    });
    Route::post('/rfqs', function (Request $r) use ($rfqDetail, $prDetail) {
        if ($resp = Api::perm($r, 'rfqs', 'create')) {
            return $resp;
        }
        $b = $r->all();
        $prIds = $b['pr_ids'] ?? [];
        if (! is_array($prIds) || count($prIds) == 0) {
            return response()->json(['error' => 'Pilih minimal satu PR yang Disetujui'], 400);
        }
        $prs = collect($prIds)->map(fn ($id) => $prDetail($id))->filter()->values();
        $bad = $prs->filter(fn ($p) => ! in_array($p->status, ['Disetujui', 'Dalam Proses RFQ']));
        if ($bad->count()) {
            return response()->json(['error' => 'PR belum Disetujui: '.$bad->pluck('number')->implode(', ')], 400);
        }
        $vendorIds = $b['vendor_ids'] ?? [];
        $vendors = collect($vendorIds)->map(fn ($id) => DB::table('vendors')->where('id', $id)->first())->filter();
        $blocked = $vendors->filter(fn ($v) => in_array($v->status, ['Blacklist', 'Non-Aktif']));
        if ($blocked->count()) {
            return response()->json(['error' => 'Vendor tidak dapat diundang (Blacklist/Non-Aktif): '.$blocked->pluck('name')->implode(', ')], 400);
        }
        $number = Api::nextNumber('rfq');
        $rid = DB::transaction(function () use ($r, $b, $prIds, $prs, $vendorIds, $number) {
            $rid = DB::table('rfqs')->insertGetId(['number' => $number, 'pr_ids' => json_encode(array_map('intval', $prIds)), 'category_id' => $b['category_id'] ?? null, 'closing_at' => $b['closing_at'] ?? null, 'delivery_terms' => $b['delivery_terms'] ?? '', 'payment_terms' => $b['payment_terms'] ?? '', 'notes' => $b['notes'] ?? '', 'status' => 'Buka', 'created_by' => $r->user()->id, 'created_at' => now(), 'updated_at' => now()]);
            foreach ($prs as $pr) {
                foreach ($pr->items as $i) {
                    DB::table('rfq_items')->insert(['rfq_id' => $rid, 'pr_item_id' => $i->id, 'item_id' => $i->item_id, 'description' => $i->description, 'qty' => $i->qty, 'uom' => $i->uom, 'est_price' => $i->est_price]);
                }
            }
            foreach ($vendorIds as $vid) {
                DB::table('rfq_vendors')->insertOrIgnore(['rfq_id' => $rid, 'vendor_id' => $vid, 'invited_at' => now(), 'responded' => 0]);
            }
            foreach ($prIds as $pid) {
                DB::table('purchase_requests')->where('id', $pid)->update(['status' => 'Dalam Proses RFQ', 'updated_at' => now()]);
            }

            return $rid;
        });
        $row = $rfqDetail($rid);
        Api::audit($r, 'CREATE', 'rfqs', $rid, null, $row);

        return response()->json($row, 201);
    });
    Route::put('/rfqs/{id}', function (Request $r, $id) use ($rfqDetail) {
        if ($resp = Api::perm($r, 'rfqs', 'update')) {
            return $resp;
        }
        $old = $rfqDetail($id);
        if (! $old) {
            return response()->json(['error' => 'RFQ tidak ditemukan'], 404);
        }
        if ($old->status !== 'Buka') {
            return response()->json(['error' => 'Hanya RFQ berstatus Buka yang dapat diubah'], 400);
        }
        $b = $r->all();
        DB::table('rfqs')->where('id', $id)->update(['closing_at' => $b['closing_at'] ?? $old->closing_at, 'category_id' => $b['category_id'] ?? $old->category_id, 'delivery_terms' => $b['delivery_terms'] ?? $old->delivery_terms, 'payment_terms' => $b['payment_terms'] ?? $old->payment_terms, 'notes' => $b['notes'] ?? $old->notes, 'updated_at' => now()]);
        $row = $rfqDetail($id);
        Api::audit($r, 'UPDATE', 'rfqs', $id, $old, $row);

        return response()->json($row);
    });
    Route::delete('/rfqs/{id}', function (Request $r, $id) use ($rfqDetail) {
        if ($resp = Api::perm($r, 'rfqs', 'delete')) {
            return $resp;
        }
        $old = $rfqDetail($id);
        if (! $old) {
            return response()->json(['error' => 'RFQ tidak ditemukan'], 404);
        }
        if (count($old->offers) || count($old->awards)) {
            return response()->json(['error' => 'RFQ yang sudah memiliki penawaran/award tidak dapat dihapus — batalkan proses secara manual'], 400);
        }
        DB::transaction(function () use ($id, $old) {
            DB::table('rfq_items')->where('rfq_id', $id)->delete();
            DB::table('rfq_vendors')->where('rfq_id', $id)->delete();
            DB::table('rfqs')->where('id', $id)->delete();
            foreach ((array) $old->pr_ids as $pid) {
                DB::table('purchase_requests')->where('id', $pid)->where('status', 'Dalam Proses RFQ')->update(['status' => 'Disetujui', 'updated_at' => now()]);
            }
        });
        Api::audit($r, 'DELETE', 'rfqs', $id, $old, null);

        return ['ok' => true];
    });
    Route::delete('/rfqs/{id}/offers/{offerId}', function (Request $r, $id, $offerId) use ($rfqDetail) {
        if ($resp = Api::perm($r, 'rfqs', 'update')) {
            return $resp;
        }
        $rfq = $rfqDetail($id);
        if (! $rfq) {
            return response()->json(['error' => 'RFQ tidak ditemukan'], 404);
        }
        if ($rfq->status !== 'Buka') {
            return response()->json(['error' => 'Penawaran hanya dapat dihapus saat RFQ Buka'], 400);
        }
        $offer = DB::table('rfq_offers')->where('id', $offerId)->where('rfq_id', $id)->first();
        if (! $offer) {
            return response()->json(['error' => 'Penawaran tidak ditemukan'], 404);
        }
        DB::transaction(function () use ($offer, $id) {
            DB::table('rfq_offer_items')->where('offer_id', $offer->id)->delete();
            DB::table('rfq_offers')->where('id', $offer->id)->delete();
            DB::table('rfq_vendors')->where('rfq_id', $id)->where('vendor_id', $offer->vendor_id)->update(['responded' => 0]);
        });
        Api::audit($r, 'DELETE_OFFER', 'rfq_offers', $offer->id, $offer, null);

        return response()->json($rfqDetail($id));
    });
    Route::post('/rfqs/{id}/close', function (Request $r, $id) use ($rfqDetail) {
        if ($resp = Api::perm($r, 'rfqs', 'update')) {
            return $resp;
        }
        $old = $rfqDetail($id);
        if (! $old) {
            return response()->json(['error' => 'RFQ tidak ditemukan'], 404);
        }
        if ($old->status !== 'Buka') {
            return response()->json(['error' => 'Hanya RFQ berstatus Buka yang dapat ditutup'], 400);
        }
        DB::table('rfqs')->where('id', $id)->update(['status' => 'Tutup', 'updated_at' => now()]);
        $row = $rfqDetail($id);
        Api::audit($r, 'CLOSE', 'rfqs', $id, $old, $row);

        return response()->json($row);
    });
    Route::post('/rfqs/{id}/send-invitations', function (Request $r, $id) use ($rfqDetail) {
        if ($resp = Api::perm($r, 'rfqs', 'update')) {
            return $resp;
        }
        $rfq = $rfqDetail($id);
        if (! $rfq) {
            return response()->json(['error' => 'RFQ tidak ditemukan'], 404);
        }
        DB::table('rfqs')->where('id', $id)->update(['sent_at' => now(), 'updated_at' => now()]);
        $smtp = Api::setting('smtp', []);
        $recipients = collect($rfq->vendors)->filter(fn ($v) => ! empty($v->pic_email))->pluck('pic_email')->values();
        Api::audit($r, 'SEND_RFQ_EMAIL', 'rfqs', $id, null, ['recipients' => $recipients, 'smtp_host' => $smtp['host'] ?? '(belum dikonfigurasi - antrean simulasi)']);
        Api::notifyRoles(['BUYER', 'MANAGER', 'SUPER_ADMIN'], 'Undangan RFQ terkirim', "{$rfq->number} dikirim ke {$recipients->count()} vendor.", 'pengadaan', 'normal', 'rfq');

        return ['ok' => true, 'recipients' => $recipients, 'note' => ! empty($smtp['host']) ? 'Undangan diantrekan ke SMTP terkonfigurasi' : 'SMTP belum dikonfigurasi: undangan dicatat sebagai antrean simulasi (audit log). Atur SMTP di Pengaturan.'];
    });

    // Offers
    Route::post('/rfqs/{id}/offers', function (Request $r, $id) use ($rfqDetail) {
        if ($resp = Api::perm($r, 'rfqs', 'update')) {
            return $resp;
        }
        $rfq = $rfqDetail($id);
        if (! $rfq) {
            return response()->json(['error' => 'RFQ tidak ditemukan'], 404);
        }
        $b = $r->all();
        $vendorId = $b['vendor_id'] ?? null;
        $vendor = DB::table('vendors')->where('id', $vendorId)->first();
        if (! $vendor) {
            return response()->json(['error' => 'Vendor tidak ditemukan'], 400);
        }
        if (in_array($vendor->status, ['Blacklist', 'Non-Aktif'])) {
            return response()->json(['error' => 'Vendor Blacklist/Non-Aktif tidak dapat memberi penawaran'], 400);
        }
        $items = is_string($b['items'] ?? null) ? json_decode($b['items'], true) : ($b['items'] ?? []);
        if (! is_array($items)) {
            $items = [];
        }
        $existing = DB::table('rfq_offers')->where('rfq_id', $id)->where('vendor_id', $vendorId)->first();
        $filePath = $existing->file_path ?? '';
        $fileName = $existing->file_name ?? '';
        if ($r->hasFile('file')) {
            $stored = Api::storeUpload($r->file('file'), 'offers');
            $filePath = $stored['path'];
            $fileName = $stored['name'];
        }
        DB::transaction(function () use ($id, $rfq, $b, $items, $existing, $vendorId, $filePath, $fileName) {
            $taxDefault = Api::setting('tax_currency', [])['ppn_percent'] ?? 11;
            if ($existing) {
                $offerId = $existing->id;
                DB::table('rfq_offers')->where('id', $offerId)->update(['discount_amount' => (float) ($b['discount_amount'] ?? 0), 'tax_percent' => (float) ($b['tax_percent'] ?? $taxDefault), 'lead_time_days' => (int) ($b['lead_time_days'] ?? 0), 'validity_until' => $b['validity_until'] ?? null, 'payment_terms' => $b['payment_terms'] ?? '', 'shipping_cost' => (float) ($b['shipping_cost'] ?? 0), 'notes' => $b['notes'] ?? '', 'file_path' => $filePath, 'file_name' => $fileName, 'updated_at' => now()]);
                DB::table('rfq_offer_items')->where('offer_id', $offerId)->delete();
            } else {
                $offerId = DB::table('rfq_offers')->insertGetId(['rfq_id' => $id, 'vendor_id' => $vendorId, 'discount_amount' => (float) ($b['discount_amount'] ?? 0), 'tax_percent' => (float) ($b['tax_percent'] ?? $taxDefault), 'lead_time_days' => (int) ($b['lead_time_days'] ?? 0), 'validity_until' => $b['validity_until'] ?? null, 'payment_terms' => $b['payment_terms'] ?? '', 'shipping_cost' => (float) ($b['shipping_cost'] ?? 0), 'notes' => $b['notes'] ?? '', 'file_path' => $filePath, 'file_name' => $fileName, 'created_at' => now(), 'updated_at' => now()]);
                DB::table('rfq_vendors')->insertOrIgnore(['rfq_id' => $id, 'vendor_id' => $vendorId, 'invited_at' => now(), 'responded' => 1]);
            }
            DB::table('rfq_vendors')->where('rfq_id', $id)->where('vendor_id', $vendorId)->update(['responded' => 1]);
            foreach ($items as $it) {
                $rfi = collect($rfq->items)->firstWhere('id', $it['rfq_item_id'] ?? null);
                $qty = $rfi ? (float) $rfi->qty : 0;
                $price = (float) ($it['unit_price'] ?? 0);
                DB::table('rfq_offer_items')->insert(['offer_id' => $offerId, 'rfq_item_id' => $it['rfq_item_id'], 'unit_price' => $price, 'line_total' => $price * $qty]);
            }
        });

        return response()->json($rfqDetail($id), $existing ? 200 : 201);
    });
    Route::get('/rfqs/{id}/offers/{offerId}/file', function (Request $r, $id, $offerId) {
        if ($resp = Api::perm($r, 'rfqs', 'read')) {
            return $resp;
        }
        $o = DB::table('rfq_offers')->where('id', $offerId)->where('rfq_id', $id)->first();
        if (! $o) {
            return response()->json(['error' => 'Penawaran tidak ditemukan'], 404);
        }
        $full = Api::resolveUpload($o->file_path);
        if (! $full) {
            return response()->json(['error' => 'File penawaran tidak ditemukan'], 404);
        }

        return response()->download($full, $o->file_name ?: basename($full));
    });
    Route::get('/rfqs/{id}/comparison', function (Request $r, $id) use ($rfqDetail) {
        if ($resp = Api::perm($r, 'rfqs', 'read')) {
            return $resp;
        }
        $rfq = $rfqDetail($id);
        if (! $rfq) {
            return response()->json(['error' => 'RFQ tidak ditemukan'], 404);
        }
        $vendors = [];
        $estTotal = collect($rfq->items)->sum(fn ($i) => (float) $i->qty * (float) $i->est_price);
        foreach ($rfq->offers as $o) {
            $subtotal = collect($o->items)->sum(fn ($i) => (float) $i->line_total);
            $afterDisc = $subtotal - (float) ($o->discount_amount ?? 0);
            $tax = $afterDisc * (float) ($o->tax_percent ?? 0) / 100;
            $grand = $afterDisc + $tax + (float) ($o->shipping_cost ?? 0);
            $vendors[] = ['offer_id' => $o->id, 'vendor_id' => $o->vendor_id, 'vendor_name' => $o->vendor_name, 'discount_amount' => $o->discount_amount, 'tax_percent' => $o->tax_percent, 'tax_amount' => $tax, 'shipping_cost' => $o->shipping_cost, 'lead_time_days' => $o->lead_time_days, 'validity_until' => $o->validity_until, 'payment_terms' => $o->payment_terms, 'subtotal' => $subtotal, 'grand_total' => $grand, 'has_file' => ! empty($o->file_path), 'cost_saving' => $estTotal - $grand, 'cost_saving_percent' => $estTotal ? (($estTotal - $grand) / $estTotal * 100) : 0];
        }
        $lowestPerItem = [];
        foreach ($rfq->items as $item) {
            $best = null;
            foreach ($rfq->offers as $o) {
                foreach ($o->items as $oi) {
                    if ($oi->rfq_item_id == $item->id) {
                        if (! $best || $oi->unit_price < $best['price']) {
                            $best = ['vendor_id' => $o->vendor_id, 'price' => $oi->unit_price];
                        }
                    }
                }
            } $lowestPerItem[$item->id] = $best;
        }
        $lowestTotal = count($vendors) ? min(array_map(fn ($v) => $v['grand_total'], $vendors)) : null;
        $lowestVendor = null;
        foreach ($vendors as $v) {
            if ($v['grand_total'] === $lowestTotal) {
                $lowestVendor = $v['vendor_id'];
                break;
            }
        }

        return ['rfq' => ['id' => $rfq->id, 'number' => $rfq->number, 'status' => $rfq->status, 'closing_at' => $rfq->closing_at], 'items' => $rfq->items, 'vendors' => $vendors, 'lowest_per_item' => $lowestPerItem, 'lowest_total_vendor_id' => $lowestVendor, 'estimate_total' => $estTotal, 'awards' => $rfq->awards];
    });
    Route::post('/rfqs/{id}/award', function (Request $r, $id) use ($rfqDetail) {
        if ($resp = Api::perm($r, 'rfqs', 'update')) {
            return $resp;
        }
        $rfq = $rfqDetail($id);
        if (! $rfq) {
            return response()->json(['error' => 'RFQ tidak ditemukan'], 404);
        }
        if (! in_array($rfq->status, ['Buka', 'Tutup'])) {
            return response()->json(['error' => "RFQ berstatus \"{$rfq->status}\" tidak dapat di-award"], 400);
        }
        $awards = $r->input('awards', []);
        if (! is_array($awards) || count($awards) == 0) {
            return response()->json(['error' => 'Tentukan pemenang (per RFQ atau per item)'], 400);
        }
        foreach ($awards as $a) {
            if (empty($a['reason'])) {
                return response()->json(['error' => 'Alasan pemilihan pemenang wajib diisi'], 400);
            } $v = DB::table('vendors')->where('id', $a['vendor_id'] ?? null)->first();
            if (! $v || in_array($v->status, ['Blacklist', 'Non-Aktif'])) {
                return response()->json(['error' => 'Vendor pemenang tidak valid / Blacklist / Non-Aktif'], 400);
            }
        }
        DB::transaction(function () use ($r, $id, $awards) {
            DB::table('awards')->where('rfq_id', $id)->delete();
            foreach ($awards as $a) {
                $offer = DB::table('rfq_offers')->where('rfq_id', $id)->where('vendor_id', $a['vendor_id'])->first();
                DB::table('awards')->insert(['rfq_id' => $id, 'rfq_item_id' => $a['rfq_item_id'] ?? null, 'vendor_id' => $a['vendor_id'], 'offer_id' => $offer->id ?? null, 'reason' => $a['reason'], 'created_by' => $r->user()->id, 'created_at' => now(), 'updated_at' => now()]);
            }
            DB::table('rfqs')->where('id', $id)->update(['status' => 'Selesai', 'updated_at' => now()]);
        });
        Api::audit($r, 'AWARD', 'rfqs', $id, null, $awards);

        return response()->json($rfqDetail($id));
    });

    // ---------- PO ----------
    $poTotals = function ($b) {
        $items = $b['items'] ?? [];
        $subtotal = 0;
        foreach ($items as $i) {
            $subtotal += (float) ($i['qty'] ?? 0) * (float) ($i['unit_price'] ?? 0);
        }
        $discount = (float) ($b['discount_amount'] ?? 0);
        $taxPercent = (float) ($b['tax_percent'] ?? (Api::setting('tax_currency', [])['ppn_percent'] ?? 11));
        $shipping = (float) ($b['shipping_cost'] ?? 0);
        $taxAmount = ($subtotal - $discount) * $taxPercent / 100;

        return ['subtotal' => $subtotal, 'discount' => $discount, 'taxPercent' => $taxPercent, 'taxAmount' => $taxAmount, 'shipping' => $shipping, 'grand_total' => $subtotal - $discount + $taxAmount + $shipping];
    };
    $receivedQty = function ($poItemId) {
        return (float) (DB::table('grn_items')->where('po_item_id', $poItemId)->sum('qty_received') ?? 0);
    };
    $poDetail = function ($id) use ($receivedQty) {
        $po = DB::table('purchase_orders as po')->join('vendors as v', 'v.id', '=', 'po.vendor_id')
            ->leftJoin('users as u', 'u.id', '=', 'po.created_by')->leftJoin('users as ap', 'ap.id', '=', 'po.approved_by')
            ->where('po.id', $id)->select('po.*', 'v.name as vendor_name', 'v.pic_email as vendor_email', 'v.address as vendor_address', 'v.bank_name', 'v.bank_account', 'v.bank_holder', 'u.name as created_by_name', 'ap.name as approved_by_name')->first();
        if (! $po) {
            return null;
        }
        $po->pr_ids = Api::parseJson($po->pr_ids, []);
        $po->pr_numbers = ! empty($po->pr_ids) ? DB::table('purchase_requests')->whereIn('id', $po->pr_ids)->pluck('number')->values()->all() : [];
        $po->rfq_number = $po->rfq_id ? DB::table('rfqs')->where('id', $po->rfq_id)->value('number') : null;
        $po->items = DB::table('po_items')->where('po_id', $id)->orderBy('id')->get()->map(function ($i) use ($receivedQty) {
            $i->qty_received = $receivedQty($i->id);
            $i->qty_remaining = max(0, (float) $i->qty - $i->qty_received);

            return $i;
        })->values();
        $po->receipts = DB::table('goods_receipts')->where('po_id', $id)->orderBy('id')->get();
        $po->attachments = DB::table('attachments')->where('entity_type', 'purchase_order')->where('entity_id', $id)->get();

        return $po;
    };
    $insertPoItems = function ($poId, $items) {
        foreach ($items as $i) {
            DB::table('po_items')->insert([
                'po_id' => $poId,
                'item_id' => $i['item_id'] ?? null,
                'pr_item_id' => ! empty($i['pr_item_id']) ? (int) $i['pr_item_id'] : null,
                'description' => $i['description'] ?? '',
                'qty' => (float) ($i['qty'] ?? 0),
                'uom' => $i['uom'] ?? 'Pcs',
                'unit_price' => (float) ($i['unit_price'] ?? 0),
                'line_total' => (float) ($i['qty'] ?? 0) * (float) ($i['unit_price'] ?? 0),
            ]);
        }
    };
    $validatePrItemQty = function (array $items, array $prIds, ?int $excludePoId = null) {
        $reqByPrItem = [];
        foreach ($items as $it) {
            $prItemId = (int) ($it['pr_item_id'] ?? 0);
            if ($prItemId > 0) {
                $reqByPrItem[$prItemId] = ($reqByPrItem[$prItemId] ?? 0) + (float) ($it['qty'] ?? 0);
            }
        }
        if (empty($reqByPrItem)) {
            return null;
        }
        $prItems = DB::table('pr_items')->whereIn('id', array_keys($reqByPrItem))->get()->keyBy('id');
        $usedQ = DB::table('po_items as poi')
            ->join('purchase_orders as po', 'po.id', '=', 'poi.po_id')
            ->whereIn('poi.pr_item_id', array_keys($reqByPrItem))
            ->whereNotIn('po.status', ['Ditolak', 'Dibatalkan']);
        if ($excludePoId) {
            $usedQ->where('po.id', '!=', $excludePoId);
        }
        $used = $usedQ->select('poi.pr_item_id', DB::raw('SUM(poi.qty) as used_qty'))->groupBy('poi.pr_item_id')->pluck('used_qty', 'pr_item_id');
        foreach ($reqByPrItem as $prItemId => $qty) {
            $prItem = $prItems[$prItemId] ?? null;
            if (! $prItem) {
                return 'Item PR tidak ditemukan untuk PO';
            }
            if (! in_array((int) $prItem->pr_id, $prIds, true)) {
                return "Item PR \"{$prItem->description}\" tidak termasuk PR yang dipilih";
            }
            $remaining = max(0, (float) $prItem->qty - (float) ($used[$prItemId] ?? 0));
            if ($qty > $remaining + 0.0001) {
                return "Qty PO untuk item \"{$prItem->description}\" melebihi sisa PR ({$remaining})";
            }
        }

        return null;
    };
    $createPoRecord = function (Request $r, $b) use ($poTotals, $insertPoItems, $poDetail) {
        $t = $poTotals($b);
        $number = Api::nextNumber('po');
        $poId = DB::transaction(function () use ($r, $b, $t, $number, $insertPoItems) {
            $poId = DB::table('purchase_orders')->insertGetId(['number' => $number, 'order_date' => $b['order_date'] ?? date('Y-m-d'), 'rfq_id' => $b['rfq_id'] ?? null, 'pr_ids' => json_encode($b['pr_ids'] ?? []), 'vendor_id' => $b['vendor_id'], 'delivery_address' => $b['delivery_address'] ?? '', 'payment_terms' => $b['payment_terms'] ?? '', 'expected_delivery' => $b['expected_delivery'] ?? null, 'terms' => $b['terms'] ?? '', 'discount_amount' => $t['discount'], 'tax_percent' => $t['taxPercent'], 'shipping_cost' => $t['shipping'], 'subtotal' => $t['subtotal'], 'grand_total' => $t['grand_total'], 'status' => 'Draft', 'created_by' => $r->user()->id, 'created_at' => now(), 'updated_at' => now()]);
            $insertPoItems($poId, $b['items'] ?? []);
            // Tandai PR terkait sebagai dalam proses pengadaan (mendukung 1 PR -> banyak PO).
            foreach (array_map('intval', (array) ($b['pr_ids'] ?? [])) as $pid) {
                if ($pid <= 0) {
                    continue;
                }
                DB::table('purchase_requests')
                    ->where('id', $pid)
                    ->whereIn('status', ['Disetujui', 'Dalam Proses RFQ'])
                    ->update(['status' => 'Dalam Proses RFQ', 'updated_at' => now()]);
            }

            return $poId;
        });

        return $poDetail($poId);
    };

    Route::get('/purchase-orders', function (Request $r) {
        if ($resp = Api::perm($r, 'purchase_orders', 'read')) {
            return $resp;
        }
        $p = Api::page($r);
        $q = DB::table('purchase_orders as po')->join('vendors as v', 'v.id', '=', 'po.vendor_id');
        if ($r->user()->role === 'REQUESTER') {
            $myPrIds = DB::table('purchase_requests')->where('created_by', $r->user()->id)->pluck('id')->all();
            if (empty($myPrIds)) {
                $q->whereRaw('1=0');
            } else {
                $q->whereExists(function ($sub) use ($myPrIds) {
                    $sub->selectRaw('1')
                        ->fromRaw('json_each(po.pr_ids)')
                        ->whereIn('json_each.value', $myPrIds);
                });
            }
        }
        if ($s = trim((string) $r->query('q', ''))) {
            $q->where(function ($w) use ($s) {
                $w->where('po.number', 'like', "%$s%")->orWhere('v.name', 'like', "%$s%");
            });
        }
        if ($r->query('status')) {
            $q->where('po.status', $r->query('status'));
        }
        if ($r->query('vendor_id')) {
            $q->where('po.vendor_id', $r->query('vendor_id'));
        }
        if ($r->query('from')) {
            $q->where('po.order_date', '>=', $r->query('from'));
        }
        if ($r->query('to')) {
            $q->where('po.order_date', '<=', $r->query('to'));
        }
        $total = (clone $q)->count();
        $rows = $q->select('po.*', 'v.name as vendor_name')->orderByDesc('po.id')->offset($p['offset'])->limit($p['limit'])->get()->map(function ($row) use ($r) {
            $row->pr_ids = Api::parseJson($row->pr_ids, []);
            $row->pr_numbers = ! empty($row->pr_ids) ? DB::table('purchase_requests')->whereIn('id', $row->pr_ids)->pluck('number')->values()->all() : [];
            $row->rfq_number = $row->rfq_id ? DB::table('rfqs')->where('id', $row->rfq_id)->value('number') : null;
            if ($r->user()->role === 'WAREHOUSE') {
                unset($row->subtotal, $row->discount_amount, $row->tax_percent, $row->shipping_cost, $row->grand_total);
            }

            return $row;
        });

        return Api::listResponse($rows, $total, $p);
    });
    Route::get('/purchase-orders/approval-queue', function (Request $r) {
        if ($resp = Api::perm($r, 'purchase_orders', 'approve')) {
            return $resp;
        }
        $statuses = $r->user()->role === 'DIRECTION' ? ['Menunggu Persetujuan Direksi'] : ['Menunggu Persetujuan Manager'];

        return DB::table('purchase_orders as po')->join('vendors as v', 'v.id', '=', 'po.vendor_id')->whereIn('po.status', $statuses)->select('po.*', 'v.name as vendor_name')->orderBy('po.id')->get()->map(function ($row) {
            $row->pr_ids = Api::parseJson($row->pr_ids, []);

            return $row;
        })->values();
    });
    Route::get('/purchase-orders/{id}', function (Request $r, $id) use ($poDetail, $rfqDetail, $prDetail) {
        if ($resp = Api::perm($r, 'purchase_orders', 'read')) {
            return $resp;
        }
        $po = $poDetail($id);
        if (! $po) {
            return response()->json(['error' => 'PO tidak ditemukan'], 404);
        }
        if ($r->user()->role === 'REQUESTER') {
            $myPrIds = DB::table('purchase_requests')->where('created_by', $r->user()->id)->pluck('id')->map(fn ($x) => (int) $x)->all();
            $poPrIds = array_map('intval', Api::parseJson($po->pr_ids ?? [], []));
            $allowed = count(array_intersect($myPrIds, $poPrIds)) > 0;
            if (! $allowed) {
                return response()->json(['error' => 'Anda hanya dapat melihat PO terkait PR milik sendiri'], 403);
            }
        }
        $vendorHistory = DB::table('purchase_orders as po2')
            ->join('vendors as v', 'v.id', '=', 'po2.vendor_id')
            ->where('po2.vendor_id', $po->vendor_id)
            ->where('po2.id', '!=', $po->id)
            ->whereNotIn('po2.status', ['Draft', 'Dibatalkan', 'Ditolak'])
            ->select('po2.id', 'po2.number', 'po2.order_date', 'po2.status', 'po2.grand_total', 'v.name as vendor_name')
            ->orderByDesc('po2.order_date')->orderByDesc('po2.id')->limit(5)->get()
            ->map(function ($h) {
                $h->items = DB::table('po_items')->where('po_id', $h->id)->select('id', 'description', 'qty', 'uom', 'unit_price', 'line_total')->orderBy('id')->get();

                return $h;
            })->values();

        $currentItemIds = collect($po->items ?? [])->pluck('item_id')->filter()->unique()->values()->all();
        $currentDescriptions = collect($po->items ?? [])->pluck('description')->filter()->map(fn ($d) => trim((string) $d))->filter()->values()->all();
        $itemPriceHistory = collect();
        if (! empty($currentItemIds) || ! empty($currentDescriptions)) {
            $q = DB::table('po_items as poi')
                ->join('purchase_orders as po2', 'po2.id', '=', 'poi.po_id')
                ->join('vendors as v', 'v.id', '=', 'po2.vendor_id')
                ->where('po2.id', '!=', $po->id)
                ->whereNotIn('po2.status', ['Draft', 'Dibatalkan', 'Ditolak'])
                ->select('poi.item_id', 'poi.description', 'poi.qty', 'poi.uom', 'poi.unit_price', 'poi.line_total', 'po2.id as po_id', 'po2.number as po_number', 'po2.order_date', 'po2.status', 'po2.vendor_id', 'v.name as vendor_name');
            $q->where(function ($w) use ($currentItemIds, $currentDescriptions) {
                if (! empty($currentItemIds)) {
                    $w->whereIn('poi.item_id', $currentItemIds);
                }
                if (! empty($currentDescriptions)) {
                    if (! empty($currentItemIds)) {
                        $w->orWhereIn('poi.description', $currentDescriptions);
                    } else {
                        $w->whereIn('poi.description', $currentDescriptions);
                    }
                }
            });
            $itemPriceHistory = $q->orderByDesc('po2.order_date')->orderByDesc('po2.id')->limit(10)->get()->values();
        }

        $po->supporting = [
            'prs' => collect($po->pr_ids)->map(function ($pid) use ($prDetail) {
                $pr = $prDetail($pid);

                return $pr;
            })->filter()->values(),
            'comparison' => $po->rfq_id ? $rfqDetail($po->rfq_id) : null,
            'vendor_history' => $vendorHistory,
            'item_price_history' => $itemPriceHistory,
        ];

        if ($r->user()->role === 'WAREHOUSE') {
            unset($po->subtotal, $po->discount_amount, $po->tax_percent, $po->shipping_cost, $po->grand_total);
            $po->items = collect($po->items ?? [])->map(function ($it) {
                unset($it->unit_price, $it->line_total);

                return $it;
            })->values();
            $prs = collect($po->supporting['prs'] ?? [])->map(function ($pr) {
                unset($pr->total_estimate);
                $pr->items = collect($pr->items ?? [])->map(function ($it) {
                    unset($it->est_price, $it->line_total);

                    return $it;
                })->values();

                return $pr;
            })->values();
            $po->supporting = [
                'prs' => $prs,
                'comparison' => null,
                'vendor_history' => [],
                'item_price_history' => [],
            ];
        }

        return response()->json($po);
    });
    Route::post('/purchase-orders', function (Request $r) use ($createPoRecord, $validatePrItemQty) {
        if ($resp = Api::perm($r, 'purchase_orders', 'create')) {
            return $resp;
        }
        $b = $r->all();
        $vendor = DB::table('vendors')->where('id', $b['vendor_id'] ?? null)->first();
        if (! $vendor) {
            return response()->json(['error' => 'Vendor tidak ditemukan'], 400);
        }
        if (in_array($vendor->status, ['Blacklist', 'Non-Aktif'])) {
            return response()->json(['error' => 'Vendor Blacklist/Non-Aktif tidak dapat dibuatkan PO baru'], 400);
        }
        $prIds = array_values(array_filter(array_map('intval', (array) ($b['pr_ids'] ?? []))));
        if (empty($prIds)) {
            return response()->json(['error' => 'PO wajib memiliki referensi PR (minimal 1 PR)'], 422);
        }
        $rfqId = (int) ($b['rfq_id'] ?? 0);
        if ($rfqId <= 0 || ! DB::table('rfqs')->where('id', $rfqId)->exists()) {
            return response()->json(['error' => 'PO wajib memiliki referensi RFQ yang valid'], 422);
        }
        $rfq = DB::table('rfqs')->where('id', $rfqId)->first();
        $rfqPrIds = array_map('intval', Api::parseJson($rfq->pr_ids ?? [], []));
        $invalidPrs = array_values(array_diff($prIds, $rfqPrIds));
        if (! empty($invalidPrs)) {
            return response()->json(['error' => 'PR yang dipilih harus termasuk dalam RFQ terkait'], 422);
        }
        $b['pr_ids'] = $prIds;
        $b['rfq_id'] = $rfqId;
        if (empty($b['items']) || ! is_array($b['items']) || count($b['items']) == 0) {
            return response()->json(['error' => 'Minimal satu item PO'], 400);
        }
        if ($err = $validatePrItemQty($b['items'], $prIds, null)) {
            return response()->json(['error' => $err], 422);
        }
        $po = $createPoRecord($r, $b);
        Api::audit($r, 'CREATE', 'purchase_orders', $po->id, null, $po);

        return response()->json($po, 201);
    });
    Route::post('/purchase-orders/from-rfq', function (Request $r) use ($rfqDetail, $createPoRecord, $validatePrItemQty) {
        if ($resp = Api::perm($r, 'purchase_orders', 'create')) {
            return $resp;
        }
        $rfq = $rfqDetail($r->input('rfq_id'));
        if (! $rfq) {
            return response()->json(['error' => 'RFQ tidak ditemukan'], 404);
        }
        if (empty($rfq->awards) || count($rfq->awards) == 0) {
            return response()->json(['error' => 'RFQ belum memiliki pemenang (award). Tentukan pemenang di Perbandingan Harga terlebih dahulu.'], 400);
        }
        $byVendor = [];
        $wholeAwards = [];
        foreach ($rfq->awards as $a) {
            if (empty($a->rfq_item_id)) {
                $wholeAwards[] = $a;
            } $offer = collect($rfq->offers)->firstWhere('vendor_id', $a->vendor_id);
            if (! $offer) {
                continue;
            } if (! isset($byVendor[$a->vendor_id])) {
                $byVendor[$a->vendor_id] = ['vendor_id' => $a->vendor_id, 'offer' => $offer, 'items' => []];
            } if (! empty($a->rfq_item_id)) {
                $rfi = collect($rfq->items)->firstWhere('id', $a->rfq_item_id);
                $oi = collect($offer->items)->firstWhere('rfq_item_id', $a->rfq_item_id);
                if ($rfi && $oi) {
                    $byVendor[$a->vendor_id]['items'][] = ['item_id' => $rfi->item_id, 'pr_item_id' => $rfi->pr_item_id ?? null, 'description' => $rfi->description, 'qty' => $rfi->qty, 'uom' => $rfi->uom, 'unit_price' => $oi->unit_price];
                }
            }
        }
        foreach ($wholeAwards as $a) {
            if (! isset($byVendor[$a->vendor_id])) {
                continue;
            } $g = &$byVendor[$a->vendor_id];
            if (count($g['items'])) {
                continue;
            } $g['items'] = collect($rfq->items)->map(function ($rfi) use ($g) {
                $oi = collect($g['offer']->items)->firstWhere('rfq_item_id', $rfi->id);

                return ['item_id' => $rfi->item_id, 'pr_item_id' => $rfi->pr_item_id ?? null, 'description' => $rfi->description, 'qty' => $rfi->qty, 'uom' => $rfi->uom, 'unit_price' => $oi ? $oi->unit_price : $rfi->est_price];
            })->values()->all();
        }
        $created = [];
        foreach ($byVendor as $group) {
            if (empty($group['items'])) {
                continue;
            }
            $prIds = array_values(array_filter(array_map('intval', (array) ($rfq->pr_ids ?? []))));
            if ($err = $validatePrItemQty($group['items'], $prIds, null)) {
                return response()->json(['error' => $err], 422);
            }
            $vendor = DB::table('vendors')->where('id', $group['vendor_id'])->first();
            $po = $createPoRecord($r, ['rfq_id' => $rfq->id, 'pr_ids' => $rfq->pr_ids, 'vendor_id' => $group['vendor_id'], 'items' => $group['items'], 'discount_amount' => $group['offer']->discount_amount ?? 0, 'tax_percent' => $group['offer']->tax_percent, 'shipping_cost' => $group['offer']->shipping_cost ?? 0, 'payment_terms' => $group['offer']->payment_terms ?: ($rfq->payment_terms ?: ''), 'delivery_address' => (Api::setting('company', [])['address'] ?? '').' (Gudang)', 'terms' => 'Harga sesuai penawaran terpilih. Barang dikirim ke alamat perusahaan; pembayaran sesuai syarat pembayaran setelah BAST.']);
            $created[] = $po;
            Api::audit($r, 'CREATE_FROM_RFQ', 'purchase_orders', $po->id, null, ['rfq' => $rfq->number, 'vendor' => $vendor->name ?? '']);
        }
        if (empty($created)) {
            return response()->json(['error' => 'Tidak ada item pemenang yang dapat dibuat PO'], 400);
        }

        return response()->json($created, 201);
    });
    Route::put('/purchase-orders/{id}', function (Request $r, $id) use ($poDetail, $poTotals, $insertPoItems, $validatePrItemQty) {
        if ($resp = Api::perm($r, 'purchase_orders', 'update')) {
            return $resp;
        }
        $old = $poDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PO tidak ditemukan'], 404);
        }
        if (! in_array($old->status, ['Draft', 'Revisi'])) {
            return response()->json(['error' => 'Hanya PO Draft/Revisi yang dapat diubah'], 400);
        }
        $b = $r->all();
        $prIds = array_values(array_filter(array_map('intval', (array) ($b['pr_ids'] ?? $old->pr_ids ?? []))));
        $rfqId = (int) ($b['rfq_id'] ?? $old->rfq_id ?? 0);
        if (empty($prIds)) {
            return response()->json(['error' => 'PO wajib memiliki referensi PR (minimal 1 PR)'], 422);
        }
        if ($rfqId <= 0 || ! DB::table('rfqs')->where('id', $rfqId)->exists()) {
            return response()->json(['error' => 'PO wajib memiliki referensi RFQ yang valid'], 422);
        }
        $rfq = DB::table('rfqs')->where('id', $rfqId)->first();
        $rfqPrIds = array_map('intval', Api::parseJson($rfq->pr_ids ?? [], []));
        $invalidPrs = array_values(array_diff($prIds, $rfqPrIds));
        if (! empty($invalidPrs)) {
            return response()->json(['error' => 'PR yang dipilih harus termasuk dalam RFQ terkait'], 422);
        }
        $items = array_key_exists('items', $b) ? $b['items'] : collect($old->items)->map(fn ($i) => (array) $i)->all();
        if ($err = $validatePrItemQty($items, $prIds, (int) $id)) {
            return response()->json(['error' => $err], 422);
        }
        $t = $poTotals(['items' => $items, 'discount_amount' => $b['discount_amount'] ?? $old->discount_amount, 'tax_percent' => $b['tax_percent'] ?? $old->tax_percent, 'shipping_cost' => $b['shipping_cost'] ?? $old->shipping_cost]);
        DB::transaction(function () use ($id, $old, $b, $t, $items, $insertPoItems, $prIds, $rfqId) {
            DB::table('purchase_orders')->where('id', $id)->update(['order_date' => $b['order_date'] ?? $old->order_date, 'rfq_id' => $rfqId, 'pr_ids' => json_encode($prIds), 'delivery_address' => $b['delivery_address'] ?? $old->delivery_address, 'payment_terms' => $b['payment_terms'] ?? $old->payment_terms, 'expected_delivery' => $b['expected_delivery'] ?? $old->expected_delivery, 'terms' => $b['terms'] ?? $old->terms, 'discount_amount' => $t['discount'], 'tax_percent' => $t['taxPercent'], 'shipping_cost' => $t['shipping'], 'subtotal' => $t['subtotal'], 'grand_total' => $t['grand_total'], 'updated_at' => now()]);
            if (array_key_exists('items', $b)) {
                DB::table('po_items')->where('po_id', $id)->delete();
                $insertPoItems($id, $items);
            }
        });
        $row = $poDetail($id);
        Api::audit($r, 'UPDATE', 'purchase_orders', $id, $old, $row);

        return response()->json($row);
    });
    Route::delete('/purchase-orders/{id}', function (Request $r, $id) use ($poDetail) {
        if ($resp = Api::perm($r, 'purchase_orders', 'delete')) {
            return $resp;
        }
        if ($r->user()->role !== 'SUPER_ADMIN') {
            return response()->json(['error' => 'Hanya Super Admin / IT yang dapat menghapus PO. Gunakan Pembatalan PO jika PO perlu dibatalkan.'], 403);
        }
        $old = $poDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PO tidak ditemukan'], 404);
        }
        if (! in_array($old->status, ['Draft', 'Revisi', 'Ditolak'])) {
            return response()->json(['error' => 'Hanya PO Draft/Revisi/Ditolak yang dapat dihapus (PO aktif gunakan Pembatalan)'], 400);
        }
        DB::transaction(function () use ($id) {
            DB::table('po_items')->where('po_id', $id)->delete();
            DB::table('purchase_orders')->where('id', $id)->delete();
        });
        Api::audit($r, 'DELETE', 'purchase_orders', $id, $old, null);

        return ['ok' => true];
    });
    Route::post('/purchase-orders/{id}/submit', function (Request $r, $id) use ($poDetail, $validatePrItemQty) {
        if ($resp = Api::perm($r, 'purchase_orders', 'update')) {
            return $resp;
        }
        $old = $poDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PO tidak ditemukan'], 404);
        }
        if (! in_array($old->status, ['Draft', 'Revisi'])) {
            return response()->json(['error' => 'PO harus Draft/Revisi untuk diajukan'], 400);
        }
        $vendor = DB::table('vendors')->where('id', $old->vendor_id)->first();
        if (! $vendor) {
            return response()->json(['error' => 'Vendor tidak ditemukan'], 400);
        }
        if (in_array($vendor->status, ['Blacklist', 'Non-Aktif'])) {
            return response()->json(['error' => 'Vendor Blacklist/Non-Aktif tidak dapat diajukan PO'], 400);
        }
        $prIds = array_values(array_filter(array_map('intval', (array) ($old->pr_ids ?? []))));
        $rfqId = (int) ($old->rfq_id ?? 0);
        if (empty($prIds) || $rfqId <= 0 || ! DB::table('rfqs')->where('id', $rfqId)->exists()) {
            return response()->json(['error' => 'PO wajib memiliki referensi PR dan RFQ yang valid sebelum diajukan'], 422);
        }
        $rfq = DB::table('rfqs')->where('id', $rfqId)->first();
        $rfqPrIds = array_map('intval', Api::parseJson($rfq->pr_ids ?? [], []));
        $invalidPrs = array_values(array_diff($prIds, $rfqPrIds));
        if (! empty($invalidPrs)) {
            return response()->json(['error' => 'PR pada PO harus termasuk dalam RFQ terkait'], 422);
        }
        $items = collect($old->items ?? [])->map(fn ($i) => (array) $i)->all();
        if (empty($items)) {
            return response()->json(['error' => 'Minimal satu item PO'], 400);
        }
        if ($err = $validatePrItemQty($items, $prIds, (int) $id)) {
            return response()->json(['error' => $err], 422);
        }
        DB::table('purchase_orders')->where('id', $id)->update(['status' => 'Menunggu Persetujuan Manager', 'updated_at' => now()]);
        $row = $poDetail($id);
        Api::audit($r, 'SUBMIT', 'purchase_orders', $id, $old, $row);
        $poMsg = "{$row->number} senilai Rp".number_format((float) $row->grand_total, 0, ',', '.').' menunggu approval.';
        Api::notifyRoles(['MANAGER', 'SUPER_ADMIN'], 'PO menunggu persetujuan', $poMsg, 'po', 'high', 'po');
        Api::notifyWhatsAppRoles(['MANAGER'], "*[Procurement]* PO menunggu persetujuan: {$poMsg}");

        return response()->json($row);
    });
    Route::post('/purchase-orders/{id}/update-items', function (Request $r, $id) use ($poDetail, $validatePrItemQty) {
        if ($resp = Api::perm($r, 'purchase_orders', 'approve')) {
            return $resp;
        }
        $old = $poDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PO tidak ditemukan'], 404);
        }
        if ($old->status !== 'Menunggu Persetujuan Manager') {
            return response()->json(['error' => 'Qty hanya dapat diubah saat PO menunggu persetujuan Manager'], 400);
        }
        if (! in_array($r->user()->role, ['MANAGER', 'SUPER_ADMIN'])) {
            return response()->json(['error' => 'Hanya Manager yang dapat mengubah qty pada tahap ini'], 403);
        }
        $items = $r->input('items', []);
        if (! is_array($items) || count($items) === 0) {
            return response()->json(['error' => 'Item tidak valid'], 400);
        }
        $byId = collect($old->items)->keyBy('id');
        $effective = collect($old->items)->map(fn ($i) => (array) $i)->keyBy('id');
        foreach ($items as $it) {
            $poItemId = $it['po_item_id'] ?? $it['id'] ?? null;
            $row = $byId->get($poItemId);
            if (! $row) {
                continue;
            }
            $qty = (float) ($it['qty'] ?? $row->qty);
            if ($qty <= 0) {
                return response()->json(['error' => "Qty untuk item \"{$row->description}\" harus > 0"], 400);
            }
            $effective[$row->id] = array_merge((array) $effective[$row->id], ['qty' => $qty, 'pr_item_id' => $row->pr_item_id ?? null]);
        }
        $prIds = array_values(array_filter(array_map('intval', (array) ($old->pr_ids ?? []))));
        if ($err = $validatePrItemQty($effective->values()->all(), $prIds, (int) $id)) {
            return response()->json(['error' => $err], 422);
        }
        DB::transaction(function () use ($items, $byId, $id, $old, $r) {
            foreach ($items as $it) {
                $poItemId = $it['po_item_id'] ?? $it['id'] ?? null;
                $row = $byId->get($poItemId);
                if (! $row) {
                    continue;
                }
                $qty = (float) ($it['qty'] ?? $row->qty);
                $unit = (float) $row->unit_price;
                DB::table('po_items')->where('id', $row->id)->update(['qty' => $qty, 'line_total' => $qty * $unit]);
            }
            $fresh = DB::table('po_items')->where('po_id', $id)->get();
            $subtotal = (float) $fresh->sum('line_total');
            $discount = (float) ($old->discount_amount ?? 0);
            $taxPercent = (float) ($old->tax_percent ?? 0);
            $shipping = (float) ($old->shipping_cost ?? 0);
            $afterDisc = max(0, $subtotal - $discount);
            $grand = $afterDisc + ($afterDisc * $taxPercent / 100) + $shipping;
            DB::table('purchase_orders')->where('id', $id)->update(['subtotal' => $subtotal, 'grand_total' => $grand, 'updated_at' => now()]);
            Api::audit($r, 'UPDATE_QTY', 'purchase_orders', $id, $old, ['items' => $items, 'subtotal' => $subtotal, 'grand_total' => $grand]);
        });
        $updated = $poDetail($id);
        $prIds = $old->pr_ids ?? [];
        if (! empty($prIds)) {
            $prCreators = DB::table('purchase_requests')->whereIn('id', $prIds)->pluck('created_by')->filter()->unique()->values()->all();
            if (! empty($prCreators)) {
                $managerName = $r->user()->name ?? 'Manager';
                $prNos = ! empty($old->pr_numbers ?? []) ? implode(', ', $old->pr_numbers) : implode(', ', array_map(fn ($x) => 'PR#'.$x, $prIds));
                Api::notifyUsers($prCreators, 'Qty PO diubah oleh Manager', "{$managerName} mengubah qty item pada {$old->number} (Ref PR: {$prNos}). Silakan cek detail PR/PO.", 'po', 'high', 'po');
            }
        }

        return response()->json($updated);
    });

    Route::post('/purchase-orders/{id}/approve', function (Request $r, $id) use ($poDetail) {
        if ($resp = Api::perm($r, 'purchase_orders', 'approve')) {
            return $resp;
        }
        $note = trim((string) $r->input('note', ''));
        if ($note === '') {
            return response()->json(['error' => 'Catatan persetujuan wajib diisi'], 400);
        }
        $old = $poDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PO tidak ditemukan'], 404);
        }
        $cfg = Api::setting('approval', ['manager_limit' => 50000000, 'director_limit' => 500000000]);
        $update = ['approval_note' => $note, 'updated_at' => now()];
        if ($old->status === 'Menunggu Persetujuan Manager') {
            if (! in_array($r->user()->role, ['MANAGER', 'SUPER_ADMIN'])) {
                return response()->json(['error' => 'Hanya Procurement Manager yang dapat menyetujui tahap ini'], 403);
            }
            $limit = (float) ($cfg['manager_limit'] ?? $cfg['director_limit'] ?? 0);
            $needDirector = $limit > 0 ? ((float) $old->grand_total > $limit) : ((float) $old->grand_total > (float) ($cfg['director_limit'] ?? INF));
            $update = array_merge($update, ['status' => $needDirector ? 'Menunggu Persetujuan Direksi' : 'Disetujui', 'approved_by' => $r->user()->id, 'approved_at' => now()]);
            DB::table('purchase_orders')->where('id', $id)->update($update);
            if ($needDirector) {
                $dirMsg = "{$old->number} melebihi batas nilai approval Manager. Catatan: {$note}";
                Api::notifyRoles(['DIRECTION', 'SUPER_ADMIN'], 'PO menunggu persetujuan Direksi', $dirMsg, 'po', 'critical', 'po');
                Api::notifyWhatsAppRoles(['DIRECTION'], "*[Procurement]* PO menunggu persetujuan Direksi: {$dirMsg}");
            }
        } elseif ($old->status === 'Menunggu Persetujuan Direksi') {
            if (! in_array($r->user()->role, ['DIRECTION', 'SUPER_ADMIN'])) {
                return response()->json(['error' => 'Hanya Direksi yang dapat menyetujui tahap ini'], 403);
            }
            $update = array_merge($update, ['status' => 'Disetujui', 'director_approved_by' => $r->user()->id, 'approved_at' => now()]);
            DB::table('purchase_orders')->where('id', $id)->update($update);
        } else {
            return response()->json(['error' => "Status PO \"{$old->status}\" tidak dapat di-approve"], 400);
        }
        $row = $poDetail($id);
        Api::audit($r, 'APPROVE', 'purchase_orders', $id, $old, $row);
        $recipients = array_values(array_filter(array_unique([$row->created_by])));
        $poApproveTitle = "{$row->number} telah disetujui".($row->status === 'Disetujui' ? ' dan siap dikirim ke vendor' : ' (menunggu Direksi)').'.';
        if ($recipients) {
            Api::notifyUsers($recipients, 'PO disetujui', $poApproveTitle, 'po', $row->status === 'Disetujui' ? 'normal' : 'high', 'po');
        }
        Api::notifyRoles(['BUYER', 'SUPER_ADMIN'], 'PO disetujui', $poApproveTitle, 'po', 'normal', 'po');

        return response()->json($row);
    });
    Route::post('/purchase-orders/{id}/reject', function (Request $r, $id) use ($poDetail) {
        if ($resp = Api::perm($r, 'purchase_orders', 'approve')) {
            return $resp;
        }
        if (! $r->input('reason')) {
            return response()->json(['error' => 'Alasan penolakan wajib diisi'], 400);
        }
        $old = $poDetail($id);
        if (! $old || ! in_array($old->status, ['Menunggu Persetujuan Manager', 'Menunggu Persetujuan Direksi'])) {
            return response()->json(['error' => 'PO tidak dalam antrean persetujuan'], 400);
        }
        if ($old->status === 'Menunggu Persetujuan Manager' && ! in_array($r->user()->role, ['MANAGER', 'SUPER_ADMIN'])) {
            return response()->json(['error' => 'Hanya Procurement Manager yang dapat menolak pada tahap ini'], 403);
        }
        if ($old->status === 'Menunggu Persetujuan Direksi' && ! in_array($r->user()->role, ['DIRECTION', 'SUPER_ADMIN'])) {
            return response()->json(['error' => 'Hanya Direksi yang dapat menolak pada tahap ini'], 403);
        }
        DB::table('purchase_orders')->where('id', $id)->update(['status' => 'Ditolak', 'rejection_reason' => $r->input('reason'), 'updated_at' => now()]);
        $row = $poDetail($id);
        Api::audit($r, 'REJECT', 'purchase_orders', $id, $old, $row);
        $msg = "{$row->number} ditolak: ".$r->input('reason');
        if ($row->created_by) {
            Api::notifyUsers([$row->created_by], 'PO ditolak', $msg, 'po', 'high', 'po');
        }
        Api::notifyRoles(['BUYER', 'SUPER_ADMIN'], 'PO ditolak', $msg, 'po', 'high', 'po');

        return response()->json($row);
    });
    Route::post('/purchase-orders/{id}/request-revision', function (Request $r, $id) use ($poDetail) {
        if ($resp = Api::perm($r, 'purchase_orders', 'approve')) {
            return $resp;
        }
        $old = $poDetail($id);
        if (! $old || ! in_array($old->status, ['Menunggu Persetujuan Manager', 'Menunggu Persetujuan Direksi'])) {
            return response()->json(['error' => 'PO tidak dalam antrean persetujuan'], 400);
        }
        if ($old->status === 'Menunggu Persetujuan Manager' && ! in_array($r->user()->role, ['MANAGER', 'SUPER_ADMIN'])) {
            return response()->json(['error' => 'Hanya Procurement Manager yang dapat meminta revisi pada tahap ini'], 403);
        }
        if ($old->status === 'Menunggu Persetujuan Direksi' && ! in_array($r->user()->role, ['DIRECTION', 'SUPER_ADMIN'])) {
            return response()->json(['error' => 'Hanya Direksi yang dapat meminta revisi pada tahap ini'], 403);
        }
        DB::table('purchase_orders')->where('id', $id)->update(['status' => 'Revisi', 'revision_note' => $r->input('note', ''), 'updated_at' => now()]);
        $row = $poDetail($id);
        Api::audit($r, 'REQUEST_REVISION', 'purchase_orders', $id, $old, $row);
        $msg = "{$row->number}: ".($r->input('note') ?: '-');
        if ($row->created_by) {
            Api::notifyUsers([$row->created_by], 'PO dikembalikan untuk revisi', $msg, 'po', 'normal', 'po');
        }
        Api::notifyRoles(['BUYER', 'SUPER_ADMIN'], 'PO perlu revisi', $msg, 'po', 'normal', 'po');

        return response()->json($row);
    });
    Route::post('/purchase-orders/{id}/send-to-vendor', function (Request $r, $id) use ($poDetail) {
        if ($resp = Api::perm($r, 'purchase_orders', 'update')) {
            return $resp;
        }
        $old = $poDetail($id);
        if (! $old || $old->status !== 'Disetujui') {
            return response()->json(['error' => 'PO harus berstatus Disetujui untuk dikirim ke vendor'], 400);
        }
        DB::table('purchase_orders')->where('id', $id)->update(['status' => 'Dikirim ke Vendor', 'updated_at' => now()]);
        $row = $poDetail($id);
        Api::audit($r, 'SEND_TO_VENDOR', 'purchase_orders', $id, $old, ['number' => $row->number, 'vendor_email' => $row->vendor_email]);

        return response()->json(array_merge((array) $row, ['email_note' => 'PDF PO diantrekan ke '.($row->vendor_email ?: '(email vendor kosong)').' sesuai konfigurasi SMTP.']));
    });
    Route::post('/purchase-orders/{id}/cancel', function (Request $r, $id) use ($poDetail) {
        if ($resp = Api::perm($r, 'purchase_orders', 'update')) {
            return $resp;
        }
        $role = $r->user()->role ?? '';
        if (! in_array($role, ['BUYER', 'SUPER_ADMIN'], true)) {
            return response()->json(['error' => 'Hanya Purchasing (Monitor PR) atau Super Admin yang dapat membatalkan PO'], 403);
        }
        $old = $poDetail($id);
        if (! $old) {
            return response()->json(['error' => 'PO tidak ditemukan'], 404);
        }
        if (in_array($old->status, ['Selesai', 'Dibatalkan', 'Ditolak'])) {
            return response()->json(['error' => "PO berstatus \"{$old->status}\" tidak dapat dibatalkan"], 400);
        }
        $reason = trim((string) ($r->input('reason') ?? $r->input('cancel_reason') ?? ''));
        if ($reason === '') {
            return response()->json(['error' => 'Alasan pembatalan PO wajib diisi'], 400);
        }
        DB::table('purchase_orders')->where('id', $id)->update([
            'status' => 'Dibatalkan',
            'cancel_reason' => $reason,
            'cancelled_by' => $r->user()->id,
            'cancelled_at' => now(),
            'updated_at' => now(),
        ]);
        $row = $poDetail($id);
        Api::audit($r, 'CANCEL', 'purchase_orders', $id, $old, $row);
        $msg = "{$row->number} dibatalkan. Alasan: {$reason}";
        Api::notifyUsers(array_values(array_filter([$old->created_by ?? null])), 'PO dibatalkan', $msg, 'po', 'high', 'po');
        Api::notifyRoles(['MANAGER', 'BUYER', 'SUPER_ADMIN'], 'PO dibatalkan', $msg, 'po', 'high', 'po');

        return response()->json($row);
    });
    Route::get('/purchase-orders/{id}/print-data', function (Request $r, $id) use ($poDetail) {
        if ($resp = Api::perm($r, 'purchase_orders', 'read')) {
            return $resp;
        }
        $po = $poDetail($id);
        if (! $po) {
            return response()->json(['error' => 'PO tidak ditemukan'], 404);
        }
        if ($r->user()->role === 'REQUESTER') {
            $myPrIds = DB::table('purchase_requests')->where('created_by', $r->user()->id)->pluck('id')->map(fn ($x) => (int) $x)->all();
            $poPrIds = array_map('intval', Api::parseJson($po->pr_ids ?? [], []));
            $allowed = count(array_intersect($myPrIds, $poPrIds)) > 0;
            if (! $allowed) {
                return response()->json(['error' => 'Anda hanya dapat melihat PO terkait PR milik sendiri'], 403);
            }
        }
        $company = Api::setting('company', []);
        $currency = Api::setting('tax_currency', [])['currency_symbol'] ?? 'Rp';
        $creator = $po->created_by ? DB::table('users')->where('id', $po->created_by)->first() : null;
        $manager = $po->approved_by ? DB::table('users')->where('id', $po->approved_by)->first() : null;
        $director = $po->director_approved_by ? DB::table('users')->where('id', $po->director_approved_by)->first() : null;
        $mk = function ($u, $label, $date) use ($po) {
            if (! $u) {
                return null;
            }
            $payload = Api::qrPayload('PO', $po->number, $date ?: now());

            return ['label' => $label, 'user_id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'role' => $u->role, 'position' => $u->position ?? '', 'date' => $date, 'qr_code' => Api::qrDataUrl($payload), 'qr_payload' => $payload];
        };
        $verifyPayload = 'VERIFY|PO|'.preg_replace('/[^A-Za-z0-9]/', '', (string) $po->number).'|'.(int) $po->grand_total.'|'.($company['npwp'] ?? '');
        $qr = Api::qrDataUrl($verifyPayload, 160);

        return ['company' => $company, 'po' => $po, 'qr_code' => $qr, 'signers' => array_values(array_filter([$mk($creator, 'Dibuat oleh', $po->created_at), $mk($manager, 'Disetujui oleh', $po->approved_at), $mk($director, 'Disetujui oleh', $po->approved_at)])), 'currency_symbol' => $currency];
    });

    // ---------- GRN ----------
    Route::get('/goods-receipts/eligible-pos', function (Request $r) use ($poDetail) {
        if ($resp = Api::perm($r, 'goods_receipts', 'read')) {
            return $resp;
        }
        $ids = DB::table('purchase_orders')->whereIn('status', ['Disetujui', 'Dikirim ke Vendor', 'Diterima Sebagian'])->orderByDesc('id')->pluck('id');

        return $ids->map(fn ($id) => $poDetail($id))->values();
    });
    Route::get('/goods-receipts', function (Request $r) {
        if ($resp = Api::perm($r, 'goods_receipts', 'read')) {
            return $resp;
        }
        $p = Api::page($r);
        $total = DB::table('goods_receipts')->count();
        $rows = DB::table('goods_receipts as g')->join('purchase_orders as po', 'po.id', '=', 'g.po_id')->join('vendors as v', 'v.id', '=', 'po.vendor_id')->leftJoin('warehouses as wh', 'wh.id', '=', 'g.warehouse_id')
            ->select('g.*', 'po.number as po_number', 'v.name as vendor_name', 'wh.name as warehouse_name')->orderByDesc('g.id')->offset($p['offset'])->limit($p['limit'])->get()
            ->map(function ($row) {
                $row->items = DB::table('grn_items')->where('grn_id', $row->id)->get();
                $row->attachments = DB::table('attachments')->where('entity_type', 'goods_receipt')->where('entity_id', $row->id)->get();

                return $row;
            });

        return Api::listResponse($rows, $total, $p);
    });
    $recomputePoFromApprovedGrn = function ($poId) {
        $po = DB::table('purchase_orders')->where('id', $poId)->first();
        if (! $po) {
            return null;
        }
        $freshItems = DB::table('po_items')->where('po_id', $poId)->get()->map(function ($i) {
            $i->qty_received = (float) DB::table('grn_items as gi')
                ->join('goods_receipts as gr', 'gr.id', '=', 'gi.grn_id')
                ->where('gi.po_item_id', $i->id)
                ->whereIn('gr.status', ['Approved', 'Closed'])
                ->sum('gi.qty_received');
            $i->qty_remaining = max(0, (float) $i->qty - $i->qty_received);

            return $i;
        });
        $allFull = $freshItems->count() > 0 && $freshItems->every(fn ($i) => $i->qty_remaining <= 0);
        $anyReceived = $freshItems->contains(fn ($i) => $i->qty_received > 0);
        $newStatus = $allFull ? 'Selesai' : ($anyReceived ? 'Diterima Sebagian' : (in_array($po->status, ['Selesai', 'Diterima Sebagian']) ? 'Disetujui' : $po->status));
        if ($newStatus !== $po->status) {
            DB::table('purchase_orders')->where('id', $poId)->update(['status' => $newStatus, 'updated_at' => now()]);
            $prIds = array_values(array_filter(array_map('intval', Api::parseJson($po->pr_ids, []))));
            $allPos = DB::table('purchase_orders')->get(['id', 'status', 'pr_ids']);
            $allRfqs = DB::table('rfqs')->get(['id', 'pr_ids']);
            foreach ($prIds as $pid) {
                $pr = DB::table('purchase_requests')->where('id', $pid)->first();
                if (! $pr) {
                    continue;
                }
                // Cari semua PO yang terkait PR ini (mendukung 1 PR -> banyak PO).
                $linkedPos = $allPos->filter(function ($p) use ($pid) {
                    return in_array((int) $pid, array_map('intval', Api::parseJson($p->pr_ids ?? [], [])), true);
                });
                $allLinkedPosDone = $linkedPos->count() > 0 && $linkedPos->every(fn ($p) => $p->status === 'Selesai');
                $anyLinkedPoActive = $linkedPos->contains(fn ($p) => in_array($p->status, ['Draft', 'Menunggu Persetujuan Manager', 'Menunggu Persetujuan Direksi', 'Disetujui', 'Dikirim ke Vendor', 'Diterima Sebagian'], true));

                if ($allLinkedPosDone && in_array($pr->status, ['Dalam Proses RFQ', 'Disetujui', 'Selesai'], true)) {
                    DB::table('purchase_requests')->where('id', $pid)->update(['status' => 'Selesai', 'updated_at' => now()]);
                } elseif (! $allLinkedPosDone && $pr->status === 'Selesai') {
                    // Kembalikan ke status proses yang paling aman.
                    $fallback = $anyLinkedPoActive ? 'Dalam Proses RFQ' : 'Disetujui';
                    // Jika PR punya RFQ, pertahankan status proses RFQ.
                    $hasRfq = $allRfqs->contains(function ($rfq) use ($pid) {
                        return in_array((int) $pid, array_map('intval', Api::parseJson($rfq->pr_ids ?? [], [])), true);
                    });
                    if ($hasRfq) {
                        $fallback = 'Dalam Proses RFQ';
                    }
                    DB::table('purchase_requests')->where('id', $pid)->update(['status' => $fallback, 'updated_at' => now()]);
                } elseif ($anyLinkedPoActive && in_array($pr->status, ['Disetujui'], true)) {
                    // PR sudah masuk proses PO (split/langsung) tapi belum selesai semua.
                    DB::table('purchase_requests')->where('id', $pid)->update(['status' => 'Dalam Proses RFQ', 'updated_at' => now()]);
                }
            }
        }

        return $newStatus;
    };

    $postGrnStock = function ($grn, $grnItems, $userId) {
        foreach ($grnItems as $gi) {
            $poItem = DB::table('po_items')->where('id', $gi->po_item_id)->first();
            $itemId = $poItem->item_id ?? null;
            $qty = (float) ($gi->qty_received ?? 0);
            if (! $itemId || $qty <= 0 || ! $grn->warehouse_id) {
                continue;
            }
            DB::table('stock_movements')->insert(['warehouse_id' => $grn->warehouse_id, 'item_id' => $itemId, 'movement_type' => 'IN', 'qty' => $qty, 'ref_type' => 'GRN', 'ref_id' => $grn->id, 'ref_number' => $grn->number, 'note' => 'Penerimaan GRN '.$grn->number, 'created_by' => $userId, 'created_at' => now(), 'updated_at' => now()]);
            $exists = DB::table('warehouse_stocks')->where('warehouse_id', $grn->warehouse_id)->where('item_id', $itemId)->first();
            if ($exists) {
                DB::table('warehouse_stocks')->where('id', $exists->id)->update(['qty_on_hand' => ((float) $exists->qty_on_hand) + $qty, 'updated_at' => now()]);
            } else {
                DB::table('warehouse_stocks')->insert(['warehouse_id' => $grn->warehouse_id, 'item_id' => $itemId, 'qty_on_hand' => $qty, 'created_at' => now(), 'updated_at' => now()]);
            }
        }
    };

    $reverseGrnStock = function ($grn, $grnItems, $userId) {
        if (! $grn->warehouse_id) {
            return;
        }
        foreach ($grnItems as $gi) {
            $poItem = DB::table('po_items')->where('id', $gi->po_item_id)->first();
            $itemId = $poItem->item_id ?? null;
            $qty = (float) ($gi->qty_received ?? 0);
            if (! $itemId || $qty <= 0) {
                continue;
            }
            DB::table('stock_movements')->insert(['warehouse_id' => $grn->warehouse_id, 'item_id' => $itemId, 'movement_type' => 'OUT', 'qty' => $qty, 'ref_type' => 'GRN_DELETE', 'ref_id' => $grn->id, 'ref_number' => $grn->number, 'note' => 'Reversal hapus GRN '.$grn->number, 'created_by' => $userId, 'created_at' => now(), 'updated_at' => now()]);
            $exists = DB::table('warehouse_stocks')->where('warehouse_id', $grn->warehouse_id)->where('item_id', $itemId)->first();
            if ($exists) {
                DB::table('warehouse_stocks')->where('id', $exists->id)->update(['qty_on_hand' => ((float) $exists->qty_on_hand) - $qty, 'updated_at' => now()]);
            }
        }
    };

    Route::post('/goods-receipts', function (Request $r) use ($poDetail) {
        if ($resp = Api::perm($r, 'goods_receipts', 'create')) {
            return $resp;
        }
        $b = $r->all();
        $po = $poDetail($b['po_id'] ?? null);
        if (! $po) {
            return response()->json(['error' => 'PO tidak ditemukan'], 404);
        }
        if (! in_array($po->status, ['Disetujui', 'Dikirim ke Vendor', 'Diterima Sebagian'])) {
            return response()->json(['error' => "PO berstatus \"{$po->status}\" tidak dapat menerima barang"], 400);
        }
        $warehouseId = $b['warehouse_id'] ?? null;
        if (! $warehouseId) {
            return response()->json(['error' => 'Alokasi gudang wajib dipilih'], 400);
        }
        $wh = DB::table('warehouses')->where('id', $warehouseId)->where('is_active', 1)->first();
        if (! $wh) {
            return response()->json(['error' => 'Gudang tidak valid / tidak aktif'], 400);
        }
        $items = is_string($b['items'] ?? null) ? json_decode($b['items'], true) : ($b['items'] ?? []);
        if (! is_array($items) || count($items) == 0) {
            return response()->json(['error' => 'Minimal satu item penerimaan'], 400);
        }
        $cfg = Api::setting('approval', []);
        $tol = (float) ($cfg['grn_tolerance_percent'] ?? 0);
        $hasReceived = false;
        foreach ($items as $it) {
            $poItem = collect($po->items)->firstWhere('id', $it['po_item_id'] ?? null);
            if (! $poItem) {
                return response()->json(['error' => 'Item PO tidak ditemukan pada penerimaan'], 400);
            }
            $maxAllowed = (float) $poItem->qty_remaining * (1 + $tol / 100);
            $qty = (float) ($it['qty_received'] ?? 0);
            $reason = trim((string) ($it['shortage_reason'] ?? $it['reason'] ?? ''));
            if ($qty < 0) {
                return response()->json(['error' => "Qty diterima untuk \"{$poItem->description}\" tidak boleh negatif"], 400);
            }
            if ($qty > $maxAllowed) {
                return response()->json(['error' => "Qty diterima \"{$poItem->description}\" melebihi sisa PO ({$poItem->qty_remaining})".($tol ? " (toleransi {$tol}%)" : '')], 400);
            }
            if ($qty > 0) {
                $hasReceived = true;
            }
            // Jika qty dikurangi (kurang dari sisa yang seharusnya diterima), alasan per item wajib.
            if ($qty < (float) $poItem->qty_remaining && $reason === '') {
                return response()->json(['error' => "Alasan wajib diisi untuk item \"{$poItem->description}\" karena qty diterima ({$qty}) kurang dari sisa PO ({$poItem->qty_remaining})"], 422);
            }
        }
        if (! $hasReceived) {
            return response()->json(['error' => 'Minimal satu item harus memiliki qty diterima > 0'], 400);
        }
        $files = $r->file('files');
        if (! $files) {
            $files = $r->file('files[]');
        }
        $files = $files ? (is_array($files) ? $files : [$files]) : [];
        foreach ($files as $f) {
            if (! $f) {
                continue;
            }
            $ext = strtolower((string) $f->getClientOriginalExtension());
            $mime = strtolower((string) $f->getClientMimeType());
            $allowedExt = ['pdf', 'jpg', 'jpeg', 'png'];
            $allowedMime = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg', 'application/octet-stream'];
            if (! in_array($ext, $allowedExt, true)) {
                return response()->json(['error' => 'File GRN harus PDF/JPG/PNG'], 422);
            }
            if ($mime && ! in_array($mime, $allowedMime, true)) {
                return response()->json(['error' => 'Tipe file GRN tidak valid'], 422);
            }
            if ($f->getSize() > 5 * 1024 * 1024) {
                return response()->json(['error' => 'Ukuran file GRN maksimal 5MB'], 422);
            }
        }
        $number = Api::nextNumber('grn');
        $result = DB::transaction(function () use ($r, $b, $items, $number, $warehouseId, $files) {
            $gid = DB::table('goods_receipts')->insertGetId([
                'number' => $number,
                'po_id' => $b['po_id'],
                'warehouse_id' => $warehouseId,
                'receipt_date' => $b['receipt_date'] ?? date('Y-m-d'),
                'receiver_name' => $b['receiver_name'] ?? '',
                'delivery_note_no' => $b['delivery_note_no'] ?? '',
                'condition' => $b['condition'] ?? 'Baik',
                'notes' => $b['notes'] ?? '',
                'status' => 'Pending',
                'approved_by' => null,
                'approved_at' => null,
                'created_by' => $r->user()->id,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            foreach ($items as $i) {
                $qty = (float) ($i['qty_received'] ?? 0);
                if ($qty <= 0) {
                    continue;
                }
                $reason = trim((string) ($i['shortage_reason'] ?? $i['reason'] ?? ''));
                DB::table('grn_items')->insert([
                    'grn_id' => $gid,
                    'po_item_id' => $i['po_item_id'],
                    'qty_received' => $qty,
                    'condition' => $i['condition'] ?? ($b['condition'] ?? 'Baik'),
                    'shortage_reason' => $reason !== '' ? $reason : null,
                ]);
            }
            foreach ($files as $f) {
                if (! $f) {
                    continue;
                }
                $stored = Api::storeUpload($f, 'goods-receipts');
                DB::table('attachments')->insert(['entity_type' => 'goods_receipt', 'entity_id' => $gid, 'file_path' => $stored['path'], 'file_name' => $stored['name'], 'file_mime' => $stored['mime'], 'uploaded_by' => $r->user()->id, 'created_at' => now(), 'updated_at' => now()]);
            }

            return ['gid' => $gid, 'number' => $number];
        });
        $row = DB::table('goods_receipts')->where('id', $result['gid'])->first();
        Api::audit($r, 'CREATE', 'goods_receipts', $result['gid'], null, ['number' => $result['number'], 'status' => 'Pending']);

        return response()->json(['id' => $row->id, 'number' => $row->number, 'status' => $row->status, 'po_status_after' => $po->status, 'items' => DB::table('grn_items')->where('grn_id', $row->id)->get()], 201);
    });

    Route::post('/goods-receipts/{id}/approve', function (Request $r, $id) use ($recomputePoFromApprovedGrn, $postGrnStock) {
        if ($resp = Api::perm($r, 'goods_receipts', 'approve')) {
            return $resp;
        }
        $u = $r->user();
        if (! in_array($u->role, ['SUPER_ADMIN', 'WAREHOUSE', 'MANAGER'])) {
            return response()->json(['error' => 'Tidak memiliki akses approve GRN'], 403);
        }
        $grn = DB::table('goods_receipts')->where('id', $id)->first();
        if (! $grn) {
            return response()->json(['error' => 'Penerimaan (GRN) tidak ditemukan'], 404);
        }
        if (in_array(($grn->status ?? 'Approved'), ['Approved', 'Closed'], true)) {
            return response()->json(['error' => 'GRN sudah Closed'], 400);
        }

        $result = DB::transaction(function () use ($id, $u, $recomputePoFromApprovedGrn, $postGrnStock) {
            $grnItems = DB::table('grn_items')->where('grn_id', $id)->get();
            DB::table('goods_receipts')->where('id', $id)->update([
                'status' => 'Closed',
                'approved_by' => $u->id,
                'approved_at' => now(),
                'updated_at' => now(),
            ]);
            $freshGrn = DB::table('goods_receipts')->where('id', $id)->first();
            $postGrnStock($freshGrn, $grnItems, $u->id); // stok otomatis masuk gudang
            $newStatus = $recomputePoFromApprovedGrn($freshGrn->po_id);

            return ['po_status_after' => $newStatus, 'grn' => $freshGrn];
        });

        $po = DB::table('purchase_orders')->where('id', $grn->po_id)->first();
        if (($result['po_status_after'] ?? null) === 'Selesai' && $po) {
            if ($po->created_by) {
                Api::notifyUsers([$po->created_by], 'PO selesai', "{$po->number} telah diterima penuh (GRN {$grn->number} Closed).", 'penerimaan', 'normal', 'grn');
            }
            Api::notifyRoles(['BUYER', 'MANAGER', 'SUPER_ADMIN'], 'PO selesai', "{$po->number} telah diterima penuh (GRN {$grn->number} Closed).", 'penerimaan', 'normal', 'grn');
        }
        Api::audit($r, 'APPROVE', 'goods_receipts', $id, $grn, ['status' => 'Closed', 'po_status_after' => $result['po_status_after']]);

        return response()->json(['ok' => true, 'id' => (int) $id, 'status' => 'Closed', 'po_status_after' => $result['po_status_after']]);
    });

    Route::get('/goods-receipts/{id}/print-data', function (Request $r, $id) use ($poDetail) {
        if ($resp = Api::perm($r, 'goods_receipts', 'read')) {
            return $resp;
        }
        $grn = DB::table('goods_receipts as g')->join('purchase_orders as po', 'po.id', '=', 'g.po_id')->join('vendors as v', 'v.id', '=', 'po.vendor_id')->leftJoin('warehouses as wh', 'wh.id', '=', 'g.warehouse_id')->where('g.id', $id)->select('g.*', 'po.number as po_number', 'po.expected_delivery', 'po.order_date', 'v.name as vendor_name', 'v.pic_name as vendor_pic', 'v.address as vendor_address', 'wh.name as warehouse_name', 'wh.code as warehouse_code', 'wh.location as warehouse_location')->first();
        if (! $grn) {
            return response()->json(['error' => 'Penerimaan (GRN) tidak ditemukan'], 404);
        }
        $po = $poDetail($grn->po_id);
        $grn->items = DB::table('grn_items as gi')->join('po_items as poi', 'poi.id', '=', 'gi.po_item_id')->where('gi.grn_id', $id)->select('gi.*', 'poi.description', 'poi.qty as qty_ordered', 'poi.uom', 'poi.unit_price')->orderBy('gi.id')->get();
        $grn->attachments = DB::table('attachments')->where('entity_type', 'goods_receipt')->where('entity_id', $id)->get();
        $creator = $grn->created_by ? DB::table('users')->where('id', $grn->created_by)->first() : null;
        $receiverName = $grn->receiver_name ?: null;
        $mk = function ($u, $label, $date, $fallbackName = null, $fallbackPosition = 'Staff Gudang') use ($grn) {
            $payload = Api::qrPayload('GRN', $grn->number, $date ?: now());
            $base = ['label' => $label, 'date' => $date, 'qr_payload' => $payload, 'qr_code' => Api::qrDataUrl($payload)];
            if ($u) {
                return array_merge($base, ['user_id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'role' => $u->role, 'position' => $u->position ?? '']);
            }
            if ($fallbackName) {
                return array_merge($base, ['user_id' => null, 'name' => $fallbackName, 'email' => '', 'role' => '', 'position' => $fallbackPosition]);
            }

            return null;
        };
        $signers = array_values(array_filter([
            $mk($creator, 'Dibuat oleh', $grn->created_at),
            $mk(null, 'Diterima oleh (Gudang)', $grn->created_at, $receiverName, 'Staff Gudang'),
        ]));

        return ['company' => Api::setting('company', []), 'grn' => $grn, 'po_status' => $po->status ?? null, 'signers' => $signers];
    });
    Route::get('/goods-receipts/{id}', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'goods_receipts', 'read')) {
            return $resp;
        }
        $row = DB::table('goods_receipts as g')->join('purchase_orders as po', 'po.id', '=', 'g.po_id')->join('vendors as v', 'v.id', '=', 'po.vendor_id')->leftJoin('warehouses as wh', 'wh.id', '=', 'g.warehouse_id')->where('g.id', $id)->select('g.*', 'po.number as po_number', 'v.name as vendor_name', 'wh.name as warehouse_name')->first();
        if (! $row) {
            return response()->json(['error' => 'GRN tidak ditemukan'], 404);
        }
        $row->items = DB::table('grn_items')->where('grn_id', $row->id)->get();
        $row->attachments = DB::table('attachments')->where('entity_type', 'goods_receipt')->where('entity_id', $row->id)->get();

        return response()->json($row);
    });
    Route::put('/goods-receipts/{id}', function (Request $r, $id) use ($poDetail) {
        if ($resp = Api::perm($r, 'goods_receipts', 'update')) {
            return $resp;
        }
        $grn = DB::table('goods_receipts')->where('id', $id)->first();
        if (! $grn) {
            return response()->json(['error' => 'Penerimaan (GRN) tidak ditemukan'], 404);
        }
        if (in_array(($grn->status ?? 'Approved'), ['Approved', 'Closed'], true)) {
            return response()->json(['error' => 'GRN yang sudah Closed tidak dapat diubah'], 400);
        }
        $b = $r->all();
        $po = $poDetail($grn->po_id);
        if (! $po) {
            return response()->json(['error' => 'PO tidak ditemukan'], 404);
        }
        $warehouseId = $b['warehouse_id'] ?? $grn->warehouse_id;
        if (! $warehouseId) {
            return response()->json(['error' => 'Alokasi gudang wajib dipilih'], 400);
        }
        $wh = DB::table('warehouses')->where('id', $warehouseId)->where('is_active', 1)->first();
        if (! $wh) {
            return response()->json(['error' => 'Gudang tidak valid / tidak aktif'], 400);
        }
        $items = is_string($b['items'] ?? null) ? json_decode($b['items'], true) : ($b['items'] ?? []);
        if (! is_array($items) || count($items) == 0) {
            return response()->json(['error' => 'Minimal satu item penerimaan'], 400);
        }
        $cfg = Api::setting('approval', []);
        $tol = (float) ($cfg['grn_tolerance_percent'] ?? 0);
        $currentGrnItems = DB::table('grn_items')->where('grn_id', $id)->get()->keyBy('po_item_id');
        $hasReceived = false;
        foreach ($items as $it) {
            $poItem = collect($po->items)->firstWhere('id', $it['po_item_id'] ?? null);
            if (! $poItem) {
                return response()->json(['error' => 'Item PO tidak ditemukan pada penerimaan'], 400);
            }
            $currentQty = (float) (($currentGrnItems[$poItem->id]->qty_received ?? 0));
            $maxAllowed = ((float) $poItem->qty_remaining + $currentQty) * (1 + $tol / 100);
            $qty = (float) ($it['qty_received'] ?? 0);
            $reason = trim((string) ($it['shortage_reason'] ?? $it['reason'] ?? ''));
            if ($qty < 0) {
                return response()->json(['error' => "Qty diterima untuk \"{$poItem->description}\" tidak boleh negatif"], 400);
            }
            if ($qty > $maxAllowed) {
                return response()->json(['error' => "Qty diterima \"{$poItem->description}\" melebihi sisa PO"], 400);
            }
            if ($qty > 0) {
                $hasReceived = true;
            }
            $remainingForThis = (float) $poItem->qty_remaining + $currentQty;
            if ($qty < $remainingForThis && $reason === '') {
                return response()->json(['error' => "Alasan wajib diisi untuk item \"{$poItem->description}\" karena qty diterima ({$qty}) kurang dari sisa PO ({$remainingForThis})"], 422);
            }
        }
        if (! $hasReceived) {
            return response()->json(['error' => 'Minimal satu item harus memiliki qty diterima > 0'], 400);
        }

        DB::transaction(function () use ($r, $id, $b, $items, $warehouseId) {
            DB::table('goods_receipts')->where('id', $id)->update([
                'warehouse_id' => $warehouseId,
                'receipt_date' => $b['receipt_date'] ?? $r->input('receipt_date', date('Y-m-d')),
                'receiver_name' => $b['receiver_name'] ?? '',
                'delivery_note_no' => $b['delivery_note_no'] ?? '',
                'condition' => $b['condition'] ?? 'Baik',
                'notes' => $b['notes'] ?? '',
                'updated_at' => now(),
            ]);
            DB::table('grn_items')->where('grn_id', $id)->delete();
            foreach ($items as $i) {
                $qty = (float) ($i['qty_received'] ?? 0);
                if ($qty <= 0) {
                    continue;
                }
                $reason = trim((string) ($i['shortage_reason'] ?? $i['reason'] ?? ''));
                DB::table('grn_items')->insert([
                    'grn_id' => $id,
                    'po_item_id' => $i['po_item_id'],
                    'qty_received' => $qty,
                    'condition' => $i['condition'] ?? ($b['condition'] ?? 'Baik'),
                    'shortage_reason' => $reason !== '' ? $reason : null,
                ]);
            }
        });

        $row = DB::table('goods_receipts')->where('id', $id)->first();
        Api::audit($r, 'UPDATE', 'goods_receipts', $id, $grn, $row);

        return response()->json(['id' => $row->id, 'number' => $row->number, 'status' => $row->status, 'items' => DB::table('grn_items')->where('grn_id', $id)->get()]);
    });

    Route::delete('/goods-receipts/{id}', function (Request $r, $id) use ($recomputePoFromApprovedGrn, $reverseGrnStock) {
        if ($resp = Api::perm($r, 'goods_receipts', 'delete')) {
            return $resp;
        }
        $grn = DB::table('goods_receipts')->where('id', $id)->first();
        if (! $grn) {
            return response()->json(['error' => 'Penerimaan (GRN) tidak ditemukan'], 404);
        }
        $poStatusAfter = null;
        DB::transaction(function () use ($id, $grn, $r, $recomputePoFromApprovedGrn, $reverseGrnStock, &$poStatusAfter) {
            $grnItems = DB::table('grn_items')->where('grn_id', $id)->get();
            // reverse stock only if GRN was already approved/posted
            if (in_array(($grn->status ?? 'Approved'), ['Approved', 'Closed'], true)) {
                $reverseGrnStock($grn, $grnItems, $r->user()->id);
            }
            DB::table('grn_items')->where('grn_id', $id)->delete();
            DB::table('attachments')->where('entity_type', 'goods_receipt')->where('entity_id', $id)->delete();
            DB::table('goods_receipts')->where('id', $id)->delete();
            $poStatusAfter = $recomputePoFromApprovedGrn($grn->po_id);
        });
        Api::audit($r, 'DELETE', 'goods_receipts', $id, $grn, null);

        return ['ok' => true, 'po_status_after' => $poStatusAfter];
    });

    // ---------- Evaluations ----------
    $computeEvaluation = function ($scores) {
        $criteria = Api::setting('evaluation_criteria', []);
        $totalWeight = 0;
        foreach ($criteria as $c) {
            $totalWeight += (float) ($c['weight'] ?? 0);
        }
        if (abs($totalWeight - 100) > 0.001) {
            throw new RuntimeException("Total bobot kriteria harus 100% (saat ini {$totalWeight}%)");
        }
        $total = 0;
        foreach ($criteria as $c) {
            $name = $c['name'];
            $s = (float) ($scores[$name] ?? 0);
            if ($s < 1 || $s > 5) {
                throw new RuntimeException("Skor \"$name\" harus 1–5");
            } $total += (float) $c['weight'] * $s / 5;
        }
        $grade = $total >= 85 ? 'A' : ($total >= 70 ? 'B' : ($total >= 55 ? 'C' : 'D'));

        return ['criteria' => $criteria, 'total_score' => round($total * 100) / 100, 'grade' => $grade];
    };
    Route::get('/evaluations/criteria', function (Request $r) {
        if ($resp = Api::perm($r, 'evaluations', 'read')) {
            return $resp;
        }

        return ['criteria' => Api::setting('evaluation_criteria', []), 'grade_scale' => ['A' => '≥85 Sangat Baik', 'B' => '70–84 Baik', 'C' => '55–69 Cukup', 'D' => '<55 Kurang/Evaluasi Ulang']];
    });
    Route::get('/evaluations', function (Request $r) {
        if ($resp = Api::perm($r, 'evaluations', 'read')) {
            return $resp;
        }
        $p = Api::page($r);
        $q = DB::table('evaluations as e')->join('vendors as v', 'v.id', '=', 'e.vendor_id')->leftJoin('purchase_orders as po', 'po.id', '=', 'e.po_id');
        if ($r->query('vendor_id')) {
            $q->where('e.vendor_id', $r->query('vendor_id'));
        }
        if ($r->query('grade')) {
            $q->where('e.grade', $r->query('grade'));
        }
        $total = (clone $q)->count();
        $rows = $q->select('e.*', 'v.name as vendor_name', 'po.number as po_number')->orderByDesc('e.id')->offset($p['offset'])->limit($p['limit'])->get()->map(function ($row) {
            $row->scores = json_decode($row->scores ?: '{}', true);
            $row->criteria = json_decode($row->criteria ?: '[]', true);

            return $row;
        });

        return Api::listResponse($rows, $total, $p);
    });
    Route::post('/evaluations', function (Request $r) use ($computeEvaluation) {
        if ($resp = Api::perm($r, 'evaluations', 'create')) {
            return $resp;
        }
        $b = $r->all();
        try {
            $result = $computeEvaluation($b['scores'] ?? []);
        } catch (Throwable $e) {
            return response()->json(['error' => $e->getMessage()], 400);
        }
        $id = DB::table('evaluations')->insertGetId(['vendor_id' => $b['vendor_id'], 'po_id' => $b['po_id'] ?? null, 'rfq_id' => $b['rfq_id'] ?? null, 'evaluator_id' => $r->user()->id, 'scores' => json_encode($b['scores'] ?? []), 'criteria' => json_encode($result['criteria']), 'total_score' => $result['total_score'], 'grade' => $result['grade'], 'recommendation' => $b['recommendation'] ?? '', 'notes' => $b['notes'] ?? '', 'created_at' => now(), 'updated_at' => now()]);
        $row = DB::table('evaluations')->where('id', $id)->first();
        Api::audit($r, 'CREATE', 'evaluations', $id, null, $row);
        $row->scores = $b['scores'] ?? [];

        return response()->json($row, 201);
    });
    Route::put('/evaluations/{id}', function (Request $r, $id) use ($computeEvaluation) {
        if ($resp = Api::perm($r, 'evaluations', 'update')) {
            return $resp;
        }
        $old = DB::table('evaluations')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Evaluasi tidak ditemukan'], 404);
        }
        $b = $r->all();
        $scores = $b['scores'] ?? json_decode($old->scores ?: '{}', true);
        try {
            $result = $computeEvaluation($scores);
        } catch (Throwable $e) {
            return response()->json(['error' => $e->getMessage()], 400);
        }
        DB::table('evaluations')->where('id', $id)->update(['vendor_id' => $b['vendor_id'] ?? $old->vendor_id, 'po_id' => $b['po_id'] ?? $old->po_id, 'scores' => json_encode($scores), 'criteria' => json_encode($result['criteria']), 'total_score' => $result['total_score'], 'grade' => $result['grade'], 'recommendation' => $b['recommendation'] ?? $old->recommendation, 'notes' => $b['notes'] ?? $old->notes, 'updated_at' => now()]);
        $row = DB::table('evaluations')->where('id', $id)->first();
        Api::audit($r, 'UPDATE', 'evaluations', $id, $old, $row);
        $row->scores = json_decode($row->scores, true);

        return response()->json($row);
    });
    Route::get('/evaluations/{id}', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'evaluations', 'read')) {
            return $resp;
        } $row = DB::table('evaluations as e')->join('vendors as v', 'v.id', '=', 'e.vendor_id')->leftJoin('purchase_orders as po', 'po.id', '=', 'e.po_id')->where('e.id', $id)->select('e.*', 'v.name as vendor_name', 'po.number as po_number')->first();
        if (! $row) {
            return response()->json(['error' => 'Evaluasi tidak ditemukan'], 404);
        } $row->scores = json_decode($row->scores ?: '{}', true);
        $row->criteria = json_decode($row->criteria ?: '[]', true);

        return response()->json($row);
    });
    Route::delete('/evaluations/{id}', function (Request $r, $id) {
        if ($resp = Api::perm($r, 'evaluations', 'delete')) {
            return $resp;
        } $old = DB::table('evaluations')->where('id', $id)->first();
        if (! $old) {
            return response()->json(['error' => 'Evaluasi tidak ditemukan'], 404);
        } DB::table('evaluations')->where('id', $id)->delete();
        Api::audit($r, 'DELETE', 'evaluations', $id, $old, null);

        return ['ok' => true];
    });

    // ---------- Dashboard / Reports ----------
    Route::get('/dashboard/overview', function (Request $r) {
        if ($resp = Api::perm($r, 'dashboard', 'read')) {
            return $resp;
        }

        return response()->json(Reports::overview());
    });
    Route::get('/reports', function (Request $r) {
        if ($resp = Api::perm($r, 'reports', 'read')) {
            return $resp;
        }
        $out = [];
        foreach (Reports::defs() as $k => $v) {
            $out[] = ['key' => $k, 'title' => $v['title'], 'group' => $v['group'] ?? 'Lainnya', 'group_key' => $v['group_key'] ?? 'other'];
        }

        return response()->json($out);
    });
    $reportFilters = function (Request $r) {
        return ['from' => $r->query('from'), 'to' => $r->query('to'), 'vendor_id' => $r->query('vendor_id') ? (int) $r->query('vendor_id') : null, 'dept_id' => $r->query('dept_id') ? (int) $r->query('dept_id') : null, 'category_id' => $r->query('category_id') ? (int) $r->query('category_id') : null, 'status' => $r->query('status'), 'within_days' => $r->query('within_days')];
    };
    Route::get('/reports/{key}', function (Request $r, $key) use ($reportFilters) {
        if ($resp = Api::perm($r, 'reports', 'read')) {
            return $resp;
        } $defs = Reports::defs();
        if (! isset($defs[$key])) {
            return response()->json(['error' => 'Laporan tidak ditemukan'], 404);
        }
        $rows = Reports::run($key, $reportFilters($r));
        $columns = count($rows) ? array_keys((array) $rows[0]) : [];

        return ['key' => $key, 'title' => $defs[$key]['title'], 'columns' => $columns, 'rows' => $rows];
    });
    Route::get('/reports/{key}/export.xlsx', function (Request $r, $key) use ($reportFilters) {
        if ($resp = Api::perm($r, 'reports', 'export')) {
            return $resp;
        } $defs = Reports::defs();
        if (! isset($defs[$key])) {
            return response()->json(['error' => 'Laporan tidak ditemukan'], 404);
        }
        $rows = Reports::run($key, $reportFilters($r));
        $cols = count($rows) ? array_keys((array) $rows[0]) : ['(tidak ada data)'];
        $bin = Xlsx::build($defs[$key]['title'], $cols, $rows);

        return response($bin, 200, ['Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition' => 'attachment; filename="laporan-'.$key.'.xlsx"']);
    });
    Route::get('/reports/{key}/export.csv', function (Request $r, $key) use ($reportFilters) {
        if ($resp = Api::perm($r, 'reports', 'export')) {
            return $resp;
        } $defs = Reports::defs();
        if (! isset($defs[$key])) {
            return response()->json(['error' => 'Laporan tidak ditemukan'], 404);
        }
        $rows = Reports::run($key, $reportFilters($r));
        $cols = count($rows) ? array_keys((array) $rows[0]) : [];
        $esc = function ($v) {
            return '"'.str_replace('"', '""', (string) ($v ?? '')).'"';
        };
        $lines = [];
        $lines[] = implode(',', array_map($esc, $cols));
        foreach ($rows as $row) {
            $arr = (array) $row;
            $lines[] = implode(',', array_map(fn ($c) => $esc($arr[$c] ?? ''), $cols));
        }
        $csv = "\xEF\xBB\xBF".implode("\r\n", $lines);

        return response($csv, 200, ['Content-Type' => 'text/csv; charset=utf-8', 'Content-Disposition' => 'attachment; filename="laporan-'.$key.'.csv"']);
    });
});
