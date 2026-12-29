# Realm Persona Studio · 角色工坊

Draft a character, try portraits and voices, and review what will be saved to Realm. Start with the [studio guide](NIMI_APP.md) or [中文使用指南](NIMI_APP.zh-CN.md).

## Editing and saving

Start from your own idea or pick a sample to edit. Copy it into the introduction only if you want it on the profile. Try a scene to compare two opening lines, or audition your own line with a voice you choose. The final checklist links to any fields that still need attention.

Review the changed fields before saving an existing persona. Choose text, image and speech models in Nimi Center under AI Models. A changed speech model refreshes the voices available for audition.

Keep the local draft, image candidates and post ideas separate from the Realm profile. A profile save updates supported fields for the authenticated owner under the chosen visibility. Posts and schedules stay local. Studio cannot currently publish them to Realm. Save pending changes before ending the session.

## Portraits and voices in Studio

Under Identity, compare circular and wide crops of a candidate before choosing your Studio portrait or cover. The first choice copies the Runtime artifact into private App storage. It does not publish media or change Realm visibility.

Audition named presets with the same line. Remember a take to reuse its voice in this persona’s editors. Studio keeps the recording even when the active model no longer offers that preset. Switch back in Nimi Center or explicitly choose another voice. The same preset can vary in delivery. Playing a saved take uses the original audio.

For a restored sample, **Voice identity** can save a personal record after explicitly checking one bound audio file against its local original and the active preset catalog. Receipt, delivery generation, model and preset are checked again before reuse. A selected Studio take takes precedence. This record is separate from any author-issued permission and never leaves Studio.

## Publish and maintain a profile

Choose a world and save the original writing, boundaries and opening as a private Persona. In **Publish & maintain**, review the avatar, wide cover, portrait, reference images and a representative sample. Check the original speech model and named preset without synthesizing. Keep appearance, tone and cadence in the local edition until you decide to submit them.

If this PC has no local copy, use **Choose files from this computer**. Review the avatar, cover and WAV take individually before saving to local storage. Each file is limited to 8 MiB. This does not select a speech model or share files with another app. A linked local original is labelled separately from a live audience view. After publishing, check the profile in a receiving app.

1. **Save local edition** keeps the review on this PC. If someone edits it elsewhere, compare both copies before choosing and saving. A change to the Realm version, file choice or home world requires another review.
2. On a supported desktop, confirm **Upload privately** for each file. The open page checks pending delivery briefly. Use Check again if processing continues. Resume the same transfer after interruptions. If the last send could not be verified, decide whether to send the bytes again. A queued file is already being processed.
3. Authorize public access to individual files only if you have permission. Each file becomes public independently, including if a subsequent profile save fails. Verify the complete profile and audience before confirming the replacement. The new version, current media, directory eligibility and viewer prerequisites have separate checks.
4. To replace an avatar, select the new image and review its original against the previous file if available. The rest of the profile and voice stay intact. To stop sharing, make the current profile private. Review public files separately, including earlier uploads recorded on this PC.

OASIS is the default public world. Eligible public profiles in OASIS or another public world can appear in discovery. Unlisted profiles can still be used through an exact source. Existing companions keep their own history and original setting. A public playback sample supplies no entitlement to original audio, generation or cloning.

Every profile replacement needs both conditions from the same owner read. A file access decision expires when its Realm delivery generation changes, even if access returns to the same setting. Keep an older draft open for comparison and explicitly save the reviewed result. The registered packages in this checkout support local review. Publishing requires a matching SDK, Kit, App Shell, Home Runtime and Realm. Unsupported hosts keep the local edition and disable submission. The [Realm follow-up brief](docs/realm-persona-publication-request.zh-CN.md) describes the remaining cross-system checks.

## Cast a work in Stage

Save the writing and choose a Studio portrait. In **Overview → Review role**, check the files, allow the current edition and keep the window open. In Home, authorize only the intended Stage installation for **Review role** and **Receive media**. Request the role in Stage, return to Studio to approve the request, then confirm your selection in Stage. Stop sharing when finished.

The saved Realm work and the copy in Stage are separate. An edit in Studio is visible to Stage only after another review. A private local file or a Stage receipt does not publish the file. Drafts and unused takes stay in Studio.

## Development

Install the registered packages with `pnpm install --frozen-lockfile`. The current lockfile predates world search and pagination. Test these features with matching SDK and Kit 0.28.0 candidates, including the native package for your platform, and App Shell 0.29.0. Keep local package overrides out of Git. Update the dependencies and lockfile together once the packages are available. The [product review](docs/persona-studio-product-review.zh-CN.md) records the tested boundaries.

Sign in to Nimi Home, enable Developer Mode and run `pnpm dev` for the supervised app or `pnpm run dev:web` for the browser. Use `pnpm storybook` to inspect components. Start at Studio → Pages → First Persona, Overview or Publication. The examples have no connected storage, Realm write access or AI execution.

Build the renderer, Web and mobile assets with `pnpm run build`, `pnpm run build:web` and `pnpm run build:mobile`. Check save, discard, voice changes and revocation with a test profile. For release preflight, run `pnpm exec nimi-app check --production` and `pnpm run build:web:release`.

Earlier release links  [v0.1.6](https://github.com/nimiplatform/nimiapp-realm-persona-studio/releases/tag/v0.1.6) · [#86](https://github.com/nimiplatform/nimi-app-registry/pull/86)
