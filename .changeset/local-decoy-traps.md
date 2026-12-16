---
"envsec": minor
"@envsec/core": minor
"@envsec/sdk": minor
"@envsec/tui": minor
---

Add decoy contexts and alerts. `envsec trap add` creates a context with synthetic credentials that looks like any other, and reading it alerts you. `envsec alerts` configures the desktop window, an optional webhook and shows the alert log, also from the TUI. With `envsec alerts scramble on`, reading a decoy makes envsec return wrong values for the real secrets until `envsec alerts restore`.
