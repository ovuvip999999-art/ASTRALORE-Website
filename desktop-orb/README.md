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
- Local wake-word detection for the custom phrase "Wake up ASTRA" (requires one-time model setup)
- Background microphone listening only while the user has enabled ASTRA Voice Assistant
- Windows startup registration and a tray menu for enable/disable/quit
- Android floating orb

The existing Orb, chat, transcription, and spoken-reply features are integrated. Wake-word listening is opt-in and remains off until the user enables it.


## ASTRA VOICE ASSISTANT · WAKE WORD

The website toggle uses the `astra://voice-assistant?enabled=1` desktop protocol. The Windows app stores the enabled state in Electron userData and registers itself to start with Windows. When enabled, the app runs wake-word detection locally; audio is only sent to the ASTRA Worker after the wake phrase starts a voice turn.

### One-time wake-word setup

1. Install the optional local wake-word packages from this folder:
   `npm.cmd install --save @picovoice/porcupine-node @picovoice/pvrecorder-node`
2. Create a Picovoice AccessKey and train a custom **Windows** keyword model for the phrase **Wake up ASTRA**. Download the Windows `.ppn` file.
3. Create `wake-word.config.json` in Electron's user-data folder (shown in the app's startup logs if needed) with this shape:
   ```json
   { "accessKey": "YOUR_ACCESS_KEY", "keywordPath": "C:\\\\path\\\\to\\\\wake-up-astra_windows.ppn" }
   ```
   Keep this file private. Do not commit the AccessKey or the custom model into the repository.
4. Start the desktop app once, then enable **ASTRA VOICE ASSISTANT** on the ASTRA website. Windows may ask to open the ASTRA desktop app the first time.

Wake-word detection is local on the PC. The microphone remains active while the feature is enabled, with the desktop app showing a tray status. Only the post-wake voice turn is sent to the existing transcription endpoint. Disable the website toggle or use the tray menu to stop listening. A powered-off computer cannot listen; ASTRA starts again after Windows boots.
