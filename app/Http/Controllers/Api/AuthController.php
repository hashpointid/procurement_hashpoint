<?php
namespace App\Http\Controllers\Api;
use App\Http\Controllers\Controller;
use App\Models\User;
use App\Support\Api;
use App\Support\Jwt;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;

class AuthController extends Controller {
    private function userPayload(User $user): array {
        $perms = Api::permissionMatrix()[$user->role] ?? (Api::defaultPermissions()[$user->role] ?? []);
        return [
            'id'=>$user->id,'name'=>$user->name,'email'=>$user->email,'role'=>$user->role,
            'dept_id'=>$user->dept_id,'position'=>$user->position,'avatar_path'=>$user->avatar_path,
            'permissions' => $perms,
        ];
    }

    public function login(Request $r) {
        $email = strtolower(trim((string)$r->input('email')));
        $user = User::where('email', $email)->first();
        if (!$user || !$user->is_active || !Hash::check((string)$r->input('password'), $user->password)) {
            return response()->json(['error' => 'Email atau password salah'], 401);
        }
        $token = Jwt::sign(['sub' => $user->id, 'role' => $user->role, 'email' => $user->email]);
        return ['token' => $token, 'user' => $this->userPayload($user)];
    }
    public function me(Request $r) {
        $u = $r->user();
        return $this->userPayload($u);
    }
    public function logout() { return ['ok'=>true]; }
}
