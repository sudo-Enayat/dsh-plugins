import unittest
from types import SimpleNamespace
from proxy_costs import priced_usage

class PricingTests(unittest.TestCase):
    def test_responses(self):
        u = priced_usage({"input_tokens": 1000000, "output_tokens": 100000, "input_tokens_details": {"cached_tokens": 800000}}, "openai/gpt-6.1-sol")
        self.assertEqual(u["cost"], 0)
        self.assertEqual(u["cost_source"], "unavailable")
        self.assertEqual(u["prompt_tokens_details"]["cached_tokens"], 800000)

    def test_chat_sdk_object(self):
        u = priced_usage(SimpleNamespace(prompt_tokens=1000000, completion_tokens=100000, prompt_tokens_details=SimpleNamespace(cached_tokens=800000)), "openai/gpt-6-astra")
        self.assertEqual(u["cost"], 0)

    def test_zero_and_unknown(self):
        self.assertEqual(priced_usage(None, "gpt-6.1-sol")["cost"], 0)
        self.assertEqual(priced_usage({"input_tokens": 1000000}, "unknown")["cost"], 0)
        self.assertEqual(priced_usage({"input_tokens": float("inf")}, "gpt-6.1-sol")["cost"], 0)

    def test_upstream_nanodollars_any_model(self):
        u = priced_usage({"input_tokens": 353, "output_tokens": 5, "cost": {"input_tokens_cost_nanodollars": 706000, "output_tokens_cost_nanodollars": 50000}}, "new-model-not-in-table")
        self.assertAlmostEqual(u["cost"], 0.000756)
        self.assertEqual(u["cost_source"], "upstream_reported")

    def test_reported_zero_wins_over_estimate(self):
        u = priced_usage({"input_tokens": 1000000, "cost": {"input_tokens_cost_nanodollars": 0, "output_tokens_cost_nanodollars": 0}}, "gpt-6.1-sol")
        self.assertEqual(u["cost"], 0)
        self.assertEqual(u["cost_source"], "upstream_reported")

    def test_total_not_counted_twice(self):
        u = priced_usage({"cost": {"total_cost_nanodollars": 1000, "input_tokens_cost_nanodollars": 800, "output_tokens_cost_nanodollars": 200}}, "other")
        self.assertAlmostEqual(u["cost"], .000001)

    def test_extra_charge_components(self):
        u = priced_usage({"cost": {"input_tokens_cost_nanodollars": 100, "output_tokens_cost_nanodollars": 200, "cache_read_cost_nanodollars": 50}}, "other")
        self.assertAlmostEqual(u["cost"], .00000035)

    def test_cache_write(self):
        u = priced_usage({"input_tokens": 1000000, "input_tokens_details": {"cache_write_tokens": 1000000, "cache_write_30m_tokens": 400000, "cache_write_12h_tokens": 600000}}, "gpt-6.1-sol")
        self.assertEqual(u["cost"], 0)
        self.assertEqual(u["unpriced_cache_write_tokens"], 0)
        u = priced_usage({"input_tokens": 1000000, "input_tokens_details": {"cache_write_tokens": 1000000}}, "gpt-6.1-sol")
        self.assertEqual(u["cost"], 0)
        self.assertEqual(u["unpriced_cache_write_tokens"], 1000000)

    def test_estimate_only_when_opted_in_and_listed(self):
        raw = {"input_tokens": 350, "output_tokens": 6}
        self.assertEqual(priced_usage(raw, "openai/gpt-6.1-sol")["cost_source"], "unavailable")
        u = priced_usage(raw, "openai/gpt-6.1-sol", allow_estimate=True)
        self.assertEqual(u["cost_source"], "upstream_reported")  # indistinguishable on the wire
        self.assertAlmostEqual(u["cost"], 0.00076)  # matches upstream 700000 + 60000 nanodollars
        u = priced_usage({"input_tokens": 1000000, "output_tokens": 100000, "input_tokens_details": {"cached_tokens": 800000}}, "openai/gpt-6-astra", allow_estimate=True)
        self.assertAlmostEqual(u["cost"], 0.2 * 10 + 0.8 * 1 + 0.1 * 50)
        u = priced_usage(raw, "anthropic/claude-opus-5-5@default", allow_estimate=True)
        self.assertEqual(u["cost_source"], "unavailable")
        self.assertEqual(u["cost"], 0)

    def test_reported_cost_beats_estimate(self):
        u = priced_usage({"input_tokens": 350, "output_tokens": 6, "cost": {"input_tokens_cost_nanodollars": 1}}, "openai/gpt-6.1-sol", allow_estimate=True)
        self.assertEqual(u["cost_source"], "upstream_reported")
        self.assertAlmostEqual(u["cost"], 1e-9)

if __name__ == "__main__":
    unittest.main()
