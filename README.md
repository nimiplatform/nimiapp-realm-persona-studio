# Realm Persona Studio · 角色工坊

Draft a character, try portraits and voices, and review what will be saved to Realm. Start with the [studio guide](NIMI_APP.md) or [中文使用指南](NIMI_APP.zh-CN.md).

## Editing and saving

Write the backstory and sample dialogue by hand or ask for suggestions. Use the Nimi button on the side to choose text, image and speech models. A changed speech model refreshes the voices available for audition.

Keep the local draft, image candidates and post ideas separate from the Realm profile. A profile save updates supported fields for the authenticated owner under the chosen visibility. A draft post or schedule still requires its own publishing action. Save pending changes before ending the session.

## Development

Use the versions declared in `package.json`. Install from the public lockfile with `pnpm install --frozen-lockfile`. Sign in to Nimi Home, enable Developer Mode and run `pnpm dev` for the supervised app or `pnpm run dev:web` for the browser. Use `pnpm storybook` to inspect individual components.

Check a change with `pnpm run typecheck`, `pnpm test`, `pnpm run lint`, `pnpm run check:spec-consistency` and `pnpm exec nimi-app check --production`. Build the renderer, hosted Web and mobile assets with `pnpm run build`, `pnpm run build:web:release` and `pnpm run build:mobile`. Check save, discard, voice changes and revocation with a test profile.

Earlier release links  [v0.1.6](https://github.com/nimiplatform/nimiapp-realm-persona-studio/releases/tag/v0.1.6) · [#86](https://github.com/nimiplatform/nimi-app-registry/pull/86)
