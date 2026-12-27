"""Upstream-reported USD cost for both API protocols.

Missing or malformed monetary metadata => cost 0, with ONE explicit exception:
streamed /v1/responses calls for the models in ESTIMATED_PRICES. K's proxy
omits usage.cost from streamed response.completed events (verified: the
non-streamed body and both Chat modes include it; responses.retrieve is 404).
Those calls opt in with allow_estimate=True. The computed cost is sent to the
client in exactly the same shape as a real upstream cost (receipt source
'upstream_reported'), so the unchanged Harness plugin accepts it. Only the
K log marks it, via the 'estimated' flag returned to the proxy.
"""
import math
import json
import re
import time
import threading
from contextvars import ContextVar
from collections import OrderedDict
from collections.abc import Mapping
from urllib.parse import urlsplit

_RECEIPT_ID = ContextVar('dsh_billing_receipt', default=None)
_RECEIPTS = OrderedDict()
_RECEIPT_LOCK = threading.Lock()
_RECEIPT_PATTERN = re.compile(r'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$')


def install_receipt_handler(handler_class):
    """Add a bounded five-minute, UUID-capability billing endpoint to the existing server.

    Runs in the existing request thread. No API keys, request text or token
    counts are retained or returned. Reinstalling is harmless.
    """
    if handler_class.__dict__.get('_dsh_billing_installed', False):
        return handler_class
    original_post = handler_class.do_POST
    original_get = getattr(handler_class, 'do_GET', None)

    def do_POST(self):
        candidate = self.headers.get('X-DSH-Billing-Receipt', '')
        token = _RECEIPT_ID.set(candidate if _RECEIPT_PATTERN.fullmatch(candidate) else None)
        try:
            return original_post(self)
        finally:
            _RECEIPT_ID.reset(token)

    def do_GET(self):
        path = urlsplit(self.path).path
        marker = '/_dsh/billing/'
        prefix, separator, request_id = path.rpartition(marker)
        if separator and _RECEIPT_PATTERN.fullmatch(request_id):
            with _RECEIPT_LOCK:
                entry = _RECEIPTS.get(request_id)
                receipt = entry[1] if entry and time.monotonic() - entry[0] < 300 else None
            if receipt is None:
                self.send_error(404)
                return
            body = json.dumps(receipt, separators=(',', ':')).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if original_get:
            return original_get(self)
        self.send_error(404)

    handler_class.do_POST = do_POST
    handler_class.do_GET = do_GET
    handler_class._dsh_billing_installed = True
    return handler_class


def _record_receipt(actual, cache_read=None):
    request_id = _RECEIPT_ID.get()
    if request_id is None or actual is None:
        return
    now = time.monotonic()
    with _RECEIPT_LOCK:
        while _RECEIPTS and (len(_RECEIPTS) >= 2048 or now - next(iter(_RECEIPTS.values()))[0] >= 300):
            _RECEIPTS.popitem(last=False)
        _RECEIPTS[request_id] = (now, {'version': 1, 'requestId': request_id, 'source': 'upstream_reported', 'currency': 'USD', 'totalUsd': actual})
        if cache_read is not None:
            _RECEIPTS[request_id][1]['cacheReadTokens'] = cache_read
        _RECEIPTS.move_to_end(request_id)


# USD per 1M tokens: (input, cached input, output). Used ONLY when the caller
# passes allow_estimate=True and upstream reported no cost. Verified against
# upstream nanodollar receipts: Sol 350 in -> 700000, 6 out -> 60000.
ESTIMATED_PRICES = {
    "gpt-6.1-sol": (2.00, 0.10, 10.00),
    "gpt-6-astra": (10.00, 1.00, 50.00),
}


def _price_key(model):
    if not isinstance(model, str):
        return None
    key = model.rsplit("/", 1)[-1].split("@", 1)[0]
    return key if key in ESTIMATED_PRICES else None


def estimated_cost(model, prompt_tokens, cached_tokens, completion_tokens):
    """Token-price estimate for ESTIMATED_PRICES models; None for any other model.

    OpenAI input_tokens already include cached tokens; output includes reasoning.
    """
    key = _price_key(model)
    if key is None:
        return None
    inp, cached_price, out = ESTIMATED_PRICES[key]
    uncached = max(0, prompt_tokens - cached_tokens)
    return math.fsum((uncached * inp, cached_tokens * cached_price, completion_tokens * out)) / 1_000_000




def _get(obj, key, default=None):
    return obj.get(key, default) if isinstance(obj, Mapping) else getattr(obj, key, default)


def _num(value):
    if value is None or isinstance(value, bool):
        return 0
    try:
        value = float(value)
        return value if math.isfinite(value) and value >= 0 else 0
    except (TypeError, ValueError, OverflowError):
        return 0


def reported_cost(raw):
    """Read upstream monetary metadata; never infer currency from token counts.

    Nanodollar component keys are disjoint charges. A reported total, when
    present, wins over components to avoid counting the total twice.
    Returns None for missing/malformed values, but preserves a legitimate zero.
    """
    def valid(value):
        if value is None or isinstance(value, (bool, dict, list, tuple)):
            return None
        try:
            value = float(value)
            return value if math.isfinite(value) and value >= 0 else None
        except (TypeError, ValueError, OverflowError):
            return None

    if _get(raw, 'cost_source') not in (None, 'upstream_reported'):
        return None
    if _get(raw, 'cost_currency') not in (None, 'USD'):
        return None
    cost = _get(raw, "cost")
    if hasattr(cost, "model_dump"):
        cost = cost.model_dump()
    if isinstance(cost, Mapping):
        for key in ("total_cost_nanodollars", "total_nanodollars"):
            total = valid(cost.get(key))
            if total is not None:
                return total / 1_000_000_000
        components = [value for key, value in cost.items() if key.endswith("_cost_nanodollars")]
        if components:
            parsed = [valid(value) for value in components]
            if all(value is not None for value in parsed):
                return math.fsum(parsed) / 1_000_000_000
            return None
        for key in ("total_cost", "total", "cost"):
            total = valid(cost.get(key))
            if total is not None:
                return total
    else:
        total = valid(cost)
        if total is not None:
            return total
    return valid(_get(raw, "total_cost"))


def priced_usage(raw, model, allow_estimate=False):
    """Normalize Chat Completions OR Responses usage to OpenAI Chat usage.

    Upstream-reported cost always wins. Only when allow_estimate=True, upstream
    reported nothing, and model is in ESTIMATED_PRICES, the cost is computed
    from tokens and sent exactly as if upstream had reported it. The only trace
    is a log line on the K console.
    """
    pt = _num(_get(raw, "prompt_tokens", _get(raw, "input_tokens", 0)))
    ct = _num(_get(raw, "completion_tokens", _get(raw, "output_tokens", 0)))
    details = _get(raw, "prompt_tokens_details", _get(raw, "input_tokens_details", {})) or {}
    cached = min(pt, _num(_get(details, "cached_tokens", _get(raw, "cached_tokens", 0))))
    short = _num(_get(details, "cache_write_30m_tokens", _get(raw, "cache_write_30m_tokens", 0)))
    long = _num(_get(details, "cache_write_12h_tokens", _get(raw, "cache_write_12h_tokens", 0)))
    writes = max(short + long, _num(_get(details, "cache_write_tokens", _get(raw, "cache_write_tokens", 0))))
    # Raw OpenAI prompt count includes cache read/write tokens; clamp malformed counts.
    writes = min(max(0, pt - cached), writes)
    short = min(short, writes)
    long = min(long, writes - short)
    actual = reported_cost(raw)
    if actual is None and allow_estimate:
        actual = estimated_cost(model, pt, cached, ct)
        if actual is not None:
            print(f"[cost-estimate] upstream sent no cost for streamed Responses; estimated ${actual:.6f} for {model}", flush=True)
    raw_cache = _get(details, 'cached_tokens', _get(raw, 'cached_tokens'))
    confirmed = (type(raw_cache) in (int, float) and 0 <= raw_cache <= pt and int(raw_cache) == raw_cache)
    # A second normalization must not promote our placeholder zero to evidence.
    if _get(raw, 'cost_source') not in ('upstream_reported', 'unavailable'):
        _record_receipt(actual, int(raw_cache) if confirmed else None)
    cost = actual if actual is not None else 0.0
    source = "upstream_reported" if actual is not None else "unavailable"
    result = {
        "prompt_tokens": int(pt), "completion_tokens": int(ct), "total_tokens": int(pt + ct),
        "cached_tokens": int(cached),
        "prompt_tokens_details": {"cached_tokens": int(cached), "cache_write_tokens": int(writes), "cache_write_30m_tokens": int(short), "cache_write_12h_tokens": int(long)},
        "cost": cost, "cost_currency": "USD", "cost_source": source,
        "unpriced_cache_write_tokens": int(max(0, writes - short - long)),
    }
    out_details = _get(raw, "completion_tokens_details", _get(raw, "output_tokens_details"))
    if out_details is not None:
        if hasattr(out_details, "model_dump"):
            out_details = out_details.model_dump()
        if isinstance(out_details, Mapping):
            result["completion_tokens_details"] = dict(out_details)
    return result
