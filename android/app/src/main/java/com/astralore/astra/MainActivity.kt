package com.astralore.astra

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.app.AlertDialog
import android.app.role.RoleManager
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.view.Gravity
import android.view.WindowManager
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.ValueCallback
import android.net.Uri
import android.provider.Settings
import android.widget.FrameLayout
import android.widget.ProgressBar
import org.json.JSONObject
import java.util.Locale

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var progress: ProgressBar
    private lateinit var rootView: FrameLayout
    private var speechRecognizer: SpeechRecognizer? = null
    private var textToSpeech: TextToSpeech? = null
    private var ttsReady = false
    private var pendingMicStart = false
    private var pendingVoiceActivation = false
    private var assistantInvocationBypassesConfirmation = false
    private var assistantOverlayMode = false
    private var wakeWordTriggeredSession = false
    private var recognitionActive = false
    private var lastVoiceLevelDispatchMs = 0L
    private var pendingFileChooser: ValueCallback<Array<Uri>>? = null
    private var pendingDiagnosticExport: String? = null
    private var firstRunSetupInProgress = false

    companion object {
        private const val REQUEST_RECORD_AUDIO = 7101
        private const val REQUEST_ASSISTANT_ROLE = 7102
        private const val REQUEST_FILE_CHOOSER = 7103
        private const val REQUEST_WAKE_WORD_PERMISSIONS = 7104
        private const val REQUEST_DEVICE_AUTH = 7105
        private const val REQUEST_DIAGNOSTIC_EXPORT = 7106
        private const val REQUEST_FIRST_RUN_SETUP = 7107
        private const val REQUEST_OVERLAY_PERMISSION = 7108
        private const val ASTRA_ORIGIN = "https://feature-astra-creative-skill.astralore-aeb.pages.dev"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        recordPreviousProcessExit()
        window.statusBarColor = Color.rgb(8, 9, 20)
        window.navigationBarColor = Color.rgb(8, 9, 20)
        WebView.setWebContentsDebuggingEnabled(false)

        assistantOverlayMode = intent?.getBooleanExtra("astra_voice_activation", false) == true
        wakeWordTriggeredSession = assistantOverlayMode
        rootView = FrameLayout(this).apply {
            setBackgroundColor(if (assistantOverlayMode) Color.TRANSPARENT else Color.rgb(8, 9, 20))
        }
        val root = rootView
        webView = WebView(this)
        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = false
            max = 100
            progressTintList = android.content.res.ColorStateList.valueOf(Color.rgb(169, 155, 255))
            progressBackgroundTintList = android.content.res.ColorStateList.valueOf(Color.TRANSPARENT)
        }
        root.addView(webView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ))
        root.addView(progress, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, 5))
        setContentView(root)
        if (assistantOverlayMode) configureAssistantOverlay()

        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.loadsImagesAutomatically = true
        webView.settings.javaScriptCanOpenWindowsAutomatically = false
        webView.settings.setSupportMultipleWindows(false)
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        webView.settings.allowFileAccessFromFileURLs = false
        webView.settings.allowUniversalAccessFromFileURLs = false
        webView.settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) webView.settings.safeBrowsingEnabled = true

        // This bridge exposes only voice controls and the Android assistant-role request.
        // The WebView is restricted to the official ASTRALORE origin below.
        webView.addJavascriptInterface(NativeVoiceBridge(), "AstraNativeVoice")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return true
                if (uri.scheme == "https" && (uri.host == "astralore-aeb.pages.dev" || uri.host?.endsWith(".astralore-aeb.pages.dev") == true)) return false
                if (uri.scheme == "https") startActivity(Intent(Intent.ACTION_VIEW, uri))
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (assistantOverlayMode) configureAssistantOverlay()
                installOrbControl()
                if (pendingVoiceActivation) {
                    pendingVoiceActivation = false
                    assistantInvocationBypassesConfirmation = true
                    webView.evaluateJavascript("document.body.classList.add('astra-assistant-mode'); document.dispatchEvent(new CustomEvent('astra:native-voice-activated'));", null)
                    webView.postDelayed({ startVoiceRecognition() }, 450)
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progress.progress = newProgress
                progress.visibility = if (newProgress >= 100) android.view.View.GONE else android.view.View.VISIBLE
            }

            // Android WebView does not open HTML file inputs unless the host
            // Activity handles this callback and returns the selected content URI.
            override fun onShowFileChooser(
                view: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                pendingFileChooser?.onReceiveValue(null)
                pendingFileChooser = filePathCallback ?: return false
                return try {
                    val chooserIntent = fileChooserParams?.createIntent()
                        ?: Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                        }
                    startActivityForResult(chooserIntent, REQUEST_FILE_CHOOSER)
                    true
                } catch (_: Exception) {
                    pendingFileChooser?.onReceiveValue(null)
                    pendingFileChooser = null
                    false
                }
            }
        }

        textToSpeech = TextToSpeech(this) { result ->
            ttsReady = result == TextToSpeech.SUCCESS
            if (ttsReady) {
                val languageResult = textToSpeech?.setLanguage(Locale("en", "IN")) ?: TextToSpeech.LANG_NOT_SUPPORTED
                if (languageResult < TextToSpeech.LANG_AVAILABLE) textToSpeech?.language = Locale.getDefault()

                // Start with a natural baseline. Voice previews let the user choose a
                // warmer or more cinematic delivery supported by the installed TTS engine.
                applyVoiceStyle("natural")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    val voices = textToSpeech?.voices.orEmpty()
                    val preferredVoice = voices
                        .filter { it.locale.language == "en" && !it.isNetworkConnectionRequired }
                        .sortedWith(
                            compareByDescending<android.speech.tts.Voice> {
                                it.locale.country.equals("IN", ignoreCase = true)
                            }.thenByDescending { it.quality }
                        )
                        .firstOrNull()
                    if (preferredVoice != null) textToSpeech?.voice = preferredVoice
                }
                textToSpeech?.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {
                        dispatchVoiceStatus("ASTRA IS SPEAKING")
                    }
                    override fun onDone(utteranceId: String?) {
                        if (wakeWordTriggeredSession) {
                            wakeWordTriggeredSession = false
                            startWakeWordService()
                            if (this@MainActivity::webView.isInitialized) {
                                webView.post {
                                    webView.evaluateJavascript("document.dispatchEvent(new CustomEvent('astra:native-voice-finished'));", null)
                                }
                            }
                        } else dispatchVoiceStatus("VOICE READY · LISTENING AGAIN")
                    }
                    override fun onError(utteranceId: String?) {
                        dispatchVoiceStatus("SPEECH PLAYBACK INTERRUPTED")
                    }
                    override fun onAudioAvailable(utteranceId: String?, audio: ByteArray?) {
                        if (audio == null || audio.size < 2) return
                        var sum = 0.0
                        var samples = 0
                        var i = 0
                        while (i + 1 < audio.size) {
                            val sample = ((audio[i + 1].toInt() shl 8) or (audio[i].toInt() and 0xff)).toShort().toInt()
                            val normalized = sample / 32768.0
                            sum += normalized * normalized
                            samples++
                            i += 2
                        }
                        if (samples > 0) {
                            val now = android.os.SystemClock.elapsedRealtime()
                            if (now - lastVoiceLevelDispatchMs >= 55L) {
                                lastVoiceLevelDispatchMs = now
                                dispatchVoiceLevel(kotlin.math.sqrt(sum / samples).toFloat().coerceIn(0f, 1f))
                            }
                        }
                    }
                })
            }
        }

        pendingVoiceActivation = assistantOverlayMode
        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            val voiceQuery = if (pendingVoiceActivation) "&voice=1&assistant=1" else ""
            webView.loadUrl("$ASTRA_ORIGIN/astra.html?android=1$voiceQuery")
        }
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent?.getBooleanExtra("astra_voice_activation", false) == true) {
            assistantOverlayMode = true
            wakeWordTriggeredSession = true
            if (this::rootView.isInitialized) configureAssistantOverlay()
            pendingVoiceActivation = true
            if (this::webView.isInitialized && webView.url != null) {
                pendingVoiceActivation = false
                assistantInvocationBypassesConfirmation = true
                webView.evaluateJavascript("document.body.classList.add('astra-assistant-mode'); document.dispatchEvent(new CustomEvent('astra:native-voice-activated'));", null)
                webView.postDelayed({ startVoiceRecognition() }, 250)
            }
        }
    }

    private inner class NativeVoiceBridge {
        @JavascriptInterface fun isAvailable(): Boolean = true
        @JavascriptInterface fun isAssistantRole(): Boolean = hasAssistantRole()
        @JavascriptInterface fun requestAssistantRole() {
            runOnUiThread {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                    dispatchVoiceStatus("ANDROID DEFAULT ASSISTANT SELECTION REQUIRES ANDROID 10 OR NEWER")
                    return@runOnUiThread
                }
                val manager = getSystemService(RoleManager::class.java)
                if (!manager.isRoleAvailable(RoleManager.ROLE_ASSISTANT)) {
                    dispatchVoiceStatus("THIS DEVICE DOES NOT OFFER THE ANDROID ASSISTANT ROLE")
                    return@runOnUiThread
                }
                startActivityForResult(manager.createRequestRoleIntent(RoleManager.ROLE_ASSISTANT), REQUEST_ASSISTANT_ROLE)
            }
        }
        // Explicit speech and on-device wake-word entry points.
        @JavascriptInterface fun startListening() { runOnUiThread { startVoiceRecognition() } }
        @JavascriptInterface fun configureWakeWord() { runOnUiThread { showWakeWordControls() } }
        @JavascriptInterface fun showOrb() { runOnUiThread { openOrbActivity() } }
        @JavascriptInterface fun finishWakeWordTurn() { runOnUiThread { finishWakeWordTurnAndReturnToIdle() } }
        @JavascriptInterface fun stopOrb() { runOnUiThread { stopFloatingOrbService() } }
        @JavascriptInterface fun hideOrb() { runOnUiThread { stopFloatingOrbService() } }
        @JavascriptInterface fun authenticateForProtectedAction() { runOnUiThread { requestDeviceAuthentication() } }
        @JavascriptInterface fun stopListening() { runOnUiThread { stopVoiceRecognition() } }
        @JavascriptInterface fun stopSpeaking() { runOnUiThread { textToSpeech?.stop() } }
        @JavascriptInterface fun closeAssistant() { runOnUiThread { finish() } }
        @JavascriptInterface fun setVoiceStyle(style: String) {
            runOnUiThread { applyVoiceStyle(style) }
        }
        @JavascriptInterface fun previewVoice(style: String) {
            runOnUiThread {
                applyVoiceStyle(style)
                if (ttsReady) {
                    val sample = "Hello. I'm ASTRA. Let's explore something extraordinary together."
                    textToSpeech?.speak(sample, TextToSpeech.QUEUE_FLUSH, Bundle(), "astra-voice-preview")
                } else {
                    dispatchVoiceStatus("DEVICE SPEECH ENGINE IS NOT READY")
                }
            }
        }
        @JavascriptInterface fun speak(text: String) {
            runOnUiThread {
                if (ttsReady) textToSpeech?.speak(text.take(12000), TextToSpeech.QUEUE_FLUSH, Bundle(), "astra-reply")
                else dispatchVoiceStatus("DEVICE SPEECH ENGINE IS NOT READY")
            }
        }
    }

    private fun requestDeviceAuthentication() {
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (!keyguard.isDeviceSecure) {
            dispatchDeviceAuthenticationResult(false, "SET A DEVICE SCREEN LOCK FIRST")
            return
        }
        if (!keyguard.isDeviceLocked) {
            dispatchDeviceAuthenticationResult(true, "DEVICE ALREADY UNLOCKED")
            return
        }
        val confirmation = keyguard.createConfirmDeviceCredentialIntent(
            "Authenticate for ASTRA",
            "Use your device PIN, password, or pattern. ASTRA never receives it."
        )
        if (confirmation == null) {
            dispatchDeviceAuthenticationResult(false, "ANDROID DEVICE AUTHENTICATION IS UNAVAILABLE")
            return
        }
        try {
            startActivityForResult(confirmation, REQUEST_DEVICE_AUTH)
        } catch (_: Exception) {
            dispatchDeviceAuthenticationResult(false, "COULD NOT OPEN ANDROID AUTHENTICATION")
        }
    }

    private fun dispatchDeviceAuthenticationResult(success: Boolean, message: String) {
        if (!this::webView.isInitialized) return
        val safe = JSONObject.quote(message)
        webView.post {
            webView.evaluateJavascript(
                "document.dispatchEvent(new CustomEvent('astra:device-auth-result',{detail:{authenticated:$success,message:$safe}}));",
                null
            )
        }
    }

    private fun installOrbControl() {
        if (!this::webView.isInitialized) return
        val script = """
            (function() {
              if (document.getElementById('astra-native-orb-controls')) return;
              const controls = document.createElement('div');
              controls.id = 'astra-native-orb-controls';
              controls.style.cssText = 'position:fixed;z-index:2147483000;right:16px;bottom:calc(18px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:8px;align-items:flex-end;';
              const base = 'padding:11px 14px;border:1px solid rgba(190,175,255,.65);border-radius:999px;background:rgba(18,14,42,.96);color:#eeeaff;font:600 11px system-ui;letter-spacing:.08em;box-shadow:0 6px 24px rgba(0,0,0,.35);';
              const show = document.createElement('button');
              show.type = 'button'; show.textContent = 'SHOW FLOATING ORB';
              show.setAttribute('aria-label', 'Show ASTRA floating orb'); show.style.cssText = base;
              show.addEventListener('click', function() { if (window.AstraNativeVoice) window.AstraNativeVoice.showOrb(); });
              const hide = document.createElement('button');
              hide.type = 'button'; hide.textContent = 'STOP FLOATING ORB';
              hide.setAttribute('aria-label', 'Stop and remove ASTRA floating orb'); hide.style.cssText = base;
              hide.addEventListener('click', function() { if (window.AstraNativeVoice) window.AstraNativeVoice.stopOrb(); });
              const enableVoice = document.createElement('button');
              enableVoice.type = 'button'; enableVoice.textContent = 'ENABLE HANDS-FREE';
              enableVoice.setAttribute('aria-label', 'Enable Hey ASTRA hands-free listening'); enableVoice.style.cssText = base;
              enableVoice.addEventListener('click', function() { if (window.AstraNativeVoice) window.AstraNativeVoice.configureWakeWord(); });
              controls.appendChild(show); controls.appendChild(hide); controls.appendChild(enableVoice); document.body.appendChild(controls);
              if (!window.__astraOrbVoiceCommandsInstalled) {
                window.__astraOrbVoiceCommandsInstalled = true;
                document.addEventListener('astra:native-voice-transcript', function(event) {
                  const spoken = String(event.detail && event.detail.transcript || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
                  const hideCommand = /\b(hide|remove|close|stop|dismiss)\b.{0,35}\b(you|yourself|the)?\s*(floating )?orb\b/.test(spoken) || /\borb\b.{0,25}\b(hide|remove|close|stop|dismiss)\b/.test(spoken) || /\b(hide|remove) yourself\b/.test(spoken) || /\b(disappear|go away)\b/.test(spoken);
                  const showCommand = /\b(show|display|restore|bring back)\b.{0,35}\b(the )?(floating )?orb\b/.test(spoken) || /\borb\b.{0,25}\b(show|display|restore)\b/.test(spoken) || /\bcome back\b/.test(spoken);
                  if (hideCommand && window.AstraNativeVoice) {
                    window.AstraNativeVoice.stopOrb();
                    window.AstraNativeVoice.finishWakeWordTurn();
                    event.stopImmediatePropagation();
                  } else if (showCommand && window.AstraNativeVoice) {
                    window.AstraNativeVoice.showOrb();
                    window.AstraNativeVoice.finishWakeWordTurn();
                    event.stopImmediatePropagation();
                  }
                }, true);
              }
            })();
        """.trimIndent()
        webView.evaluateJavascript(script, null)
    }

    private fun openOrbActivity() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            AlertDialog.Builder(this)
                .setTitle("Allow ASTRA floating orb")
                .setMessage("Android needs your permission to show the ASTRA orb over your home screen and other apps. Enable “Display over other apps” for ASTRA, then return here.")
                .setNegativeButton("Not now", null)
                .setPositiveButton("Open settings") { _, _ ->
                    try {
                        val settingsIntent = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))
                        startActivityForResult(settingsIntent, REQUEST_OVERLAY_PERMISSION)
                    } catch (_: Exception) {
                        android.widget.Toast.makeText(this, "Open Android Settings > Apps > ASTRA AI > Display over other apps.", android.widget.Toast.LENGTH_LONG).show()
                    }
                }
                .show()
            return
        }
        startFloatingOrbService()
    }

    private fun startFloatingOrbService() {
        try {
            val serviceIntent = Intent(this, AstraOrbOverlayService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(serviceIntent) else startService(serviceIntent)
            android.widget.Toast.makeText(this, "ASTRA floating orb started", android.widget.Toast.LENGTH_SHORT).show()
        } catch (error: Exception) {
            android.widget.Toast.makeText(this, "Could not start ASTRA orb: ${error.message ?: "please check overlay permission"}", android.widget.Toast.LENGTH_LONG).show()
        }
    }

    private fun stopFloatingOrbService() {
        try {
            stopService(Intent(this, AstraOrbOverlayService::class.java))
            android.widget.Toast.makeText(this, "ASTRA floating orb removed from screen", android.widget.Toast.LENGTH_SHORT).show()
        } catch (error: Exception) {
            android.widget.Toast.makeText(this, "Could not stop ASTRA orb: ${error.message ?: "please try again"}", android.widget.Toast.LENGTH_LONG).show()
        }
    }

    /**
     * One-time, in-app voice setup. Android still owns the permission and
     * assistant-role confirmation dialogs; ASTRA never grants access silently.
     */
    private fun maybeStartFirstRunVoiceSetup() {
        val preferences = getSharedPreferences("astra_voice_setup", MODE_PRIVATE)
        if (preferences.getBoolean("first_run_prompt_shown", false)) return
        preferences.edit().putBoolean("first_run_prompt_shown", true).apply()

        AlertDialog.Builder(this)
            .setTitle("Set up ASTRA voice")
            .setMessage(
                "Enable hands-free ASTRA activation? Android will ask for microphone and notification access, then offer to set ASTRA as your default assistant. Wake-word audio is processed on this phone and is not uploaded. You can stop listening from ASTRA’s notification."
            )
            .setPositiveButton("Set up ASTRA") { _, _ ->
                firstRunSetupInProgress = true
                requestFirstRunVoicePermissions()
            }
            .setNegativeButton("Not now", null)
            .show()
    }

    private fun requestFirstRunVoicePermissions() {
        val permissions = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33) permissions.add(Manifest.permission.POST_NOTIFICATIONS)
        val missing = permissions.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) {
            requestPermissions(missing.toTypedArray(), REQUEST_FIRST_RUN_SETUP)
        } else {
            continueFirstRunVoiceSetup()
        }
    }

    private fun continueFirstRunVoiceSetup() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            firstRunSetupInProgress = false
            dispatchVoiceStatus("MICROPHONE ACCESS IS REQUIRED FOR HANDS-FREE ASTRA")
            return
        }

        // Start the visible microphone foreground service while the Activity is
        // in the foreground. Assistant-role setup controls automatic UI launch,
        // not whether the user may opt in to on-device wake-word detection.
        startWakeWordService()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val manager = getSystemService(RoleManager::class.java)
            if (manager.isRoleAvailable(RoleManager.ROLE_ASSISTANT) &&
                !manager.isRoleHeld(RoleManager.ROLE_ASSISTANT)) {
                firstRunSetupInProgress = true
                try {
                    startActivityForResult(
                        manager.createRequestRoleIntent(RoleManager.ROLE_ASSISTANT),
                        REQUEST_ASSISTANT_ROLE
                    )
                    return
                } catch (_: Exception) {
                    firstRunSetupInProgress = false
                    openAssistantSettingsFallback()
                }
            }
        }
        firstRunSetupInProgress = false
    }

    private fun showWakeWordControls() {
        AlertDialog.Builder(this)
            .setTitle("ASTRA wake word")
            .setMessage(
                "Optional on-device listening for the word ASTRA. Microphone audio is processed on this phone and is not uploaded. Android will show a persistent microphone notification with a Stop control. Listening stops if you force-stop ASTRA or revoke microphone permission."
            )
            .setPositiveButton("Enable listening") { _, _ -> requestWakeWordPermissions() }
            .setNegativeButton("Stop listening") { _, _ -> stopWakeWordService() }
            .setNeutralButton("View diagnostics") { _, _ -> showWakeWordDiagnostics() }
            .show()
    }


    /**
     * Read Android's own exit report for the previous ASTRA process. This is
     * especially useful for native crashes, which cannot be caught by Kotlin.
     */
    /**
     * Convert Android's previous-process exit record into a compact report.
     * Never persist raw tombstone protobuf/Base64: it can be hundreds of KB.
     */
    private fun recordPreviousProcessExit() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        val diagnosticFile = java.io.File(filesDir, "astra-wake-diagnostic.txt")
        if (!diagnosticFile.exists()) return

        // The service writes its current checkpoint as the first line. Read only
        // a tiny prefix so an old oversized diagnostic file cannot exhaust memory.
        val checkpointLine = runCatching {
            diagnosticFile.inputStream().use { input ->
                val bytes = ByteArray(1024)
                val count = input.read(bytes)
                if (count > 0) String(bytes, 0, count, Charsets.UTF_8).lineSequence().firstOrNull()
                else null
            }
        }.getOrNull()
        val lastCheckpointTime = checkpointLine
            ?.substringBefore(" | ")?.toLongOrNull() ?: 0L

        val manager = getSystemService(ACTIVITY_SERVICE) as ActivityManager
        val previousExit = runCatching {
            manager.getHistoricalProcessExitReasons(packageName, 0, 8)
                .firstOrNull { it.processName == packageName && it.timestamp >= lastCheckpointTime }
        }.getOrNull() ?: return

        val reason = when (previousExit.reason) {
            ApplicationExitInfo.REASON_CRASH -> "JAVA_OR_RUNTIME_CRASH"
            ApplicationExitInfo.REASON_CRASH_NATIVE -> "NATIVE_CRASH"
            ApplicationExitInfo.REASON_ANR -> "APP_NOT_RESPONDING"
            ApplicationExitInfo.REASON_LOW_MEMORY -> "LOW_MEMORY"
            ApplicationExitInfo.REASON_SIGNALED -> "PROCESS_TERMINATED_BY_SIGNAL"
            ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "EXCESSIVE_RESOURCE_USAGE"
            ApplicationExitInfo.REASON_USER_REQUESTED -> "USER_REQUESTED"
            ApplicationExitInfo.REASON_USER_STOPPED -> "USER_STOPPED"
            ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "DEPENDENCY_DIED"
            ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "INITIALIZATION_FAILURE"
            else -> "OTHER_${previousExit.reason}"
        }

        val checkpoint = checkpointLine?.substringAfter(" | ")?.take(180) ?: "unknown"
        val description = previousExit.description
            ?.replace(Regex("\\s+"), " ")?.take(240) ?: "none"

        // Native tombstones are protobuf streams. Extract only short printable
        // diagnostic strings; do not save the raw bytes or Base64 representation.
        val nativeClues = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            previousExit.reason == ApplicationExitInfo.REASON_CRASH_NATIVE) {
            runCatching {
                val bytes = previousExit.traceInputStream?.use { it.readBytes() }
                    ?: ByteArray(0)
                val printable = String(bytes, Charsets.ISO_8859_1)
                Regex("[ -~]{8,240}").findAll(printable)
                    .map { it.value.trim() }
                    .filter {
                        val lower = it.lowercase()
                        listOf("exception", "onnx", "reshape", "sherpa", "signal", "abort", "error", "input shape")
                            .any(lower::contains)
                    }
                    .distinct()
                    .take(6)
                    .toList()
            }.getOrDefault(emptyList())
        } else emptyList()

        val report = buildString {
            appendLine("ASTRA WAKE-WORD DIAGNOSTIC")
            appendLine("time=${System.currentTimeMillis()}")
            appendLine("app=${packageName} ${packageManager.getPackageInfo(packageName, 0).versionName ?: "unknown"}")
            appendLine("device=${Build.MANUFACTURER} ${Build.MODEL}")
            appendLine("android_sdk=${Build.VERSION.SDK_INT}")
            appendLine("exit_reason=$reason")
            appendLine("exit_status=${previousExit.status}")
            appendLine("exit_time=${previousExit.timestamp}")
            appendLine("process=${previousExit.processName}")
            appendLine("last_checkpoint=$checkpoint")
            appendLine("description=$description")
            if (nativeClues.isNotEmpty()) {
                appendLine("native_clues:")
                nativeClues.forEach { appendLine(it.take(240)) }
            } else if (reason == "NATIVE_CRASH") {
                appendLine("native_clues=unavailable")
            }
            appendLine("audio_uploaded=false")
        }.take(3000)

        // Replace, rather than append to, the previous large report.
        runCatching { diagnosticFile.writeText(report) }
    }

    private fun showWakeWordDiagnostics() {
        Thread({
            val report = runCatching {
                java.io.File(filesDir, "astra-wake-diagnostic.txt")
                    .takeIf { it.exists() }?.readText()?.takeLast(3000)
            }.getOrNull() ?: "No diagnostic checkpoint has been recorded yet."

            runOnUiThread {
                AlertDialog.Builder(this)
                    .setTitle("ASTRA quick diagnostics")
                    .setMessage(report)
                    .setPositiveButton("Copy short report") { _, _ ->
                        val clipboard = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
                        clipboard.setPrimaryClip(
                            android.content.ClipData.newPlainText("ASTRA quick diagnostics", report)
                        )
                        android.widget.Toast.makeText(
                            this, "Short report copied · paste it here",
                            android.widget.Toast.LENGTH_SHORT
                        ).show()
                    }
                    .setNeutralButton("Save report file") { _, _ ->
                        exportWakeWordDiagnostics(report)
                    }
                    .setNegativeButton("Close", null)
                    .show()
            }
        }, "astra-diagnostics-reader").start()
    }

    private fun exportWakeWordDiagnostics(report: String) {
        pendingDiagnosticExport = report.take(3000)
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "text/plain"
            putExtra(Intent.EXTRA_TITLE, "ASTRA-quick-diagnostics.txt")
        }
        try {
            startActivityForResult(intent, REQUEST_DIAGNOSTIC_EXPORT)
        } catch (error: Exception) {
            pendingDiagnosticExport = null
            android.widget.Toast.makeText(
                this,
                "Could not open file saver: ${error.message ?: "unknown error"}",
                android.widget.Toast.LENGTH_LONG
            ).show()
        }
    }

    private fun requestWakeWordPermissions() {
        val permissions = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33) permissions.add(Manifest.permission.POST_NOTIFICATIONS)
        val missing = permissions.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) {
            requestPermissions(missing.toTypedArray(), REQUEST_WAKE_WORD_PERMISSIONS)
            return
        }
        ensureAssistantRoleAndStartWakeWord()
    }

    /**
     * A background microphone listener cannot display an assistant Activity by
     * itself. Android must bind ASTRA as the active system assistant first.
     * Always request that role from the visible app before enabling wake-word
     * listening, including when the user enables it manually from settings.
     */
    private fun ensureAssistantRoleAndStartWakeWord() {
        // Do not gate microphone startup on assistant-role selection. This gives
        // the user the foreground notification and Android mic privacy indicator
        // even on devices whose assistant-role chooser is unavailable or blocked.
        startWakeWordService()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            dispatchVoiceStatus("WAKE WORD LISTENING STARTED · AUTOMATIC ORB OPENING NEEDS ANDROID 10+")
            return
        }
        val manager = getSystemService(RoleManager::class.java)
        if (!manager.isRoleAvailable(RoleManager.ROLE_ASSISTANT)) {
            dispatchVoiceStatus("LISTENING IS ON · THIS DEVICE DOES NOT OFFER ASTRA DEFAULT-ASSISTANT INTEGRATION")
            return
        }
        if (!manager.isRoleHeld(RoleManager.ROLE_ASSISTANT)) {
            firstRunSetupInProgress = true
            try {
                startActivityForResult(
                    manager.createRequestRoleIntent(RoleManager.ROLE_ASSISTANT),
                    REQUEST_ASSISTANT_ROLE
                )
                dispatchVoiceStatus("LISTENING IS STARTING · SELECT ASTRA AS YOUR DEFAULT ANDROID ASSISTANT")
            } catch (error: Exception) {
                firstRunSetupInProgress = false
                openAssistantSettingsFallback()
                dispatchVoiceStatus("LISTENING IS STARTING · OPEN DEFAULT-ASSISTANT SETTINGS TO ENABLE AUTOMATIC ORB OPENING")
            }
        } else {
            dispatchVoiceStatus("ASTRA WAKE WORD LISTENING ENABLED · ON-DEVICE")
        }
    }

    private fun openAssistantSettingsFallback() {
        val candidates = listOf(
            Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS),
            Intent(Settings.ACTION_SETTINGS)
        )
        for (intent in candidates) {
            try {
                if (intent.resolveActivity(packageManager) != null) {
                    startActivity(intent)
                    return
                }
            } catch (_: Exception) {}
        }
        dispatchVoiceStatus("OPEN ANDROID SETTINGS · DEFAULT APPS · DIGITAL ASSISTANT APP")
    }

    private fun startWakeWordService() {
        try {
            val serviceIntent = Intent(this, AstraWakeWordService::class.java)
                .setAction(AstraWakeWordService.ACTION_START)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(serviceIntent)
            else startService(serviceIntent)
            dispatchVoiceStatus("ASTRA WAKE WORD LISTENING ENABLED · ON-DEVICE")
        } catch (error: Exception) {
            dispatchVoiceStatus("COULD NOT START WAKE WORD LISTENING · ${error.message ?: "CHECK PERMISSIONS"}")
        }
    }

    private fun stopWakeWordService() {
        val serviceIntent = Intent(this, AstraWakeWordService::class.java)
            .setAction(AstraWakeWordService.ACTION_STOP)
        try { startService(serviceIntent) } catch (_: Exception) {}
        dispatchVoiceStatus("ASTRA WAKE WORD LISTENING STOPPED")
    }

    private fun finishWakeWordTurnAndReturnToIdle() {
        wakeWordTriggeredSession = false
        stopVoiceRecognition()
        startWakeWordService()
        if (this::webView.isInitialized) {
            webView.post {
                webView.evaluateJavascript("document.dispatchEvent(new CustomEvent('astra:native-voice-finished'));", null)
            }
        }
    }

    private fun applyVoiceStyle(style: String) {
        val (pitch, rate) = when (style.lowercase(Locale.ROOT)) {
            "warm" -> 0.94f to 0.92f
            "cinematic" -> 0.90f to 0.96f
            else -> 1.0f to 0.98f
        }
        textToSpeech?.setPitch(pitch)
        textToSpeech?.setSpeechRate(rate)
    }

    private fun configureAssistantOverlay() {
        if (!this::rootView.isInitialized || !this::webView.isInitialized) return
        window.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        // A system-invoked assistant may be shown over the keyguard. This does not
        // dismiss the lock screen or bypass device authentication.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
        val params = window.attributes
        params.dimAmount = 0.42f
        params.gravity = Gravity.BOTTOM
        window.attributes = params
        window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, (560 * resources.displayMetrics.density).toInt())
        rootView.setBackgroundColor(Color.TRANSPARENT)
        webView.setBackgroundColor(Color.TRANSPARENT)
    }

    private fun hasAssistantRole(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        return getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_ASSISTANT)
    }

    private fun startVoiceRecognition() {
        // The Talk to ASTRA button is the user's explicit microphone action.
        // Android's runtime RECORD_AUDIO permission remains the system consent gate.
        assistantInvocationBypassesConfirmation = false
        beginVoiceRecognition()
    }

    private fun beginVoiceRecognition(silentReady: Boolean = false) {
        if (recognitionActive) return
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingMicStart = true
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQUEST_RECORD_AUDIO)
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            dispatchVoiceStatus("NO SPEECH RECOGNITION SERVICE IS AVAILABLE ON THIS DEVICE")
            return
        }
        try {
            if (speechRecognizer == null) {
                speechRecognizer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) {
                    SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
                } else {
                    SpeechRecognizer.createSpeechRecognizer(this)
                }
                speechRecognizer?.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {
                        recognitionActive = true
                        dispatchVoiceStatus("LISTENING · SPEAK NOW")
                    }
                    override fun onBeginningOfSpeech() {
                        dispatchVoiceStatus("LISTENING · SPEAK NOW")
                    }
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() = dispatchVoiceStatus("PROCESSING VOICE INPUT")
                    override fun onError(error: Int) {
                        recognitionActive = false
                        dispatchVoiceStatus(when (error) {
                            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "NO SPEECH DETECTED · TAP MIC AND TRY AGAIN"
                            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "MICROPHONE PERMISSION IS REQUIRED"
                            else -> "VOICE INPUT INTERRUPTED · ERROR $error"
                        })
                    }
                    override fun onResults(results: Bundle?) {
                        recognitionActive = false
                                        val transcript = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                        if (transcript.isNotBlank()) dispatchVoiceTranscript(transcript)
                    }
                    override fun onPartialResults(partialResults: Bundle?) {}
                    override fun onEvent(eventType: Int, params: Bundle?) {}
                })
            }
            val request = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN")
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
            }
            speechRecognizer?.startListening(request)
            dispatchVoiceStatus("LISTENING · SPEAK NOW")
        } catch (error: Exception) {
            dispatchVoiceStatus("COULD NOT START VOICE INPUT · ${error.message ?: "TRY AGAIN"}")
        }
    }

    private fun stopVoiceRecognition() {
        recognitionActive = false
        try { speechRecognizer?.cancel() } catch (_: Exception) {}
        dispatchVoiceStatus("MICROPHONE STOPPED")
    }

    private fun dispatchVoiceTranscript(transcript: String) {
        if (!this::webView.isInitialized) return
        val safe = JSONObject.quote(transcript)
        webView.post {
            webView.evaluateJavascript(
                "document.dispatchEvent(new CustomEvent('astra:native-voice-transcript',{detail:{transcript:$safe}}));",
                null
            )
        }
    }

    private fun dispatchVoiceLevel(level: Float) {
        if (!this::webView.isInitialized) return
        val safeLevel = level.coerceIn(0f, 1f)
        webView.post {
            webView.evaluateJavascript(
                "document.dispatchEvent(new CustomEvent('astra:native-voice-level',{detail:{level:$safeLevel}}));",
                null
            )
        }
    }

    private fun dispatchVoiceStatus(message: String) {
        if (!this::webView.isInitialized) return
        val safe = JSONObject.quote(message)
        webView.post {
            webView.evaluateJavascript(
                "document.dispatchEvent(new CustomEvent('astra:native-voice-status',{detail:{message:$safe}}));",
                null
            )
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQUEST_FIRST_RUN_SETUP) {
            val micGranted = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            if (micGranted) {
                // Notification permission is requested where supported. Android
                // still permits a foreground service if the user declines it.
                continueFirstRunVoiceSetup()
            } else {
                firstRunSetupInProgress = false
                dispatchVoiceStatus("MICROPHONE ACCESS IS REQUIRED FOR HANDS-FREE ASTRA")
            }
            return
        }
        if (requestCode == REQUEST_WAKE_WORD_PERMISSIONS) {
            val micGranted = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            val notificationsGranted = Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            if (micGranted) {
                ensureAssistantRoleAndStartWakeWord()
                if (!notificationsGranted) {
                    dispatchVoiceStatus("WAKE WORD CAN RUN, BUT ENABLE ASTRA NOTIFICATIONS TO SEE ITS ONGOING STATUS")
                }
            } else {
                dispatchVoiceStatus("MICROPHONE PERMISSION IS REQUIRED FOR WAKE WORD")
            }
            return
        }
        if (requestCode == REQUEST_RECORD_AUDIO) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            pendingMicStart = false
            if (granted) beginVoiceRecognition()
            else dispatchVoiceStatus("MICROPHONE PERMISSION DENIED · ENABLE IT IN APP SETTINGS")
        }
    }

    @Deprecated("Use the platform role request flow; retained for Activity compatibility")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_OVERLAY_PERMISSION) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
                startFloatingOrbService()
            } else {
                android.widget.Toast.makeText(this, "Overlay permission was not enabled. ASTRA can still open normally inside the app.", android.widget.Toast.LENGTH_LONG).show()
            }
            return
        }
        if (requestCode == REQUEST_DEVICE_AUTH) {
            dispatchDeviceAuthenticationResult(resultCode == RESULT_OK, if (resultCode == RESULT_OK) "DEVICE AUTHENTICATION SUCCESSFUL" else "DEVICE AUTHENTICATION CANCELLED")
            return
        }
        if (requestCode == REQUEST_DIAGNOSTIC_EXPORT) {
            val report = pendingDiagnosticExport
            pendingDiagnosticExport = null
            if (resultCode == RESULT_OK && data?.data != null && report != null) {
                val saved = runCatching {
                    contentResolver.openOutputStream(data.data!!)?.bufferedWriter(Charsets.UTF_8)?.use {
                        it.write(report)
                    } ?: error("Could not open the selected file")
                }
                if (saved.isSuccess) {
                    android.widget.Toast.makeText(
                        this,
                        "Short report saved. Attach ASTRA-quick-diagnostics.txt in this chat.",
                        android.widget.Toast.LENGTH_LONG
                    ).show()
                } else {
                    android.widget.Toast.makeText(
                        this,
                        "Could not save report: ${saved.exceptionOrNull()?.message ?: "unknown error"}",
                        android.widget.Toast.LENGTH_LONG
                    ).show()
                }
            }
            return
        }
        if (requestCode == REQUEST_FILE_CHOOSER) {
            val callback = pendingFileChooser
            pendingFileChooser = null
            val results = if (resultCode == RESULT_OK) {
                WebChromeClient.FileChooserParams.parseResult(resultCode, data)
            } else null
            callback?.onReceiveValue(results)
            return
        }
        if (requestCode == REQUEST_ASSISTANT_ROLE) {
            val granted = hasAssistantRole()
            if (firstRunSetupInProgress) {
                firstRunSetupInProgress = false
                // Keep the listener running even if the user declines the role.
                // The notification remains visible; only automatic assistant UI
                // launch requires ASTRA to hold ROLE_ASSISTANT.
                startWakeWordService()
                if (!granted) dispatchVoiceStatus("LISTENING IS ON · SET ASTRA AS DEFAULT ASSISTANT FOR AUTOMATIC ORB OPENING")
            }
            val safe = JSONObject.quote(if (granted) "ASTRA IS NOW YOUR DEFAULT ASSISTANT" else "DEFAULT ASSISTANT SETUP WAS NOT COMPLETED")
            webView.evaluateJavascript(
                "document.dispatchEvent(new CustomEvent('astra:assistant-role-result',{detail:{message:$safe,granted:$granted}}));",
                null
            )
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        webView.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    @Deprecated("Deprecated in Android 13; retained for compatibility with older devices")
    override fun onBackPressed() {
        if (this::webView.isInitialized && webView.canGoBack()) webView.goBack()
        else super.onBackPressed()
    }

    override fun onDestroy() {
        pendingFileChooser?.onReceiveValue(null)
        pendingFileChooser = null
        try { speechRecognizer?.destroy() } catch (_: Exception) {}
        speechRecognizer = null
        textToSpeech?.stop()
        textToSpeech?.shutdown()
        if (this::webView.isInitialized) webView.destroy()
        super.onDestroy()
    }
}
