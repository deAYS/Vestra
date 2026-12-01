Vestra v0.1.0-beta.5 adds safe mode to the Manager and keeps a theme package's wallpaper and appearance when you install it.

### New

- **Open in safe mode from the Manager.** The ⋯ menu on a Discord with Vestra has Open in safe mode. The Manager restarts that Discord with plugins paused for one session, even when a plugin breaks Discord before Vestra's settings can open. Your other settings are kept.
- **Theme packages keep everything.** A `.vestra-theme.json` file in the themes folder imports with its CSS, appearance settings and wallpaper when you click Refresh files. Open in Vestra links save packages the same way. New themes start turned off.

### Install or upgrade

From beta.4, use Download update and Install update in the Manager. On beta.3 or earlier, Install update closes the Manager without updating: download the Setup or Portable build below and run it once, then open the Manager. It updates Vestra in each Discord that uses it and restarts that Discord.

Windows may say "Windows protected your PC" because builds are not code-signed. Choose More info, then Run anyway. Checksums are in SHA256SUMS.txt.

The Plugin SDK tarball remains at version 0.1.2.
