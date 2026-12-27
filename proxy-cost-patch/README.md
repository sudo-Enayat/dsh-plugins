# Proxy billing helper

This optional helper runs on your existing inference proxy. This directory retains the required helper and its regression tests; the one-off source patcher and obsolete update archive have been removed.

## Required runtime code

Keep `proxy_costs.py` at `proxy_costs.py` next to your proxy. The proxy imports `priced_usage` and `install_receipt_handler` from it. Do not delete this remote file while those imports are in use.

The server must retain:

- `extract_usage` delegating to `priced_usage`, plus normalization in the Responses paths.
- `copy_context().run(...)` for the streaming worker, so its billing request ID survives the thread boundary.
- `install_receipt_handler(ProxyHandler)` before starting the HTTP server.
- No hardcoded token-price calculations, except `ESTIMATED_PRICES` in `proxy_costs.py`, used only by `_forward_responses_stream` via `priced_usage(..., allow_estimate=True)`.

## Accounting and transport

Upstream-reported USD cost always wins. One exception: K omits `usage.cost` from streamed `/v1/responses` events, so streamed Responses calls for `gpt-6.1-sol` and `gpt-6-astra` are priced from tokens next to your proxy and sent in the normal receipt shape (`source: "upstream_reported"`), so the Harness plugin needs no change. Only the K console logs `[cost-estimate]`. Every other missing or invalid cost stays zero, and a reported zero is valid. The example 706,000 + 50,000 nanodollars becomes $0.000756 regardless of model.

The `X-DSH-Billing-Receipt` UUID correlates a request with a receipt endpoint on the same HTTPS proxy. Harness retrieves the receipt and saves it in durable finish metadata. Receipts contain no API keys, prompts, model tables, or full usage records. Their random UUIDs are capabilities: do not publish receipt URLs. Receipts expire after five minutes and the cache holds at most 2,048 entries. Repeated reads are allowed until expiry.

When upstream explicitly reports cache reads, a receipt also carries `cacheReadTokens`; a missing field never confirms a miss. Restart the proxy after replacing the helper.

Historical requests without saved receipts are never reconstructed from tokens.

## Regression tests

Run from this directory without generating bytecode caches:

```sh
python -B -m unittest test_proxy_costs.py test_receipts.py
```

Tests cover nanodollar parsing, missing costs, reported zero, repeated reads, concurrent request isolation, and propagation into the streaming worker thread using a local threaded HTTP server.
