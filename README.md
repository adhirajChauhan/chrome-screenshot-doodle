# Screenshot Doodle

A Chrome extension for quickly marking up your screen — like a whiteboard over
any webpage.

## What it does

1. Press **Alt+Shift+S** (or click the extension icon) on any webpage.
2. It takes a screenshot of what you're looking at right now.
3. A drawing toolbar appears on top of it. Pick a tool and start marking it up.
4. Press **Esc** or **✕** to close. Everything disappears — nothing is ever saved
   to disk.

## Tools

- **Pen** — freehand drawing
- **Highlighter** — see-through marker
- **Laser** — a glowing pointer for pointing things out live. It stays on
  screen while you're drawing with it, and fades away a couple of seconds
  after you lift the pen — unless you start drawing again first.
- **Text** — click anywhere and type
- **Eraser** — rub things out
- **Clear** — wipe everything and start over

## Why it's private

The screenshot and every mark you make only ever exist in the page's memory.
Nothing touches the disk, nothing touches `chrome.storage`, and it's all gone
the instant you close the overlay.

## Installing it (unpacked, for development)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right corner).
3. Click **Load unpacked** and select this folder.
4. Check `chrome://extensions/shortcuts` if you want to change the hotkey.

## Files

- `manifest.json` — extension config (permissions, hotkey, icons)
- `background.js` — takes the screenshot and opens the overlay
- `content/overlay.js` — the drawing toolbar and all the drawing logic
- `content/overlay.css` — styling for the overlay
- `icons/` — extension icons
