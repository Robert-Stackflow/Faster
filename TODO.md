# Faster TODO

## Application identity and releases

- [x] **Set the application ID to `com.cloudchewie.faster`.** Apply it to desktop bundles and the OS integrations that use the app ID. Verify that Faster installs alongside Rayburst and that installing or uninstalling either app leaves the other intact. Decide how users can migrate existing settings and tasks before the first independent release.
- [x] **Make Faster independent of Rayburst.** Give Faster its own application data, installer and package metadata, launch protocol, and browser native messaging host. Update Faster Connector to detect and launch Faster. Verify installation, launch, extension handoff, and downloading on a machine without Rayburst installed. Preserve required license notices.
- [x] **Check for updates through Faster's GitHub Releases.** Confirm the GitHub owner and sync the source to `Robert-Stackflow/Faster`. Publish signed update assets and manifests in that repository, retaining the `updater` release tag and Faster’s dedicated updater signing key. Verify that Faster detects a newer release, validates and installs the update, and handles an unavailable release endpoint.

## Download workflows

- [x] **Refresh expired download links.** Let the user replace the link or recapture it from the original page through Faster Connector. Verify that the replacement points to the same resource before reusing downloaded bytes. If verification fails, preserve the partial file and offer to create a separate task.
- [x] **Add named queues with scheduled start and stop.** Let users create and rename queues, move tasks between them, and configure recurring start and stop times per queue. Scheduled stops pause unfinished tasks so they can resume, and scheduled starts respect tasks that users paused individually. Verify schedules that cross midnight and survive an app restart.
- [x] **Collect regular web resources in batches.** Let Faster Connector collect ordinary download links, images, and documents from the current page. Show a deduplicated, filterable preview and send the selected items to Faster as a batch.
- [x] **Expand download categories.** Let users define categories and destination folders with rules for file extension, filename pattern, MIME type, or source site. Show the matched category and destination before task creation and allow users to override them. Define which rule wins when several match.

## Download protocols

- [x] **Support FTP.** Accept `ftp://` links as desktop tasks. Verify anonymous and authenticated transfers, and pause and resume when the server supports it.
- [x] **Support FTPS.** Handle explicit and implicit TLS with server certificate validation. Verify authenticated transfers, rejected certificates, and resumption where the server supports it.
- [x] **Support Metalink 4.** Import `.meta4` files as tasks. Verify mirror fallback and validate downloaded files against hashes provided in the manifest.

## Desktop notifications

- [x] **Check notification permissions and send a test notification.** Display the notification status in Faster settings, provide an entry point to the OS settings when notifications are blocked, and let users send a test notification. Verify that the notification is attributed to Faster and that the UI distinguishes notifications disabled in Faster from notifications blocked by the OS.


## Implementation checkpoint

Faster now has a separate bundle, executable, data directory, activation scheme,
browser host and connector API (port 29111). Migration guidance is in the README.
Windows installer validation verified that Faster and Rayburst preserve each
other's installation, browser host and data in both uninstall orders. The six
bundled engines passed FTP, FTPS and HTTP source replacement checks. Installed
Connector handoff and native notification delivery still need acceptance.
The updater targets Robert-Stackflow/Faster and uses Faster’s dedicated public key.
The signing secrets are provisioned; a signed sample passed verification and tamper rejection.
The bundled Windows engine passed Metalink mirror fallback and SHA-256 acceptance
and rejection checks using a local HTTP fixture.
