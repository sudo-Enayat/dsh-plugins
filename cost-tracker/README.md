# Model cost tracker

Shows **Latest run $… · $… / $…** below the composer. Expand it for session and per-turn totals, K daily quota, and account settings. It does not replace your model provider or start a relay.

## Install or update

1. Clone `https://github.com/sudo-Enayat/dsh-plugins.git` to a permanent directory. Harness links local bundles, so keep the checkout in place.
2. In the `cost-tracker` directory, run `npm ci` if dependencies are not already available. In your target Harness profile, install the **absolute path to `cost-tracker`** with `plugin_manager` → `install_bundle`. If upgrading and the installer says `already-installed`, remove `@local/model-cost-tracker` and install the same path again. Restart Harness if it does not apply live.
3. Open a session and confirm **Latest run** below the composer. Do not install other bundles from this repo unless you want those separate features.

**Copy/paste for a Harness agent:**

> Clone https://github.com/sudo-Enayat/dsh-plugins.git into a permanent directory. Install only `@local/model-cost-tracker` from the absolute `cost-tracker` path using `plugin_manager`. Run `npm ci` in that directory if needed. Verify the bundle applied and the composer slot is registered. Do not ask me to paste tokens into chat or change my model provider. If I want K quota, help me run the optional setup below with a trusted SDK wheel I provide.

## Optional: K daily quota (Windows)

Requires Python 3.11+ with the Windows `py` launcher and the official K SDK wheel for version **2.2.6** (obtain it from your trusted Python package index). Run from `cost-tracker`:

```powershell
.\setup-k.ps1 -SdkWheel 'C:\path\to\official-k-sdk.whl'
```

Then expand **Latest run → K token settings** in the local Harness app. Paste the K API token into the masked **Primary** field, save, and optionally add a secondary account. Use **Refresh quota** to check the selected account immediately. If the Python worker was already attempted before setup, restart Harness. Tokens are protected under the current Windows user; do not copy vaults across machines. Existing local development installations may need to enter their tokens again.

`get_k_budget` returns just daily spend / daily limit, for example `$9.46/$10.00`. Agents share the provider limit when they use the same account. Automatic notices are appended to an agent's newest input at $1, $2, $4, $5, $7, $8 and $9; they do not rewrite the earlier prompt. Quota reads do not perform inference. Account selection is for monitoring, not provider switching.

## Optional: request-cost receipts and Cost Guard

Use a provider/proxy implementing [the receipt protocol](../proxy-cost-patch/README.md). Without compatible receipts, the tracker cannot determine request costs from usage alone. Estimates can appear if your proxy deliberately emits them in receipt format. Turn totals combine individual API requests; parallel tool invocations from a single model response are not themselves separate API requests.

Cost Guard can pause the **next** request when the last request exceeded $1, the current turn reaches $5, two consecutive requests each exceeded $0.20, or there were two confirmed misses within 12 hours on the same provider/model with the second after turn one. Unknown cache data is ignored. These are retrospective alerts, not hard preauthorization caps.

## Tests

```sh
node --test --test-isolation=none accounts.test.js billing.test.js budget.test.js guard.test.js integration.test.js pricing.test.js
python -B -m unittest test_budget.py
```

## Deepy mascot (optional)

v2.1 can show the Deepy pixel whale above the composer. The artwork is not included; fetch it from the original source and rebuild, then reload the plugin:

```bash
cd cost-tracker
python deepy/fetch_sheets.py
python deepy/build.py
```
