# Mob-Deep

A local design reference library with 36 original examples, boards, notes, comparison and ordered flows.

Open [Portable](Mob-Deep%20Portable.html) or [Mobile](Mob-Deep%20Mobile.html) as a downloaded HTML file. Back up before moving your library. Use only your own or licensed images and keep private material out of shareable exports.

The Windows app uses the same interface with Rust, Tauri, SQLite and local image previews. The separate read-only MCP server shows the original catalog and imports you choose to share. Private notes and personal boards stay outside live tool responses.

## Building from source

Use a Windows x64 machine with stable Rust, MSVC C++ build tools, Windows SDK and WebView2. Keep the HTML files beside the desktop directory. From `desktop`, run the following commands.

```text
cargo test --release
cargo build --release --locked --bins
```

Launch `target/release/mob-deep.exe` first. Once the database is ready, the optional `mob-deep-mcp.exe` runs over stdio. To use an isolated library, give both processes the same existing absolute folder through `MOB_DEEP_LIBRARY_DIR`.

See [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for platform dependencies. The browser-only editions do not depend on a Rust installation.

## Windows acceptance

The [Windows Desktop workflow](.github/workflows/mob-deep-windows.yml) runs on manual request. With an empty publish field, a hosted Windows x64 runner builds the app, runs the Rust and offline checks and launches the packaged GUI. The test uses synthetic data, an isolated WebView2 profile, a loopback-only debugging connection and the real reader process. It exercises imports, image ordering, sharing, revocation, a restart, file downloads, deletion and backup restore. It checks database integrity after the app exits.

A second clean Windows runner opens the standalone app with its default storage and no debugging flags, verifies all 32 rendered sample previews and closes its window normally.

A passing build produces executable hashes, UI screenshots and a ZIP. To promote those exact files, a maintainer selects the successful run ID on the same commit. This publication step checks the hashes before creating a GitHub preview. It does not rebuild the binaries.

## Credits

Codex developed the shared application, native backend and integration. Antigravity authored the mobile interface. All samples are original illustrations.
