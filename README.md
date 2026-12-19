<!-- Generated from private documentation source. Do not edit directly. Source SHA256: 3f3af92cec57440409be107905afca581de7aa52cb9c8589a45927fb69ebdbcf -->

# ormos

A terminal and local app preview in your browser. One executable serves the SolidJS UI and interactive terminals on your machine. Local use needs no account, hosted backend, or Clerk.

Automatic localhost preview forwarding requires v0.2.3 or later. Older releases use direct app previews.

## Install and run

Linux and macOS (x86_64 or arm64), using prebuilt binaries:

With curl:

```sh
curl -fsSL https://ormos.dev/install | sh
```

Or with mise:

```sh
mise use --global github:nicodes/ormos@latest
```

The shell installer detects your platform, checks the archive's SHA-256 digest and binary version, and installs to `~/.local/bin` without sudo. It adds the standard user bin directory to Bash/Zsh startup files when absent from PATH; open a new terminal afterward. Mise manages its own installation directory and PATH through its shell activation. Neither method requires Go, Rust or Node.js.

Installation does not start ormos, install a service, or change Tailscale configuration. Rerun your chosen installation command to update; restart a running ormos process when ready to use the new binary.

Start the UI:

```sh
ormos ui
```

Bare `ormos` also starts the local UI. Open the address printed at startup. The default is `http://127.0.0.1:4242` in v0.2.1 and later; v0.2.0 defaults to port 8481. Set a port explicitly with `ormos ui --port 4242` (or another port from 1 through 65535). A single shared header switches between a full-height terminal and local app preview. In terminal view, click the preview icon at the left to show your app; in preview view, click the terminal icon to return to your shells. Switching uses a short opacity fade in both directions, skipped when reduced motion is requested. Both keep running when hidden, and the selected view is remembered after a reload. A fresh workspace starts in terminal view.


## Home-screen installation

PWA installation support requires v0.2.6 or later. Open your ormos workspace over HTTPS on your phone. On iPhone, use Safari’s Share menu and choose **Add to Home Screen**; on Android, use your browser’s **Install app** or **Add to Home screen** option. Launching the icon opens ormos in a standalone window on supporting browsers. Installation options vary by browser. Plain HTTP on a remote hostname does not meet PWA installation requirements; loopback HTTP is supported for local development.

The installed app remains a client of the machine running ormos. That machine must be reachable and running; private-network setups still need their network connection. No service worker or offline cache is registered. Existing terminal reconnect/history behavior applies, and operating-system suspension may disconnect the client. Keep using the same workspace URL: changing its hostname or port changes browser storage and app identity. Home-screen and browser storage sharing varies by platform, so saved commands or prompts may need recreating in the installed app.

## Terminal and preview controls

Open the same private ormos URL on your phone and computer to continue a live shell. Both devices show the server’s running terminals and their names. Select the same tab to continue with the same processes, working directory and shell variables. Each browser remembers its own selection. A fresh browser selects the newest live terminal. The list refreshes when you return and every three seconds while the terminal is visible. The device you use sets the terminal size. The other device keeps showing the whole terminal at that size, shrunk to fit when it is larger than its screen, with a “Sized for another device” note. Tap, click or type there to fit the terminal to that device instead. A device that only reconnects while you watch does not change the size. Closing a tab ends that shell on every device.

Each tab is one session: a shell and the local app you preview beside it. The tabs stay in the header in both views. In preview view each tab shows its app's port, and selecting a tab shows that tab's app, so you can click through your sessions to see each one. A new tab starts with an empty preview. Each tab's app loads the first time you show it and stays loaded in the background, keeping its state while you look at other tabs. A tab's preview address is shared: open a port on one device and the same tab shows it on the others within a few seconds. Back, Forward and the recent-address list stay in each browser. Closing a tab also closes its preview. With no live tabs, the preview asks you to add one with **+**; it does not start a shell by itself.

The terminal header has tabs and a **+** button. Each tab keeps an independent shell running. Only the selected tab shows its editable name and close button. Click its name to edit directly: Enter or leaving the field saves, Escape cancels, and an empty name keeps the previous name. Names are limited to 24 characters, display in full, and survive reloads without restarting shells. Selecting a tab does not change its width. Closing a tab ends only that shell. The right-hand hamburger has three icon tabs. The keyboard tab provides Keyboard, Esc, Tab, Enter, Ctrl C, Ctrl D and arrow-key controls. The bookmark tab lists saved commands with their titles and command text; Add command, edit and delete manage them. Click a saved command’s title or text to send it to the active terminal and execute it. The speech-bubble tab provides a separate saved-prompts list with the same create, edit and delete controls. Click a saved prompt’s title or text to paste it into the active terminal without pressing Enter. Both lists show only a borderless Edit icon beside the title, with a closely spaced single-line text preview and an ellipsis. Editing reveals the full text; Delete is at the bottom left and Save at the bottom right below the inputs. New items have only Save. Commands and prompts are saved in this browser, not shared between devices. Escape or clicking outside dismisses the popup.

In preview view, a row beneath the tabs has one URL bar and a right-hand hamburger with Back, Forward, Refresh and Open in new tab. They act on the selected tab. Enter a local port (`3000`), a port with a path (`3000/about`), a localhost HTTP URL, or a path within the current app. Focusing the URL bar shows a small, scrollable recent-history dropdown, filtered by the text you type. Clearing the field shows all recent addresses, newest first. Click an entry to visit it, or use Up/Down and Enter. Ports listening on the server have green dots; other or unavailable statuses use gray. A green dot does not certify access from another device. With no recent history, a blank field prompts “Enter a port”; unmatched text shows “No matching history.” Before opening an address, the preview shows a centered introduction with only a title and subtitle. Empty messages are centered horizontally and vertically. History stays in this browser. Back and Forward follow addresses entered in ormos; links and SPA navigation inside the app do not update its address bar. Open in new tab opens the current preview in a separate browser tab. Reloading restores the preview address/history and reconnects to live terminal tabs. There is no sidebar, account login or separate global header.

New terminals open automatically at `~`; use `--cwd /path/to/work` to change it. The ormos UI defaults to `127.0.0.1:4242`; each preview gets a separate loopback forwarding listener. Local `policy.toml` restrictions apply to terminal creation and attachment; malformed policy files deny terminal access. Current-source builds refuse a legacy `policy.json` when no canonical policy exists; convert it explicitly. The credential/status `config.json` remains private state, and installed releases retain their released interfaces. Enter the app's local HTTP port. ormos forwards requests through a separate preview origin using the workspace's HTTP or HTTPS scheme, with localhost Host/Origin headers for compatible development servers. WebSocket live reload, streaming responses and asset paths are forwarded without rewriting HTML. Localhost URLs are shorthand for that machine, not the phone. The ormos port is rejected as a preview target. Apps that prohibit embedding can be opened with Open in new tab.

Current-source migration is manual: create the named TOML source with the same effective settings and archive the legacy JSON v1 source outside the active configuration directory. No automatic import command is provided. Preserve explicit `false`, zero and empty arrays; omit null overrides only where they meant inheritance or defaults. Do not copy credentials into tracked source files. Existing installed settings are not migrated by a source update.

## Private access through Tailscale

Keep ormos on loopback and expose its UI privately with Tailscale Serve. This is a one-time UI setup; app ports are handled automatically. Use HTTPS for the workspace to support apps requiring a secure browser context, including Godot web exports. Replace the example full DNS name below with your machine’s Tailscale DNS name:

```sh
ormos ui --port 4242 --hosts box.example.ts.net:4242

# In another terminal; preserve any existing Serve routes.
tailscale serve --bg --https=4242 http://127.0.0.1:4242
```

Visit `https://box.example.ts.net:4242` from a device on the same tailnet. Start your app normally in the terminal, then enter its local port, such as `3000`, in Preview. ormos checks that it is listening on localhost, opens a forwarding listener and automatically exposes that listener privately through Tailscale Serve. There is no per-app setup command or routine Vite allowed-host configuration. Existing Serve routes are preserved. Each app gets an unused public preview port separate from its local app port, so development servers can restart on their normal ports. The URL bar keeps displaying the local app port. Network access rules must permit the workspace and preview ports. Local browser use on localhost requires no Tailscale setup.

There is no application login: anyone permitted to reach the UI can control its terminals as its operating-system user. Keep it private and limit network access to trusted users/devices. ormos rejects foreign origins for terminal mutations and WebSocket upgrades, and unlisted UI hostnames. Terminal controls cannot be embedded in an iframe. Forwarded previews use a different port/origin from the UI and are sandboxed.

Tailscale must be installed and connected on the machine, and the user running ormos must have permission to manage Serve. This permission is configured once for that operating-system user; ormos does not elevate privileges. Existing routes are preserved, and public Funnel routes are never created. Only routes ormos creates are owned by its foreground CLI sessions; those routes end when ormos shuts down normally. Apps keep running independently, and existing Serve routes remain configured. At most 32 temporary app routes are retained per ormos process.

ormos forwards app requests only to a fixed localhost destination per preview. It does not inject scripts or select ports through a cookie. Each window's iframe connects independently. App access is governed by its listener configuration, Tailscale rules and the app itself; Local `policy.toml` port rules control preview forwarding and automatic exposure and deny sensitive ports by default; unreadable policy fails closed, and existing previews recheck policy on every request. These rules do not restrict an app's preexisting direct network access. Terminals belong to the running ormos process and end when it stops. Starting with v0.2.8, `ormos relay` and `ormos --config PATH` reject before reading credentials or contacting a service. Use the local UI with private network access.

In the terminal popup, the plus icon at the right of the tabs adds a command or prompt to the selected list. It is hidden while editing and on the keyboard tab. Save uses a checkmark below the inputs; switching tabs or closing the popup discards unsaved changes.

Saved command and prompt lists use plain rows without card outlines or a storage-caption row. Empty lists show a centered “No saved commands” or “No saved prompts” title and a short subtitle.


v0.2.6 adds a one-shot **Shift** control beside Keyboard. Tap Shift, then open the keyboard and type `s` to send `S`; the modifier turns off after one key. Tap Shift again to cancel. Shift also works with Tab (back-tab), arrows and standard US punctuation. Pasted prompts and multi-character commands are unchanged. Changing tabs, switching views or disconnecting clears Shift. Narrow screens can scroll the quick-control row horizontally while keeping normal touch targets.

On a fresh page load, only the selected terminal attaches to its shell. Other shells keep running on the host and load their retained history when first selected; visited tabs stay mounted afterward. Refresh still replays the full retained history of the selected tab, up to 32 MiB, rather than loading older lines when scrolling. The browser retains up to 100,000 rendered scrollback lines. Saved output replays with its original terminal dimensions before fitting the current window, including after keyboard and window size changes. Replay is streamed in 64 KiB pieces and compressed when the browser supports it; small interactive output stays uncompressed. Input and resize messages can be processed while replay transfers. Reconnects continue requesting only missed bytes. Content-hashed UI assets are cached between refreshes; HTML and the manifest revalidate so upgrades discover the latest files. A long first replay can still take time to parse on slower phones.

Terminal content fills the pane between the shared header and a bottom quick-control row, with a small 6-pixel inset and no frame border. The compact bottom row has Keyboard, Shift, Left, Up, Down, Right, Enter, Scroll to bottom, and a chevron. Tap **Scroll to bottom** (the downward arrow above a line) to jump to the latest output in the selected terminal’s scrollback. It stays visible on narrow screens and preserves keyboard focus. Tap the chevron to expand upward for Escape, Tab, Ctrl+C, Ctrl+D, Home, End, Page Up/Down, Backspace, Delete, Ctrl+L, Ctrl+U, and Ctrl+W. Tap it again to collapse. Icons have accessible labels and tooltips. The additional keys are also available in the terminal menu. Tap Keyboard to open the software keyboard; tapping or swiping terminal output does not open it. Shortcut buttons send keys without opening the keyboard. On phones, flicking terminal output coasts to a stop. Touch again, use the keyboard, or tap Scroll to bottom to stop the motion. Reduced Motion disables coasting. These quick controls and the updated saved-item editor layout require v0.2.4 or later. v0.2.5 replaces the square interrupt icon with Ctrl+C text and puts Esc before Tab.

Before loading an app, ormos prepares its forwarding route and the browser makes a credential-free HEAD reachability check, bounded by a 20-second overall timeout. Failure shows a centered “App unavailable” title and a short subtitle identifying the next step. This check does not certify that embedding is permitted; use Open in new tab if the app blocks iframes. Refresh checks the address again and reloads it. Navigation history retains up to 200 entered addresses; recent history retains 50 unique entries.

The terminal uses a blinking light-gray vertical-bar cursor.

## Faster screen restore for long histories

An optional Node.js companion keeps the current screen of each live shell in memory. It uses one read-only viewer slot per shell. The browser can display live updates and send keystrokes while the usual connection reconstructs full scrollback. If the companion is missing or still catching up, normal replay handles the restore. No terminal output is written to browser storage.

Run the companion from a checkout with the same pinned Node.js version as the app and installed dependencies. Supply the exact private workspace origin, a free loopback port and the loopback port of the terminal server.

```sh
cd app
npm ci
node screen-server.mjs https://box.example.ts.net:4242 4255 4242
```

On the same private reverse proxy, forward only WebSocket requests for `/api/terminal/<id>/screen` to `127.0.0.1:4255` and preserve the original Host and Origin. Add the response header `X-Ormos-Screens: 1` to `/api/terminals`. Keep the companion behind the same access controls as the terminal and bind it only to loopback. Remove that header and route to revert to ordinary replay.

## Contributor verification

`mise.toml` declares contributor tasks, and `mise.lock` records the pinned tools. The repository uses a pinned Akros release for policy checks and packaging.

```sh
mise run help
mise run setup
mise run build
mise run test
```

`mise run help` works offline before setup. `mise run setup` explicitly prepares pinned SDKs, locked dependencies and declared fixtures. `mise run build` compiles and packages the native outputs, then validates their source and artifact identity. `mise run test` runs the implemented checks against those current-source outputs. Run build again after changing source; tests do not install tools or build missing shipping artifacts.

Use `mise run fmt` to apply formatting, `mise run test:lint`, `mise run test:unit`, `mise run test:security` or `mise run test:integration` to select a group. `mise run test:e2e` runs the declared browser journeys. `mise run clean` removes declared generated outputs. The integration checks verify the source and executable receipts under `.artifacts/build/` before running.

Build owns the SolidJS export, Rust API payload, embedded launcher and current platform archive. The verified executable is `.artifacts/build/ormos`. CI retains all four Linux/macOS x86_64/arm64 archives and verifies their matching native launchers and APIs. Source, installer, embedded API, artifact contracts and browser Preview assertions remain product-owned. On Linux, static release builds require the declared musl C toolchain.

The local HTTP and WebSocket API remains under `crates/api/`; the distributed executable embeds its matching native API. Hosted relay CLI entry points remain retired. End users install the published distribution.

The SDK crate lives in `crates/relay/`. Its default features include control-plane DTOs, versioned stream framing, sealed terminal records, and binary WebSocket/Yamux transport. `client_session` and `server_session` own a background driver; retain the session while using its streams. Dropping the session cancels its I/O. Apply `transport::websocket_config()` when connecting or upgrading a WebSocket, then wrap it with `NetConn::new`. Stream opening is bounded to 30 seconds, graceful session closure to two minutes, and the inbound accept backlog to 64 streams. WebSocket keepalive detects an unresponsive peer.

Each tunnel permits at most 128 active streams, each receive window is capped at 4 MiB, and the aggregate receive-window budget is 512 MiB. WebSocket messages are bounded to 8 MiB. The vendored Yamux source retains upstream attribution and includes compatibility adjustments for the existing 4 MiB Go-peer frames and per-stream window bound. Historical Go SDK tags remain available; the current source uses the Rust SDK.

## Machine metadata

Use `ormos --json --version`, `ormos --json --protocol-version`, `ormos --json --build-info` or `ormos --json --help` for one versioned JSON result on stdout. Invalid use returns a JSON error and exits 2. JSON mode refuses serving modes before launching the workspace. Local UI options retain their existing precedence; `ormos ui --config /absolute/path/config.json` explicitly selects configuration.
