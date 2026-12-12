---
about: "Go releases before 1.25 accept only a three-field go-import meta tag and discard a four-field one, so a module served with a directory field does not resolve at all for them; go-vanity emits three fields when an entry has no dir"
saw:
  - source/vanity-worker/src/index.ts
---

`parseMetaGoImports` in `cmd/go/internal/vcs/discovery.go` accepts `len(f) == 3 || len(f) == 4`
from Go 1.25. Earlier releases accepted exactly three fields, so the tag is skipped, and the go
command reports that no go-import meta tag was found. It does not fall back to the repository
root. `goImportContent` in `src/index.ts` appends the directory as the fourth field only when the
registry entry has `dir`, so a module at its repository root stays resolvable by any Go release.
