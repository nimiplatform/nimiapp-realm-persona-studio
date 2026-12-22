## 0.1.10

- Character Studio checks the active workspace when you return. Signing out or switching accounts retires the previous session.

## 0.1.9

- You can leave a character unnamed and return to the same world, visibility and portrait choices when you reopen the draft.
- Choose text, image and voice models in Nimi Center without leaving the character draft.
- Refresh the available voices in the editor. Studio waits for pending saves before asking whether to discard changes.

## 0.1.7 · Bilingual Storefront, Native Desktop Candidate & Published 0.24 RC Carrier

Adopts published npm `@nimiplatform/sdk` `0.24.0-rc.10`, `@nimiplatform/kit` `0.24.0-rc.16`, `@nimiplatform/app-tools` `0.16.0-rc.12`, and `@nimiplatform/nimi-coding` `0.7.0` with frozen public lockfiles.

- Adds bilingual (`zh` / `en`) storefront metadata (`metadata.storefront`), `NIMI_APP.en.md`, category (`companions-worlds`), tags, highlights, and localized 16:9 cover and gallery screenshots from the real Realm Persona Studio interface.
- Updates the managed native release workflow to package and publish the shared `<app_id>-<version>-storefront-media.zip` bundle alongside native `.nimiapp` packages and `.app-info.json` sidecars.
- Keeps the admitted hosted Web release (`web-v0.1.7` at `https://realm-persona-studio.nimi.xyz/`) unchanged; Android remains local-testing only.

## 0.1.6 · Published platform dependencies

Uses public npm SDK 0.21.0, Kit/native 0.19.3, App Tools 0.12.1 and nimi-coding 0.6.5 with frozen registry lockfiles. Local Nimi tarball overrides are removed; Desktop-supervised development and installed Apps use the same published carrier.

# Realm Persona Studio 0.1.5

补充受众、AI 文字/图片/音频、经用户确认公开角色资料和外部媒体加载的事实声明，供支持该字段的 Nimi 展示。帖子与媒体上传能力仍未开放。保留 SDK 0.11 / Kit 0.7 配对；不新增业务能力或运行门禁。发行与 Catalog 准入独立进行，声明不构成安全认证。

# Realm Persona Studio 0.1.4

本次候选版本调整角色工作区，并接入 Nimi App v2 发行信息协议：

- 以概览、角色设定、形象与声音、内容组织角色工作区。
- 内容页集中管理本地帖子草稿与单条定时草稿；发布能力仍未开放。
- 增加明暗主题偏好和关闭设置时的未保存改动确认。

- 随安装包提供应用图标、简介、使用说明、版本说明和许可证。
- 携带应用已声明的 App Access、能力需求与存储方式。
- 提供与包内同字节的信息资产，供 Nimi 在安装前展示应用信息。

此文件是当前源码候选的版本说明；正式发布与 Registry 审核是独立步骤。
