# Roadmap assistant boundary

The future ChatGPT app has one outcome: turn a user's goal into a **reviewable
roadmap proposal**. It must not autonomously change a project or schedule work.

## Proposal shape

The assistant proposes only data already understood by Molip:

- a project outcome and short assumptions;
- ordered stages with `title`, `description`, `start_date`, and `target_date`;
- stage-scoped tasks with `title`, optional estimate, and optional scheduled date.

The proposal is rendered as a diff against the existing canonical roadmap. The
user may accept individual stages or tasks before a single, idempotent apply
operation persists the accepted subset.

## Future ChatGPT app tools

1. `get_project_roadmap` — read the selected project, stages, and canonical
   tasks for planning context.
2. `propose_roadmap` — produce a structured, non-persistent proposal from a
   user goal and constraints.
3. `apply_roadmap_proposal` — write only the reviewed selection, with an
   idempotency key and the current project revision.

The first version should remain a narrow read/propose/review/apply loop. It
needs user-scoped authorization before reading a roadmap or making changes.

## Product rules kept independent of the assistant

- Progress is calculated only from completed roadmap tasks.
- Stage dates decide which roadmap context appears on Today.
- Regular Today tasks remain independently created and scheduled.
- Generated content is always labelled as a proposal until the user confirms
  it; the assistant never changes dates, stages, or tasks in the background.
