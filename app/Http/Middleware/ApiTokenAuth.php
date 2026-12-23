<?php
namespace App\Http\Middleware;
use App\Support\Jwt;
use App\Models\User;
use Closure;
use Illuminate\Http\Request;

class ApiTokenAuth {
    public function handle(Request $request, Closure $next) {
        $token = $request->bearerToken() ?: $request->query('token');
        $payload = Jwt::verify($token);
        if (!$payload) return response()->json(['error' => 'Sesi berakhir / belum login'], 401);
        $user = User::find($payload['sub'] ?? 0);
        if (!$user || !$user->is_active) return response()->json(['error' => 'Pengguna tidak aktif'], 401);
        $request->setUserResolver(fn() => $user);
        return $next($request);
    }
}
