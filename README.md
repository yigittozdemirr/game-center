<h1 align="center">
  <img src="build/icon.png" width="96" alt=""><br>
  Ludora
</h1>

<p align="center">
  <b>All your PC games in one place.</b><br>
  A Windows game launcher that finds the games you already have on Steam, Epic Games, Xbox / Game Pass, EA app, Ubisoft Connect, GOG, Riot, Battle.net, Rockstar and your emulators, and shows them in one good-looking library.
</p>

<p align="center">
  <a href="https://github.com/yigittozdemirr/game-center/releases/latest"><b>⬇ Download for Windows</b></a>
  &nbsp;·&nbsp; English / Türkçe
  &nbsp;·&nbsp; Free and open source (MIT)
</p>

<p align="center"><sub>Formerly <b>GameCenter</b>. Installed GameCenter versions update to Ludora on their own and keep your library, settings and screenshots.</sub></p>

![Library](docs/screenshots/home.png)

## Features

**One library, every launcher**
- Finds installed games automatically: Steam, Epic Games, Xbox / Game Pass, EA app, Ubisoft Connect, GOG, Riot Games, Battle.net, Rockstar Games and Roblox.
- Anything else: click **Add game** or drag a game, a shortcut or several of them onto the window. Whole folders of shortcuts work too. When the game behind a shortcut is uninstalled, it leaves the library by itself and the shortcut file stays where it is.
- An **Emulators** tab (PCSX2, DuckStation, Dolphin, PPSSPP, RPCS3, Cemu, Ryujinx, mGBA, melonDS, RetroArch and more) that lists your ROMs as games.
- A **Not installed** tab for the Steam games you could play but don't have on this PC: your own and those shared by your Steam family, each with an **Install** button. They stay out of your library, and no key or sign-in is needed. Hide the ones you never want to see; typing a hidden game's full name in the search box brings it back.
- Games launch through their own platform, exactly as before. Games you install or remove while Ludora is open appear or disappear on their own.

**Rich game pages**
- Banner, cover, logo, description, genres, developer, publisher and release date, pulled from the Steam store, from Wikipedia for games that aren't on Steam, and from the libretro archive for emulator games. No API keys needed.
- The background glows in the colors of each game's artwork.
- Your Steam **achievements**: how many you have, the latest ones and the next ones most players get. Read from Steam's own files, no sign-in.
- Official Steam news and patch notes for the game.
- Wrong match? Use **Search Steam** to pick the right game, or set your own banner, cover and logo: drop a picture on the game's page, or choose one made by other players on **SteamGridDB** (needs your own free key).

**Playtime that actually means something**
- Steam playtime is read from Steam itself; add your own Steam Web API key on the **Platforms** page to get it straight from your Steam account, always up to date. Xbox playtime comes from Xbox Live when you connect your account.
- Everything else is measured while Ludora runs.
- A game that is running is marked as **Playing** and can't be launched twice by accident.
- A **Statistics** page shows total hours, most played games, playtime per platform, the last 14 days and a calendar of the last 12 months with your longest streak, busiest day and game of the year.

**Organize your way**
- Filter by genre, company, status (Playing / Completed / Backlog / Dropped) and your own collections.
- Favorites, recently played and hidden games.
- Right-click a game for everything you can do with it.
- 4, 6 or 8 games per row. Search doesn't care about capitals or accents.
- **What should I play?** picks a random game when you can't decide.

**Your library on your phone**
- Turn on **Settings → Phone remote** and scan the QR code with your phone camera. Your library opens in the phone's browser with the same sections as on the PC: library with filters, emulators, screenshots and statistics.
- Tap **Play on PC** and the game starts on your PC, handy when the PC is connected to a TV. Mark favorites, set a status or hide a game from the phone; game pages show playtime, achievements and Steam news.
- Works on Android and iPhone, nothing to install. Use "Add to Home screen" to open it like an app.

**Built for playing**
- **Controller, keyboard and full screen**: browse and start games from the couch (see [Controls](#controls)).
- **Open Ludora from anywhere** with a key you choose in **Settings → Shortcuts**: type a few letters, press Enter for the game's page and Enter again to play.
- **Screenshots** with a hotkey (F10 by default, rebindable) and a soft shutter sound. Screenshots are sorted into one folder per game and can be browsed, copied and deleted inside the app.
- Lives in the **system tray**: double-click to open, right-click to launch recent games. Optionally minimizes when a game starts, comes back when you close the game, and starts with Windows.
- **Uninstall** opens the right uninstaller: Steam, Xbox, EA, GOG or the game's own.
- **Custom launch path** per game, for example a mod loader.
- English and Turkish UI, and a theme color you choose.

| Game page | Statistics |
|---|---|
| ![Game page](docs/screenshots/detail.png) | ![Statistics](docs/screenshots/stats.png) |

## Controls

| | Controller | Keyboard |
|---|---|---|
| Move | D-pad or left stick | Arrow keys |
| Open / select | A | Enter |
| Back | B | Esc |
| Play | X | |
| Favorite | Y | |
| Game menu | Start | Right-click or the menu key |
| Previous / next section | LB / RB | |
| Scroll | Right stick | |
| Search | | Ctrl+F, then Enter opens the first game |
| Full screen | | F11 |

The controller only works while Ludora is the active window, so it never gets in the way of a game.

## Install

1. Download `Ludora-Setup-x.y.z.exe` from [Releases](https://github.com/yigittozdemirr/game-center/releases/latest).
2. Run it. Windows may show a blue **"Windows protected your PC"** screen because the installer isn't code-signed yet: click **More info → Run anyway**.
3. Ludora finds your games on first launch. Nothing to configure.

Requires Windows 10 or 11 (64-bit). The installer opens in English, or in Turkish on Turkish Windows.

## Uninstall

Ludora uninstalls like any other Windows app:
- **Settings → Apps → Installed apps → Ludora → ⋯ → Uninstall**, or
- **Control Panel → Uninstall a program → Ludora**, or
- run `Uninstall Ludora.exe` in the install folder (by default `%LOCALAPPDATA%\Programs\Ludora`).

This removes the app and its shortcuts. Your library, settings (`%APPDATA%\Ludora`) and screenshots (`Pictures\Ludora`) are kept, so reinstalling picks up where you left off. Delete those folders yourself to remove everything.

## Platforms

| Platform | How it works |
|---|---|
| Steam | Read from Steam's own files. Playtime and your account name come straight from Steam, with no sign-in needed. Steam writes that file late, so for always-current playtime add a free Steam Web API key (optional). |
| Epic Games | Read from Epic's install manifests. Epic offers no official way for other apps to read playtime, so Ludora measures it. |
| Xbox / Game Pass | Read from Windows' app packages. Connect your Microsoft account on the **Platforms** page for real Xbox playtime (optional). |
| EA app, Ubisoft Connect, GOG | Read from Windows' registry. Ludora measures playtime. |
| Riot Games, Battle.net, Rockstar Games | Read from Windows' list of installed programs and started through their own launcher. Ludora measures playtime. |
| Emulators | Add the emulator's exe and your ROM folder on the **Emulators** page. |

<details>
<summary><b>Connecting an Xbox account (optional)</b></summary>

Xbox sign-in uses Microsoft's official login, which requires a (free) app ID from Azure. You only need to set this up once:

1. Personal Microsoft accounts can't register apps on their own anymore. If Azure says *"creating applications outside of a directory has been deprecated"*, first create a free account at <https://azure.microsoft.com/free/>. It asks for a phone and card for identity verification; nothing is charged unless you upgrade to a paid plan yourself.
2. Go to <https://portal.azure.com> → **App registrations** → **New registration**. Name it `Ludora` and choose **Personal Microsoft accounts only**.
3. Under **Redirect URI**, pick **Public client/native (mobile & desktop)** and enter `https://login.microsoftonline.com/common/oauth2/nativeclient`.
4. Copy the **Application (client) ID**, paste it into the Xbox card in Ludora and click **Connect**.

The ID isn't a secret: anyone can use the same ID to sign in to their own account. The refresh token is stored encrypted with Windows' user encryption (DPAPI) and deleted when you disconnect.
</details>

## Privacy

Ludora runs entirely on your PC. There's no account, no telemetry and no server of its own.

To show game info and artwork, it sends the **names of your installed games** (and Steam app IDs) to:
- the Steam store (`store.steampowered.com`, `api.steampowered.com`, `steamstatic.com`),
- Wikipedia / Wikidata (for games that aren't on Steam),
- the libretro thumbnail archive (`thumbnails.libretro.com`, emulator covers only).

When you open the **Not installed** tab, Ludora reads the list of your games, family sharing included, from Steam's files on your PC. Steam (`api.steampowered.com`) is then asked for their names and covers; only their Steam app IDs are sent.

No other information about you or your PC is sent. You can switch this off any time in **Settings → General → Download game info and pictures from the internet**. When it's off, Ludora sends nothing on its own and shows games with their local icons. The installer shows this notice before installing.

Ludora also asks GitHub (`api.github.com`) whether a newer version exists, at start and every 6 hours. When there is one, a small **Update** badge appears in the top bar; one click downloads the installer from this repository's Releases page, installs it and restarts the app. Turn the check off in **Settings → General → Check for new versions (GitHub)**.

The **phone remote** is off until you turn it on. When it's on, Ludora runs a small web server on your home network (port 47800). Only devices that scanned the QR code, which holds a random pairing code, can read your library or start games; **Reset pairing** disconnects them. Your library never goes through the internet; the phone only loads achievement pictures from Steam (`steamstatic.com`).

The Steam Web API (`api.steampowered.com`) is asked for your games and playtimes only if you add your own Steam Web API key. The key is stored encrypted on your PC and deleted when you disconnect.

SteamGridDB (`steamgriddb.com`) is contacted only if you add your own key and click **SteamGridDB** on a game's edit page. It gets the name or Steam app ID of that game and nothing else. The key is stored encrypted on your PC, and you can delete it there at any time.

Microsoft / Xbox Live is contacted only if you connect an Xbox account yourself. The sign-in token is stored encrypted on your PC and deleted when you disconnect.

Your library, settings and screenshots stay in `%APPDATA%\Ludora` and your Pictures folder.

## Your data

- Playtime, statuses, collections and settings are saved in `%APPDATA%\Ludora`. A copy of each of the last 7 days is kept in its `backups` folder; if the library file is ever damaged, Ludora goes back to the newest copy by itself.
- New PC, or reinstalling Windows? **Settings → Data → Save…** writes one backup file with your playtime, favorites, statuses, collections, own pictures and settings. **Restore…** reads it again; playtime never goes down. Accounts and keys are not in the file, so connect those again.
- Something not working? `ludora.log` in the same folder lists the problems Ludora ran into. It never leaves your PC on its own; you can attach it to an [issue](https://github.com/yigittozdemirr/game-center/issues). **Settings → Data** opens the folder.

## Build from source

```bash
git clone https://github.com/yigittozdemirr/game-center.git
cd game-center
npm install
npm start          # run in development
npm test           # run the tests
npm run dist       # build dist/Ludora-Setup-<version>.exe locally
```

Releases are built by GitHub Actions: bump `version` in `package.json`, then push a matching tag (e.g. `git tag v1.1.0 && git push origin v1.1.0`).

Built with [Electron](https://www.electronjs.org/), plain HTML/CSS/JS, no frameworks.

### A note on antivirus false positives

The installer ships Electron's original, unmodified executable renamed to `Ludora.exe` (`signAndEditExecutable: false`, `asar: false` in `package.json`). When the build tool embedded the icon and version info into the exe, the file became "never seen before" and some antivirus products (e.g. Kaspersky) flagged it by behavior. Keeping the well-known original binary avoids that. Shortcuts and the Programs list get their icon from `resources/icon.ico`.

Because of this, Task Manager lists the process as "Electron".

## Code signing

Windows installers are built from this repository's source by [GitHub Actions](.github/workflows/release.yml) on GitHub-hosted runners and published on the [Releases](https://github.com/yigittozdemirr/game-center/releases) page.

Releases are **not code-signed**, so Windows may show **"Windows protected your PC"** the first time you run the installer. Click **More info → Run anyway**. The release workflow can sign installers later without other changes; see [docs/SIGNING.md](docs/SIGNING.md).

## License

[MIT](LICENSE) © 2026 yigittozdemirr
