# ZBench demo page

Source: `docs/` in `feat/demo-pages-video`. This branch keeps website changes separate from the engine and existing reports.

## Preview

Serve the folder with any static file server, or open `index.html` directly. The launch and download links target the same file, `ZBench.html`. This is the unchanged generated viewer from PR #12 at commit `2a71e170a200774fd15bd069e7053b043577946d` (Git blob `0ec854f097f4d3baa8768fa069690c12673c433d`). To refresh it, copy a newly approved generated artifact byte-for-byte; do not edit the report by hand. The landing page has no remote runtime dependencies.

## Publish after review

An administrator or maintainer should select **Settings → Pages → Deploy from a branch → feat/demo-pages-video → /docs** and save. If this branch has first been merged, select `main` and `/docs` instead. Verify that the deployment opens on desktop and mobile. Check EN/RU, the local demo link, the file download, and the downloaded viewer with the network disabled.

The page does not claim a verified historical fix timeline or an end-to-end historical wallet run. Replace the pending history link only after independent review has confirmed public evidence, and leave the offline viewer unchanged.
