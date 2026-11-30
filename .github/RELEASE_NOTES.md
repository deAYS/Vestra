Vestra v0.1.0-beta.3 brings back fixes that were missing from beta.2: smooth scrolling with Liquid Glass and the Alt+V shortcut.

### Fixes

- **Smoother scrolling.** Liquid Glass 2.3.1 drops a rule that made Discord restyle the whole app on every change. Image Zoom only listens to the mouse wheel while the magnifier is open, so scrolling no longer waits for it. Timestamps are formatted faster.
- **Alt+V opens Vestra.** Ctrl+Shift+V is paste as plain text in Discord's message box, so it is no longer the default. Shortcuts that a text box needs can't be chosen.
- QuickCSS applies edits to live CSS once you pause typing.
- Built-in plugins start before local and store plugins.
- The Manager no longer closes games or browsers that Discord opened when it closes Discord.
- The background recovery process uses less memory.
- An unreadable settings file no longer makes the Manager forget installs.

### Install or upgrade

Use Download update in the Manager, or download the Setup or Portable build below. The Manager updates Vestra in each Discord that uses it and restarts that Discord. Liquid Glass upgrades to 2.3.1 and keeps your customization.

Windows may say "Windows protected your PC" because builds are not code-signed. Choose More info, then Run anyway. Checksums are in SHA256SUMS.txt.

The Plugin SDK tarball remains at version 0.1.2.
