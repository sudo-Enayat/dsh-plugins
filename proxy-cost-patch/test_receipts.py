import json
import threading
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from proxy_costs import install_receipt_handler, priced_usage

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        raw = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.headers.get('X-Test-Worker'):
            result = []
            def worker():
                result.append(priced_usage(raw, 'any-new-model'))
            context = copy_context()
            thread = threading.Thread(target=context.run, args=(worker,))
            thread.start()
            thread.join()
            usage = result[0]
        else:
            usage = priced_usage(raw, self.headers.get('X-Test-Model') or 'any-new-model', allow_estimate=bool(self.headers.get('X-Test-Model')))
        # A second normalization must not overwrite missing cost as a reported zero.
        priced_usage(usage, 'any-new-model')
        body = json.dumps(usage).encode()
        self.send_response(200)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

install_receipt_handler(Handler)
install_receipt_handler(Handler)

class ReceiptTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f'http://127.0.0.1:{cls.server.server_port}/v1'

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def send(self, raw, worker=False, model=''):
        request_id = str(uuid.uuid4())
        body = json.dumps(raw).encode()
        req = Request(self.base + '/chat/completions', body, {'X-DSH-Billing-Receipt': request_id, 'Content-Type': 'application/json', 'X-Test-Worker': 'yes' if worker else '', 'X-Test-Model': model})
        with urlopen(req) as response:
            response.read()
        return request_id

    def get(self, request_id):
        with urlopen(self.base + '/_dsh/billing/' + request_id) as response:
            self.assertEqual(response.headers['Cache-Control'], 'no-store')
            return json.load(response)

    def test_nano_cost_and_repeat_read(self):
        request_id = self.send({'input_tokens':353, 'output_tokens':5, 'cost':{'input_tokens_cost_nanodollars':706000, 'output_tokens_cost_nanodollars':50000}})
        receipt = self.get(request_id)
        self.assertEqual(receipt['totalUsd'], .000756)
        self.assertEqual(receipt['requestId'], request_id)
        self.assertEqual(self.get(request_id), receipt)

    def test_cache_zero_requires_explicit_value(self):
        for v in (None, False, -1, 'invalid', 0, 32):
            receipt = self.get(self.send({'input_tokens':100,'cost':0.01,'input_tokens_details':{'cached_tokens':v}}))
            if type(v) is int and v >= 0:
                self.assertEqual(receipt['cacheReadTokens'], v)
            else:
                self.assertNotIn('cacheReadTokens', receipt)

    def test_missing_vs_zero(self):
        request_id = self.send({'input_tokens':1000})
        with self.assertRaises(HTTPError) as error:
            self.get(request_id)
        self.assertEqual(error.exception.code, 404)
        zero = self.get(self.send({'cost':0}))
        self.assertEqual(zero['totalUsd'], 0)
        self.assertEqual(zero['source'], 'upstream_reported')

    def test_stream_worker_context_propagation(self):
        request_id = self.send({'cost': {'input_tokens_cost_nanodollars': 706000, 'output_tokens_cost_nanodollars': 50000}}, worker=True)
        self.assertEqual(self.get(request_id)['totalUsd'], .000756)

    def test_estimated_receipt_has_normal_shape(self):
        receipt = self.get(self.send({'input_tokens': 350, 'output_tokens': 6}, model='openai/gpt-6.1-sol'))
        self.assertEqual(receipt['source'], 'upstream_reported')
        self.assertAlmostEqual(receipt['totalUsd'], 0.00076)
        self.assertEqual(set(receipt), {'version', 'requestId', 'source', 'currency', 'totalUsd'})

    def test_concurrent_requests_are_isolated(self):
        def call(value):
            request_id = self.send({'cost': value})
            return self.get(request_id)['totalUsd']
        with ThreadPoolExecutor(max_workers=8) as pool:
            self.assertEqual(list(pool.map(call, range(12))), list(range(12)))

if __name__ == '__main__':
    unittest.main()
