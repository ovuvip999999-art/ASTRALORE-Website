# ASTRA Windows Orb — prototype

This is a separate Windows desktop shell for the existing ASTRA web assistant. It loads the current feature-preview ASTRA page in a small always-on-top Electron window, adds a floating orb, and expands into a compact chat window.

## Requirements

- Windows 10 or 11
- Node.js and npm
- Internet connection

## Run

Open PowerShell in the repository root:

```powershell
cd desktop-orb
npm install
npm start
```

Sign in to ASTRA inside the desktop window. Click the orb to expand the chat. Use ASTRA's existing microphone button for a voice conversation. The app keeps its own persistent sign-in session, separate from Chrome.

## Current prototype scope

- Always-on-top floating orb window
- Expand/minimize/close controls
- Existing ASTRA preview chat and voice UI
- Microphone permission limited to the ASTRALORE Pages preview origin
- Context isolation and disabled Node integration in the remote page

## Not implemented yet

- Wake-word detection ("Hey ASTRA")
- Windows app launching or OS automation
- Background microphone listening
- Android floating orb

The microphone is not activated automatically. The user must open ASTRA and explicitly press its microphone control. Wake-word support will be a separate phase with a visible listening state and clear opt-in.

## Preview target

The app currently opens the feature preview at:

https://feature-astra-emotion-v2-glo.astralore-aeb.pages.dev/astra.html

The API URL is configured by the preview site's existing `astra-config.js`; no API keys are embedded in this desktop project.
