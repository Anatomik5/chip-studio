# Local release checks and Pages

Run `npm ci`, `npm run check` and `npm run test:app` on a desktop. The browser check requires Edge on Windows or Chrome elsewhere. These commands do not depend on paid CI. The normal CI workflow remains available for forks and accounts with Actions access.

`npm run build:standalone` generates the offline file and notices. `npm run build:site` then produces a static site in dist-site with the app under app/, introductory pages in three languages, ten exercises and sitemap.xml. Change the canonical URL and release references before hosting a fork. Review the output before publishing only that directory to the gh-pages branch. Configure Pages to serve the branch root. Publishing the source branch alone does not update the demo.

Run `node scripts/demo.mjs` after building the offline file to refresh the walkthrough using a Chromium browser and ffmpeg on PATH. Use `node scripts/cover.mjs` to recreate the share image. Keep the download URL pinned to a verified release until a new HTML asset is published.
