"""旧版联调工具，仅用于公开属性及临时用户授权。设备 Token 模式无需运行。"""
import argparse
import getpass
import ipaddress
import json
import time
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid


class BindingError(ValueError):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def request(origin, key, path, data=None):
    req = urllib.request.Request(origin + path,
        data=None if data is None else json.dumps(data).encode(),
        headers={'X-Authorization': 'ApiKey ' + key, 'Content-Type': 'application/json'})
    with urllib.request.build_opener(NoRedirect).open(req, timeout=10) as reply:
        raw = reply.read()
        return json.loads(raw) if raw.strip() else None


def secret(prompt):
    if not sys.stdin.isatty():
        raise BindingError("请在交互终端输入密钥")
    value = getpass.getpass(prompt).strip()
    if not 1 <= len(value) <= 1024 or any(not 33 <= ord(c) <= 126 for c in value):
        raise BindingError("需要不带前缀的单个 API Key")
    return value


def temporary_key(origin, admin, info):
    customer = str(uuid.UUID(info['customerId']['id']))
    scope = request(origin, admin, '/api/customer/' + customer + '/devices?pageSize=2&page=0')
    if scope.get('totalElements') != 1 or scope['data'][0]['id'] != info['id']:
        raise BindingError('请使用只包含目标设备的独立测试客户')
    value = secret('该临时客户的限时 API Key（不要输入管理 Key 或 MQTT Token）: ')
    if value == admin or len(value) > 256 or '|' in value:
        raise BindingError('授权格式或来源不符合要求')
    user = request(origin, value, '/api/auth/user')
    if user.get('authority') != 'CUSTOMER_USER' or user['customerId']['id'] != customer:
        raise BindingError('不属于目标客户')
    target = request(origin, value, '/api/device/' + info['id']['id'])
    if target.get('id') != info['id']:
        raise BindingError('目标设备不可读')
    return value


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--web', required=True, help='HTTP 测试入口 IPv4:端口')
    target = p.add_mutually_exclusive_group(required=True)
    target.add_argument('--uuid', type=uuid.UUID)
    target.add_argument('--device-name', help='平台设备精确名称，仅用于 --publish')
    p.add_argument('--publish', action='store_true', help='查询并确认目标后更新共享属性')
    mode = p.add_mutually_exclusive_group()
    mode.add_argument('--test-grant', action='store_true', help='附带单设备临时客户授权，开发测试专用')
    mode.add_argument('--clear-grant', action='store_true', help='只清空临时授权共享字段，仍需在平台撤销 Key')
    args = p.parse_args()
    host, _, port = args.web.partition(':')
    port = int(port)
    if not 1 <= port <= 65535:
        p.error('端口范围 1–65535')
    host = str(ipaddress.IPv4Address(host))
    origin = f'http://{host}:{port}'
    device = str(args.uuid)
    if not args.publish and not args.uuid:
        p.error('离线预览需要 --uuid')
    if (args.test_grant or args.clear_grant) and not args.publish:
        p.error('临时授权操作需要 --publish')
    name = ''
    version = 1
    if args.publish:
        print('目标测试平台', origin)
        admin = secret('有权管理目标设备属性的 API Key: ')
        path = '/api/device/' + device if args.uuid else (
            '/api/tenant/devices?' + urllib.parse.urlencode({'deviceName': args.device_name}))
        info = request(origin, admin, path)
        actual = str(uuid.UUID(info['id']['id']))
        name = info['name']
        if (args.uuid and device != actual) or (args.device_name and args.device_name != name):
            raise BindingError('读取的设备与指定目标不符')
        device = actual
        root = '/api/plugins/telemetry/DEVICE/' + device
    data = dict(app_device_uuid=device, app_api_host=host, app_api_port=port,
                app_api_tls=False, app_device_name=name, app_binding_version=version)
    if not args.publish:
        print(json.dumps(data, indent=2))
        return

    fields = set(data) | {'app_api_key'}

    def read():
        path = root + '/values/attributes/SHARED_SCOPE?keys=' + ','.join(sorted(fields))
        return {a['key']: a['value'] for a in request(origin, admin, path) if a['key'] in fields}

    previous = read()
    public = {k: v for k, v in previous.items() if k in data}
    print('现有公开绑定字段', json.dumps(public, ensure_ascii=False))
    version = public.get('app_binding_version', 0)
    if args.clear_grant:
        if not previous.get('app_api_key'):
            print('授权字段已经为空，仍需在平台撤销旧 Key')
            return
        patch = {'app_api_key': ''}
        print('仅清空 app_api_key，仍需在平台撤销旧 Key')
    else:
        if type(version) is not int or not 0 <= version < 2147483647:
            raise BindingError('现有绑定版本异常，未写入')
        data['app_binding_version'] = version
        if version and public == data and not args.test_grant:
            print('配置一致，未写入')
            return
        if len(name.encode()) > 96:
            raise BindingError('设备名称超过 96 字节')
        data['app_binding_version'] += 1
        print('将写入公开字段', json.dumps(data, ensure_ascii=False))
        patch = data.copy()
        if args.test_grant:
            print('另写入临时客户授权。HTTP 和共享属性可见，仅限隔离测试。请先在平台限制 Key 有效期。')
        elif previous.get('app_api_key'):
            print('公开绑定已变化，同时清空旧授权字段，请另行撤销旧 Key')
            patch['app_api_key'] = ''
    if input('键入完整设备 UUID 确认本次写入: ').strip() != device:
        print('已取消，未写入')
        return
    if args.test_grant:
        value = temporary_key(origin, admin, info)
        until = int(time.time()) + 3600
        patch['app_api_key'] = '|'.join((device, host, str(port), str(version + 1), str(until), value))
    if read() != previous:
        raise BindingError('目标已变化，未写入')
    request(origin, admin, root + '/attributes/SHARED_SCOPE', patch)
    if read() != {**previous, **patch}:
        raise BindingError('写入后回读不符，请人工核对，勿盲目重试')
    print('共享属性已核对。未发送设备命令。')


if __name__ == '__main__':
    try:
        main()
    except urllib.error.HTTPError as exc:
        sys.exit(f'ThingsBoard HTTP {exc.code}，请核对权限及目标')
    except BindingError as exc:
        sys.exit('操作中止。' + str(exc))
    except (ValueError, OSError, EOFError, KeyError, TypeError, IndexError) as exc:
        sys.exit('操作中止，请核对参数及平台状态。' + type(exc).__name__)
