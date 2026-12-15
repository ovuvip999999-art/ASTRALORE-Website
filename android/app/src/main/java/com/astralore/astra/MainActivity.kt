package com.astralore.astra

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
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
import android.provider.DocumentsContract
import android.util.Base64
import org.json.JSONArray
import java.io.InputStream
import java.io.OutputStream
import android.widget.FrameLayout
import android.widget.ProgressBar
import org.json.JSONObject
import java.util.Locale

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var progress: ProgressBar
    private var speechRecognizer: SpeechRecognizer? = null
    private var textToSpeech: TextToSpeech? = null
    private var ttsReady = false
    private var pendingMicStart = false
    private var recognitionActive = false
    private var lastVoiceLevelDispatchMs = 0L
    private var selectedVoiceId = ""
    private var pendingFileChooser: ValueCallback<Array<Uri>>? = null
    private var storageWriteStream: OutputStream? = null
    private var storageWriteUri: Uri? = null
    private var storageWriteBytes = 0L
    private var storageReadStream: InputStream? = null
    private var storageReadBytes = 0L

    companion object {
        private const val REQUEST_RECORD_AUDIO = 7101
        private const val REQUEST_FILE_CHOOSER = 7103
        private const val REQUEST_DEVICE_AUTH = 7105
        private const val VOICE_PREFERENCES = "astra_voice_preferences"
        private const val VOICE_NAME_KEY = "selected_tts_voice_name"
        private const val REQUEST_STORAGE_TREE = 7107
        private const val STORAGE_PREFS = "astra_storage_bank"
        private const val STORAGE_TREE_URI = "tree_uri"
        private const val STORAGE_MAX_FILE_BYTES = 70_000_000L
        private const val ASTRA_ORIGIN = "https://feature-astra-creative-skill.astralore-aeb.pages.dev"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(8, 9, 20)
        window.navigationBarColor = Color.rgb(8, 9, 20)
        WebView.setWebContentsDebuggingEnabled(false)

        val root = FrameLayout(this).apply { setBackgroundColor(Color.rgb(8, 9, 20)) }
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

        // The WebView is restricted to the official ASTRALORE origin below.
        webView.addJavascriptInterface(NativeVoiceBridge(), "AstraNativeVoice")
        webView.addJavascriptInterface(NativeStorageBridge(), "AstraNativeStorage")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return true
                if (uri.scheme == "https" && uri.host == Uri.parse(ASTRA_ORIGIN).host) return false
                if (uri.scheme == "https") startActivity(Intent(Intent.ACTION_VIEW, uri))
                return true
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

                // Keep delivery style separate from the actual selected device voice.
                applyVoiceStyle("natural")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    val savedVoiceName = getSharedPreferences(VOICE_PREFERENCES, MODE_PRIVATE)
                        .getString(VOICE_NAME_KEY, "")
                        .orEmpty()
                    val availableVoices = availableEnglishVoices()
                    val preferredVoice = availableVoices.firstOrNull { it.name == savedVoiceName }
                        ?: availableVoices.firstOrNull()
                    if (preferredVoice != null) {
                        textToSpeech?.voice = preferredVoice
                        selectedVoiceId = preferredVoice.name
                        getSharedPreferences(VOICE_PREFERENCES, MODE_PRIVATE).edit()
                            .putString(VOICE_NAME_KEY, selectedVoiceId)
                            .apply()
                    }
                }
                dispatchVoiceOptions()
                textToSpeech?.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {
                        dispatchVoiceStatus("ASTRA IS SPEAKING")
                    }
                    override fun onDone(utteranceId: String?) {
                        dispatchVoiceStatus("VOICE READY · LISTENING AGAIN")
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

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl("$ASTRA_ORIGIN/astra.html?android=1")
        }
    }

    private inner class NativeVoiceBridge {
        @JavascriptInterface fun isAvailable(): Boolean = true
        @JavascriptInterface fun getVoiceOptions(): String = buildVoiceOptionsPayload().toString()
        @JavascriptInterface fun setVoice(voiceName: String) {
            val requestedName = voiceName.take(256)
            runOnUiThread { selectNativeVoice(requestedName) }
        }
        // Explicit, user-started voice conversation controls.
        @JavascriptInterface fun startListening() { runOnUiThread { startVoiceRecognition() } }
        @JavascriptInterface fun authenticateForProtectedAction() { runOnUiThread { requestDeviceAuthentication() } }
        @JavascriptInterface fun stopListening() { runOnUiThread { stopVoiceRecognition() } }
        @JavascriptInterface fun stopSpeaking() { runOnUiThread { textToSpeech?.stop() } }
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


    /**
     * User-consented Android Storage Access Framework adapter.
     * Access is limited to the directory explicitly selected in the system picker.
     */
    private inner class NativeStorageBridge {
        @JavascriptInterface fun requestFolderAccess() {
            runOnUiThread {
                try {
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or
                            Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                    }
                    startActivityForResult(intent, REQUEST_STORAGE_TREE)
                } catch (_: Exception) {
                    dispatchStorageEvent("access", false, "ANDROID FOLDER PICKER IS UNAVAILABLE")
                }
            }
        }

        @JavascriptInterface fun getState(): String {
            val uri = storageBankRootUri()
            val backupUri = storageBackupRootUri()
            return JSONObject().apply {
                put("available", uri != null)
                put("backupAvailable", backupUri != null)
                put("folderName", if (uri != null) "ASTRA Storage Bank" else "")
                put("backupFolderName", if (backupUri != null) "ASTRA Storage Bank Backup" else "")
                put("platform", "android-saf")
            }.toString()
        }

        @JavascriptInterface fun beginWrite(relativePath: String, mimeType: String, backup: Boolean): Boolean {
            return try {
                if (storageWriteStream != null) return false
                val safe = normalizeStoragePath(relativePath) ?: return false
                val root = (if (backup) storageBackupRootUri() else storageBankRootUri()) ?: return false
                val parts = safe.split("/")
                var parent = DocumentsContract.buildDocumentUriUsingTree(
                    root, DocumentsContract.getTreeDocumentId(root)
                )
                for (folder in parts.dropLast(1)) {
                    parent = findOrCreateDocument(parent, folder, DocumentsContract.Document.MIME_TYPE_DIR)
                        ?: return false
                }
                // Never overwrite or delete an existing user file implicitly.
                if (findChildDocument(parent, parts.last()) != null) return false
                val created = DocumentsContract.createDocument(
                    contentResolver, parent,
                    mimeType.takeIf { it.matches(Regex("[a-zA-Z0-9.+-]+/[a-zA-Z0-9.+-]+")) }
                        ?: "application/octet-stream",
                    parts.last()
                ) ?: return false
                storageWriteUri = created
                storageWriteStream = contentResolver.openOutputStream(created, "wt")
                if (storageWriteStream == null) {
                    closeStorageWrite(deletePartial = true)
                    return false
                }
                storageWriteBytes = 0L
                true
            } catch (_: Exception) {
                closeStorageWrite(deletePartial = true)
                false
            }
        }

        @JavascriptInterface fun writeChunk(base64Chunk: String): Boolean {
            return try {
                val stream = storageWriteStream ?: return false
                val bytes = Base64.decode(base64Chunk, Base64.DEFAULT)
                if (storageWriteBytes + bytes.size > STORAGE_MAX_FILE_BYTES) {
                    closeStorageWrite(deletePartial = true)
                    return false
                }
                stream.write(bytes)
                storageWriteBytes += bytes.size
                true
            } catch (_: Exception) {
                closeStorageWrite(deletePartial = true)
                false
            }
        }

        @JavascriptInterface fun finishWrite(): Boolean {
            if (storageWriteStream == null) return false
            return try {
                storageWriteStream?.flush()
                storageWriteStream?.close()
                storageWriteStream = null
                storageWriteUri = null
                storageWriteBytes = 0L
                true
            } catch (_: Exception) {
                closeStorageWrite(deletePartial = true)
                false
            }
        }

        @JavascriptInterface fun cancelWrite() {
            closeStorageWrite(deletePartial = true)
        }

        @JavascriptInterface fun listFiles(): String {
            val root = storageBankRootUri() ?: return "[]"
            val results = JSONArray()
            try {
                val rootDocument = DocumentsContract.buildDocumentUriUsingTree(
                    root, DocumentsContract.getTreeDocumentId(root)
                )
                appendStorageChildren(rootDocument, "", results, 0, 1000)
            } catch (_: Exception) { }
            return results.toString()
        }

        @JavascriptInterface fun beginRead(relativePath: String, backup: Boolean): Boolean {
            return try {
                closeStorageRead()
                val safe = normalizeStoragePath(relativePath) ?: return false
                val root = (if (backup) storageBackupRootUri() else storageBankRootUri()) ?: return false
                var parent = DocumentsContract.buildDocumentUriUsingTree(
                    root, DocumentsContract.getTreeDocumentId(root)
                )
                val parts = safe.split("/")
                for (part in parts) {
                    parent = findChildDocument(parent, part) ?: return false
                }
                val info = queryDocumentInfo(parent)
                val size = info.optLong("size", -1L)
                if (size < 0L || size > STORAGE_MAX_FILE_BYTES) return false
                storageReadStream = contentResolver.openInputStream(parent) ?: return false
                storageReadBytes = 0L
                true
            } catch (_: Exception) {
                closeStorageRead()
                false
            }
        }

        @JavascriptInterface fun readChunk(): String {
            val stream = storageReadStream ?: return "__ASTRA_READ_ERROR__"
            return try {
                val buffer = ByteArray(96 * 1024)
                val count = stream.read(buffer)
                if (count < 0) {
                    closeStorageRead()
                    "__ASTRA_EOF__"
                } else {
                    storageReadBytes += count
                    if (storageReadBytes > STORAGE_MAX_FILE_BYTES) {
                        closeStorageRead()
                        "__ASTRA_READ_ERROR__"
                    } else Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP)
                }
            } catch (_: Exception) {
                closeStorageRead()
                "__ASTRA_READ_ERROR__"
            }
        }

        @JavascriptInterface fun cancelRead() {
            closeStorageRead()
        }

        @JavascriptInterface fun revokeFolderAccess() {
            runOnUiThread {
                closeStorageWrite(deletePartial = true)
                closeStorageRead()
                val uri = savedStorageTreeUri()
                if (uri != null) {
                    try {
                        contentResolver.releasePersistableUriPermission(
                            uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        )
                    } catch (_: Exception) {}
                }
                getSharedPreferences(STORAGE_PREFS, MODE_PRIVATE).edit().remove(STORAGE_TREE_URI).apply()
                dispatchStorageEvent("access", false, "STORAGE FOLDER DISCONNECTED")
            }
        }
    }

    private fun savedStorageTreeUri(): Uri? {
        val raw = getSharedPreferences(STORAGE_PREFS, MODE_PRIVATE).getString(STORAGE_TREE_URI, null)
            ?: return null
        return try { Uri.parse(raw) } catch (_: Exception) { null }
    }

    private fun storageBankRootUri(): Uri? = storageRootUri("ASTRA Storage Bank")

    private fun storageBackupRootUri(): Uri? = storageRootUri("ASTRA Storage Bank Backup")

    private fun storageRootUri(folderName: String): Uri? {
        val selectedTree = savedStorageTreeUri() ?: return null
        return try {
            val selectedRoot = DocumentsContract.buildDocumentUriUsingTree(
                selectedTree, DocumentsContract.getTreeDocumentId(selectedTree)
            )
            val existing = findChildDocument(selectedRoot, folderName)
            if (existing != null) {
                val mime = queryDocumentInfo(existing).optString("mimeType")
                if (mime != DocumentsContract.Document.MIME_TYPE_DIR) return null
                existing
            } else {
                DocumentsContract.createDocument(
                    contentResolver, selectedRoot,
                    DocumentsContract.Document.MIME_TYPE_DIR,
                    folderName
                )
            }
        } catch (_: Exception) { null }
    }

    private fun normalizeStoragePath(path: String): String? {
        val clean = path.replace('\\', '/').trim('/')
        if (clean.isBlank() || clean.length > 1024) return null
        val parts = clean.split('/')
        if (parts.any { it.isBlank() || it == "." || it == ".." || it.length > 180 ||
                it.any { ch -> ch.code < 32 || ch in "\\:*?\"<>|" } }) return null
        return parts.joinToString("/")
    }

    private fun findChildDocument(parent: Uri, name: String): Uri? {
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(
            parent, DocumentsContract.getDocumentId(parent)
        )
        contentResolver.query(
            children,
            arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME),
            "${DocumentsContract.Document.COLUMN_DISPLAY_NAME} = ?",
            arrayOf(name),
            null
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                val id = cursor.getString(0)
                return DocumentsContract.buildDocumentUriUsingTree(parent, id)
            }
        }
        return null
    }

    private fun queryDocumentInfo(uri: Uri): JSONObject {
        val info = JSONObject()
        try {
            contentResolver.query(
                uri,
                arrayOf(
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_SIZE,
                    DocumentsContract.Document.COLUMN_MIME_TYPE
                ), null, null, null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    info.put("name", cursor.getString(0).orEmpty())
                    info.put("size", if (cursor.isNull(1)) -1L else cursor.getLong(1))
                    info.put("mimeType", cursor.getString(2).orEmpty())
                }
            }
        } catch (_: Exception) {}
        return info
    }

    private fun appendStorageChildren(
        parent: Uri, prefix: String, results: JSONArray, depth: Int, remaining: Int
    ) {
        if (depth > 8 || results.length() >= remaining) return
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(
            parent, DocumentsContract.getDocumentId(parent)
        )
        contentResolver.query(
            children,
            arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE
            ), null, null, null
        )?.use { cursor ->
            while (cursor.moveToNext() && results.length() < remaining) {
                val id = cursor.getString(0)
                val name = cursor.getString(1).orEmpty()
                if (name.isBlank() || name == "." || name == "..") continue
                val mime = cursor.getString(2).orEmpty()
                val path = if (prefix.isEmpty()) name else "$prefix/$name"
                if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                    appendStorageChildren(
                        DocumentsContract.buildDocumentUriUsingTree(parent, id),
                        path, results, depth + 1, remaining
                    )
                } else {
                    results.put(JSONObject().apply {
                        put("path", path)
                        put("name", name)
                        put("size", if (cursor.isNull(3)) -1L else cursor.getLong(3))
                        put("mimeType", mime)
                    })
                }
            }
        }
    }

    private fun closeStorageRead() {
        try { storageReadStream?.close() } catch (_: Exception) {}
        storageReadStream = null
        storageReadBytes = 0L
    }

    private fun findOrCreateDocument(parent: Uri, name: String, mimeType: String): Uri? {
        return findChildDocument(parent, name)
            ?: DocumentsContract.createDocument(contentResolver, parent, mimeType, name)
    }

    private fun queryDisplayName(uri: Uri): String {
        return try {
            contentResolver.query(uri, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)
                ?.use { if (it.moveToFirst()) it.getString(0).orEmpty() else "" }.orEmpty()
        } catch (_: Exception) { "" }
    }

    private fun closeStorageWrite(deletePartial: Boolean) {
        try { storageWriteStream?.close() } catch (_: Exception) {}
        storageWriteStream = null
        val partial = storageWriteUri
        storageWriteUri = null
        storageWriteBytes = 0L
        if (deletePartial && partial != null) {
            try { DocumentsContract.deleteDocument(contentResolver, partial) } catch (_: Exception) {}
        }
    }

    private fun dispatchStorageEvent(kind: String, connected: Boolean, message: String) {
        if (!this::webView.isInitialized) return
        val detail = JSONObject().apply {
            put("connected", connected)
            put("message", message)
            put("state", JSONObject(NativeStorageBridge().getState()))
        }
        val safe = JSONObject.quote(detail.toString())
        webView.post {
            webView.evaluateJavascript(
                "document.dispatchEvent(new CustomEvent('astra:storage-bank-' + ${JSONObject.quote(kind)},{detail:JSON.parse($safe)}));",
                null
            )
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

    private fun availableEnglishVoices(): List<android.speech.tts.Voice> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return emptyList()
        return textToSpeech?.voices.orEmpty()
            .filter { it.locale.language.equals("en", ignoreCase = true) && !it.isNetworkConnectionRequired }
            .sortedWith(
                compareBy<android.speech.tts.Voice> {
                    if (it.locale.country.equals("IN", ignoreCase = true)) 0 else 1
                }.thenByDescending { it.quality }.thenBy { it.name }
            )
    }

    private fun buildVoiceOptionsPayload(): JSONObject {
        val options = JSONArray()
        for (voice in availableEnglishVoices()) {
            val languageName = voice.locale.getDisplayName(Locale.ENGLISH)
            options.put(
                JSONObject()
                    .put("id", voice.name)
                    .put("label", "$languageName · ${voice.name}")
                    .put("locale", voice.locale.toLanguageTag())
            )
        }
        return JSONObject()
            .put("voices", options)
            .put("selected", selectedVoiceId)
    }

    private fun dispatchVoiceOptions() {
        if (!this::webView.isInitialized) return
        val detail = buildVoiceOptionsPayload().toString()
        webView.post {
            webView.evaluateJavascript(
                "document.dispatchEvent(new CustomEvent('astra:native-voice-options',{detail:$detail}));",
                null
            )
        }
    }

    private fun selectNativeVoice(voiceName: String) {
        val voice = availableEnglishVoices().firstOrNull { it.name == voiceName }
        if (voice == null || !ttsReady) {
            dispatchVoiceStatus("SELECTED DEVICE VOICE IS NOT AVAILABLE")
            dispatchVoiceOptions()
            return
        }
        textToSpeech?.voice = voice
        selectedVoiceId = voice.name
        getSharedPreferences(VOICE_PREFERENCES, MODE_PRIVATE).edit()
            .putString(VOICE_NAME_KEY, selectedVoiceId)
            .apply()
        dispatchVoiceOptions()
        dispatchVoiceStatus("VOICE SELECTED · ${voice.locale.getDisplayName(Locale.ENGLISH)}")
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

    private fun startVoiceRecognition() {
        // The Talk to ASTRA button is the user's explicit microphone action.
        // Android's runtime RECORD_AUDIO permission remains the system consent gate.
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
        if (requestCode == REQUEST_RECORD_AUDIO) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            pendingMicStart = false
            if (granted) beginVoiceRecognition()
            else dispatchVoiceStatus("MICROPHONE PERMISSION DENIED · ENABLE IT IN APP SETTINGS")
        }
    }

    @Deprecated("Retained for Android file chooser compatibility")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_STORAGE_TREE) {
            if (resultCode == RESULT_OK && data?.data != null) {
                val uri = data.data!!
                val flags = data.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                try {
                    contentResolver.takePersistableUriPermission(uri, flags)
                    getSharedPreferences(STORAGE_PREFS, MODE_PRIVATE).edit().putString(STORAGE_TREE_URI, uri.toString()).apply()
                    dispatchStorageEvent("access", true, "ASTRA STORAGE BANK CONNECTED")
                } catch (_: Exception) {
                    dispatchStorageEvent("access", false, "ANDROID COULD NOT SAVE FOLDER PERMISSION")
                }
            } else {
                dispatchStorageEvent("access", false, "FOLDER SELECTION CANCELLED")
            }
            return
        }
        if (requestCode == REQUEST_DEVICE_AUTH) {
            dispatchDeviceAuthenticationResult(resultCode == RESULT_OK, if (resultCode == RESULT_OK) "DEVICE AUTHENTICATION SUCCESSFUL" else "DEVICE AUTHENTICATION CANCELLED")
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
        closeStorageWrite(deletePartial = true)
        closeStorageRead()
        try { speechRecognizer?.destroy() } catch (_: Exception) {}
        speechRecognizer = null
        textToSpeech?.stop()
        textToSpeech?.shutdown()
        if (this::webView.isInitialized) webView.destroy()
        super.onDestroy()
    }
}
