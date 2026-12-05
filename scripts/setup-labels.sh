#!/usr/bin/env bash
# Creates or updates the labels used by docs/WORKFLOW.md.
# Usage: ./scripts/setup-labels.sh [owner/repo]   (defaults to the current repo)
set -euo pipefail

repo_args=()
if [[ $# -gt 0 ]]; then
  repo_args=(--repo "$1")
fi

label() {
  gh label create "$1" --color "$2" --description "$3" --force ${repo_args[@]+"${repo_args[@]}"}
}

# Types
label "inbox"             "fbca04" "New input from Martin; the PM triages it"
label "epic"              "5319e7" "A triaged request broken into tasks"
label "task"              "1d76db" "One unit of work for one role"
label "bug"               "d73a4a" "Something is broken"
label "architecture"      "0e8a16" "Proposal to change docs/ARCHITECTURE.md or its enforced rules"
label "status-board"      "000000" "The PM's pinned project status issue"

# Roles
label "role:gameplay"     "0f6e56" "Gameplay dev: src/sim, render plumbing, main loop"
label "role:ui"           "185fa5" "UI dev: HTML/CSS overlay"
label "role:art"          "d4537e" "Artist: models, effects, assets"
label "role:qa"           "ba7517" "QA: tests and verification"
label "role:tech-lead"    "534ab7" "Tech lead: architecture, tooling, docs and code review"

# Status
label "status:ready"       "c2e0c6" "Dependencies done; can be picked up"
label "status:in-progress" "bfd4f2" "A worker is on it"
label "status:review"      "d4c5f9" "PR open, waiting for review and QA"
label "status:blocked"     "f9d0c4" "Waiting on something; the issue says what"
label "needs:martin"       "e99695" "Waiting for a decision from Martin"

# Review outcomes (PRs)
label "reviewer:approved"  "0e8a16" "Tech lead found no blockers"
label "qa:passed"          "0e8a16" "QA verified all acceptance criteria"
label "changes-requested"  "b60205" "Tech lead or QA requested changes"
label "type-cost:accepted" "c5def5" "Expected type-count growth: the Type cost CI job passes (docs/TYPE-COST.md)"

echo "Labels are set up."
