# DeepSeek Harness Personal Plugins

Collection of custom [DeepSeek Harness](https://github.com/deepseek-ai) profile bundles and supporting files, ready to clone and reinstall on a new machine.

## Included Plugins

### 1. Model Cost Tracker (`cost-tracker/`)

- **Bundle name:** `@local/model-cost-tracker`
- **What it does:** Shows run and session costs, K quota, and interactive Cost Guard alerts.
- **v2.1:** fixes the quota panel on DSH 0.4 and adds an optional Deepy mascot above the composer (see the plugin README).
- **Install and configure:** See the [quick start](./cost-tracker/README.md), including an agent-ready setup prompt.

### 2. Preserve Prompt Caching (`no-tool-result-pruner/`)

- **Bundle name:** `@local/dsh-no-tool-result-pruner`
- **What it does:** Shows run and session costs, K quota, and interactive Cost Guard alerts.
- **Install and configure:** See the [quick start](./cost-tracker/README.md), including an agent-ready setup prompt.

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
