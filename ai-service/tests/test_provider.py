import unittest
from unittest.mock import patch

from core import provider


class ProviderTests(unittest.TestCase):
    def setUp(self):
        provider.cached_llm.cache_clear()

    def test_transient_provider_errors_retry_with_bounded_backoff(self):
        class APITimeoutError(Exception):
            pass

        class FlakyChain:
            def __init__(self, failures):
                self.failures = failures
                self.calls = 0

            def invoke(self, payload):
                self.calls += 1
                if self.calls <= self.failures:
                    raise APITimeoutError("temporary")
                return {"ok": True}

        chain = FlakyChain(2)
        delays = []
        result = provider.invoke_with_retry(chain, {"q": 1}, attempts=3, base_delay=0.25, sleep_fn=delays.append)
        self.assertEqual(result, {"ok": True})
        self.assertEqual(chain.calls, 3)
        self.assertEqual(delays, [0.25, 0.5])

    def test_status_based_transient_error_retries(self):
        class ProviderError(Exception):
            status_code = 503

        class FlakyChain:
            def __init__(self):
                self.calls = 0

            def invoke(self, payload):
                self.calls += 1
                if self.calls == 1:
                    raise ProviderError("temporary")
                return "done"

        chain = FlakyChain()
        result = provider.invoke_with_retry(chain, "q", attempts=2, sleep_fn=lambda delay: None)
        self.assertEqual(result, "done")
        self.assertEqual(chain.calls, 2)

    def test_non_transient_error_fails_immediately(self):
        class FlakyChain:
            def __init__(self):
                self.calls = 0

            def invoke(self, payload):
                self.calls += 1
                raise ValueError("bad request")

        chain = FlakyChain()
        with self.assertRaises(ValueError):
            provider.invoke_with_retry(chain, "q", attempts=3, sleep_fn=lambda delay: None)
        self.assertEqual(chain.calls, 1)

    def test_expanded_transient_error_limit_is_not_exceeded(self):
        class APITimeoutError(Exception):
            pass

        class AlwaysFails:
            def __init__(self):
                self.calls = 0

            def invoke(self, payload):
                self.calls += 1
                raise APITimeoutError("temporary")

        chain = AlwaysFails()
        with self.assertRaises(APITimeoutError):
            provider.invoke_with_retry(chain, "q", attempts=3, sleep_fn=lambda delay: None)
        self.assertEqual(chain.calls, 3)

    def test_llm_instances_are_cached_per_temperature(self):
        with patch.object(provider, "ChatMistralAI") as constructor:
            first = provider.cached_llm(0.3)
            second = provider.cached_llm(0.3)
            provider.cached_llm(0)
        self.assertIs(first, second)
        self.assertEqual(constructor.call_count, 2)


if __name__ == "__main__":
    unittest.main()
