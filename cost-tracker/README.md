# Model cost tracker

Installed profile bundle: `@local/model-cost-tracker`.

## Cost display

The composer dock shows session and latest-turn USD costs with **two decimals**. The expanded panel shows **six decimals** and per-turn totals. It has no duplicate token rows or explanatory footer. It uses theme-token colors, a translucent blurred background, and no glow.

## Interactive Cost Guard

Cost Guard checks exactly two rules before sending the next request:

1. **Per-turn limit (`turn_limit`):** The current turn has reached **$1.00** in recorded upstream-reported spend. There is no session-wide cap, and estimated costs or the size of the next prompt never trigger the guard.
2. **Zero-cache red flag (`zero_cache`):** At turn 2 or later **or** step 2 or later, the previous completed request in the same session had zero cache-read tokens and at least **5,000 prompt tokens** (input + cache read + cache write), and that event has not been acknowledged. Changing models does not suppress the warning; the banner shows the previous and current models.

The banner above the Web composer offers **Allow this step**, **Allow rest of turn**, and **Deny & stop**. Allowing a flagged request acknowledges that particular zero-cache event; a new zero-cache request can cause another warning. Turn approvals expire when the turn changes. A paused request can also be canceled with the normal stop action. Requests with a session ID, including subagents, are guarded; sessionless requests are not. The plugin loads without the Web service, but its approval controls are Web-only.

The guard restores recorded turn spend from the `localModelCosts` projection after a host restart; approvals and last-request cache observations are in memory only.

## Accounting

Only actual upstream-reported USD monetary amounts count. Model names and token counts never create a charge. Missing or invalid billing metadata contributes $0. A reported zero remains valid. Historical requests without a saved receipt remain zero; old estimated projection checkpoints are invalidated by state version 3.

Each settled model request/attempt is counted once, including tool continuations and failed attempts that contain a billing receipt. Session totals exclude fork-inherited history, separate subagent sessions and retries not exposed by the proxy.

## Transport

`billing.js` uses the supported `llm/stream` and `llm-pi-ai/request-headers` hooks. AsyncLocalStorage isolates a random receipt UUID per request. The proxy receives that UUID, stores the actual reported cost, and exposes a small receipt endpoint on its existing HTTPS origin. Harness fetches the receipt and records it under `finish.replayState.response.localModelBilling`, preserving existing replay fields and blocks. The projection reads committed message/attempt metadata; it does not rescan the session or add custom event types or TokenUsage fields.

No global fetch interception, provider replacement, credential extraction, or shipped-app mutation is used. Receipt lookup is bounded to 1.8 seconds and 4 KiB; failure leaves zero. Pi-ai routes whose servers have no receipt endpoint will make an unsuccessful lookup; non-pi-ai routes do not use this receipt transport. The pi-ai header hook also sends `X-DSH-Turn-Id` (`<sessionId>:T<turn>`) for a compatible proxy; the proxy's behavior is separate from the interactive guard.

The user has confirmed that the remote proxy update is working. Keep the required Python helper on Kaggle; see [proxy maintenance notes](../proxy-cost-patch/README.md). Local files do not automatically update that remote server. Future changes to installed Host modules require a full Harness restart, followed by a GUI refresh.

## Context count limitation

The native ContextMeter button has no internal slot in this installed version. The separate count label and generated-class CSS override were removed. The requested inline `(used / capacity)` must be implemented in the native component and its web artifact rebuilt; this bundle does not claim to have completed that change. The existing native ring and menu remain untouched.

## Tests and verification

```sh
node --test --test-isolation=none pricing.test.js billing.test.js guard.test.js integration.test.js
```

In the proxy helper directory:

```sh
python -B -m unittest test_proxy_costs.py test_receipts.py
```

Tests exercise strict accounting, success/failure durable metadata, replay preservation, receipt validation, bounded reads, and concurrent request isolation through real local HTTP servers. Those test servers are shut down. They do not prove the remote Kaggle code was updated, a real upstream bill reached this running GUI, or that its appearance/click behavior has been visually verified.
