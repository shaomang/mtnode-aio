# Batch Container

Right-click an empty spot on the canvas → "Batch Container". Replaces implicit per-node batch flags with an explicit loop subgraph: wire nodes inside using **single-item logic** while the engine handles iteration, isolated concurrent workers, incremental caching, and anti-overwrite saving.

## Ports
- **Control In (Port 0)**: Triggers incremental batch run when signaled
- **Data In (Ports 1..K)**: Configured in **⚙ Settings** as:
  - `🔁 Iter In`: Split & loop per item (reads `BatchList` directly, or auto-splits JSON / Markdown / YAML / delimiter / `input_form` list)
  - `📌 Shared In`: Passed identically into every iteration (e.g., character sheet, style guide)
- **Data Out (Ports 0..M-1)**: Emits a `BatchList` containing accepted items (`accepted !== false`), rendered as a dual-rail wire with `✓M/N` badge
- **Control Out (Last Port)**: Fires after batch completion

## Single-Item Debug & Result Workbench
- **Inspect Switcher**: Header `◀ #k/N · title ▶` hydrates internal nodes with item `k`'s inputs and cached snapshots; running **▶ Run Item** executes only item `k` without touching the rest
- **Concurrency & Fingerprinting**: Defaults to concurrency ×3 for API flows and auto-throttles to ×1 when a local GPU node is inside (overridable in **⚙**). Editing one item marks only that item `stale`; unchanged items reuse cached snapshots
- **Persistent Result Workbench (`⊞ Workbench`)**: Gallery grid & comparison table views, 2–4 item side-by-side compare, live `✓ Accept / ✕ Reject` filtering, inline `✎ Tune & Rerun` (edit input, `extraPrompt`, `Seed`), `⧉ Detach` to standalone canvas nodes, and one-click export of accepted outputs

## Notes
- Anti-overwrite paths automatically insert `_{index0}_{title}` before the file extension unless explicit template variables (`{{index}}`, `{{index0}}`, `{{title}}`, `{{total}}`, `{{container}}`, `{{field.col}}`) are used
- Multiple `🔁 Iter In` ports support **Zip** (row-aligned, default) and **Cartesian** (all pairs, confirms above 25 iterations)
- Legacy batch nodes on older canvases show an inline banner to upgrade to an explicit Batch List + Batch Container in one click (`Ctrl+Z` undoable)
