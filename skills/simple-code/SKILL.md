---
name: simple-code
description: "Use when implementing, refactoring, or reviewing code for readability, lower control-flow complexity, and practical module boundaries. Prefer the smallest behavior-preserving change supported by real callers and tests."
---

# Simple code

Make behavior and dependencies easy to understand locally. Fewer lines, files,
or branches alone do not make code simpler. Follow repository conventions and
stay within the authorized scope. Preserve behavior unless a change is requested.
These rules are self-contained; the source links are attribution, not prerequisites.

## Understand before changing

1. Read the affected operation, its real callers, nearby conventions, and tests.
   Identify inputs, outputs, public APIs, errors, and ownership of mutable data.
2. Trace side effects, validation order, asynchronous sequencing, cancellation,
   and resource lifetimes. Distinguish logical completion from actual settlement.
3. Identify the concrete maintenance problem. Compare a local change with leaving
   the code alone; include the cost of new indirection and caller migration.
4. Run relevant baseline checks before restructuring. Record existing failures
   and blocked checks rather than assuming the starting state is clean.

## Make control flow readable

- Reduce independent decisions (cyclomatic complexity) and nesting or mental
  state (cognitive complexity) where behavior permits. Metrics identify review
  candidates; they are neither targets nor proofs of correctness.
- Use guards and early exits for invalid or finished cases when they clarify the
  main path. Preserve validation order, error precedence, cleanup, and `finally`.
- Keep the orchestration path visible. Extract a cohesive operation with a name
  that explains its purpose, not a helper for each line or branch.
- Do not move branches into helpers just to lower a score. Evaluate the decisions
  and state a reader must track across the whole operation, including helpers.
- Name non-obvious predicates. Keep order-sensitive effects out of predicates
  and dense expressions; make state transitions and asynchronous waits explicit.
- Prefer ordinary conditions and loops over nested ternaries and clever chains.
  Use a switch or lookup table only when cases share the same execution semantics.
- Name values and operations for domain intent. Avoid ambiguous flags and names
  that expose incidental implementation instead of the caller's purpose.
- Let code reveal intent. Keep comments for non-obvious constraints, reasons,
  and tradeoffs; do not add boilerplate that narrates obvious statements.

Do not impose arbitrary function-length or complexity limits. A longer cohesive
operation can be clearer than many trivial helpers that force readers to jump.

## Keep boundaries practical

- Group behavior that changes for the same reason. Give each module a cohesive
  responsibility and a small public surface; hide its policy and representation.
- Separate pure transformations from I/O when that makes behavior easier to
  understand or test. Keep sequencing and resource ownership with a clear owner.
- Start with ordinary functions and concrete types. Add a seam only for current
  coupling, testing, or substitution pressure, not hypothetical future growth.
- Do not prescribe interfaces, dependency injection, factories, repositories,
  or layers for one implementation. Keep useful existing boundaries rather than
  flattening everything in the name of simplicity.
- Prefer a local restructuring over a framework or rewrite. Every new abstraction
  must remove more reasoning or maintenance burden than it introduces.

## Reuse the same knowledge

Compare the rules and real callers before extracting shared code. Similar loops,
UI shapes, or names do not prove that two operations implement the same concept.

- Share stable policy that real callers must keep consistent, including build or
  test tooling when appropriate. Keep package-specific products and behavior local.
- Keep concepts with different contracts separate, especially error handling,
  validation, cancellation, ordering, and resource ownership. Accept duplication
  when sharing would force unrelated semantics into flags or callbacks.
- Design the smallest shared API that serves the current callers. Sketch those
  calls before adding machinery; avoid a generic configuration language.
- Judge reuse by knowledge centralized, not lines removed. Include navigation,
  configuration, and migration costs when deciding whether extraction helps.
- Use local mutation for owned temporary accumulators when it is clearer. Protect
  shared and caller-owned data according to its contract; do not mandate universal
  immutability or copy data without a reason.

## Preserve behavior and verify

Make one cohesive change at a time. Unless explicitly authorized otherwise,
preserve public signatures, outputs, error types and causes, side effects, and
ordering. Retain trust-boundary validation and safeguards against data loss.

Keep locking, transactions, initialization, cancellation, cleanup, and resource
release semantics intact. Do not parallelize sequential work or treat a cancelled
operation as settled without evidence that the existing contract permits it.
Avoid swallowing errors, replacing useful causes with generic messages, or adding
fallbacks merely to make checks pass.

- Use existing behavior tests first. Add focused characterization tests when
  affected behavior lacks coverage, deriving expectations from its contract.
- For a bug or new behavior, prefer a regression test first. Confirm that its
  failure demonstrates the intended missing behavior, not a setup error.
  Passing characterization tests before a refactor are valid; no artificial red
  phase or deletion of existing implementation is required.
- Test observable behavior and critical exceptional paths, not helper structure
  or coverage metrics. Use mocks only at necessary external seams.
- Run relevant focused checks and the repository's required broader checks.
  Inspect the actual output and exit status; a linter does not prove a build,
  integration, or native acceptance scenario.
- Report what changed, what ran, results, existing failures, and blocked checks.
  Separate observed evidence from proposals and unverified expectations.

## Review the result

- Can a reader follow the main and exceptional paths without chasing trivial helpers?
- Did decisions and nesting decrease in substance, without moving complexity or
  changing errors, ordering, cancellation, or cleanup?
- Does each boundary own a cohesive concern, and does every abstraction solve a
  current problem rather than a speculative one?
- Do shared APIs serve real callers with the same policy without merging distinct
  semantics or imposing unnecessary configuration?
- Are claims about preserved behavior and passing checks supported by evidence,
  with material limitations named?

## Sources and adaptation

This is an original, selective synthesis, not adoption of every upstream rule.
The complexity and boundary guidance combines these ideas; it does not imply that
all sources explicitly cover cyclomatic complexity or clean architecture.

- **obra/superpowers — skills:** [Test-driven development](https://github.com/obra/superpowers/blob/bb92a77741419a4ab5f06e711a283343f1ada0c3/skills/test-driven-development/SKILL.md)
  and [Verification before completion](https://github.com/obra/superpowers/blob/bb92a77741419a4ab5f06e711a283343f1ada0c3/skills/verification-before-completion/SKILL.md).
  Adapted behavior-focused tests, minimal implementation, and fresh verification;
  not universal test-first refactoring or mandatory deletion.
- **affaan-m/everything-claude-code — skill:** [Coding standards](https://github.com/affaan-m/everything-claude-code/blob/d29cf651c795869f733669c33e3d33dfd8307d10/skills/coding-standards/SKILL.md).
  Adapted descriptive naming, readability, KISS, DRY, YAGNI, and explicit errors;
  not universal immutability, language-specific conventions, or size limits.
- **anthropics/claude-plugins-official — agent, not a skill:** [Code simplifier](https://github.com/anthropics/claude-plugins-official/blob/ceb9b72b4c4c20ad39efce780edd0aabe80ebce3/plugins/code-simplifier/agents/code-simplifier.md).
  Adapted behavior preservation, explicit control flow, reduced nesting, and
  restraint against over-simplification; repository conventions take precedence.

Repository popularity reported in the supplied GitHub API research snapshot of
2026-10-12: approximately 297k, 277k, and 38k stars, respectively. These counts are
repository-level context, not an exhaustive ranking, proof of skill quality, or
proof of low-complexity coverage. Links pin the source revisions used.
