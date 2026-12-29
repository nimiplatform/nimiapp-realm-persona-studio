# Realm Persona Studio · 角色工坊

Draft a character, try portraits and voices, and review what will be saved to Realm. Start with the [studio guide](NIMI_APP.md) or [中文使用指南](NIMI_APP.zh-CN.md).

## Editing and saving

Start from your own idea or pick a sample to edit. Copy it into the introduction only if you want it on the profile. Try a scene to compare two opening lines, or audition your own line with a voice you choose. The final checklist links to any fields that still need attention.

Review the changed fields before saving an existing persona. Choose text, image and speech models in Nimi Center under AI Models. A changed speech model refreshes the voices available for audition.

Studio keeps drafts, unused image candidates and creation history in private storage on the host PC. A profile save updates supported fields for the authenticated owner under the chosen visibility. Posts and schedules stay local. Studio cannot currently publish them to Realm. Save pending changes before ending the session.

## Portraits and voices in Studio

Under Identity, compare circular and wide crops of a candidate before choosing your Studio portrait or cover. The first choice copies the Runtime artifact into private App storage. It does not publish media or change Realm visibility.

Audition named presets with the same line. Remember a take to reuse its voice in this persona’s editors. Studio keeps the recording even when the active model no longer offers that preset. Switch back in Nimi Center or explicitly choose another voice. The same preset can vary in delivery. Playing a saved take uses the original audio.

For a restored sample, **Voice identity** can save a personal record after explicitly checking one bound audio file against its local original and the active preset catalog. Receipt, delivery generation, model and preset are checked again before reuse. A selected Studio take takes precedence. This record is separate from any author-issued permission and never leaves Studio.

## Publish and maintain a profile

New drafts default to the official OASIS world when available. Studio looks it up by ID. Search Realm by name across all eligible worlds or choose **Show more worlds** to select another. Save the original writing, boundaries and opening as a private Persona. In **Publish & maintain**, review the avatar, wide cover, portrait, reference images and a representative sample. Check the original speech model and named preset without synthesizing. Keep appearance, tone and cadence in the local edition until you decide to submit them.

If this PC has no local copy, use **Choose files from this computer**. Review the avatar, cover and WAV take individually before saving to local storage. Each file is limited to 8 MiB. This does not select a speech model or share files with another app. A linked local original is labelled separately from a live audience view. After publishing, check the profile in a receiving app.

1. Choose the audience and select **Save local edition**. This keeps the review on this PC. If the Realm profile or your local edition changed elsewhere, compare both versions and save the choices you want to keep.
2. On a supported desktop, choose **Upload privately** for new files. If a transfer is interrupted, use **Check this upload** or **Resume transfer** as offered. Wait for queued files to finish processing. **Review re-upload** lets you decide whether to send the file again.
3. To make the profile public, select **Publish profile** or **Update public profile**. Review the writing, author notes and files, then confirm your right to share them. The same save publishes the selected images and audio previews. Check the saved revision and media status separately. If delivery is unverified, use **Check again** later.
4. To replace an avatar, choose the image in **Identity** and review it in **Publish & maintain**. Other selections stay in place. To reuse a replaced image, choose **Start again** when prompted. **Make current profile private** restricts the profile and its current media without submitting pending edits. Access changes can take time, and previously saved copies may remain.

Eligible public personas in OASIS or another public world may appear in search. Private profiles are visible only to their owners. Unlisted profiles stay out of search, but people with a direct reference may still be able to create a companion. Existing companions keep their own history and original setting. A public playback sample supplies no entitlement to original audio, generation or cloning.

Publishing requires compatible versions of Nimi Home, Runtime, Realm and the Studio packages. Where publishing is unavailable, you can still prepare and reopen a local edition.

## Cast a work in Stage

Save the writing and choose a Studio portrait. In **Overview → Review role**, check the files, allow the current edition and keep the window open. In Home, authorize only the intended Stage installation for **Review role** and **Receive media**. Request the role in Stage, return to Studio to approve the request, then confirm your selection in Stage. Stop sharing when finished.

The saved Realm work and the copy in Stage are separate. An edit in Studio is visible to Stage only after another review. A private local file or a Stage receipt does not publish the file. Drafts and unused takes stay in Studio.

## Development

Install the registry packages with `pnpm install --frozen-lockfile`. The locked versions lack the APIs for world search, pagination and saving media access with the profile. To work with these unreleased APIs, use matching local builds of the SDK, Kit, App Shell and the native package for your platform. The [product review](docs/persona-studio-product-review.zh-CN.md) records the scope of earlier tests.

Sign in to Nimi Home, enable Developer Mode and run `pnpm dev` for the supervised app or `pnpm run dev:web` for the browser. Use `pnpm storybook` to inspect components. Start at Studio → Pages → First Persona, Overview or Publication. The examples have no connected storage, Realm write access or AI execution.

Build the renderer, Web and mobile assets with `pnpm run build`, `pnpm run build:web` and `pnpm run build:mobile`. Check save, discard, voice changes and revocation with a test profile. For release preflight, run `pnpm exec nimi-app check --production` and `pnpm run build:web:release`.

Earlier release links  [v0.1.6](https://github.com/nimiplatform/nimiapp-realm-persona-studio/releases/tag/v0.1.6) · [#86](https://github.com/nimiplatform/nimi-app-registry/pull/86)
