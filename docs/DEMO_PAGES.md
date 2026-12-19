# ZBench demo page

Preview source: `docs/` in `feat/demo-pages-video`. The feature branch is for review only, not for deployment.

## Preview

Serve `docs/` with a local static file server or open `index.html` directly. The launch and download links both target `ZBench.html`. The copy in PR #17 matches the generated `report/ZBench.html` merged in [PR #19](https://github.com/Ravexi1/zbench/pull/19) (Git blob `a6e18fb63996b0e4256e286c90286004285d3eac`). To refresh it, copy the approved generated artifact byte for byte; do not edit it by hand. The landing page has no remote runtime dependencies.

## Publish after review and merge

1. Obtain independent approval on [PR #17](https://github.com/Ravexi1/zbench/pull/17) and merge it into `main`.
2. A repository owner or administrator enables **Settings → Pages → Deploy from a branch → main → /docs**. Do not deploy from the feature branch.
3. Open the published site on a desktop browser and a physical phone. Check EN/RU, the demo link, the HTML download, and the downloaded viewer with the network disabled.

[PR #16](https://github.com/Ravexi1/zbench/pull/16) contains the independently reviewed historical evidence. It is not an end-to-end test of the historical wallet.
