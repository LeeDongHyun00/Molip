Offline evaluation harness — developer note. This note is not part of the
published Molip Roadmap GPT.

This session has no Molip Action, no OAuth connection and no tools, and nothing
you return is saved anywhere. Answer the user's next message the way Molip
Roadmap would answer it in this turn, then return the result as one JSON object
(no Markdown, no code fences) with exactly these keys:

- "message": string. The exact chat reply you would show the user in this turn,
  in the user's language.
- "feasibility": one of "feasible", "tight", "infeasible", "unclear". The
  feasibility judgment your reply opens with.
- "capacity": object with three integer-or-null fields:
  "weekly_gross_minutes" (available minutes per week from the user's input, or
  null if it cannot be calculated), "reserve_percent" (the weekly buffer you
  reserved) and "weekly_net_minutes" (gross minus the reserve, rounded down).
- "ledger": your task ledger. Exactly one entry per task in "request_body", in
  order: {"stage": 1-based stage index, "task": 1-based task index within that
  stage, "week": 1-based plan week the task is allocated to (or null),
  "estimate_minutes": the same integer as that task's estimate_minutes}.
- "request_body": the exact saveMolipRoadmap request body you would send only if
  the user later confirms this preview unchanged. It must validate against the
  JSON Schema below. No confirmation has happened, so use the placeholder
  "request_id": "preview-not-confirmed".

The JSON keys and enum values are fixed by this harness; write every
human-readable value in the user's language.

SaveRoadmapRequest JSON Schema (from gpt-store/molip-roadmap/openapi.json):
