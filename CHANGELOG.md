# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Release workflow: a version bump in `package.json` merged to `main` is published to npm with
  provenance, then tagged and released on GitHub with its CHANGELOG section as notes. Prereleases
  go to the `next` dist-tag; a version already on npm is released on its recorded `gitHead`.

### Changed

- README: an intro to SendURL, how to get an API key, links to the feature pages, pricing and docs,
  and a Links section. More npm keywords.

## [0.1.0] - Unreleased

### Added

- First release of the official SendURL client for JavaScript and TypeScript.
- `account.get()`; `links.create/list/listPage/get/update/delete/pickWinner/stats/export`;
  `links.clicks.list/listPage/get`; `analytics.overview/breakdown/clicks/clicksPage`;
  `folders.list/listPage/create`; `tags.list/listPage`; `domains.list/listPage/get`.
- Auto-paginating `list()` iterators and single-page `listPage()` calls.
- Typed errors (`SendURLError` and one subclass per status family, plus
  `ConnectionError` and `TimeoutError`).
- Timeouts, and retries with backoff for GET requests only (honouring `Retry-After`).
- `SENDURL_BASE_URL` and `SENDURL_API_KEY` environment fallbacks; https required except on loopback.
- Redirects are never followed; `links.export()` honours `signal` and an idle timeout during the download.
- Zero runtime dependencies; ESM and CommonJS builds with type declarations.
