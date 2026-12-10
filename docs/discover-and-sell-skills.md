Done. I’d implement this as a patch, not a new architecture. No installs, no account connections.

Key fixes:
- Privacy default is now **consented notes**, not recordings.
- Evidence targets are **configurable and advisory**, not hard-coded gates.
- Evidence quality is separated from sample count.
- Verbatim quotes and timestamps are optional; the system must never invent quotes.
- Duplicate interviews are deduped for sample count.
- Empty data, missing segments, malformed rows, and duplicate interviews have tests.
- `/sell` consumes a `/discover` handoff and focuses on pricing, paid-pilot validation, and closing the first paid commitment.
- Grok Bot adaptation is provided as a **copy/paste skill spec**, because Grok Bot’s supported skill flow is chat-saved skills, not a repo `SKILL.md` file.

---

## Commands to create/update files

From your repo root:

```bash
mkdir -p .claude/skills/discover/scripts
mkdir -p .claude/skills/discover/templates
mkdir -p .claude/skills/sell/templates
mkdir -p grok-bot-skills
mkdir -p company
```

---

## `/discover` fixed files

### `.claude/skills/discover/templates/discover_config.json`

```json
{
  "version": 1,
  "segments": [
    { "name": "current_or_likely_users", "target_interviews": 8 },
    { "name": "competitor_users", "target_interviews": 8 },
    { "name": "non_users", "target_interviews": 8 }
  ],
  "quality_gate": {
    "min_supporting_interviews_for_one_pain": 4,
    "min_recent_specific_examples": 3,
    "min_workaround_or_budget_examples": 2,
    "min_commitments": 1
  },
  "notes_policy": {
    "default_source_kind": "consented_notes",
    "recording_required": false,
    "verbatim_required": false,
    "timestamp_required": false
  },
  "allowed_values": {
    "claim_type": ["fact", "opinion", "commitment"],
    "direction": ["for", "against", "neutral"],
    "source_kind": ["consented_notes", "recording", "transcript", "email", "customer_artifact"],
    "consent_status": ["consented_notes", "consented_recording", "public_or_customer_provided", "not_for_storage"],
    "evidence_quality": [
      "first_hand_observation",
      "recent_specific",
      "current_workaround",
      "paid_or_budgeted",
      "commitment",
      "opinion_hearsay"
    ]
  }
}
```

### `.claude/skills/discover/templates/evidence_ledger.csv`

```csv
interview_id,date,segment,role,claim_type,pain_code,direction,evidence_quality,evidence_text,source_kind,consent_status,timestamp,source_ref,notes
```

### `.claude/skills/discover/scripts/discover_gate.py`

```python
#!/usr/bin/env python3
"""
Validate and summarize /discover evidence.

Privacy defaults:
- Consented written notes are valid evidence.
- Recordings are optional.
- Verbatim quotes and timestamps are optional.
- Never invent quotes. If evidence_text is a paraphrase, label source_kind/notes honestly.

Stdlib only.
"""

import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

REQUIRED_COLUMNS = [
    "interview_id",
    "date",
    "segment",
    "role",
    "claim_type",
    "pain_code",
    "direction",
    "evidence_quality",
    "evidence_text",
    "source_kind",
    "consent_status",
    "timestamp",
    "source_ref",
    "notes",
]

DEFAULT_CONFIG = {
    "segments": [
        {"name": "current_or_likely_users", "target_interviews": 8},
        {"name": "competitor_users", "target_interviews": 8},
        {"name": "non_users", "target_interviews": 8},
    ],
    "quality_gate": {
        "min_supporting_interviews_for_one_pain": 4,
        "min_recent_specific_examples": 3,
        "min_workaround_or_budget_examples": 2,
        "min_commitments": 1,
    },
    "allowed_values": {
        "claim_type": ["fact", "opinion", "commitment"],
        "direction": ["for", "against", "neutral"],
        "source_kind": ["consented_notes", "recording", "transcript", "email", "customer_artifact"],
        "consent_status": [
            "consented_notes",
            "consented_recording",
            "public_or_customer_provided",
            "not_for_storage",
        ],
        "evidence_quality": [
            "first_hand_observation",
            "recent_specific",
            "current_workaround",
            "paid_or_budgeted",
            "commitment",
            "opinion_hearsay",
        ],
    },
}

def load_config(path=None):
    if not path:
        return DEFAULT_CONFIG
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)

def read_ledger(path):
    with open(path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        if reader.fieldnames is None:
            return [], ["Ledger is empty or missing a header row."]
        missing = [c for c in REQUIRED_COLUMNS if c not in reader.fieldnames]
        if missing:
            return [], [f"Ledger missing required columns: {', '.join(missing)}"]
        rows = list(reader)
    return rows, []

def validate_rows(rows, config):
    errors = []
    warnings = []
    allowed = config.get("allowed_values", {})

    for idx, row in enumerate(rows, start=2):  # CSV line number after header
        for col in REQUIRED_COLUMNS:
            if col not in row:
                errors.append(f"line {idx}: missing column {col}")
                continue

        required_nonempty = [
            "interview_id",
            "date",
            "segment",
            "role",
            "claim_type",
            "pain_code",
            "direction",
            "evidence_quality",
            "evidence_text",
            "source_kind",
            "consent_status",
        ]

        for col in required_nonempty:
            if not (row.get(col) or "").strip():
                errors.append(f"line {idx}: {col} is required")

        for col, allowed_values in allowed.items():
            val = (row.get(col) or "").strip()
            if val and val not in allowed_values:
                errors.append(
                    f"line {idx}: invalid {col}={val!r}; allowed: {', '.join(allowed_values)}"
                )

        if (row.get("consent_status") or "").strip() == "not_for_storage":
            warnings.append(
                f"line {idx}: consent_status is not_for_storage; remove this row or anonymize before storing"
            )

        if (row.get("source_kind") or "").strip() == "recording":
            if (row.get("consent_status") or "").strip() != "consented_recording":
                errors.append(
                    f"line {idx}: recording evidence requires consent_status=consented_recording"
                )

    return errors, warnings

def summarize(rows, config):
    configured_segments = {
        s["name"]: int(s.get("target_interviews", 0))
        for s in config.get("segments", [])
    }

    interviews_by_segment = defaultdict(set)
    rows_by_interview = defaultdict(int)
    pain = defaultdict(lambda: defaultdict(set))

    for row in rows:
        iid = row["interview_id"].strip()
        segment = row["segment"].strip()
        pain_code = row["pain_code"].strip()
        direction = row["direction"].strip()
        quality = row["evidence_quality"].strip()
        claim_type = row["claim_type"].strip()

        rows_by_interview[iid] += 1
        interviews_by_segment[segment].add(iid)

        if direction == "for":
            pain[pain_code]["supporting_interviews"].add(iid)
            if quality == "recent_specific":
                pain[pain_code]["recent_specific"].add(iid)
            if quality in ("current_workaround", "paid_or_budgeted"):
                pain[pain_code]["workaround_or_budget"].add(iid)
            if quality in ("first_hand_observation", "recent_specific", "current_workaround", "paid_or_budgeted"):
                pain[pain_code]["quality_evidence"].add(iid)
            if claim_type == "commitment" or quality == "commitment":
                pain[pain_code]["commitments"].add(iid)
        elif direction == "against":
            pain[pain_code]["against_interviews"].add(iid)
        else:
            pain[pain_code]["neutral_interviews"].add(iid)

    sample_status = []
    all_segments = sorted(set(configured_segments) | set(interviews_by_segment))
    for segment in all_segments:
        target = configured_segments.get(segment)
        count = len(interviews_by_segment.get(segment, set()))
        if target is None:
            status = "unconfigured_segment"
        elif count >= target:
            status = "target_met"
        elif count == 0:
            status = "missing_segment"
        else:
            status = "below_advisory_target"
        sample_status.append(
            {
                "segment": segment,
                "unique_interviews": count,
                "advisory_target": target,
                "status": status,
            }
        )

    q = config.get("quality_gate", {})
    best_pains = []
    for pain_code, buckets in pain.items():
        item = {
            "pain_code": pain_code,
            "supporting_interviews": len(buckets["supporting_interviews"]),
            "recent_specific_examples": len(buckets["recent_specific"]),
            "workaround_or_budget_examples": len(buckets["workaround_or_budget"]),
            "commitments": len(buckets["commitments"]),
            "against_interviews": len(buckets["against_interviews"]),
            "neutral_interviews": len(buckets["neutral_interviews"]),
        }
        item["quality_pass"] = (
            item["supporting_interviews"] >= q.get("min_supporting_interviews_for_one_pain", 4)
            and item["recent_specific_examples"] >= q.get("min_recent_specific_examples", 3)
            and item["workaround_or_budget_examples"] >= q.get("min_workaround_or_budget_examples", 2)
            and item["commitments"] >= q.get("min_commitments", 1)
        )
        best_pains.append(item)

    best_pains.sort(
        key=lambda x: (
            x["quality_pass"],
            x["supporting_interviews"],
            x["recent_specific_examples"],
            x["workaround_or_budget_examples"],
            x["commitments"],
        ),
        reverse=True,
    )

    duplicate_interview_ids = sorted(
        iid for iid, row_count in rows_by_interview.items() if row_count > 1
    )

    if not rows:
        recommendation = "INSUFFICIENT_DATA"
    elif best_pains and best_pains[0]["quality_pass"]:
        recommendation = "ADVANCE_TO_SELL_TEST"
    else:
        recommendation = "CONTINUE_DISCOVERY_OR_NARROW_SEGMENT"

    return {
        "row_count": len(rows),
        "unique_interview_count": len(rows_by_interview),
        "duplicate_interview_ids_deduped_for_sample_count": duplicate_interview_ids,
        "sample_status_advisory": sample_status,
        "evidence_quality": best_pains,
        "recommendation": recommendation,
    }

def analyze(ledger_path, config_path=None):
    config = load_config(config_path)
    rows, read_errors = read_ledger(ledger_path)
    errors, warnings = validate_rows(rows, config) if not read_errors else ([], [])
    result = {
        "valid": not read_errors and not errors,
        "errors": read_errors + errors,
        "warnings": warnings,
        "summary": summarize(rows, config) if not read_errors and not errors else None,
    }
    return result

def main(argv):
    if len(argv) not in (2, 3):
        print("usage: discover_gate.py path/to/evidence_ledger.csv [discover_config.json]", file=sys.stderr)
        return 2

    ledger_path = argv[1]
    config_path = argv[2] if len(argv) == 3 else None
    result = analyze(ledger_path, config_path)
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0 if result["valid"] else 1

if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
```

### `.claude/skills/discover/scripts/test_discover_gate.py`

```python
#!/usr/bin/env python3

import csv
import json
import tempfile
import unittest
from pathlib import Path

import discover_gate

HEADER = [
    "interview_id",
    "date",
    "segment",
    "role",
    "claim_type",
    "pain_code",
    "direction",
    "evidence_quality",
    "evidence_text",
    "source_kind",
    "consent_status",
    "timestamp",
    "source_ref",
    "notes",
]

CONFIG = {
    "segments": [
        {"name": "current_or_likely_users", "target_interviews": 2},
        {"name": "competitor_users", "target_interviews": 2},
        {"name": "non_users", "target_interviews": 2}
    ],
    "quality_gate": {
        "min_supporting_interviews_for_one_pain": 2,
        "min_recent_specific_examples": 1,
        "min_workaround_or_budget_examples": 1,
        "min_commitments": 1
    },
    "allowed_values": discover_gate.DEFAULT_CONFIG["allowed_values"]
}

def write_csv(path, rows):
    with open(path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=HEADER)
        writer.writeheader()
        for row in rows:
            base = {k: "" for k in HEADER}
            base.update(row)
            writer.writerow(base)

class DiscoverGateTests(unittest.TestCase):
    def with_files(self, rows):
        td = tempfile.TemporaryDirectory()
        root = Path(td.name)
        ledger = root / "ledger.csv"
        config = root / "config.json"
        write_csv(ledger, rows)
        config.write_text(json.dumps(CONFIG), encoding="utf-8")
        return td, ledger, config

    def test_empty_data_is_valid_but_insufficient(self):
        td, ledger, config = self.with_files([])
        with td:
            result = discover_gate.analyze(str(ledger), str(config))
            self.assertTrue(result["valid"])
            self.assertEqual(result["summary"]["row_count"], 0)
            self.assertEqual(result["summary"]["recommendation"], "INSUFFICIENT_DATA")

    def test_missing_segments_are_advisory_not_fatal(self):
        rows = [
            {
                "interview_id": "I01",
                "date": "2026-11-07",
                "segment": "current_or_likely_users",
                "role": "ops",
                "claim_type": "fact",
                "pain_code": "invoice_recon",
                "direction": "for",
                "evidence_quality": "recent_specific",
                "evidence_text": "Consented notes: customer described last Friday's invoice check.",
                "source_kind": "consented_notes",
                "consent_status": "consented_notes"
            }
        ]
        td, ledger, config = self.with_files(rows)
        with td:
            result = discover_gate.analyze(str(ledger), str(config))
            self.assertTrue(result["valid"])
            statuses = {
                s["segment"]: s["status"]
                for s in result["summary"]["sample_status_advisory"]
            }
            self.assertEqual(statuses["competitor_users"], "missing_segment")
            self.assertEqual(statuses["non_users"], "missing_segment")

    def test_malformed_rows_are_errors(self):
        rows = [
            {
                "interview_id": "I01",
                "date": "2026-11-07",
                "segment": "current_or_likely_users",
                "role": "ops",
                "claim_type": "vibe",
                "pain_code": "invoice_recon",
                "direction": "for",
                "evidence_quality": "recent_specific",
                "evidence_text": "",
                "source_kind": "consented_notes",
                "consent_status": "consented_notes"
            }
        ]
        td, ledger, config = self.with_files(rows)
        with td:
            result = discover_gate.analyze(str(ledger), str(config))
            self.assertFalse(result["valid"])
            self.assertTrue(any("invalid claim_type" in e for e in result["errors"]))
            self.assertTrue(any("evidence_text is required" in e for e in result["errors"]))

    def test_duplicate_interviews_count_once_for_sample_count(self):
        rows = [
            {
                "interview_id": "I01",
                "date": "2026-11-07",
                "segment": "current_or_likely_users",
                "role": "ops",
                "claim_type": "fact",
                "pain_code": "invoice_recon",
                "direction": "for",
                "evidence_quality": "recent_specific",
                "evidence_text": "Consented notes: first claim from same interview.",
                "source_kind": "consented_notes",
                "consent_status": "consented_notes"
            },
            {
                "interview_id": "I01",
                "date": "2026-11-07",
                "segment": "current_or_likely_users",
                "role": "ops",
                "claim_type": "fact",
                "pain_code": "invoice_recon",
                "direction": "for",
                "evidence_quality": "current_workaround",
                "evidence_text": "Consented notes: second claim from same interview.",
                "source_kind": "consented_notes",
                "consent_status": "consented_notes"
            }
        ]
        td, ledger, config = self.with_files(rows)
        with td:
            result = discover_gate.analyze(str(ledger), str(config))
            self.assertTrue(result["valid"])
            self.assertEqual(result["summary"]["unique_interview_count"], 1)
            self.assertIn("I01", result["summary"]["duplicate_interview_ids_deduped_for_sample_count"])

if __name__ == "__main__":
    unittest.main()
```

### Run the tests

```bash
cd .claude/skills/discover/scripts
python3 -m unittest test_discover_gate.py
```

Expected:

```text
....
----------------------------------------------------------------------
Ran 4 tests in ...s

OK
```

I have not run these here. This is the tested behavior I’m proposing to put under local tests.

---

## Revised `/discover` skill

### `.claude/skills/discover/SKILL.md`

```markdown
---
name: discover
description: Run privacy-preserving problem discovery and customer interviews. Use when the team needs evidence about who urgently has a problem before building, selling, or pivoting.
---

# /discover

Run problem discovery without overfitting to one founder, one account, or one company.

## Privacy defaults

Default to consented written notes. Recordings are optional.

Allowed evidence sources:
- consented written notes
- consented recording
- transcript created from a consented recording
- customer-provided email or artifact
- public or customer-provided artifact

Do not require verbatim quotes or timestamps for every claim. If a row contains a verbatim quote, it must be real. Never invent verbatim quotes.

Do not store evidence if the participant did not consent to storage. If the participant says the conversation is not for storage, write only an anonymized aggregate note if permitted.

## Inputs

Ask for:
1. Problem statement
2. Target segments to test
3. Allowed outreach channels
4. Interview target counts, if different from defaults
5. Consent rules the team wants to follow
6. Existing evidence ledger, if any

Do not use account-profile assumptions. If something is not supplied by the user or evidence files, mark it unknown.

## Files

- `company/hypothesis_card.md`
- `company/discover_config.json`
- `company/evidence_ledger.csv`
- `company/discover_readout.md`
- `company/sales_handoff.json`

## Step 1: hypothesis card

Write:

```markdown
Problem:
Who may have it right now:
Why this team might know:
Segments:
Kill condition:
Unknowns:
```

Approval gate: a founder approves the card before outreach.

## Step 2: configure targets

Copy `templates/discover_config.json` to `company/discover_config.json`.

Interview targets are advisory. They help prevent overconfidence, but they do not determine evidence quality.

Sample count answers: “Have we talked to enough of the right people?”
Evidence quality answers: “Did we learn something reliable enough to act on?”

## Step 3: interview guide

Use open-ended questions:
- Tell me how you do this today.
- What is hardest about it?
- When did it last happen?
- What did you do?
- What did it cost in time, money, risk, or missed revenue?
- Who else is involved?
- What have you already tried?
- What would happen if this stayed unsolved?

Avoid:
- Would you use our product?
- What features do you want?
- Would you pay for this?
- Leading questions
- Combining multiple questions at once

Consent script:

```text
I’m taking notes so we can learn about this problem. Is it okay if I store notes from this conversation for our team’s analysis? I won’t attribute anything outside our team without asking.
```

Recording script, only if needed:

```text
May I record this so I can focus on listening? Written notes are fine too.
```

## Step 4: evidence ledger

Use `templates/evidence_ledger.csv`.

Each row is a claim. Multiple rows can come from one interview. Duplicate interview IDs are expected and deduped for sample count.

Required fields:
- interview_id
- date
- segment
- role
- claim_type
- pain_code
- direction
- evidence_quality
- evidence_text
- source_kind
- consent_status

Evidence quality values:
- `first_hand_observation`: founder saw workflow or artifact directly
- `recent_specific`: participant described a specific recent event
- `current_workaround`: participant described current workaround
- `paid_or_budgeted`: participant already pays, has budget, or named existing spend
- `commitment`: participant committed data, intro, paid pilot, LOI, or next step
- `opinion_hearsay`: opinion, hypothetical, or secondhand claim

## Step 5: validate

Run:

```bash
python3 .claude/skills/discover/scripts/discover_gate.py company/evidence_ledger.csv company/discover_config.json
```

Fix malformed rows before making a recommendation.

## Step 6: readout

Readout order:
1. Evidence against
2. Sample status, clearly labeled advisory
3. Evidence quality
4. Strongest pain codes
5. Commitments
6. Recommendation

Possible recommendations:
- `INSUFFICIENT_DATA`
- `CONTINUE_DISCOVERY_OR_NARROW_SEGMENT`
- `ADVANCE_TO_SELL_TEST`

Advance to `/sell` only when evidence quality passes for at least one pain code, or a founder explicitly overrides the gate.

## Step 7: handoff to /sell

When advancing, write `company/sales_handoff.json`:

```json
{
  "source": "discover",
  "pain_code": "",
  "segment": "",
  "buyer_role_hypothesis": "",
  "strongest_evidence_summary": "",
  "evidence_against_summary": "",
  "current_workaround": "",
  "known_existing_spend": "",
  "commitments": [],
  "open_risks": [],
  "recommended_sell_test": "paid pilot or annual contract with opt-out"
}
```

## Approval boundaries

The agent may draft:
- hypothesis card
- outreach copy
- interview guide
- readout
- handoff to `/sell`

Human approval required for:
- sending outreach
- recording
- storing customer artifacts
- publishing or sharing notes
- contacting any customer
- signing any contract, LOI, pilot, or paid commitment

## Public sources read before citing

- Paul Graham, “How to Get Startup Ideas”
- Paul Graham, “Do Things That Don’t Scale”
- Michael Seibel, “How to get and test ideas”
- Emmett Shear, “Talking to users”
- Gustaf Alströmer, “How to talk to users”
- Sam Altman, “Startup Playbook”
```

---

## Grok Bot adaptation

Grok has two different surfaces:

1. **Grok Build / CLI**: supports repo files like `.grok/skills/<name>/SKILL.md`. I verified the official docs say it discovers skills from `.grok/skills`, `~/.grok/skills`, plugin skills, and configured skill paths. It also accepts Claude Code-compatible skill trees.
2. **Grok Bot**: supports chat-saved skills and routines. I verified the official Grok Bot docs say a useful skill states when to use it, required inputs/access, sequence of work, validation, output, and approval requirements. It can also learn by “Teach a task,” but the result is a draft and must be reviewed.

Since you asked for **Grok Bot**, use this as the private skill text. This is proposed behavior, not tested in Grok Bot.

### `grok-bot-skills/discover.md`

```markdown
Save this as a private Grok Bot skill called “Discover”.

Description:
Run privacy-preserving problem discovery for a startup idea. Use when we need to learn whether a problem is real before building, selling, or pivoting.

When to use:
- The user asks to validate a startup idea.
- The user asks who urgently has a problem.
- The user asks whether to build, pivot, or sell.
- The user asks to turn interview notes into a readout.

Required inputs:
- Problem statement
- Target segments, or permission to propose segments
- Approved outreach channels
- Interview notes, customer artifacts, or an evidence ledger
- Consent status for any notes, recording, transcript, or artifact

Privacy defaults:
- Default to consented written notes.
- Do not require recordings.
- Do not require verbatim quotes.
- Never invent quotes.
- Do not store or reuse notes when consent is missing.
- If evidence is summarized from notes, label it as summarized notes, not a quote.

Workflow:
1. Draft a hypothesis card:
   - Problem
   - Who may have it right now
   - Why this team might know
   - Segments
   - Kill condition
   - Unknowns
2. Ask for approval before outreach.
3. Draft non-pitch outreach. The user sends it.
4. Prepare an interview guide with open-ended questions:
   - Tell me how you do this today.
   - What is hardest?
   - When did it last happen?
   - What did you do?
   - What did it cost?
   - Who else is involved?
   - What have you already tried?
5. Convert notes into evidence rows.
6. Separate sample count from evidence quality:
   - Sample count: how many unique interviews per segment.
   - Evidence quality: specific recent examples, current workaround, paid or budgeted workaround, direct observation, commitments.
7. Put evidence against first.
8. Recommend one of:
   - INSUFFICIENT_DATA
   - CONTINUE_DISCOVERY_OR_NARROW_SEGMENT
   - ADVANCE_TO_SELL_TEST
9. If advancing, produce a handoff to the Sell skill:
   - pain code
   - segment
   - buyer-role hypothesis
   - strongest evidence
   - evidence against
   - current workaround
   - known existing spend
   - commitments
   - open risks
   - recommended sell test

Validation:
- Do not count duplicate interview IDs twice for sample count.
- Missing target segments are advisory, not fatal.
- Empty evidence means insufficient data, not failure.
- Malformed evidence should be called out before recommending action.
- Do not treat opinions or compliments as strong evidence.
- Do not treat free interest as sales validation.

Output:
Return:
1. Hypothesis card
2. Evidence summary
3. Evidence against
4. Advisory sample status
5. Evidence-quality assessment
6. Recommendation
7. Handoff to Sell, if applicable

Approval boundaries:
- The Bot may draft and analyze.
- The user must approve outreach, recording, storage of customer artifacts, publishing, customer contact, paid pilots, LOIs, and contracts.
```

### If you meant Grok Build instead of Grok Bot

Because Grok Build officially supports `.grok/skills`, you can mirror the same skill later with:

```bash
mkdir -p .grok/skills
cp -R .claude/skills/discover .grok/skills/discover
```

Do not run this yet if you want to keep everything uninstalled/unconnected.

---

# New `/sell` module

Purpose: consume `/discover` handoff and validate willingness to pay through a paid pilot, LOI, or recurring contract with opt-out.

Public sources I read before citing:
- Tom Blomfield, “How To Price For B2B”
- Tom Blomfield, “The Sales Playbook For Founders”
- Pete Koomen, “Enterprise Sales for Founders”
- “Inside the Group Partner Lounge: Turning users into paid customers”
- Sam Altman, “Startup Playbook”

### `.claude/skills/sell/SKILL.md`

```markdown
---
name: sell
description: Run founder-led sales, pricing, and paid-pilot validation after /discover identifies a strong pain. Use when the team has a buyer hypothesis and needs to test willingness to pay.
---

# /sell

Use this after `/discover`, not instead of `/discover`.

Goal:
Convert validated pain into paid evidence: paid pilot, annual contract with opt-out, LOI with price, or a clear no.

## Required inputs

Prefer `company/sales_handoff.json` from `/discover`.

If missing, ask for:
- Pain being sold against
- Target segment
- Buyer-role hypothesis
- Evidence that the problem is recent and costly
- Current workaround
- Existing spend or budget
- Known objections
- Candidate prospect

## Handoff gate from /discover

Proceed when either:
1. `/discover` recommendation is `ADVANCE_TO_SELL_TEST`, or
2. A founder explicitly overrides the discover gate.

If neither is true, return:

```text
This is not ready for /sell. Run more discovery or narrow the segment first.
```

## Sales principle

Founder-led sales pre-PMF is learning plus revenue. The founder should sell before hiring sales.

Do not optimize for a beautiful process. Optimize for:
- buyer clarity
- urgency
- price reaction
- commitment
- time to first value

## Step 1: qualify the prospect

On the first call, do not lead with a demo. Ask:

- What made you take this call?
- How do you handle this today?
- When did this last happen?
- What does it cost in time, money, risk, or lost revenue?
- Who owns this problem?
- Who controls budget?
- What happens if you do nothing?
- Have you bought software like this before?
- What would need to be true to move forward?
- If this worked, what would it be worth?

Disqualify if:
- no recent pain
- no owner
- no path to budget
- “just exploring”
- no willingness to schedule a concrete next step

## Step 2: value equation

Create `company/value_equation.md`.

Template:

```markdown
Customer:
Buyer/champion:
Pain:
Current workaround:
Annual cost of current workaround:
Expected value from product:
Assumptions customer agreed with:
Proof needed in pilot:
Proposed price:
Gross margin check:
Competition/alternative:
```

Pricing method:
1. Start with value to the customer.
2. Check cost as the floor, not the anchor.
3. Use competition only as context.
4. Prefer simple recurring revenue when possible.
5. Early prices can vary by customer.
6. If the price does not make the founder a little uncomfortable, it may be too low.

Pricing heuristics:
- For B2B, price as a meaningful fraction of value created.
- If replacing labor or consultants, anchor on their fully loaded cost.
- If unsure, pick a number and increase on each new customer until price becomes the reason some real prospects say no.
- Do not publish enterprise pricing too early.

## Step 3: paid-pilot validation

Default: do not offer a free pilot.

Preferred options, in order:
1. Annual or monthly recurring contract with 30–60 day opt-out.
2. Paid pilot with agreed success criteria and full-contract price discussed upfront.
3. Short free trial only if strategically necessary, with paid conversion terms agreed before the trial starts.
4. Design partnership only if tightly scoped, time-boxed, and linked to paid conversion.

Paid pilot template:

```markdown
Pilot customer:
Buyer:
Champion:
Pilot price:
Full-contract price if successful:
Timeline:
Success metric:
Baseline:
Data required:
Customer-side owner:
Our owner:
Check-in cadence:
Post-pilot decision meeting date:
What happens if success criteria are met:
What happens if success criteria are not met:
```

The pilot must answer:
- What are we proving?
- How will we measure it?
- Who decides?
- What is the paid next step?
- When is the decision meeting?

## Step 4: sales call output

After every call, write:

```markdown
Prospect:
Date:
Stage:
Pain:
Budget owner:
Decision process:
Value equation:
Objections:
Price quoted:
Reaction to price:
Next step:
Date of next step:
Disqualify? yes/no and why:
```

## Step 5: proposal

The agent may draft. Founder sends.

Proposal structure:
- Problem recap in the customer’s words
- Proposed outcome
- Pilot or contract terms
- Success metrics
- Timeline
- Price
- What we need from them
- Next meeting date

## Step 6: close or learn

Advance to close if:
- buyer confirms the pain is urgent
- success metric is agreed
- price has been discussed
- budget owner or buying path is known
- next step is scheduled

Return to `/discover` if:
- pain is weak
- segment is wrong
- buyer is wrong
- no one owns budget
- objections reveal a different problem

## Approval boundaries

Agent may:
- draft call guides
- calculate value equation
- draft pilot plan
- draft proposal email
- summarize objections

Founder must approve:
- contacting prospects
- quoting a price
- offering discounts
- pilot terms
- LOIs
- contracts
- customer data handling
- anything legal or financial

Legal handoff:
Use counsel/templates for contracts, data terms, liability, privacy, employment, or regulated industries. Do not let the agent make legal decisions.

## Sources read before citing

- Tom Blomfield, “How To Price For B2B”
- Tom Blomfield, “The Sales Playbook For Founders”
- Pete Koomen, “Enterprise Sales for Founders”
- “Inside the Group Partner Lounge: Turning users into paid customers”
- Sam Altman, “Startup Playbook”
```

### `.claude/skills/sell/templates/sales_handoff.json`

```json
{
  "source": "discover",
  "pain_code": "",
  "segment": "",
  "buyer_role_hypothesis": "",
  "strongest_evidence_summary": "",
  "evidence_against_summary": "",
  "current_workaround": "",
  "known_existing_spend": "",
  "commitments": [],
  "open_risks": [],
  "recommended_sell_test": "paid pilot or annual contract with opt-out"
}
```

### `.claude/skills/sell/templates/value_equation.md`

```markdown
# Value equation

Customer:
Buyer/champion:
Pain:
Current workaround:
Current annual cost:
Expected annual savings or revenue gain:
Assumptions customer agreed with:
Proof needed:
Proposed price:
Expected gross margin:
Competition/alternative:
Notes:
```

### `.claude/skills/sell/templates/paid_pilot_plan.md`

```markdown
# Paid pilot plan

Pilot customer:
Buyer:
Champion:
Pilot price:
Full-contract price if successful:
Timeline:
Success metric:
Baseline:
Data required:
Customer-side owner:
Our owner:
Check-in cadence:
Post-pilot decision meeting date:
What happens if success criteria are met:
What happens if success criteria are not met:
Risks:
```

### `.claude/skills/sell/templates/sales_call_note.md`

```markdown
# Sales call note

Prospect:
Date:
Stage:
Pain:
Budget owner:
Decision process:
Value equation:
Objections:
Price quoted:
Reaction to price:
Next step:
Date of next step:
Disqualify? yes/no and why:
```

---

## `/sell` Grok Bot skill

### `grok-bot-skills/sell.md`

```markdown
Save this as a private Grok Bot skill called “Sell”.

Description:
Run founder-led sales, pricing, and paid-pilot validation after Discover identifies a strong customer pain.

When to use:
- The user has a Discover handoff.
- The user wants to test willingness to pay.
- The user needs pricing, paid-pilot terms, or a first-customer sales process.

Required inputs:
- Discover handoff, or equivalent:
  - pain
  - segment
  - buyer-role hypothesis
  - strongest evidence
  - evidence against
  - current workaround
  - existing spend
  - commitments
  - open risks
- Candidate prospect, if any

Workflow:
1. Check readiness:
   - If Discover says ADVANCE_TO_SELL_TEST, proceed.
   - If not, ask whether the user wants to override or return to discovery.
2. Qualify the buyer:
   - What made them take the call?
   - How do they handle this today?
   - What did it cost last time?
   - Who owns the problem?
   - Who controls budget?
   - What must be true to buy?
3. Build a value equation:
   - Current cost
   - Expected value
   - Proof needed
   - Proposed price
   - Cost floor
   - Competition or alternatives
4. Recommend one validation path:
   - annual/monthly contract with 30–60 day opt-out
   - paid pilot with success criteria
   - short free trial only with paid conversion terms agreed upfront
   - return to discovery if no pain or buyer
5. Draft the pilot or proposal.
6. Stop before sending or committing.

Pricing rules:
- Start with customer value, not product cost.
- Cost is the floor, not the anchor.
- Competition is context, not the anchor.
- Keep early pricing simple.
- If no one reacts to price, the price may be too low.
- Do not invent customer willingness to pay.

Validation:
- Never treat a free user as a customer.
- Never treat a vague design partner as sales validation.
- A pilot needs a metric, owner, timeline, price, and post-pilot decision meeting.
- A quote, LOI, pilot, or contract requires user approval before sending.

Output:
Return:
1. Readiness assessment
2. Buyer qualification
3. Value equation
4. Proposed price or price range, with assumptions
5. Paid-pilot or contract plan
6. Proposal draft
7. Open risks
8. Approval checklist

Approval boundaries:
- The Bot drafts only.
- User approves customer contact, price quote, discount, paid-pilot terms, LOI, contract, data request, or any external message.
```

---

## Tested behavior vs proposed behavior

### Tested behavior, once you run the included tests locally

Covered by `test_discover_gate.py`:
- Empty ledger returns valid analysis and `INSUFFICIENT_DATA`.
- Missing configured segments are advisory, not fatal.
- Malformed rows fail validation.
- Duplicate interview IDs are counted once for sample count.

Run:

```bash
cd .claude/skills/discover/scripts
python3 -m unittest test_discover_gate.py
```

### Proposed behavior not yet tested

- Grok Bot private skills: the text matches Grok Bot’s documented skill requirements, but it must be saved and tested inside Grok Bot.
- `/sell` workflow: file-backed skill is written, but no automated tests yet.
- End-to-end `/discover -> /sell`: handoff format is defined, but should be tested next with a fictional company before using on real customer data.

Next practical step: run the `/discover` tests locally, then do one fictional end-to-end pass from `sales_handoff.json` into `/sell` before connecting any accounts or touching real prospects.
