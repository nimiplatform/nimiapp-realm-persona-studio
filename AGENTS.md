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

- For auditing adaptation feasibility or cost, creating, adapting, upgrading or releasing this App, read [the lifecycle skill](.agents/skills/nimi-app-lifecycle/SKILL.md) and only the relevant scenario. Audit-only requests do not begin implementation; prior reports remain evidence-dependent.
- `nimi.app.yaml` (`schema_version: 2`) is the sole declarative intent file (`carriers`, `locales.en`, `ai_slots`, `remote_access`, `surface_tone`, `storage_policy`, `build`), and `package.json` is the sole version source. Use `@nimiplatform/app-shell` (`<nimi-shell>`, `<nimi-status-pill>`, `<nimi-model-pill slot-id="...">`, `waitForNimiShell()`) and `nimiAppVitePlugin()` from `@nimiplatform/app-tools/vite`. Never import `@nimiplatform/app-shell/runtime` in `web`/`managed-web` carriers or use `<nimi-model-pill slot=...>`.
- Keep App-owned product behavior, Host code, business accounts and non-AI services with this repository. Declare registry versions for `@nimiplatform/sdk` and `@nimiplatform/app-shell`, plus `@nimiplatform/kit` for `native` Electron hosts or optional Kit UI and loopback OpenAI support. Keep the App's ranges when updating App Tools.
- Development and local `pack --target <t> --production` may consume complete local `.tgz` overrides; public `check --production`, `build --production`, `check/pack --storefront --production`, and `web-release` require published registry resolutions. `check` unconditionally verifies installed `node_modules` freshness for all `@nimiplatform/*` dependencies.
- App Tools owns its lifecycle skill, this block, managed release workflows and scaffold lock (for fresh scaffolds); preserve other instructions, product source and licenses. Existing adoption does not create a scaffold lock or redundant `.nimi/*.yaml` files.
- Maintain root `NIMI_APP.md` as the canonical English (`en`) user introduction (purpose, first steps, configuration, data handling, limitations and help) and `NIMI_APP.<lang>.md` for non-`en` locales; `NIMI_APP.en.md`, `metadata.readme` and README fallback are strictly forbidden. Sync never overwrites or recreates user introductions.
- Product-operation guides apply to their specific business tasks; they do not replace the Nimi development boundary.
- Reuse the user's confirmed scope and authorization. Report command checks separately from actual App journeys; unrun relevant paths remain NOT-VERIFIED.
<!-- nimi-app:managed:end -->
