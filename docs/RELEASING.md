# Releases and website

## Windows release

Build from a clean checkout with Node.js 22+ and Bun 1.4.3:

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun run build
bun run test:electron
bun run manager:package
npm pack ./packages/api
```

The Setup and Portable executables are created in `apps/manager/release`.
The SDK tarball is separate. These commands do not publish a release or npm package.
Current Windows builds are unsigned.

The `Draft release` workflow runs for a version tag such as `v0.1.0-beta.1` and
requires the tag to match the root package version. It builds, tests, packages and
creates a **draft prerelease** containing the Windows executables, SDK tarball
and SHA-256 checksums. Review the draft before making it public.

Keep runtime versions in the root, apps and host packages aligned. The SDK uses
its own package version and the host API compatibility major. Do not claim that
the npm SDK is available until it has actually been published by the scope owner.

## GitHub Pages

The website source is `site/`. `bun run site:build` produces `site/dist`, copying
the brand, three screenshots from `docs/images`, the shared splash
implementation and the six built-in CSS presets. Download buttons therefore use the same themes as the client.

Preview it with `bun run site:preview`, then open
`http://127.0.0.1:4180/Vestra/`. All assets use relative paths so the project
subdirectory works. The page uses no remote fonts, analytics or third-party scripts.

`site/themes.json` lists the themes that get an **Open in Vestra** button. The build
fails if an entry's file is not part of the built site, then adds each file's
SHA-256 and size to the published manifest, and the published link pins that
checksum. A local preview links to the published copy without a checksum because
the Manager only accepts `https:` sources. After packaging, open the Manager once,
then click **Open in Vestra** on the website: the Manager should show the
confirmation, and **Refresh files** in Discord should list the theme.

For `deAYS/Vestra`, enable **Settings → Pages → Build and deployment → Source →
GitHub Actions**. The `Publish website` workflow builds the site and deploys it
through the `github-pages` environment after relevant pushes to `main` or manual
dispatch. Its target URL is `https://deays.github.io/Vestra/`.

See [GitHub's custom Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
for the required Pages/OIDC permissions and deployment environment.

For a fork, update the repository links, canonical/social URLs and Pages target,
`site` in `site/themes.json` and `THEME_SOURCE_HOSTS` in `apps/manager/src/main/themeLinks.ts`.
The CI workflow only verifies and uploads build artifacts. The release workflow
creates drafts; the Pages workflow publishes the website when enabled.
