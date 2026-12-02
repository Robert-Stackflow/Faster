# Release configuration

The root [Faster release workflow](../../.github/workflows/release.yml) attaches
`faster-connector-<version>-chromium-mv3-unpacked.zip` to each published Faster release.
Download and extract it, enable Developer mode in `edge://extensions` or
`chrome://extensions`, then choose **Load unpacked** and select the directory
containing `manifest.json`.

Run `pnpm zip:release` in `extension/` to build the same package locally in
`.output/release/`. This package keeps the Chromium key so manually loaded
copies use the ID allowed by the desktop app.

## Browser store packages

`pnpm zip:all` builds local packages. It does not upload them to a browser store.

`browser-identity.json` owns the local Chromium public key and ID, the Firefox ID,
and store IDs. The local key stabilizes unpacked builds on Chrome and Edge;
it is not a claim that either store has assigned that ID. Private key material is
not needed for unpacked development and is not stored in this repository.

Chromium ZIPs use WXT's `store` mode to omit the local `key` field required to be
absent by Edge Add-ons. Unpacked builds retain it; store signing assigns the
existing Chrome or Edge listing identity.

Chrome and Edge retain their existing store entries and public extension IDs.
The Chromium public key matches the Chrome store identity. Firefox uses a new
Rayburst Connect listing with `rayburst-connect@aninsomniacy.dev`; it does not
update the previous product's Firefox installations.

The desktop Native Messaging identity file must match these browser identities.
Rebuild and distribute the desktop launcher before publishing an extension that
requires a changed allowlist. Set `STORE_PUBLISHING_ENABLED=true` after the store
configuration is complete. Edge's product ID and public extension ID are distinct.
Publishing and status scripts read store IDs and the Firefox slug directly from
`browser-identity.json`; GitHub variables and secrets cannot override the target listing.

Store listing copy is in `docs/store`. Capture real Rayburst screenshots for each
store's current requirements. Source packaging and the native store APIs remain in
`scripts/actions`; no release or submission runs as part of local verification.

The store packaging and submission recipes are separate from the root release
workflow. GitHub Actions discovers workflows only under the repository root
`.github/workflows/`. Before enabling store submission in this repository,
configure the listing identities and wire those recipes into the root workflows.

Edge uses Publish API v1.1 with `EDGE_CLIENT_ID` and `EDGE_API_KEY`; the endpoint
path still starts with `/v1`. A 401 or 403 requires checking those credentials in
Partner Center, not rebuilding the package. Status checks without a saved Edge
operation ID can report the live version but cannot verify API credentials or
manual submission review status. GitHub Releases never submit to stores.
