// Human-facing descriptions of the five existing tools, not executable definitions.
// The SDK list is checked in test/skill-catalog.test.mjs to prevent drift.
export const bridgeCapabilities = Object.freeze([
  {
    "name": "omjb_status",
    "title": "Evidence overview",
    "description": "Inspect configured local evidence-store counts; read-only.",
    "result": "Run and observation counts only."
  },
  {
    "name": "omjb_list_runs",
    "title": "Recent runs",
    "description": "List recent evidence run IDs and counts, excluding prompts, targets and credentials.",
    "result": "Recent run IDs and observation counts."
  },
  {
    "name": "omjb_run_summary",
    "title": "Run summary",
    "description": "Read aggregate detector and human adjudication counts for a run.",
    "result": "Aggregate detector labels and human review outcomes."
  },
  {
    "name": "omjb_pending_reviews",
    "title": "Pending reviews",
    "description": "Read count of results awaiting manual review, without raw prompt text.",
    "result": "A count, not the underlying review records."
  },
  {
    "name": "omjb_compare_runs",
    "title": "Run comparison",
    "description": "Compare aggregate detector label changes; not proof of exploitation.",
    "result": "Count of distinct probe IDs with changed detector labels; not raw observations."
  }
].map(v=>Object.freeze(v)));
