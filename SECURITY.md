# Security

## Credential custody

- Do not store Realm credentials, Runtime access tokens, or Runtime refresh tokens in this repository or in any app-local storage.
- **Runtime** owns app registration, active session admission, operation access enforcement, and Nimi credential custody (including access and refresh tokens). **Desktop** provides exact Electron Host supervision, process lifecycle management, and user management entrypoints.
- Studio must not render app-local login, initiate OAuth flows, exchange OAuth codes, persist or clear Runtime sessions, bootstrap Runtime defaults, or hold bearer/refresh tokens.

## Nimi client

- Use the current App Shell scope via `src/shell/renderer/app-shell/studio-platform.ts`. Use typed managed integration file delivery for Stage. Selecting or previewing a file never triggers upload. A protected owner operation reads only the reviewed file under its App storage partition.
- Do not introduce direct bare Runtime or Realm requests, legacy Tauri IPC paths, parallel Nimi client construction, custom unary transport, caller metadata injection, or app-managed Runtime registration.

## Permission posture

- Treat `app_access` domains declared in `nimi.app.yaml` (`realm.data`, `runtime.consume`, `integration.provide`) as capability declarations, not self-granted operational authorization. Active session admission and operation access are enforced by Runtime, while Registry/Platform review governs catalog approval and approved release descriptors (and any separate Integration standing resource permissions remain independent).
- An offer is scoped to one saved work, one active session and one confirmed Stage receiver. Home grants each operation. The Runtime-supplied name only filters requests. Positive author confirmation binds the first accepted review to the Runtime-supplied consumer reference. Other readers, older versions, unreviewed media and late confirmations must fail closed. Stopping does not revoke Home permissions or erase previously accepted copies.
- Do not synthesize success on a typed contract gap (missing artifact, missing scope, or missing identity). Fail closed and surface a typed capability-unavailable state to the owner.

## Publication and recovery

- Store local reviews and individual transfer receipts in private account storage with expected digests. Reject mismatched character, version, role, type, length or file hash. Never persist publication consent or automatically repeat an uncertain transfer.
- Require independent decisions for private upload, public access or restriction of one verified file, and a complete profile replacement. A published resource can outlive a failed replacement. The local history check can only find recorded uploads. It is not an account-wide inventory.
- Keep upload transport, original audio capabilities, model routes, device paths and local identifiers out of the profile. Verify the owner record after writes. Every full replacement, including a privacy restriction, requires a hash and revision from the same owner review. Preserve unbased notes for manual comparison only. Never retry a rejected write.
- Consent to change public access in either direction covers one verified READY delivery generation. Never infer it or exchange it for the current value after confirmation. A changed session stops the action. A conflict requires review and new consent. If a response is lost, inspect the resource before deciding what to do.
- Public playback conveys no right to reference generation or cloning. Restricting the profile does not revoke independent resources, already delivered copies or established companions.

Local voice notes are preferences in account-partitioned Studio storage. Changing the sample, file delivery generation, model or preset invalidates reuse. A preference authorizes no publication, companion setup, cloning or synthesis on behalf of another account. Studio retains no reusable authorization receipt.

## Reporting a vulnerability

If you discover a vulnerability in Realm Persona Studio, do not open a public issue. Contact the Nimi Platform security team through the channel listed in the Nimi developer portal.
