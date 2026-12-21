# Realm Persona Studio AGENTS.md

> Authoritative module-level instructions for AI agents working on Realm Persona Studio.

## Identity

- **App name (English)**: Realm Persona Studio
- **Canonical Nimi app_id**: `nimi.realm-persona-studio`
- **Electron App Access id**: `nimi.realm-persona-studio`
- **One-line**: Owner-facing Desktop, Web and local Android creation app for user-owned Realm Personas.
- **Status**: Pre-Alpha, not yet launched.

## Architecture

| Layer | Technology | Location |
|-------|-----------|----------|
| Desktop shell | Desktop-supervised Electron 45 | `src-electron/` |
| Renderer | React 19 + Vite 7 + Tailwind 4 | `src/shell/renderer/` |
| Routing | react-router-dom 7 | `src/shell/renderer/app-shell/routes.tsx` |
| Auth & runtime bridge | Shared Kit sessions; protected Desktop or admitted direct Web or Android carrier | `src-electron/`, renderer entries |
| UI components | `@nimiplatform/kit` (npm) | renderer-wide |
| Platform client | `@nimiplatform/sdk` (npm) | `app-shell/studio-platform.ts` |
| State | Connection-scoped React state and QueryClient | `App.tsx`, `app-shell/studio-scope.tsx` |
| Dev port | 1450 | `vite.config.ts` |
| Dev port cleanup | Manual stale-listener cleanup; never wired into the exact doctor-controlled renderer command | `scripts/ensure-dev-renderer-port.mjs` |

## Spec Authority & Sync

Closed v2 containers under `.nimi/spec/realm-persona-studio/canonical/**` are
Realm Persona Studio's canonical product/app authority. Read only the affected
containers or bounded authority context; do not create parallel authority roots
(`apps/realm-persona-studio/spec/**`, repo-root `spec/**`, sibling
`.nimi/spec/<other>/**`).

`.nimi/methodology/authority-authoring.yaml` is the package-managed authoring
guide; refresh with `pnpm exec nimicoding sync --apply` after bumping the
package.

The current spec-4 Nimi App Access surface admits owner PersonaCharacter
portfolio, detail, create, replace, and private owner delete through the host-injected
`client.realm.personaCharacter.listOwned/getOwned/create/replace/delete` methods under
`realm.data`; writes use the complete PersonaCharacter profile contract,
`replace` uses `toProfileInput` plus the latest `baseContentHash`, and ordinary
delete is exposed only for private owner-created PersonaCharacters. The Studio UI
may call this product object Realm Persona, but legacy RealmPersona DTO and
controller names are not callable authority. Publication lifecycle, unpublish
or retirement, media upload, materialization, and friendCount gaps must fail
closed until an exact operation exists. `/portfolio` must not call Forge-imported system,
creator, world-maintainer, or dev surfaces. `/api/creator/agents`,
`/api/agent/dev/my-agents`, and `/api/agent/forge-imported-system/**` are
explicitly non-current legacy anti-targets.

The first-version owner-visible metric field is top-level `friendCount`.
Do not invent `agentFriendCount`. Do not zero-fill if the source is
unavailable — render an explicit "source unavailable" state.

## Hard Boundaries

### Scope boundary
- **In scope:** owner-created Realm Personas, public profile/settings, visual identity candidates, persona-authored posts, single local schedule, source-backed `friendCount`.
- **Out of scope:** LocalAgent private runtime / memory / emotion state, creator-world character management, Forge-imported system curation, direct persona chat from Studio, version history / rollback diffs, performance analytics, gift/economic settlement, team collaboration.

### Failure mode
- Fail-closed on every typed contract or source-availability gap. No pseudo-success, no synthesized placeholders, no zero-fill metrics, no parallel app-local shadow truth.
- Realm publish success only after `PostsService.createPost` returns a canonical post object.
- AI generation output is candidate material until owner human review.
- Local schedule store is single-candidate, foreground-only, app-local (not Realm campaign/queue).

### Auth boundary
- Studio does **not** own access or refresh tokens (mirrors parentos PO-SHELL-008 / K-ACCSVC-008).
- Studio does not implement passwords, token exchange, durable credential custody or Runtime defaults. Desktop follows Home; Web and Android use the shared Kit official Nimi login and direct carrier.
- Keep query caches, client references, private drafts and pending work inside the captured connection scope. Explicit exits use the existing dirty/pending form guard; invalid identity always retires the view.
- Registry source admission and first Home confirmation remain real prerequisites. Public operation failures never become empty data or a synthetic successful result.

## Development Principles

### No legacy, no shims
- This project starts standalone. There is no prior deployed version, no migration burden.
- No compatibility layers, adapters, or shims.
- No "simple version first, fix later" shortcuts.
- No backward-compatible fallback logic.
- Full storybook scope from day one.

### Fail-close
- Missing platform client → fail-close, show capability unavailable in product copy.
- Realm API failure → show typed failure category (`realm-unavailable`, `access-denied`, etc.), not silent retry.
- AI generation failure → preserve owner draft, never invent placeholder text.
- Schedule due time arrives but post draft missing → fail, do not publish stale draft.

## Admission Inputs

`nimi.app.yaml`, `ADMISSION.md`, `SECURITY.md`, and `.nimi/admission/**` are
developer-submitted review inputs, not platform admission truth. They mark
their own role:

- `nimi.app.yaml` → `manifest_role: submitted-input`
- `.nimi/admission/submission.yaml` → `submission_role: developer-submitted-input` and `admission_truth: platform-owned-after-review`
- `.nimi/admission/build-profile.yaml` → `profile_role: developer-workflow-input`

Reviewer boundary: Nimi Platform review owns final admission, release
descriptors, ordinary-user visibility, install availability, and permission
grants. Do not promote any local file or `dist/nimi-app-submission.json`
field into a release/permission claim.

When editing admission inputs:

- Keep `app_id: nimi.realm-persona-studio` identical across the manifest,
  `submission.yaml`, `scripts/pack.mjs`, Runtime/SDK callers, and the Tauri
  identifier. Do not introduce a second OS-bundle-only app identity.
- New scope declarations in `nimi.app.yaml` must carry an explicit
  `purpose:` and a real product justification — they are review transparency,
  not grants.
- Never add fields that claim grant/approval semantics
  (`permission_grant: granted`, `public_admission_truth: true`, etc.).

## Verification

```bash
pnpm validate                  # published app-tools configuration check
pnpm build                     # renderer and Electron build
pnpm test
pnpm lint
pnpm check:spec-consistency
```

## CI

`.github/workflows/ci.yml` runs the App configuration, spec, i18n, typecheck, lint, tests, renderer build, and Electron build. CI success does not establish platform admission.

## Retrieval Defaults

Start with: `.nimi/spec/realm-persona-studio/canonical/`, `src/shell/renderer/app-shell/`, `src/shell/renderer/features/portfolio/`.

Skip: `node_modules/`, `dist/`, `src-tauri/target/`, `src-tauri/gen/`, lockfiles.

## Code Conventions

- ULID for new app-level IDs.
- ISO 8601 for date/time fields.
- ESM imports use `.js` extension even for `.ts` files.

<!-- nimicoding:managed:agents:start -->
# Nimi Coding Managed Block

- Canonical product authority lives under `.nimi/spec/**` (`*.authority.yaml` or `*.authority.md` only). Keep derived and local verification output under `.nimi/local/**`; it is never product authority.
- Invoke the pinned project-local CLI as `pnpm exec nimicoding` from the repository root (never a global `nimicoding` binary in `PATH`). Routine implementation against settled contracts needs no authority call; query on demand when editing `.nimi/spec/**` or resolving an authority, ownership, static-dependency, or explicit-link question.
- Before editing authority, running authority or code queries, or adding `@nimi-authority` markers, read `.nimi/methodology/authority-authoring.yaml` on demand for full commands, budgets, boundaries, and examples.
- After editing `.nimi/spec/**`, run `pnpm exec nimicoding authority fmt` on each changed file, then `pnpm exec nimicoding authority check .nimi/spec` on the complete canonical root. Refused, missing, or incomplete results supply no usable context; pause only decisions that depend on them.
<!-- nimicoding:managed:agents:end -->

<!-- nimi-app:managed:start -->
## Nimi App development

- For Nimi feasibility, integration, upgrades, Home introductions, verification or release, use the [App lifecycle guide](.agents/skills/nimi-app-lifecycle/SKILL.md) and the relevant scenario. Follow this App's own guides for business tasks.
- Keep the user's scope and decisions. Audits and plans deliver evidence and recommendations. Implement only when authorized. Recheck earlier assumptions if inputs change.
- `nimi.app.yaml` v2 declares intent. `package.json` supplies the version. Preserve the App's Host, product logic, accounts, registry ranges and licenses. Use the public SDK and App Shell for Nimi access.
- **Keep integration non-intrusive and ownership clear**: Nimi Center (`<nimi-shell>`) owns sign-in, PC connection status, transient reconnect notices and model selection. Mount `<nimi-shell>` as an empty sibling (never wrap the App root) and gate Nimi actions on demand with `requireNimiRuntime()`. Do not add persistent Nimi status bars, connection badges or optional-slot nags to App headers, sidebars or onboarding. Unauthenticated usage, draft lifecycle and local/managed storage strategy belong strictly to the App, not Nimi.
- Keep the English Home introduction in `NIMI_APP.md` and translations in `NIMI_APP.<lang>.md` for other languages. Keep App-specific instructions outside this managed block and the lifecycle skill directory.
- Verify the actual user outcome. Report command checks separately and mark relevant unrun paths `NOT-VERIFIED` with their impact.
<!-- nimi-app:managed:end -->
