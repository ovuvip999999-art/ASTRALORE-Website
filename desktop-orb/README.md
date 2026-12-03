# ASTRA Windows Orb — standalone desktop shell

This is a local Electron interface for ASTRA. The window loads `index.html` from this folder; it does not embed or redirect to the ASTRALORE website and does not display a website sign-in screen.

## Requirements

- Windows 10 or 11
- Node.js and npm

## Run

From this folder:

```powershell
npm install
npm start
```

The prototype opens as a small always-on-top animated orb. Click it to expand the standalone ASTRA panel. The panel can be minimized or closed from its own controls.

## Current scope

- Standalone local orb and desktop panel
- No website view or website sign-in screen
- Always-on-top window with expand/minimize/close controls
- Local renderer, context isolation, disabled Node integration

## Not implemented yet

- Connection from this local UI to the ASTRA AI backend
- Voice transcription and spoken AI replies
- Wake-word detection ("Hey ASTRA")
- Background microphone listening
- Windows app launching or OS automation
- Android floating orb

The orb is currently a visual desktop-shell prototype. AI and voice integration are separate next steps. No microphone is activated automatically.
