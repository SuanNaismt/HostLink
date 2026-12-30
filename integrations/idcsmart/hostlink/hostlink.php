<?php

function hostlink_MetaData()
{
    return ['DisplayName' => 'HostLink 虚拟主机', 'APIVersion' => '1.1', 'version' => '1.0.0'];
}

function hostlink_ConfigOptions()
{
    return [
        ['key' => 'hostlink_plan', 'name' => 'HostLink 套餐编码', 'type' => 'text',
            'description' => '例如 hk-starter'],
        ['key' => 'hostlink_suffix', 'name' => '默认站点域名后缀', 'type' => 'text',
            'description' => '例如 sites.example.com。未提供购买域名时使用 hl-业务ID.后缀'],
    ];
}

function hostlink_request($params, $method, $path, $body = null)
{
    $address = trim((string) ($params['server_ip'] ?? ''));
    $token = trim((string) ($params['server_password'] ?? ''));
    if ($address !== '' && strpos($address, '://') === false) {
        $address = 'https://' . $address;
    }
    $base = parse_url($address);
    if (!$base || ($base['scheme'] ?? '') !== 'https' || empty($base['host'])
        || isset($base['user']) || isset($base['pass']) || isset($base['query']) || isset($base['fragment'])
        || !in_array(rtrim($base['path'] ?? '', '/'), ['', '/api/v1'], true)) {
        throw new RuntimeException('请在接口 IP 地址中填写 HostLink HTTPS 地址');
    }
    if (!preg_match('/^hl_[A-Za-z0-9_-]{43}$/D', $token)) {
        throw new RuntimeException('请在接口密码中填写 HostLink 分销商令牌');
    }
    if (!function_exists('curl_init')) {
        throw new RuntimeException('需要启用 PHP cURL 扩展');
    }
    $port = $base['port'] ?? ($params['server_port'] ?? '');
    $origin = 'https://' . $base['host'] . ($port ? ':' . (int) $port : '');
    $curl = curl_init($origin . '/api/v1' . $path);
    try {
        $headers = ['Authorization: Bearer ' . $token, 'Accept: application/json'];
        curl_setopt_array($curl, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 65,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $caFile = ini_get('curl.cainfo');
        if (is_string($caFile) && $caFile !== '') {
            curl_setopt($curl, CURLOPT_CAINFO, $caFile);
        }
        if ($body !== null) {
            $headers[] = 'Content-Type: application/json';
            curl_setopt($curl, CURLOPT_POSTFIELDS, json_encode((object) $body, JSON_THROW_ON_ERROR));
        }
        curl_setopt($curl, CURLOPT_HTTPHEADER, $headers);
        $raw = curl_exec($curl);
        $status = (int) curl_getinfo($curl, CURLINFO_HTTP_CODE);
        if ($raw === false) {
            throw new RuntimeException('无法连接 HostLink，请检查地址、网络和 TLS 证书');
        }
    } finally {
        curl_close($curl);
    }
    $data = json_decode($raw, true);
    if ($status < 200 || $status >= 300) {
        throw new RuntimeException($data['message'] ?? ('HostLink 请求失败（HTTP ' . $status . '）'));
    }
    if (!is_array($data)) {
        throw new RuntimeException('HostLink 返回的数据格式不正确');
    }
    return $data;
}

function hostlink_TestLink($params)
{
    try {
        hostlink_request($params, 'GET', '/plans');
        return ['status' => 200, 'data' => ['server_status' => 1]];
    } catch (RuntimeException $error) {
        return ['status' => 200, 'data' => ['server_status' => 0, 'msg' => $error->getMessage()]];
    }
}

function hostlink_reference($params)
{
    $id = (string) ($params['hostid'] ?? '');
    if (!preg_match('/^[1-9][0-9]{0,17}$/D', $id)) {
        throw new RuntimeException('模块缺少有效的业务 ID（hostid）');
    }
    return 'mf-' . $id;
}

function hostlink_expiration($params)
{
    $value = $params['new_due_time'] ?? $params['nextduedate'] ?? $params['due_time'] ?? null;
    if ($value === null && class_exists('app\common\model\HostModel')) {
        $host = (new \app\common\model\HostModel())->where('id', $params['hostid'])->find();
        $value = $host['due_time'] ?? $host['nextduedate'] ?? null;
    }
    if (is_int($value) || (is_string($value) && preg_match('/^[0-9]{9,10}$/D', $value))) {
        $time = (int) $value;
    } elseif (is_string($value) && preg_match('/^\d{4}-\d{2}-\d{2}(?:[ T].*)?$/D', $value)) {
        $time = strtotime($value);
    } else {
        $time = false;
    }
    if ($time === false || $time <= time()) {
        throw new RuntimeException('财务回调缺少有效的到期时间，请检查业务到期字段');
    }
    return gmdate('Y-m-d\TH:i:s\Z', $time);
}

function hostlink_CreateAccount($params)
{
    try {
        $reference = hostlink_reference($params);
        $settings = $params['configoptions'] ?? [];
        $domain = trim((string) ($params['domain'] ?? $params['customfields']['domain'] ?? ''));
        if ($domain === '') {
            $suffix = trim((string) ($settings['hostlink_suffix'] ?? ''), " \t\n\r\0\x0B.");
            if ($suffix === '') {
                throw new RuntimeException('请填写主机域名或配置商品的默认站点域名后缀');
            }
            $domain = 'hl-' . substr($reference, 3) . '.' . $suffix;
        }
        hostlink_request($params, 'POST', '/services', [
            'externalId' => $reference,
            'domain' => $domain,
            'planCode' => trim((string) ($settings['hostlink_plan'] ?? '')),
            'expiresAt' => hostlink_expiration($params),
        ]);
        return 'ok';
    } catch (Throwable $error) {
        return ['status' => 'error', 'msg' => $error instanceof RuntimeException ? $error->getMessage() : 'HostLink 开通回调失败'];
    }
}

function hostlink_action($params, $action)
{
    try {
        $reference = hostlink_reference($params);
        $payload = $action === 'renew' ? ['expiresAt' => hostlink_expiration($params)] : [];
        hostlink_request($params, 'POST', '/services/' . rawurlencode($reference) . '/' . $action, $payload);
        return ['status' => 'success', 'msg' => 'HostLink 操作成功'];
    } catch (Throwable $error) {
        return ['status' => 'error', 'msg' => $error instanceof RuntimeException ? $error->getMessage() : 'HostLink 生命周期回调失败'];
    }
}

function hostlink_SuspendAccount($params)
{
    return hostlink_action($params, 'suspend');
}

function hostlink_UnsuspendAccount($params)
{
    return hostlink_action($params, 'resume');
}

function hostlink_TerminateAccount($params)
{
    return hostlink_action($params, 'terminate');
}

function hostlink_Renew($params)
{
    return hostlink_action($params, 'renew');
}

function hostlink_RenewAccount($params)
{
    return hostlink_Renew($params);
}
