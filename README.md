# AO3 Tag Highlighter

[English](#english) | [简体中文](#简体中文)

## English

AO3 Tag Highlighter is a browser extension for Archive of Our Own readers. It lets you create local tag rules that highlight tags, show warning markers, and collapse matching works on AO3 pages.

### Features

- Highlight relationship, character, and freeform tags on AO3.
- Show warning bars for tags you want to notice before reading.
- Collapse works that match your collapse rules on listing pages.
- Show collapse-rule matches on work detail pages without changing the story text.
- Add rules directly from AO3 tags with the hover `+` quick-add menu, or add a tag to an existing rule.
- Put several match texts in one rule, and add exclusions to skip tags you don't want matched.
- Use exact, contains, or wildcard matching.
- Manage rules from the extension Options page: search, filter, edit, pause, delete, and bulk-delete.
- Customize highlight and warning tag colors, including separate colors for dark AO3 skins.
- Follow the AO3 skin automatically, or choose a light or dark theme for the extension pages.
- Switch UI language between English, Simplified Chinese, or browser default.
- Use it on AO3 mirror sites you approve yourself.
- Store all rules and settings locally in your browser.

A step-by-step user guide is built into the extension (open it from the Options page).

### Supported browsers and sites

- Desktop Chrome / Chromium browsers using Manifest V3.
- Firefox desktop 140 or later.
- Firefox for Android 142 or later, with a touch quick-add flow.
- `https://archiveofourown.org/*`. Other AO3 mirror hosts work only after you grant access to them in Options.

### Feedback

Use the feedback form linked in the extension's Options page and user guide (no account needed), or open a [GitHub issue](https://github.com/Tubring25/ao3-tag-high-lighter/issues/new/choose).

### Privacy

AO3 Tag Highlighter is local-only.

Data stored locally:

- Tag rules created by the user
- Extension settings
- Tag style settings
- Language and theme preferences
- Mirror hosts the user has approved

This data is stored in the user's browser with `chrome.storage.local`.

AO3 Tag Highlighter does not collect, transmit, sell, share, or remotely process user data. It does not use analytics, advertising, cloud sync, account login, or remote scraping. The extension only reads visible AO3 page content in the user's browser so it can apply local visual changes such as tag highlighting, warning indicators, and collapsed work placeholders.

### Permissions

- `storage`: saves rules and settings locally in the browser.
- `scripting`: injects the content script into mirror hosts you approve.
- `https://*.archiveofourown.org/*`: reads visible AO3 tags and applies local visual changes on AO3 pages.
- Optional `https://*/*`: requested one host at a time, and only when you add an AO3 mirror in Options.

## 简体中文

AO3 Tag Highlighter 是一个面向 Archive of Our Own 读者的浏览器扩展。你可以创建本地标签规则，在 AO3 页面上高亮标签、显示提醒，并折叠命中的作品。

### 功能

- 高亮 AO3 的 relationship、character、freeform 标签。
- 对需要留意的标签显示 warning 提醒条。
- 在列表页折叠命中折叠规则的作品。
- 在作品详情页显示折叠规则命中提示，但不修改正文内容。
- 在 AO3 标签上悬停，通过 `+` 快速添加规则，也可以把标签加入已有规则。
- 一条规则可以写多个匹配文本，并可添加排除项，跳过不想命中的标签。
- 支持精确匹配、包含匹配和通配符匹配。
- 在扩展 Options 页面集中管理规则：搜索、筛选、编辑、暂停、删除和批量删除。
- 支持自定义 highlight / warning 标签颜色，并可为暗色 AO3 皮肤单独设置颜色。
- AO3 页面自动跟随 AO3 皮肤的明暗；扩展自己的页面可选择自动、浅色或深色。
- 支持 English、简体中文或跟随浏览器语言。
- 可在你自己授权的 AO3 镜像站上使用。
- 所有规则和设置都保存在本地浏览器中。

扩展内置了分步使用指南（从 Options 页面打开）。

### 支持的浏览器和网站

- 使用 Manifest V3 的桌面版 Chrome / Chromium 浏览器。
- Firefox 桌面版 140 及以上。
- Firefox for Android 142 及以上，提供触屏快速添加流程。
- `https://archiveofourown.org/*`。其他 AO3 镜像站需要你在 Options 中授权后才会生效。

### 反馈

可以使用扩展 Options 页面和使用指南里的反馈表单（无需注册），也可以提交 [GitHub issue](https://github.com/Tubring25/ao3-tag-high-lighter/issues/new/choose)。

### 隐私

AO3 Tag Highlighter 只在本地工作。

本地保存的数据包括：

- 用户创建的标签规则
- 扩展设置
- 标签样式设置
- 语言和主题偏好
- 用户授权过的镜像站域名

这些数据通过 `chrome.storage.local` 保存在用户自己的浏览器中。

AO3 Tag Highlighter 不收集、不传输、不出售、不共享，也不会远程处理用户数据。扩展不使用 analytics、广告、云同步、账号登录或远程抓取。它只读取用户浏览器中当前 AO3 页面可见的内容，用于在本地应用标签高亮、warning 提醒和作品折叠等视觉变化。

### 权限说明

- `storage`：在浏览器本地保存规则和设置。
- `scripting`：在你授权的镜像站上注入内容脚本。
- `https://*.archiveofourown.org/*`：读取 AO3 页面可见标签，并在 AO3 页面上应用本地视觉变化。
- 可选权限 `https://*/*`：仅在你于 Options 中添加 AO3 镜像站时，按单个域名逐个申请。

## License / 许可证

No license has been selected yet. / 暂未选择许可证。
