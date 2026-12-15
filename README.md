# Game Library

A console-style Windows launcher for all your Steam and Epic Games games, installed or not. You can drive it with a controller and use phones as extra controllers.

## Features

- **One library for Steam, Epic and your own programs**, including games you own but haven't installed.
- **Console-style home screen**: full-screen game art, a row of game tiles, a big Play button, a library grid with filters, and controller, keyboard or mouse navigation.
- **Playtime tracking for every game**: Game Library notices when a game is running, wherever it was started, and records play sessions. A "Your week" summary shows time per day.
- **Free on Epic**: this week's and next week's free Epic games, marked when you already own them.
- **Now playing**: see what's running, switch to it, or close it (with a force-close fallback). **Ctrl+Shift+G** brings Game Library back from inside a game.
- **Phone controllers**: up to 4 phones on the same Wi-Fi become game controllers. Each player scans a QR code, and the phone shows a full PS4-style layout. Games see a real controller.
- **DS4Windows integration** for PS4/PS5 controllers in Epic games.

## Requirements

- Windows 10 or 11
- For phone controllers: the [ViGEmBus](https://github.com/nefarius/ViGEmBus) driver (it comes with DS4Windows) and the .NET 8 Desktop Runtime

## First-time setup (Settings page)

| To see… | Do this |
|---|---|
| Steam games you own but haven't installed | Get a free key at <https://steamcommunity.com/dev/apikey> (Domain Name: `localhost`) and paste it in. If no games appear, set **Game details** to Public in your Steam privacy settings. |
| Epic games you own but haven't installed | Click **Sign in to Epic Games** and sign in on Epic's page. |

Installed games from both stores appear without any setup.

## Phone controllers

1. Open **Controllers** and switch on **Phone controllers**.
2. Click **Allow phones** once so Windows Firewall lets phones connect. Windows asks for permission.
3. On the phone, scan a player's QR code with the camera. The phone and PC must be on the same Wi-Fi.

**Phones act as** sets what games see:

- **Automatic** (default): phones become Xbox controllers while DS4Windows is running, the same kind DS4Windows makes from a real PS4 controller, so a PS4 controller and phones can play co-op together. Otherwise phones are PS4 (DualShock 4) controllers.
- **PS4 controller** or **Xbox controller** sets the type yourself.

Each player has a private link. **New link** stops an old one from working. Phones get rumble (Android) and see their in-game player number.

How it works: Game Library serves the controller page on the local network (port 47820). `padbridge/` is a small .NET helper that plugs in virtual controllers through ViGEmBus.

## Controllers in Epic games (DS4Windows)

Most PC games only understand Xbox controllers. DS4Windows makes a PS4/PS5 controller look like one. When you press **Play** on an Epic game, Game Library starts DS4Windows minimized (if it isn't open), launches the game, and closes DS4Windows again when the game ends, but only if Game Library opened it. Steam games never start DS4Windows.

Set it up under **Settings > DS4Windows**. You can switch it off for one game from that game's page.

## Building from source

You need Node.js 20+ and the .NET 8 SDK.

```
npm install
npm run padbridge   # build the phone-controller helper (once, or after changing padbridge/)
npm run dev         # run with hot reload
npm run typecheck
npm run dist        # build the installer into release/
```

## Privacy

Everything stays on your PC. Your data is stored in `%APPDATA%\Game Library`. The Steam API key and Epic login are encrypted with Windows DPAPI and are only sent to Steam and Epic.

Epic sign-in uses the public Epic Games Launcher client, the same one the open-source launchers [Legendary](https://github.com/derrod/legendary) and [Heroic](https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher) use.
