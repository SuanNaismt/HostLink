<?php
// HostLink adapter for the SWAPIDC and VHMS EP_Agent callback interface.

function EP_Agent_ConfigOptions()
{
    return [
        'HostLink 套餐编码' => ['Type' => 'text', 'Size' => '24'],
        '首次开通天数' => ['Type' => 'text', 'Size' => '6', 'Description' => '业务未提供到期日时使用'],
    ];
}

function hostlink_legacy_request(array $params, string $path, ?array $body = null): array
{
    $base = trim((string) ($params['serverdomain'] ?? ''));
    if ($base === '') {
        $base = trim((string) ($params['serverport'] ?? ''));
    }
    $url = parse_url($base);
    if (!$url || ($url['scheme'] ?? null) !== 'https' || empty($url['host'])
        || isset($url['user']) || isset($url['pass']) || isset($url['query']) || isset($url['fragment'])) {
        throw new RuntimeException('请在接口设置填写 HostLink 的完整 HTTPS 地址');
    }
    $base = rtrim($base, '/');
    if (substr($base, -7) !== '/api/v1') {
        $base .= '/api/v1';
    }
    $token = trim((string) ($params['serverpassword'] ?? ''));
    if (!preg_match('/^hl_[A-Za-z0-9_-]{43}$/D', $token)) {
        throw new RuntimeException('接口密码应填写 HostLink 对接账户的 API 令牌');
    }
    if (!function_exists('curl_init')) {
        throw new RuntimeException('需要启用 PHP cURL 扩展');
    }
    $curl = curl_init($base . $path);
    try {
        curl_setopt_array($curl, [
            CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 55,
            CURLOPT_FOLLOWLOCATION => false, CURLOPT_SSL_VERIFYHOST => 2, CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token, 'Content-Type: application/json'],
        ]);
        $ca = ini_get('curl.cainfo');
        if ($ca) {
            curl_setopt($curl, CURLOPT_CAINFO, $ca);
        }
        if ($body !== null) {
            curl_setopt($curl, CURLOPT_POSTFIELDS, json_encode((object) $body, JSON_THROW_ON_ERROR));
        }
        $raw = curl_exec($curl);
        $status = curl_getinfo($curl, CURLINFO_HTTP_CODE);
    } finally {
        curl_close($curl);
    }
    if ($raw === false) {
        throw new RuntimeException('连接 HostLink 失败，请检查地址、网络与 TLS 证书');
    }
    $data = json_decode($raw, true);
    if ($status < 200 || $status >= 300 || !is_array($data)) {
        throw new RuntimeException($data['message'] ?? 'HostLink 返回 HTTP ' . $status);
    }
    return $data;
}

function hostlink_legacy_ref(array $params): string
{
    $username = trim((string) ($params['username'] ?? ''));
    if (!preg_match('/^[A-Za-z0-9][A-Za-z0-9._-]{2,60}$/D', $username)) {
        throw new RuntimeException('请为业务分配有效且唯一的账号名');
    }
    return 'ep-' . strtolower($username);
}

function hostlink_legacy_expiry(array $params, bool $canUseDefault): string
{
    $value = $params['new_due_time'] ?? $params['nextduedate'] ?? $params['due_time'] ?? null;
    $expires = is_numeric($value) ? (int) $value : strtotime((string) $value);
    if (!$expires && $canUseDefault) {
        $days = filter_var($params['configoption2'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 3650]]);
        $expires = $days ? time() + $days * 86400 : null;
    }
    if (!$expires || $expires <= time()) {
        throw new RuntimeException('请提供有效的未来到期时间');
    }
    return gmdate('Y-m-d\TH:i:s\Z', $expires);
}

function hostlink_legacy_result(array $params): string
{
    return empty($params['serverdomain']) ? '成功' : 'success';
}

function EP_Agent_AdminLink($params)
{
    try {
        hostlink_legacy_request($params, '/plans');
        return '账号正常';
    } catch (Throwable $error) {
        return $error->getMessage();
    }
}

function EP_Agent_CheckName($params)
{
    try {
        hostlink_legacy_ref($params);
        return 'success';
    } catch (Throwable $error) {
        return 'failed';
    }
}

function EP_Agent_CreateAccount($params)
{
    try {
        hostlink_legacy_request($params, '/services', [
            'externalId' => hostlink_legacy_ref($params),
            'planCode' => trim((string) ($params['configoption1'] ?? '')),
            'domain' => $params['domain'] ?? '',
            'expiresAt' => hostlink_legacy_expiry($params, true),
        ]);
        return hostlink_legacy_result($params);
    } catch (Throwable $error) {
        return $error->getMessage();
    }
}

function hostlink_legacy_action(array $params, string $action): string
{
    try {
        $ref = rawurlencode(hostlink_legacy_ref($params));
        $body = [];
        if ($action === 'renew') {
            $body['expiresAt'] = hostlink_legacy_expiry($params, false);
        } elseif ($action === 'replan') {
            $body['planCode'] = trim((string) ($params['configoption1'] ?? ''));
        } elseif ($action === 'password') {
            $body['password'] = $params['password'] ?? '';
        }
        hostlink_legacy_request($params, '/services/' . $ref . '/' . $action, $body);
        return hostlink_legacy_result($params);
    } catch (Throwable $error) {
        return $error->getMessage();
    }
}

function EP_Agent_ChangePackage($params) { return hostlink_legacy_action($params, 'replan'); }
function EP_Agent_SuspendAccount($params) { return hostlink_legacy_action($params, 'suspend'); }
function EP_Agent_UnsuspendAccount($params) { return hostlink_legacy_action($params, 'resume'); }
function EP_Agent_ChangePassword($params) { return hostlink_legacy_action($params, 'password'); }
function EP_Agent_TerminateAccount($params) { return hostlink_legacy_action($params, 'terminate'); }
function EP_Agent_RenewAccount($params) { return hostlink_legacy_action($params, 'renew'); }

function EP_Agent_ClientArea($params)
{
    $content = '<p>请在 HostLink 账户中心查看主机凭据。</p>';
    try {
        $credentials = hostlink_legacy_request($params, '/services/' . rawurlencode(hostlink_legacy_ref($params)) . '/credentials');
        if (isset($credentials['panelUrl']) && preg_match('~^https://~i', $credentials['panelUrl'])) {
            $url = htmlspecialchars($credentials['panelUrl'], ENT_QUOTES, 'UTF-8');
            $content = '<p><a href="' . $url . '" target="_blank" rel="noopener noreferrer">打开 EasyPanel</a></p>' . $content;
        }
    } catch (Throwable $error) {
        // The client area can still render before the site is provisioned.
    }
    return empty($params['serverdomain']) ? ['title' => 'HostLink', 'content' => $content] : $content;
}
