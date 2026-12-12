# Batch List

Right-click an empty spot on the canvas → "Input nodes" → "Batch List". An explicit batch data source supporting multi-file drops, line lists, and multi-column tables.

## Ports
- **In (In 1, In 2, …)**: Dynamically growing data ports (no control port) that accept multiple upstream nodes (text / image / form / other batch sources) and aggregate all connected values ahead of manual items
- **Out**: Fixed 1 output emitting a `BatchList`, rendered as a **dual-rail batch wire** with a `×N` midpoint badge; emits wired items plus checked manual items

## Usage
- **Multi-Wire Aggregation**: Wire any upstream nodes directly into the left input ports to aggregate multiple sources into a single `BatchList`; the header shows the live wired + manual item breakdown
- **Simple List**: Each row holds a text entry or local file (image / audio / video / text). Drag multiple files straight onto the card, click **+ Files**, or use **Paste Split** (auto-parses JSON arrays, Markdown headings, `---` delimiters, or lines)
- **Multi-Column Table**: Switch to "Table" or open the persistent **Table Editor** to add custom columns (e.g., `Character`, `Shot`, `Mood`), referenced inside a Batch Container as `{{field.columnName}}`
- **Enable Toggle**: Uncheck any row to skip it without deleting data; connected Batch Containers keep completed caches for unaffected rows
- Dropping 2 or more files onto empty canvas offers a choice to combine them directly into one Batch List node

## Downstream Interop
- Wired to a **Batch Container** `🔁 Iter In`: iterates one row at a time
- Wired to a regular **Text / AI Processing** node: auto-reduces all enabled items into a structured Map-Reduce prompt
- Wired to a **Function (JS)** node: passes a standard JS array directly
- Wired to a **Save** node: writes non-overwriting per-item files (`{name}_{index0}_{title}.{ext}`)
