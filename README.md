# DeepSeek Harness Personal Plugins

Private backup of custom [DeepSeek Harness](https://github.com/deepseek-ai) profile bundles and supporting files, ready to clone and reinstall on a new machine.

## Included Plugins

### 1. Model Cost Tracker (`cost-tracker/`)

- **Bundle name:** `@local/model-cost-tracker`
- **What it does:** Displays upstream-reported session and per-turn USD costs beside native token usage in the Web GUI composer dock, with an expandable per-turn breakdown and an interactive **Cost Guard** banner above the composer.
- **Cost Guard rules:**
  - **Per-turn spend limit (`turn_limit`):** Pauses before sending the next request once recorded spend for the current turn reaches **$1.00**.
  - **Zero-cache red flag (`zero_cache`):** On turn 2+ or step 2+, pauses if the previous completed request had zero cache-read tokens on **≥ 5,000 prompt tokens**.
  - Controls let you **Allow this step**, **Allow rest of turn**, or **Deny & stop**.
- **Dependencies:** `zod` (`4.4.3`, installed via `npm ci` inside `cost-tracker/`).
- **Details:** See [`cost-tracker/README.md`](./cost-tracker/README.md).

### 2. Preserve Prompt Caching (`no-tool-result-pruner/`)

- **Bundle name:** `@local/dsh-no-tool-result-pruner`
- **What it does:** Overrides the `preset-standard`, `preset-ptc`, and `preset-cordis` agent presets to remove in-place tool-result pruning (`@deepseek-ai/dsh-compaction-tool-result-pruner`) so prompt caches stay warm across turns. Regular context compaction (`compaction-basic` and `/compact`) remains enabled.
- **Dependencies:** None (pure Cordis patch bundle).
- **Maintenance note:** Because this bundle overrides the full preset plugin lists, review `no-tool-result-pruner/cordis.patch.yml` against the shipped presets after major DeepSeek Harness upgrades.

### Companion Helper: Proxy Billing Helper (`proxy-cost-patch/`)

- **What it is:** The server-side Python helper (`proxy_costs.py`) that exposes the `/_dsh/billing/<uuid>` receipt endpoint consumed by `cost-tracker` and runs the end-to-end receipt test server used by `cost-tracker/integration.test.js`.
- **Details:** See [`proxy-cost-patch/README.md`](./proxy-cost-patch/README.md).

---

## Restoring on a New PC

### 1. Clone this repository

Choose a permanent local directory (because DeepSeek Harness links local bundles by path):

```bash
git clone https://github.com/sudo-Enayat/dsh-plugins.git
cd dsh-plugins
```

### 2. Install dependencies for Model Cost Tracker

```bash
cd cost-tracker
npm ci
cd ..
```

(`no-tool-result-pruner` has no npm dependencies.)

### 3. Install the bundles into DeepSeek Harness

In DeepSeek Harness, install each bundle using its absolute local path with the `link:` prefix (for example, ask the DeepSeek Harness agent to run `plugin_manager` → `install_bundle`, or add them in your profile):

- **Model Cost Tracker:** `link:<ABSOLUTE_PATH>/dsh-plugins/cost-tracker`
- **Preserve Prompt Caching:** `link:<ABSOLUTE_PATH>/dsh-plugins/no-tool-result-pruner`

Example on Windows (replace with your actual clone path):

```text
link:C:\Users\<you>\Documents\deepseek-harness\dsh-plugins\cost-tracker
link:C:\Users\<you>\Documents\deepseek-harness\dsh-plugins\no-tool-result-pruner
```

After installing (or editing any host plugin code), perform a **full DeepSeek Harness restart** and refresh the Web GUI.

### 4. (Optional) Remote proxy receipt helper

If you are setting up the remote LLM proxy from scratch, copy `proxy-cost-patch/proxy_costs.py` to the proxy server and follow [`proxy-cost-patch/README.md`](./proxy-cost-patch/README.md).

---

## Running Tests

### Model Cost Tracker (Node.js)

```bash
cd cost-tracker
node --test --test-isolation=none pricing.test.js billing.test.js guard.test.js integration.test.js
```

> `integration.test.js` spawns Python against `../proxy-cost-patch/test_receipts.py` to verify end-to-end receipt transport.

### Proxy Billing Helper (Python)

```bash
cd proxy-cost-patch
python -B -m unittest test_proxy_costs.py test_receipts.py
```
