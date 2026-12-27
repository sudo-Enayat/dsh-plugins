"""Serial quota-only worker. No inference credentials or local HTTP listener."""
import json
import os
from pathlib import Path
import secrets
import sys
import time
from datetime import datetime, timezone

sys.path.insert(0, str(Path(__file__).resolve().parent))
import k_api
from vault import load, save

SLOTS = ('primary', 'secondary')


class Failure(Exception):
    pass


class Backend:
    def __init__(self, path):
        self.path = path
        try:
            self.data = load(path) or {'active': 'primary', 'accounts': {}}
        except Exception:
            raise Failure('storage_failed') from None
        self.cache = {}

    def fetch(self, token):
        try:
            rows = k_api.quota(token)
            return dict(quota=rows, stale=False, checkedAt=datetime.now(timezone.utc).isoformat())
        except Exception:
            raise Failure('quota_failed') from None

    def handle(self, req):
        action = req.get('action')
        active = self.data['active']
        accounts = self.data['accounts'].copy()
        slot = req.get('account')
        if action in ('save', 'forget', 'select', 'refresh'):
            if slot not in SLOTS:
                raise Failure('invalid_account')
            if action == 'save':
                token = req.get('token')
                if not isinstance(token, str) or not token.strip():
                    raise Failure('invalid_token')
                token = token.strip()
                info = self.fetch(token)
                accounts[slot] = dict(token=token, ledger_id=secrets.token_hex(16))
                if active not in accounts:
                    active = slot
            elif action == 'forget':
                accounts.pop(slot, None)
            elif slot not in accounts:
                raise Failure('account_not_configured')
            elif action == 'select':
                active = slot
            if action != 'refresh':
                updated = dict(self.data, active=active, accounts=accounts)
                try:
                    save(self.path, updated)
                except Exception:
                    raise Failure('storage_failed') from None
                self.data = updated
                if action == 'save':
                    self.cache[slot] = (time.monotonic(), info)
                if action == 'forget':
                    self.cache.pop(slot, None)
        elif action not in ('status', 'check'):
            raise Failure('unknown_action')

        target = slot if action == 'refresh' else active
        stamp, old = self.cache.get(target, (float('-inf'), {}))
        age = time.monotonic() - stamp
        if target in accounts and (action in ('refresh', 'select') or age >= (2 if action == 'check' else 9)):
            try:
                info = self.fetch(accounts[target]['token'])
            except Failure:
                self.cache[target] = (time.monotonic(), dict(quota=[], stale=True, checkedAt=old.get('checkedAt')))
                if action == 'refresh':
                    raise
            else:
                self.cache[target] = (time.monotonic(), info)
        result = {}
        for name in SLOTS:
            stamp, info = self.cache.get(name, (0, dict(quota=[], checkedAt=None, stale=False)))
            if time.monotonic() - stamp > 60 and info['checkedAt']:
                info = dict(info, stale=True, quota=[])
            result[name] = dict(configured=name in accounts, **info)
        return dict(active=active, accounts=result)


if __name__ == '__main__':
    sys.stdin.reconfigure(encoding='utf-8')
    backend = None
    for line in sys.stdin:
        ident = None
        try:
            req = json.loads(line)
            ident = req['id']
            if backend is None:
                backend = Backend(Path(os.environ['LOCALAPPDATA']) / 'ModelCostTracker' / 'vault.json')
            reply = dict(id=ident, result=backend.handle(req))
        except Failure as error:
            reply = dict(id=ident, error=str(error))
        except Exception:
            reply = dict(id=ident, error='internal_error')
        print(json.dumps(reply, allow_nan=False), flush=True)
