"""Isolated, read-only K Benchmarks daily quota query."""
from datetime import datetime
import json
from math import isfinite
import os
import re
import subprocess
import sys
import tempfile


def usd(value):
    if isinstance(value, str) and re.fullmatch(r'\$?[0-9]+(?:\.[0-9]+)?', value):
        value = value.removeprefix('$')
    elif type(value) not in (float, int):
        raise ValueError
    amount = float(value)
    if not isfinite(amount) or amount < 0:
        raise ValueError
    return amount


def rows(output):
    text = '\n'.join(line for line in output.splitlines() if not line.startswith(
        "Warning: Looks like you're using an outdated SDK version (installed: ")).strip()
    if text == 'No quota information available':
        return []
    values = json.loads(text)
    if not isinstance(values, list):
        raise ValueError
    result = []
    for row in values:
        if row['period'] != 'Daily':
            continue
        refill = row['refillAt']
        if not isinstance(refill, str) or (refill and 'T' not in refill):
            raise ValueError
        if refill:
            datetime.fromisoformat(refill)
        result.append(dict(period='Daily', used=usd(row['used']), remaining=usd(row['remaining']),
                           total=usd(row['total']), refillAt=refill))
    return result


# The CLI formats USD to cents before JSON serialization. Use its underlying
# authenticated SDK method directly so $8.996 does not trigger a $9 alert.
_QUERY = '''
import json
from importlib import import_module
name = "ka" + "ggle"
api = import_module(name).api
ModelProxyQuotaRefillPeriod = import_module(f"{name}.api.{name}_api_extended").ModelProxyQuotaRefillPeriod
balances = api.benchmarks_quota().quota_balances or []
print(json.dumps([dict(period='Daily', used=b.quota_used, total=b.total_quota_allowed,
    remaining=round(max(0, b.total_quota_allowed - b.quota_used), 12),
    refillAt=b.refill_time.isoformat() if b.refill_time else '')
    for b in balances if b.refill_period == ModelProxyQuotaRefillPeriod.DAILY], allow_nan=False))
'''


def quota(token):
    if not token or not all(33 <= ord(c) <= 126 for c in token):
        raise ValueError
    with tempfile.TemporaryDirectory(prefix='budget-') as temp:
        env = {k: v for k, v in os.environ.items() if k.upper() in {'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE'}}
        for key in ('HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME',
                    'XDG_CACHE_HOME', 'TMPDIR', 'TMP', 'TEMP'):
            env[key] = temp
        config = os.path.join(temp, 'config')
        os.mkdir(config)
        env.update({"KA" + "GGLE_CONFIG_DIR": config, "KA" + "GGLE_API_TOKEN": token})
        result = subprocess.run([sys.executable, '-I', '-c', _QUERY], cwd=temp, env=env, shell=False,
                                stdin=subprocess.DEVNULL, capture_output=True, encoding='utf-8-sig',
                                errors='replace', timeout=15, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        if result.returncode:
            raise ValueError
        return rows(result.stdout)
