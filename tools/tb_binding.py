"""M1-04. Print public attributes by default. No RPC or MQTT traffic."""
import argparse
import getpass
import ipaddress
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid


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
        raise ValueError("请在交互终端输入密钥")
    value = getpass.getpass(prompt).strip()
    if not 1 <= len(value) <= 1024 or any(not 33 <= ord(c) <= 126 for c in value):
        raise ValueError("需要不带前缀的单个 API Key")
    return value


def make_qr(path, origin, device):
    import qrcode
    key = secret('仅该设备的客户 API Key（不要填管理员 Key 或 MQTT Token）: ')
    payload = dict(type='wx-iot-control/v1', origin=origin, uuid=device, key=key)
    image = qrcode.make(json.dumps(payload, separators=(',', ':')))
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as out:
        image.save(out, format="PNG")
    print('已生成私密授权码。请离线展示，勿入库或放入公开证据。')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--web', required=True, help='HTTP 测试入口 IPv4:端口')
    target = p.add_mutually_exclusive_group(required=True)
    target.add_argument('--uuid', type=uuid.UUID)
    target.add_argument('--device-name', help='平台设备精确名称，仅用于 --publish')
    mode = p.add_mutually_exclusive_group()
    mode.add_argument('--publish', action='store_true', help='查询并确认目标后更新共享属性')
    mode.add_argument('--qr', metavar='PRIVATE.png', help='离线生成授权二维码')
    args = p.parse_args()
    host, _, port = args.web.partition(':')
    port = int(port)
    if not 1 <= port <= 65535:
        p.error('端口范围 1–65535')
    host = str(ipaddress.IPv4Address(host))
    origin = f'http://{host}:{port}'
    device = str(args.uuid)
    if not args.publish and not args.uuid:
        p.error('离线预览或生成二维码需要 --uuid')
    if args.qr:
        return make_qr(args.qr, origin, device)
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
            raise ValueError('读取的设备与指定目标不符')
        device = actual
        root = '/api/plugins/telemetry/DEVICE/' + device
    data = dict(app_device_uuid=device, app_api_host=host, app_api_port=port,
                app_api_tls=False, app_device_name=name, app_binding_version=version)
    if not args.publish:
        print(json.dumps(data, indent=2))
        return

    def read():
        path = root + '/values/attributes/SHARED_SCOPE?keys=' + ','.join(data)
        return {a['key']: a['value'] for a in request(origin, admin, path) if a['key'] in data}

    previous = read()
    print('现有公开绑定字段', json.dumps(previous, ensure_ascii=False))
    version = previous.get('app_binding_version', 0)
    if type(version) is not int or not 0 <= version < 2147483647:
        raise ValueError('现有绑定版本异常，未写入')
    data['app_binding_version'] = version
    if version and previous == data:
        print('配置一致，未写入')
        return
    data['app_binding_version'] += 1
    print('将写入', json.dumps(data, ensure_ascii=False))
    if input('键入完整设备 UUID 确认本次写入: ').strip() != device:
        print('已取消，未写入')
        return
    if read() != previous:
        raise ValueError('目标已变化，未写入')
    request(origin, admin, root + '/attributes/SHARED_SCOPE', data)
    if read() != data:
        raise ValueError('写入后回读不符，请人工核对，勿盲目重试')
    print('共享属性已核对。未发送设备命令。')


if __name__ == '__main__':
    try:
        main()
    except urllib.error.HTTPError as exc:
        sys.exit(f'ThingsBoard HTTP {exc.code}，请核对权限及目标')
    except ImportError:
        sys.exit('生成二维码需 Python qrcode[pil]')
    except (ValueError, OSError, EOFError, KeyError, TypeError) as exc:
        sys.exit('操作中止，请核对参数、文件及平台状态。' + type(exc).__name__)
