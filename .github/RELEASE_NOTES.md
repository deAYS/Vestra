Vestra v0.1.0-beta.4 fixes Install update in the Manager.

### Fixes

- **Install update works.** Clicking Install update closed the Manager without updating. The helper that installs the update now keeps running after the Manager closes, installs the new version, reopens the Manager and updates Vestra in your Discord.

### Install or upgrade

**Coming from beta.3 or earlier:** Install update in those versions closes the Manager without updating. Download the Setup or Portable build below and run it once. After that, open the Manager: it updates Vestra in each Discord that uses it and restarts that Discord. From beta.4 on, Install update works on its own.

Windows may say "Windows protected your PC" because builds are not code-signed. Choose More info, then Run anyway. Checksums are in SHA256SUMS.txt.

The Plugin SDK tarball remains at version 0.1.2.
