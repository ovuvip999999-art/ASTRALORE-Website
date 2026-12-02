package com.astralore.astra

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.util.Log
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * Opt-in, on-device wake-word listener. It never uploads microphone audio.
 * Android requires the user to start this microphone foreground service while
 * the app is visible and keep its persistent notification available.
 */
class AstraWakeWordService : Service() {
    private val running = AtomicBoolean(false)
    private var audioRecord: AudioRecord? = null
    private var spotter: KeywordSpotter? = null
    private var stream: OnlineStream? = null
    private var worker: Thread? = null

    companion object {
        const val ACTION_START = "com.astralore.astra.action.START_WAKE_WORD"
        const val ACTION_STOP = "com.astralore.astra.action.STOP_WAKE_WORD"
        private const val CHANNEL_ID = "astra_wake_word"
        private const val NOTIFICATION_ID = 8417
        private const val TAG = "AstraWakeWord"
        private const val RATE = 16000
        private const val MODEL_DIR = "astra-kws-en"
        private val MODEL_FILES = listOf(
            "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx" to "7d5a25fbc14b423074fe0c58e1be388ccf3f1a815c649980232a0c47f81875e4",
            "decoder-epoch-12-avg-2-chunk-16-left-64.onnx" to "f61ebd3eed3773a44d088d53dfae92dbb6aec4839f4dcaee2d402414741663a3",
            "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx" to "eae9da0c7e1e6c6a3f4cc42d167899c388f6c6701b94cb96320e4f55df79624c",
            "tokens.txt" to "fd2ded4050a55d2b1578870ba8697d02371980217806b7558bd0a5cc60f3ba53"
        )
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopListener()
                stopForeground(true)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                if (running.get()) return START_STICKY
                startForegroundCompat()
                running.set(true)
                worker = thread(name = "AstraWakeWordInit") { initializeAndListen() }
            }
        }
        return START_STICKY
    }

    private fun startForegroundCompat() {
        val notification = buildNotification("Preparing private on-device wake-word detection…")
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun buildNotification(message: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("astra_voice_activation", true)
        }
        val openPending = PendingIntent.getActivity(
            this, 1, openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopPending = PendingIntent.getService(
            this, 2, Intent(this, AstraWakeWordService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL_ID) else Notification.Builder(this)
        return builder
            .setSmallIcon(R.drawable.ic_astra)
            .setContentTitle("ASTRA wake-word listening")
            .setContentText(message)
            .setContentIntent(openPending)
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setPriority(Notification.PRIORITY_LOW)
            .addAction(Notification.Action.Builder(0, "Stop listening", stopPending).build())
            .build()
    }

    private fun updateNotification(message: String) {
        getSystemService(NotificationManager::class.java)
            .notify(NOTIFICATION_ID, buildNotification(message))
    }

    private fun recordDiagnostic(stage: String) {
        // Persist meaningful stage changes so the last checkpoint survives a native process crash.
        runCatching {
            File(filesDir, "astra-wake-diagnostic.txt")
                .writeText("${System.currentTimeMillis()} | $stage\n")
        }
        Log.i(TAG, "DIAGNOSTIC_STAGE: $stage")
    }

    private fun initializeAndListen() {
        recordDiagnostic("service worker started")
        try {
            val dir = File(filesDir, MODEL_DIR).apply { mkdirs() }
            recordDiagnostic("model installation/check started")
            for ((index, model) in MODEL_FILES.withIndex()) {
                val (name, sha) = model
                if (!running.get()) return
                updateNotification("Preparing on-device model ${index + 1}/${MODEL_FILES.size}…")
                Log.i(TAG, "Preparing model ${index + 1}/${MODEL_FILES.size}: $name")
                val target = File(dir, name)
                if (!target.exists() || sha256(target) != sha) {
                    installBundledModel(name, sha, target)
                }
            }
            if (!running.get()) return
            recordDiagnostic("all bundled model files verified")

            // Sherpa-ONNX requires an existing keywords file at construction time.
            // A missing default "keywords.txt" makes its native layer terminate the
            // process, which is why the previous notification vanished immediately.
            val keywordFile = File(dir, "astra-keywords.txt")
            if (!keywordFile.exists() || keywordFile.length() == 0L) {
                assets.open("astra-keywords.txt").use { input ->
                    FileOutputStream(keywordFile).use { output -> input.copyTo(output) }
                }
            }
            if (keywordFile.length() == 0L) {
                throw IllegalStateException("ASTRA keyword file is empty")
            }

            updateNotification("Loading private wake-word detector…")
            recordDiagnostic("about to construct Sherpa KeywordSpotter")
            Log.i(TAG, "Creating Sherpa keyword spotter")
            val config = KeywordSpotterConfig(
                featConfig = FeatureConfig(sampleRate = RATE, featureDim = 80),
                modelConfig = OnlineModelConfig(
                    transducer = OnlineTransducerModelConfig(
                        encoder = File(dir, MODEL_FILES[0].first).absolutePath,
                        decoder = File(dir, MODEL_FILES[1].first).absolutePath,
                        joiner = File(dir, MODEL_FILES[2].first).absolutePath
                    ),
                    tokens = File(dir, "tokens.txt").absolutePath,
                    // Keep CPU inference deterministic and lightweight on mid-range phones.
                    numThreads = 1,
                    debug = true,
                    provider = "cpu",
                    modelType = "zipformer2"
                ),
                keywordsFile = keywordFile.absolutePath,
                // Start with a single active path to minimize decoder search load.
                maxActivePaths = 1,
                keywordsScore = 1.5f,
                keywordsThreshold = 0.25f,
                numTrailingBlanks = 2
            )
            spotter = KeywordSpotter(config = config)
            recordDiagnostic("Sherpa KeywordSpotter constructed")
            // The keyword file already contains SentencePiece BPE tokens generated
            // with this model's own bpe.model. Use the configured file, not raw text.
            recordDiagnostic("about to create Sherpa audio stream")
            stream = spotter!!.createStream()
            if (stream?.ptr == 0L) throw IllegalStateException("Wake stream could not be initialized")
            recordDiagnostic("Sherpa audio stream created")
            startAudioLoop()
        } catch (error: Throwable) {
            recordDiagnostic("caught Kotlin error: ${error.javaClass.simpleName}: ${error.message}")
            Log.e(TAG, "Wake-word initialization failed: ${error.javaClass.simpleName}: ${error.message}", error)
            stopListener()
            val detail = error.message?.replace(Regex("\\s+"), " ")?.take(90)
                ?: error.javaClass.simpleName
            updateNotification("Setup failed: $detail")
            // Keep the foreground service and its ongoing notification alive on
            // recoverable setup errors. This exposes the exact failing stage on
            // devices that otherwise dismiss the notification immediately.
            Log.e(TAG, "Wake-word service remains active in error state")
        }
    }

    private fun installBundledModel(name: String, expectedSha: String, target: File) {
        if (target.exists() && sha256(target) == expectedSha) return

        // Model files are downloaded and verified in CI, then bundled in the APK.
        // This avoids device-side CDN/proxy responses silently serving different bytes.
        val temp = File(target.parentFile, "$name.part")
        try {
            assets.open("astra-kws-en/$name").use { input ->
                FileOutputStream(temp).use { output -> input.copyTo(output) }
            }
            val actualSha = sha256(temp)
            if (actualSha != expectedSha) {
                throw SecurityException(
                    "BUNDLED MODEL INVALID: $name; ${temp.length()} bytes; SHA-256 ${actualSha}; expected ${expectedSha}"
                )
            }
            if (!temp.renameTo(target)) {
                target.delete()
                if (!temp.renameTo(target)) throw IllegalStateException("Could not install bundled model: $name")
            }
        } finally {
            temp.delete()
        }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(32768)
            while (true) {
                val count = input.read(buffer)
                if (count <= 0) break
                digest.update(buffer, 0, count)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun startAudioLoop() {
        updateNotification("Opening microphone for ASTRA…")
        val minBytes = AudioRecord.getMinBufferSize(
            RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBytes <= 0) throw IllegalStateException("Microphone is unavailable")
        val recorder = AudioRecord(
            MediaRecorder.AudioSource.MIC,
            RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            maxOf(minBytes * 2, RATE / 5 * 2)
        )
        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            throw IllegalStateException("Could not initialize microphone")
        }
        audioRecord = recorder
        recorder.startRecording()
        recordDiagnostic("microphone recording started")
        updateNotification("Listening for “ASTRA” · audio stays on this phone")
        Log.i(TAG, "Wake-word listener is now active")
        val samplesBuffer = ShortArray(RATE / 10)
        var diagnosticFirstWaveform = false
        var diagnosticFirstDecode = false
        val activeStream = stream ?: throw IllegalStateException("Wake stream unavailable")
        val activeSpotter = spotter ?: throw IllegalStateException("Wake model unavailable")
        while (running.get()) {
            val count = recorder.read(samplesBuffer, 0, samplesBuffer.size)
            if (count > 0) {
                val samples = FloatArray(count) { samplesBuffer[it] / 32768.0f }
                if (!diagnosticFirstWaveform) recordDiagnostic("about to submit first microphone frame to Sherpa")
                activeStream.acceptWaveform(samples, sampleRate = RATE)
                if (!diagnosticFirstWaveform) {
                    diagnosticFirstWaveform = true
                    recordDiagnostic("first microphone frame accepted by Sherpa")
                }
                while (true) {
                    val ready = activeSpotter.isReady(activeStream)
                    if (!diagnosticFirstDecode) {
                        recordDiagnostic("Sherpa readiness check returned: ready=$ready")
                    }
                    if (!ready) break

                    if (!diagnosticFirstDecode) recordDiagnostic("about to run first Sherpa decode")
                    try {
                        activeSpotter.decode(activeStream)
                    } catch (error: Throwable) {
                        recordDiagnostic("caught decode exception: ${error.javaClass.simpleName}: ${error.message}")
                        throw error
                    }
                    if (!diagnosticFirstDecode) {
                        diagnosticFirstDecode = true
                        recordDiagnostic("first Sherpa decode returned successfully")
                    }

                    val keyword = try {
                        recordDiagnostic("about to read first Sherpa decode result")
                        activeSpotter.getResult(activeStream).keyword
                    } catch (error: Throwable) {
                        recordDiagnostic("caught getResult exception: ${error.javaClass.simpleName}: ${error.message}")
                        throw error
                    }
                    if (keyword.isNotBlank()) {
                        recordDiagnostic("wake keyword result received")
                        activeSpotter.reset(activeStream)
                        onWakeWordDetected()
                    }
                }
            } else if (count < 0) {
                throw IllegalStateException("Microphone read failed: $count")
            }
        }
    }

    private fun onWakeWordDetected() {
        if (AstraVoiceInteractionService.showAssistantFromWakeWord()) {
            updateNotification("ASTRA activated · listening for your request")
            return
        }
        updateNotification("ASTRA detected · set ASTRA as your default assistant to auto-open")
        // Android blocks ordinary background Activity launches on modern versions.
        // Direct foreground presentation is supported through the system assistant
        // role and VoiceInteractionService, not a background startActivity call.
        return
        /*
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("astra_voice_activation", true)
        }
        try {
            startActivity(intent)
        } catch (error: Exception) {
            Log.w(TAG, "System deferred wake-word activity launch", error)
        }
        */
    }

    private fun stopListener() {
        running.set(false)
        try { audioRecord?.stop() } catch (_: Exception) {}
        try { audioRecord?.release() } catch (_: Exception) {}
        audioRecord = null
        try { stream?.release() } catch (_: Exception) {}
        stream = null
        try { spotter?.release() } catch (_: Exception) {}
        spotter = null
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val channel = NotificationChannel(
                CHANNEL_ID, "ASTRA wake-word listening", NotificationManager.IMPORTANCE_LOW
            ).apply { description = "Visible status and stop control for optional on-device wake-word listening." }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    override fun onDestroy() {
        stopListener()
        super.onDestroy()
    }
}
