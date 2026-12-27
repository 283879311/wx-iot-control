"""No network, API credentials or radio. Simulate the ThingsBoard operator."""
import contextlib
import importlib.util
import io
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("operator_tool", Path(__file__).resolve().parents[1] / 'tools/tb_binding.py')
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)
device = '11111111-1111-4111-8111-111111111111'
customer = '22222222-2222-4222-8222-222222222222'
info = dict(id=dict(id=device), name='Example', customerId=dict(id=customer))
attributes = {'data': 'preserve me'}
writes = []
role = 'CUSTOMER_USER'
count = 1


def mock(origin, key, path, data=None):
    assert origin == 'http://192.0.2.27:8100'
    if path == '/api/auth/user':
        assert key == 'test-only'
        return dict(authority=role, customerId=info['customerId'])
    if path == '/api/device/' + device:
        return info
    assert key == 'admin-fixture'
    if path.startswith('/api/customer/' + customer + '/devices?'):
        return dict(totalElements=count, data=[info])
    assert path.startswith('/api/plugins/telemetry/DEVICE/' + device + '/')
    if data is None:
        return [dict(key=k, value=v) for k, v in attributes.items()]
    assert path.endswith('/attributes/SHARED_SCOPE')
    writes.append(data)
    attributes.update(data)


def run(*mode, confirm=device):
    argv = ['tool', '--web', '192.0.2.27:8100', '--uuid', device, '--publish', *mode]
    out = io.StringIO()
    with patch.object(tool.sys, 'argv', argv), patch.object(tool, 'request', mock), \
         patch.object(tool, 'secret', side_effect=['admin-fixture', 'test-only']), \
         patch('builtins.input', return_value=confirm), patch.object(tool.time, 'time', return_value=1999996400), \
         contextlib.redirect_stdout(out):
        try:
            tool.main()
        finally:
            assert all(x not in out.getvalue() for x in ('admin-fixture', 'test-only'))


run('--test-grant', confirm='cancel')
assert not writes
for count, role in [(2, 'CUSTOMER_USER'), (1, 'TENANT_ADMIN')]:
    try:
        run('--test-grant')
    except tool.BindingError:
        pass
    else:
        raise AssertionError('unexpected scope allowed')
    assert not writes
role = 'CUSTOMER_USER'
run('--test-grant')
assert len(writes) == 1 and len(writes[0]) == 7
assert attributes['app_api_key'] == device + '|192.0.2.27|8100|1|2000000000|test-only'
run()
assert len(writes) == 1
run('--clear-grant')
assert writes[-1] == {'app_api_key': ''} and attributes['data'] == 'preserve me'
run('--clear-grant')
assert len(writes) == 2
print('PASS M1-05 grant, scope, redaction, cancellation and clear')
