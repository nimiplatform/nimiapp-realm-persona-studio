# Realm Persona Studio User Guide

Create a Realm Persona, try different portraits and voices, and draft posts. Review changes before saving the profile to Realm.

---

## Getting Started & Core Workflow

### 1. Shape Character Lore & Persona Profiles
- Open **My personas** to continue refining an existing character, or select **Create persona** to start a new local draft. Reopen saved drafts under **My personas → Local drafts**.
- New drafts default to the official OASIS world when available. In **Select a world**, search Realm by name across all eligible worlds or choose **Show more worlds** to browse further.
- Define each character's name, handle, backstory, personality traits, greeting, speaking style, and behavioral boundaries.
- Co-write with your configured local or cloud AI model to draft and polish character concepts, greetings, and structured profile settings. All AI output remains candidate material until you review and apply it.

### 2. Visual Identity & Private Asset Library
- Generate portrait and concept-art candidates with AI, or import reference images (`PNG`, `JPEG`, `WebP`, or `GIF`, up to 8 MiB per image) into your private local asset library.
- Keep reference artwork attached to drafts and review candidates locally before choosing how to present your persona.

### 3. Voice Selection & Line Audition
- Pick a preset voice from your configured speech provider for each persona.
- Enter representative dialogue lines to synthesize and play local audition clips, checking tone and pacing directly inside the studio.

For a bound sample with a verified original, open **Publish & maintain → Voice identity**. Listen to it and check the original generation details before recording a cloud preset. When the same file, model and preset are still available, Studio can preselect it for your next take. Generating sends the new line to the chosen provider and may incur charges.

This note is private to this device. It grants no synthesis rights and cannot change someone’s companion. Other listeners can select their own eligible presets separately.

### 4. Persona Post Drafts & Local Schedule Candidate
- Draft social posts and diary entries in your persona's voice, organized alongside a per-persona draft queue.
- Save up to one app-local schedule candidate per persona to plan upcoming entries.
- Posts and their attachments stay local. A saved schedule never publishes automatically.

### 5. Save a profile and prepare an edition

Choose a world, write the character’s own rules and greeting, and save privately to Realm. You can save the writing before the artwork is finished. In **Publish & maintain**, choose the files, review the introduction and record notes on appearance, tone and pauses. **Check voice match** compares the configured model and preset with the selected take without generating new audio. Changing a greeting does not rerecord it.

On another PC or in a new workspace, choose **Publish & maintain → Choose files from this computer**. Check your avatar, cover and WAV recording, each up to 8 MiB. **Add to local edition** keeps a copy on this PC. Imported audio is for listening and does not select a voice model or send files to Stage.

**Save local edition** keeps your choices on this PC without changing the Realm profile. If publication is unavailable, you can still edit, audition and reopen your local edition.

### 6. Publish and revisit

1. Open Studio from **Nimi Home** on a supported desktop. In **Publish & maintain**, choose an audience, then **Save local edition**.
   - **Private** keeps the profile visible only to you.
   - **Unlisted** keeps the profile out of search. People with a direct reference may still be able to create a companion.
   - **Public** lets others read the profile. Eligible public personas in OASIS or another public world may appear in search.
2. Choose **Upload privately** for new files and wait for processing. If interrupted, use **Check this upload** or **Resume transfer** as offered. Only choose **Review re-upload** if you want to send the file again.
3. Review the writing, images and audio. Check author notes for private information before sharing the profile. To go public, choose **Publish profile** or **Update public profile**, confirm you have permission to share the selection, and submit. This one confirmation covers the profile, selected images and audio previews. For a private draft, choose **Save privately to Realm**. For an unlisted profile, choose **Save as unlisted**.
4. Check the saved Realm revision. If media delivery is still unverified, choose **Check again** later. Studio previews local originals. Open the public profile in Zhiyu to check what visitors can see and hear.

**Replace an image.** Choose a new image in **Identity**, then return to **Publish & maintain**. Compare **Current profile** with **Proposed** when the originals are available. Leave the other files in place. If the profile changed, review it again. Choose **Start again** when prompted to upload a previously replaced image for this edition.

**Make a profile private.** Choose **Make current profile private** to restrict the current profile and its media without submitting pending edits. To include your edits, choose **Private**, save the local edition and confirm **Save changes and make private**. Access changes can take time. People may still have copies they saved earlier.

A public voice sample is for listening. It gives others no right to reuse or clone the voice. Editing the character does not update someone’s existing companion, conversations or memories.

---

## Cast the character in Stage

1. Save the profile and choose a portrait in the desktop Studio. A cover and a named voice sample are optional. In **Overview → Review role**, check what Stage will receive and choose **Allow this version**.
2. On first use, open **Nimi Home → Integrations → App integrations → Realm Persona Studio → Authorize app**. Verify the Stage installation and allow **Review role** and **Receive media**.
3. Request the role in **Stage → Cast from Studio**. Return to Studio and confirm only the request you just started. Decline any unexpected request. Finish the selection in Stage.
4. Choose **Stop sharing** in Studio. Stage keeps the edition you accepted on this PC. To use a later edit, offer it again, choose **Check for updates** in Stage and confirm that request in Studio. Compare the changes before applying them.

Casting leaves Realm visibility unchanged. It sends only the reviewed edition and selected files. Drafts, notes and other takes stay in Studio. Saving a file locally does not publish it.

## PC & AI Model Requirements

Choose text, image and speech models in **Nimi Center → AI Models**. To audition a character, select a voice and enter your script in Studio. Model installation, local runtimes, and shared cloud connections are managed in **Nimi Home** on your primary PC:
- **`text.generate` (Text Generation)**: Used for persona concept drafting, profile suggestions, and post copy refinement.
- **`image.generate` (Image Generation)** *(optional)*: Used to generate character portrait and visual reference candidates.
- **`audio.synthesize` (Speech Synthesis)** *(optional)*: Used to synthesize and audition spoken persona lines.

---

## Data Handling, Accounts & Privacy

- **Private Storage on Your PC**: Unpublished creation drafts, post drafts, local schedule candidates, creative history, and imported image references are stored in Nimi's private App storage on your host PC. Edit local drafts and assets from one client at a time—concurrent edits across multiple windows are not automatically merged. Non-sensitive interface language preferences in browser local storage inside the desktop Host technical profile may remain after uninstalling the app.
- **Realm Sync & AI Routing**: Supported owner persona reads and updates use your signed-in Nimi account over a protected session. AI co-writing follows your selected Local or Cloud route. When using a Cloud route, only the draft input needed for that request is sent to the chosen provider.
- **Desktop, Web & Mobile Access**: The desktop app launches from Nimi Home and follows its active account. The hosted Web companion is available from the [Nimi App Storefront](https://nimi.ai/apps/realm-persona-studio) or [realm-persona-studio.nimi.xyz](https://realm-persona-studio.nimi.xyz/) using official Nimi sign-in—first-time Web access requires one-time confirmation in Nimi Home (**Settings → Account Security → Remote access**), and your host PC's Nimi Home and Runtime must remain online and reachable. Narrow windows collapse the sidebar by default; use the top-left menu button to reopen navigation. Android is currently for local testing only and not yet generally released.
- **Disconnecting & Signing Out**: Wait for edits to finish saving before you disconnect or sign out in Nimi Center. Unsaved changes can be lost when your session ends. A brief Web interruption can keep the same draft open. Reconnecting does not restart generation. Closing a browser tab does not stop your PC Runtime.

---

## Limitations & Support

- **Current Boundaries**: This Studio does not publish posts, schedule automatic releases, grant voice licenses or report friend counts. Public visibility does not mean a review was passed or that the profile is listed.
- **Help & Feedback**: Source code and documentation are maintained in the [GitHub repository](https://github.com/nimiplatform/nimiapp-realm-persona-studio). Report bugs or feature questions via [GitHub Issues](https://github.com/nimiplatform/nimiapp-realm-persona-studio/issues).
