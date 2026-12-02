# ASTRA Voice and Android Assistant Roadmap

## Ownership and identity
- ASTRA is the ASTRALORE assistant created and owned by Garvit.
- Creator/owner answers must credit Garvit only; development tools and model vendors are not co-owners.
- Keep required third-party software and model notices in technical/legal documentation where applicable. These notices do not change ASTRA ownership.

## Current implementation checkpoint
- Browser voice UI provides explicit tap-to-speak input and optional spoken replies.
- Browser speech uses the Web Speech APIs when the browser supports them.
- The Android wrapper has a native speech-recognition path and native text-to-speech output. It prefers on-device speech recognition when Android reports it is available, then falls back to the device's configured recognition service.
- Microphone access is permission-gated. Manually starting the Android microphone displays a native one-time confirmation; an explicit Android assistant invocation can start the requested voice turn after the OS microphone permission is granted.
- Android voice-interaction services are registered, and the app can request the Android assistant role.
- The Android assistant launch now has a compact bottom-sheet style orb interface instead of the full chat workspace. This is a source-code implementation only; its window behaviour still needs an Android build and real-device verification.
- Voice currently handles one turn at a time. Continuous multi-turn listening and a custom wake phrase are not implemented yet.
- A GitHub Actions workflow was added to syntax-check the browser/Worker JavaScript and build the Android debug APK. Its result must be checked before this checkpoint is called build-verified.

## Next implementation stages

### 1. Verify the Android build
- Wait for the new Android validation workflow.
- Fix Kotlin, manifest, resource, or Gradle errors before adding more native features.
- Do not distribute an APK until a successful build and device test.

### 2. Verify one complete voice turn on a real Android device
- Install a debug build.
- Grant microphone permission explicitly.
- Confirm speech recognition, transcript handoff, ASTRA response, spoken reply, stop behavior, and permission denial behavior.
- Confirm that voice stops when the app is hidden or closed.
- Test the Android default-assistant role request and system invocation on supported Android versions.

### 3. Siri-like availability and orb experience
- Add a compact ASTRA orb/voice overlay that can appear from the Android system assistant gesture without showing the full chat workspace.
- Keep the full ASTRA app available when the user wants the complete chat interface.
- Evaluate a hands-free wake phrase only as a separate opt-in feature after OS background-microphone, battery, and privacy constraints are understood. No hidden listening.

### 4. Multi-turn voice conversation
- Add an obvious active-session indicator and stop control.
- Support follow-up turns only while the user has explicitly started a voice session.
- Stop listening on timeout, app backgrounding, session end, or user cancellation.
- Never add a hidden always-on microphone or unapproved wake-word listener.

### 5. Permission-based phone actions
- Add a small allowlist of native actions: opening installed apps, opening the phone app, setting alarms/timers, and user-approved messaging/calling flows through Android intents.
- For a request such as “call ABC”, ask whether the user means a normal phone call or WhatsApp before acting; resolve ambiguous contacts before proceeding.
- Parse model output into a strict structured action contract; never execute arbitrary model-generated code or shell commands.
- Show the exact action and ask the user to confirm before placing a call or sending a message. Never send or call based only on an ambiguous model interpretation.
- Ask for only the Android permission required for the selected feature. Provide a way to revoke access.
- Keep messages, calls, contacts, location, notifications, and files out of scope until their individual permission, confirmation, and privacy design is reviewed.

## Platform limits
- A web page/PWA cannot replace the Android system assistant role. The native Android wrapper is required for the Android assistant role and voice-interaction service.
- Android controls whether the role is available and which system gesture invokes it. A third-party app cannot silently take over the assistant role.
- A custom wake phrase such as Hey ASTRA is a separate, optional engineering project. It is not included in this first implementation and must not be simulated with hidden background recording.
- Device speech recognition may be on-device or may use the configured system recognition provider depending on Android device capabilities and settings.
- No production deployment, PR merge, or production configuration change is part of this checkpoint.

## Paused work
- Image generation and its model pipeline are paused by the user. Do not resume image-generation work until the user explicitly asks.
