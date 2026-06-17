# Snowcat Desktop Pet

Snowcat is a Windows desktop pet built with Electron and native HTML/CSS/JS. It uses local Snowcat GIF stickers, runs as a transparent borderless window, and supports dragging, resizing, mouse following, random expressions, a liquid-glass right-click control center, tray controls, settings persistence, and portable EXE packaging.

This project is a local desktop pet. It does not take screenshots, record the screen, upload screen content, or connect to payment/store services.

GitHub repository:

```text
https://github.com/yangx1029-source/snowcat-desktop-pet
```

## Location

```text
C:\Users\1\Desktop\PetCat\snowcat-desktop-pet
```

Latest portable EXE:

```text
C:\Users\1\Desktop\PetCat\snowcat-desktop-pet\dist\Snowcat-0.1.0-x64.exe
```

## Run

```powershell
cd C:\Users\1\Desktop\PetCat\snowcat-desktop-pet
npm install
npm run prepare-assets
npm start
```

## Build

```powershell
npm run build
```

The portable Windows build is written to `dist\Snowcat-0.1.0-x64.exe`.

## Current Features

- Transparent always-on-top desktop pet window.
- 127 local GIF expressions, all participating in full random playback.
- Left-click interaction with random expression playback.
- Dragging after moving more than 5px, so click and drag do not conflict.
- Bottom-right hover resize handle.
- Mouse gaze and soft mouse following.
- Quiet mode.
- Screen-aware low-disturbance behavior when enabled.
- Single-instance lock.
- Tray menu and custom liquid-glass right-click menu.
- Free roaming: when quiet mode is off, Snowcat occasionally walks/drifts a small distance inside the current screen.
- Speech bubbles: short local messages after clicks, roaming, returning from idle, quiet-mode changes, and feeding.
- Cat treat feeding: menu/tray action, local cooldown, happy expression, treat animation, and daily feed count.

## New Interaction Rules

Free roaming:

- Enabled by default through `roamEnabled`.
- Runs only when `quietMode` is false.
- Pauses while dragging, resizing, feeding, menu is open, fullscreen is active, or the pointer is close to the pet.
- Moves every 12-35 seconds by default.
- Movement is smooth and clamped to the current display work area.
- Temporary roaming movement is not saved to `settings.json`.

Speech bubbles:

- Enabled by default through `speechEnabled`.
- Passive bubbles are throttled and disabled in quiet mode/fullscreen.
- Click/feed/quiet-mode bubbles are user-triggered and short-lived.

Feeding:

- Use the right-click menu or tray menu action named `喂猫条`.
- Saves `feedCountToday`, `lastFeedDate`, and `lastFedAt`.
- Uses a local cooldown, default 7000ms.
- Does not use network, payment, store, or account logic.

## Settings

Settings are saved under Electron's `userData` directory:

```text
%APPDATA%\snowcat-desktop-pet\settings.json
```

Important fields include:

- `randomEnabled`
- `quietMode`
- `screenAwareEnabled`
- `followEnabled`
- `followStrength`
- `alwaysOnTop`
- `autoLaunch`
- `opacity`
- `petName`
- `doubleClickHide`
- `edgeSnap`
- `roamEnabled`
- `speechEnabled`
- `feedCountToday`
- `lastFeedDate`
- `lastFedAt`
- `feedCooldownMs`
- `roamIntervalRange`
- `speechCooldownMs`

Old settings files are sanitized on load, and missing fields are filled with defaults.

## Test Checklist

```powershell
npm run prepare-assets
node --check src/main.js
node --check src/preload.js
node --check src/menu/menu.js
node --check src/renderer/renderer.js
npm start
npm run build
```

Manual checks:

- Left-click plays a random expression.
- Right-click menu opens and closes with blur/Esc.
- `喂猫条` plays a happy interaction and increases today's count.
- Feeding again during cooldown shows the cooldown bubble.
- Quiet mode stops free roaming and passive speech.
- Turning quiet mode off allows roaming again.
- Fullscreen state awareness, when enabled, prevents roaming.
- Dragging and resizing still work.
- Roaming never saves temporary movement into settings.
- Repeated EXE launch keeps one pet instance.
