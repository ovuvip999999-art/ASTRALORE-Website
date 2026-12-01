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
- The Android voice session currently opens ASTRA and starts one voice turn. It does not implement a custom always-listening wake word.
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

### 3. Multi-turn voice conversation
- Add an obvious active-session indicator and stop control.
- Support follow-up turns only while the user has explicitly started a voice session.
- Stop listening on timeout, app backgrounding, session end, or user cancellation.
- Never add a hidden always-on microphone or unapproved wake-word listener.

### 4. Permission-based phone actions
- Add a small allowlist of native actions, starting with low-risk actions such as opening an installed app or setting a timer through Android intents.
- Parse model output into a strict structured action contract; never execute arbitrary model-generated code or shell commands.
- Show the exact action and ask the user to confirm before consequential actions.
- Ask for only the Android permission required for the selected feature. Provide a way to revoke access.
- Keep messages, calls, contacts, location, notifications, and files out of scope until their individual permission, confirmation, and privacy design is reviewed.

## Platform limits
- A web page/PWA cannot replace the Android system assistant role. The native Android wrapper is required for the Android assistant role and voice-interaction service.
- Android controls whether the role is available and which system gesture invokes it. A third-party app cannot silently take over the assistant role.
- A custom wake phrase such as Hey ASTRA is a separate, optional engineering project. It is not included in this first implementation and must not be simulated with hidden background recording.
- Device speech recognition may be on-device or may use the configured system recognition provider depending on Android device capabilities and settings.
- No production deployment, PR merge, or production configuration change is part of this checkpoint.
