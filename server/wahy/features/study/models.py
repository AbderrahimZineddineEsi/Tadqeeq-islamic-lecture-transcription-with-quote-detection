"""Which Gemini model does which part, best first, and moving on to the next when one is used up.

    models = ModelPool(gemini, call=call, free_tier=True)
    reply = models.ask("listen", prompt=..., audio=...)     # GeminiText

On the free tier each model has its own daily allowance, so a model that answers "rate limit" is set aside for the
rest of the job and the next one takes over. Every reply says which model wrote it.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Collection
from typing import Any

from wahy.core.ai.gemini import GeminiOptions, GeminiProvider, GeminiText
from wahy.core.ai.types import AiError, Call

log = logging.getLogger("wahy.study")

# Measured on 2026-12-24 (docs/tafrigh/LISTENING.md): 3.1 Flash-Lite on one-minute clips made the fewest errors, so it
# writes the main text. The second listener must be another model, or the two would make the same mistakes.
# Free tier, read from the server's own refusals on 2026-12-25: 500 requests a day for each Flash-Lite, 20 for each
# bigger Flash. Some names share one allowance: 3.1-flash-lite with its preview, 3.5-flash with 3.6, 3.7 with 3.8.
# An hour of lesson takes about 65 to 90 requests of each Flash-Lite.
ROLES: dict[str, list[str]] = {
    "listen": ["gemini-3.1-flash-lite", "gemini-3.1-flash-lite-preview", "gemini-3.5-flash-lite"],
    "second": ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-2.5-flash-lite"],
    "outline": ["gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash", "gemini-3.5-flash",
                "gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
    "layout": ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.1-flash-lite-preview",
               "gemini-flash-lite-latest"],
    "proof": ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite-preview", "gemini-3.1-flash-lite", "gemini-flash-lite-latest"],
    "reader": ["gemini-3-flash-preview", "gemini-3.7-flash", "gemini-3.8-flash", "gemini-3.5-flash"],
}
_SPENT = (404, 429, 500, 503)


class ModelPool:
    def __init__(self, gemini: GeminiProvider, *, call: Call, free_tier: bool = True, rpm: int = 12,
                 roles: dict[str, list[str]] | None = None):
        self.gemini, self.call, self.free_tier, self.rpm = gemini, call, free_tier, rpm
        self.roles = roles or ROLES
        self._spent: set[str] = set()
        self._lock = threading.Lock()
        self.used: dict[str, dict[str, int]] = {}            # model → {calls, input_tokens, output_tokens}

    def ask(self, role: str, *, prompt: str, avoid: str | Collection[str] | None = None, turn: int = 0, **kwargs: Any) -> GeminiText:
        """The reply of the first model of `role` that is still available. `avoid`: models not to use. `turn`: a
        running number; odd ones start with the second model, so two free-tier limits are used side by side."""
        last: AiError | None = None
        avoided = {avoid} if isinstance(avoid, str) else set(avoid or ())
        order = self.roles[role]
        if turn % 2 and len(order) > 1:
            order = [order[1], order[0], *order[2:]]
        for model in order:
            if model in avoided or model in self._spent:
                continue
            options = GeminiOptions(model=model, free_tier=self.free_tier, temperature=0.0,
                                    rpm=self.rpm if "lite" in model else min(self.rpm, 5))
            try:
                reply = self.gemini.write(prompt=prompt, call=self.call, options=options, **kwargs)
            except AiError as e:
                if e.status not in _SPENT:
                    raise
                log.warning("%s: %s is not available (%s), trying the next model", role, model, e.status)
                with self._lock:
                    self._spent.add(model)
                last = e
                continue
            with self._lock:
                u = self.used.setdefault(model, {"calls": 0, "input_tokens": 0, "output_tokens": 0})
                u["calls"] += 1
                u["input_tokens"] += reply.input_tokens
                u["output_tokens"] += reply.output_tokens
            return reply
        raise AiError("every Gemini model for this step is used up for now; continue later from where it stopped",
                      status=429, fatal=True) from last
