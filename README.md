<p align="center"><img src="assets/vestra-logo/logo-icon.svg" width="84" alt="Vestra"></p>
<h1 align="center">Vestra</h1>
<p align="center">Your Discord. Your rules.</p>
<p align="center"><a href="https://deays.github.io/Vestra/">Website</a> · <a href="https://github.com/deAYS/Vestra/releases">Downloads</a> · <a href="https://discord.gg/jKf2RGesRK">Discord</a> · <a href="packages/api/README.md">Plugin API</a> · <a href="CONTRIBUTING.md">Contributing</a></p>

Vestra is an open source modification for the Windows Discord desktop app.
It brings a theme library, useful plugins and a live CSS editor into your existing
Discord, with a separate Manager for installation and repair. **Stable is the default.**

![Vestra settings](docs/images/overview-redesign.png)

**Beta:** Windows builds are unsigned. Discord updates can require a repair
or compatibility change. A signed public plugin marketplace and npm publication
are planned; they are not part of this release.

## Get started

1. Download the **Setup** or **Portable** Windows x64 build from [Releases](https://github.com/deAYS/Vestra/releases).
2. Open Vestra Manager, select your Discord installation and click **Install Vestra**.
3. The Manager closes the selected Discord, installs and verifies Vestra, then reopens Discord. Active calls and streams disconnect during this operation.
4. Click the floating **Vestra** button or press **Alt+V**.
5. Pick a theme and enable the plugins you want.

**Windows may show a warning.** The Windows builds are not code-signed yet, so
Microsoft Defender SmartScreen may say "Windows protected your PC". Click
**More info**, then **Run anyway**. Every release lists SHA-256 checksums in
`SHA256SUMS.txt`, and the builds are made by public GitHub Actions workflows
from this repository.

Desktop settings are saved under `%AppData%\Vestra\settings` for each Discord channel,
with a last-valid backup. Changes are saved shortly after you stop adjusting, and
any pending change is written when Discord closes. Clearing Discord storage does
not reset your preferences.

The Manager keeps an original backup. **Uninstall** restores it while preserving
Vestra preferences. **Repair** always reinstalls Vestra, even when the status is healthy.

## Updates

Manager checks this repository's published GitHub releases when opened and every
six hours while running. Discord also checks after login and shows an update
notification. Open **About Vestra → Open Manager**, then use **Download update**.
Manager shows progress and verifies the complete file against GitHub's SHA-256
asset digest before offering **Install update**.

Installation asks before restarting Manager and the Discord channels already
using Vestra. Calls and streams disconnect at this step. Preferences, themes,
embedded wallpapers and local plugins stay in their existing folders. Both
Setup and Portable are supported; Portable replaces its original executable
and keeps a `.vestra-previous` backup. An interrupted handoff offers to finish
the Discord update when the new Manager is opened again.

Prerelease builds receive newer prereleases as well as stable releases. Stable builds
skip prereleases. Drafts, incomplete assets and packages without GitHub checksums
are ignored. An offline or rate-limited check reports an error and can be retried.
Automatic updating starts with a Manager that includes this feature; earlier
releases need that first upgrade from the Downloads page.

The Manager shows one row per Discord installation with its status: **Vestra
active · started …**, **Installed, but didn't start — …** (with a short reason),
**Installed · starts after you log in to Discord**, **Installed · will start next
time Discord opens**, **Waiting for Discord restart**, **Needs repair** or **Not
installed**. Each launch records whether Vestra started, and start-up retries
if Discord's window is not ready yet. The **⋯** menu offers **Repair**, **Open
in safe mode** and **Uninstall**, and **Check for updates** appears when no update
card is shown.
If the Manager detects that Discord replaced its app archive, the row shows
**Needs repair**.

The **⋯** menu also has Discord tools that work with or without Vestra.
**Clear Discord cache** closes that Discord, deletes only its Chromium cache
folders (`Cache`, `Code Cache`, `GPUCache` and the GPU shader caches), shows how
much space was freed and reopens Discord. Logins, settings and local storage are
kept. **Check Discord health** is a read-only report: whether Discord is running,
a pending update, old version folders, free disk space and cache size.

**Keep Vestra installed** is enabled after installation in Windows builds. A local
recovery process starts at Windows sign-in and patches a new Discord version as
soon as Discord's updater finishes staging it, while the old version keeps running,
so Vestra is already there when Discord restarts. It watches the update folders
and also sweeps every ten minutes as a safety net. It never closes Discord by
itself: if Discord already runs the new unpatched version, recovery waits until
Discord closes and then patches it, and you can use the **Restart Discord**
notification or Manager button when you are ready. Failed attempts retry up to
three times with a growing delay. Then the row reads **Couldn't re-install after
Discord updated** with a **Repair** button, and a notification opens the Manager
when clicked. Turn this off in the Manager to remove its Windows startup entry.
Recovery only tracks channels and installation roots where you installed Vestra.
It keeps an independent runtime under `%LocalAppData%\Vestra\maintenance`, so Portable
recovery does not depend on a temporary extraction directory. Its state is kept in
`%AppData%\Vestra\recovery-state.json` and diagnostic failures in
`%AppData%\Vestra\recovery.log`. Manual **Repair** remains available; without a
chosen channel it only touches channels Vestra was installed on. Stable, PTB
and Canary can be discovered; GUI operations target the installation you select.

Discord's quick (delta) host update checks `app.asar`, which Vestra changes, so
that check can fail and Discord then falls back to a full download about an hour
later. Vestra patches the new version once that download is staged.

## Make it yours

**Six curated themes.** Midnight, Graphite, Rose, Aurora, Afterglow and Liquid Glass change the main Discord
surfaces, input areas and accents. Apply one from the library or import your own
`.css` / `.theme.css` file. Selecting a theme turns the previous one off, including
when you switch from your library. Previous built-in presets upgrade automatically.
Native background gradients are replaced while the theme is active and restored
when it is disabled.

**Share a complete theme.** Use **Export** beside a library theme, or **Export
theme** in its appearance panel to include the current preview. The resulting
`.vestra-theme.json` contains CSS, appearance choices and an embedded wallpaper.
Use **Import theme** to bring it into another Vestra library; imported packages
start disabled so they do not replace the active look. CSS imports still work.

**Open in Vestra.** Theme pages, such as the [website](https://deays.github.io/Vestra/#themes),
can offer an **Open in Vestra** button. The Manager downloads the theme over HTTPS
from GitHub Pages or raw GitHub files only, checks it and shows its name, source
and a CSS preview before saving anything. It accepts `.css` files up to 512 KB and
`.vestra-theme.json` packages up to 3 MB, checked with the same rules as **Import
theme**; a package is saved as it is, so its appearance settings and wallpaper come
along. The theme is saved as a new file in `%AppData%\Vestra\themes` and never
replaces an existing file. In Discord, click **Refresh files** under Themes and
turn it on. Setup and
Portable builds register these links for your Windows user when the Manager opens,
so open the Manager once after installing or moving it. Uninstalling Setup removes
the registration.

**Your own atmosphere.** Select a theme, then use its appearance panel to adjust
opacity, glass blur, background saturation and brightness, or corner radius.
Choose a local picture, an HTTPS image URL or a background color. The sample
preview leaves Discord unchanged until you click **Apply appearance**. Each theme
remembers its own choices; **Restore original** removes the overrides. Local
pictures are resized and embedded in your settings so moving the source file or
restarting Discord does not lose them. Liquid Glass uses frosted translucent
panels over a lit backdrop; it approximates glass with CSS rather than native
iOS optical refraction. The wallpaper is blurred once into an image that the
large panes show as a fixed background, so scrolling does not re-blur it every
frame.

Open **Text & readability** for text color, glow color/strength/size and separate
opacity controls for home pages, profiles/menus and settings. Glow starts off;
role colors remain intact. The preview updates its stylesheet in place while
dragging sliders, keeping its document and embedded background image loaded.
Switch between **Chat**, **Home**, **Profile** and **Settings** to inspect each
surface. Focusing its opacity slider selects the relevant preview automatically.
These controls stay visible, and every opacity slider runs from 0% to 100%.
The larger workspace gives the preview more room and stacks it above the controls
in narrow windows. Manager uses its own draggable title bar and window controls,
with styled operation results and a close button for notifications.

**A movable workspace button.** Drag it to a comfortable spot; its position survives
a restart and stays within the window when resized. Keyboard users can use arrow
keys, Shift+arrow for larger steps, or Home to reset its position.
Right-click the button to hide it with a rotating exit animation. Your shortcut
still opens Vestra; **Show floating button** in the settings sidebar brings it back.
Settings reopen on your last page and scroll position. The workspace and floating
button can follow your selected theme; switch this off in Overview if you prefer
the original Vestra palette.

**A proper CSS editor.** Syntax highlighting, line numbers, CSS completion, bracket
matching, undo, search and automatic scrolling follow your edits. Changes save
automatically; enable Custom styling to apply them live.

![QuickCSS editor](docs/images/css-editor.png)

**Motion with a little personality.** A logo entrance, a startup reveal that opens
from the center, a springy launcher and smooth settings transitions. System reduced
motion preferences are respected.
Vestra starts when the signed-in Discord workspace appears. The login screen
stays untouched; logging out stops plugins, themes, the launcher and notifications.
Notifications follow the workspace palette and pause while hovered or focused.
Turn off **Show startup notification** in Overview for a quieter launch.

![Theme library](docs/images/themes.png)

| Plugin             | What it does                                                        |
| ------------------ | ------------------------------------------------------------------- |
| QuickCSS           | Apply and edit custom CSS live.                                     |
| ImageZoom          | Hold Alt over a chat image; scroll to adjust the magnifier.         |
| QuickMessageCopy   | Alt-click message text to copy it; add Shift for a permalink.       |
| CleanLinkCopy      | Alt-click a web link to copy it without common tracking parameters. |
| FullTimestamps     | Display the full local date and time, including seconds.            |
| CodeBlockCopy      | Add a copy button to chat code blocks.                              |
| FocusMode          | Ctrl+Alt+F toggles channel and member sidebars.                     |
| MessageReadability | Give messages more comfortable spacing.                             |
| ReducedMotion      | Reduce animations and transitions.                                  |

QuickCSS starts enabled. Other built-ins are opt-in. Plugin toggles and preferences
persist locally. Each plugin has **Configure**, including an optional enable/disable
shortcut. Image zoom, copy modifiers, timestamp formatting, message spacing and
Focus Mode have dedicated controls. Conflicting Vestra shortcuts are rejected.
The usage table shows the default bindings.

**When something breaks.** Open **Troubleshoot** to reload Discord once in safe
mode: plugins stay paused for that session while your theme, QuickCSS and plugin
choices stay as they are. Vestra also offers safe mode when a plugin fails to
start. If a plugin breaks Discord before you can open Vestra, use **Open in safe
mode** in the Manager's **⋯** menu for that Discord: it closes Discord, saves the
same one-time request in its Vestra settings without changing anything else, and
opens Discord again. The culprit finder turns off half of your plugins, asks you to reload and
say whether the problem is gone, and repeats until one plugin is left. Cancel at
any step to get your plugins back.

### Local files

**Plugins → Open plugin folder** opens `%AppData%\Vestra\plugins`. Drop a built
Vestra `.plugin.js` file there and fully restart Discord. Built-in plugins are part
of the runtime. Local builds follow their saved toggle or `enabledByDefault`; the
SDK builder defaults new builds to enabled. Plugins start in the background after
Vestra's own interface loads. A plugin that takes longer than 15 seconds to start
stays enabled, shows an error on its card and is retried at the next launch. A
local or store plugin that reuses a built-in plugin's name is skipped.

**Themes → Open theme folder** opens `%AppData%\Vestra\themes`. Add `.css` files
or `.vestra-theme.json` packages (up to 3 MB), then click **Refresh files**. A
package brings its CSS, appearance settings and wallpaper, checked like **Import
theme**, and starts turned off; later edits to the file update its CSS while
appearance changes made in Vestra are kept. A package that isn't valid is skipped
and named in an error. Changes to existing files preserve their selection;
missing or unreadable files keep their saved copy and show a file-unavailable
label, and such a theme can be removed. Import CSS copies the file into this folder
without overwriting an existing file. **Save file** exports a library theme there.
Removing a file-backed theme moves its file to the system Trash.

These folder actions run inside Discord desktop. The browser playground shows
their location and instructions, with native file actions disabled.

Vestra has its **own API**: BetterDiscord and Vencord plugins do not
run unchanged. Imported third-party CSS also depends on the current Discord design.

## Develop

Use Node.js 22+ and Bun 1.4.3. From a fresh checkout:

```sh
git clone https://github.com/deAYS/Vestra.git
cd Vestra
bun install --frozen-lockfile
bun run preview
```

The UI playground opens at `http://127.0.0.1:4173` and does not connect to Discord.
Use `bun run dev` to build the payload and open the Windows Manager.

| Command                   | Purpose                                                          |
| ------------------------- | ---------------------------------------------------------------- |
| `bun run typecheck`       | Check TypeScript across workspaces.                              |
| `bun test`                | Run regression tests.                                            |
| `bun run test:electron`   | Exercise the production bundle in a disposable Electron fixture. |
| `bun run build`           | Build all packages and apps.                                     |
| `bun run manager:package` | Build the Windows Setup and Portable executables.                |
| `bun run site:preview`    | Build and serve the GitHub Pages site locally.                   |

Build commands do not modify Discord. Run `bun run build` before using the installer CLI.
The CLI can target discovered
channels; specify one explicitly:

```sh
bun apps/installer/src/bin.ts install --channel stable
bun apps/installer/src/bin.ts check --channel stable
bun apps/installer/src/bin.ts uninstall --channel stable
```

## Write a plugin

```ts
import { definePlugin, Styles } from "@vestra/api";

export default definePlugin({
  name: "UnderlinedLinks",
  description: "Give links a little breathing room.",
  authors: ["Your name"],
  start() {
    Styles.inject("UnderlinedLinks", "a { text-underline-offset: 3px; }");
  },
  stop() {
    Styles.remove("UnderlinedLinks");
  },
});
```

The standalone SDK provides TypeScript definitions, ESM and CommonJS exports.
Its builder registers a plugin against the existing host instead of bundling a
second runtime. See the [API guide](packages/api/README.md) for building a plugin
from this checkout; the npm package is not published yet.

## Project layout

```text
apps/       Windows Manager, installer, store and updater tools
packages/   Renderer runtime, plugin SDK, injector and shared contracts
plugins/    Example plugin and QuickCSS
site/       GitHub Pages source
scripts/    Build, preview and Electron integration tooling
docs/       Development, compatibility, release guide and screenshots
assets/     Brand source and application icons
```

- [Development and test scope](docs/DEVELOPMENT.md)
- [Discord compatibility](docs/DISCORD_COMPATIBILITY.md)
- [Release and Pages setup](docs/RELEASING.md)
- [Roadmap](docs/ROADMAP.md)

MIT licensed. Vestra is independent and is not affiliated with Discord.
