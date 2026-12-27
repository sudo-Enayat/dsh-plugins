import json
import unittest
from unittest.mock import patch
from types import SimpleNamespace as NS
import backend
import k_api


class BudgetTest(unittest.TestCase):
    def test_legacy(self):
        data = dict(key='private', active='primary', accounts={'primary': dict(token='secret', models=['old'])})
        with patch('backend.load', return_value=data), patch('backend.save'), patch('k_api.quota',return_value=[]) as q:
            b = backend.Backend(None)
            b.handle(dict(action='status'))
            result = b.handle(dict(action='status'))
            self.assertEqual(q.call_count, 1)
            self.assertNotRegex(json.dumps(result), 'private|secret|old')
            b.handle(dict(action='save',account='secondary',token='second'))
            self.assertEqual(b.handle(dict(action='select',account='secondary'))['active'],'secondary')
            q.side_effect = ValueError('secret')
            with self.assertRaisesRegex(backend.Failure,'quota_failed'):
                b.handle(dict(action='save',account='secondary',token='bad'))
            self.assertEqual(b.data['accounts']['secondary']['token'],'second')
            with self.assertRaises(backend.Failure):
                b.handle(dict(action='refresh',account='secondary'))
            self.assertTrue(b.handle(dict(action='status'))['accounts']['secondary']['stale'])
            self.assertFalse(b.handle(dict(action='forget',account='secondary'))['accounts']['secondary']['configured'])

    def test_sdk(self):
        balance = NS(quota_used=8.996,total_quota_allowed=10,refill_time=None,refill_period=1)
        api = NS(benchmarks_quota=lambda:NS(quota_balances=[balance]))
        with patch.dict('sys.modules', {('ka'+'ggle'):NS(api=api), ('ka'+'ggle.api.ka'+'ggle_api_extended'):NS(ModelProxyQuotaRefillPeriod=NS(DAILY=1))}), patch('builtins.print') as output:
            exec(k_api._QUERY,{})
        row = k_api.rows(output.call_args.args[0])[0]
        self.assertEqual(row['used'],8.996)
        self.assertEqual(row['remaining'],1.004)
