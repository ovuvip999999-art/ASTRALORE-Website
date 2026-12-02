package com.astralore.astra

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService

class AstraVoiceInteractionService : VoiceInteractionService() {
    @Volatile private var systemReady = false

    override fun onCreate() {
        super.onCreate()
        Log.i("AstraVoiceInteraction", "VoiceInteractionService created; waiting for system onReady")
    }

    // Android documents that showSession() is not operational until onReady().
    // Register the instance only after the system has completed assistant setup.
    override fun onReady() {
        super.onReady()
        systemReady = true
        activeInstance = this
        Log.i("AstraVoiceInteraction", "VoiceInteractionService is READY for assistant sessions")
    }

    override fun onShowSessionFailed(args: Bundle) {
        super.onShowSessionFailed(args)
        Log.e("AstraVoiceInteraction", "Android could not show the ASTRA assistant session")
    }

    override fun onShutdown() {
        systemReady = false
        if (activeInstance === this) activeInstance = null
        Log.w("AstraVoiceInteraction", "VoiceInteractionService shutting down")
        super.onShutdown()
    }

    override fun onDestroy() {
        systemReady = false
        if (activeInstance === this) activeInstance = null
        super.onDestroy()
    }

    companion object {
        @Volatile private var activeInstance: AstraVoiceInteractionService? = null

        fun showAssistantFromWakeWord(): Boolean {
            val service = activeInstance ?: run {
                Log.w("AstraVoiceInteraction", "Cannot show orb: Android assistant service is not ready. Select ASTRA as default assistant and invoke it once.")
                return false
            }
            if (!service.systemReady) {
                Log.w("AstraVoiceInteraction", "Cannot show orb: Android has not called onReady yet")
                return false
            }
            return try {
                service.showSession(Bundle(), VoiceInteractionSession.SHOW_WITH_ASSIST)
                Log.i("AstraVoiceInteraction", "showSession request submitted to Android")
                true
            } catch (error: Exception) {
                Log.e("AstraVoiceInteraction", "showSession request failed", error)
                false
            }
        }
    }
}

class AstraVoiceInteractionSessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle): VoiceInteractionSession {
        return AstraVoiceInteractionSession(this)
    }
}

private class AstraVoiceInteractionSession(context: Context) : VoiceInteractionSession(context) {
    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        val launch = Intent(context, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra("astra_voice_activation", true)
        }
        Log.i("AstraVoiceInteraction", "Assistant session onShow; launching ASTRA activity")
        try {
            startVoiceActivity(launch)
            Log.i("AstraVoiceInteraction", "ASTRA voice activity launch submitted")
        } catch (error: Exception) {
            Log.e("AstraVoiceInteraction", "ASTRA voice activity launch failed", error)
        } finally {
            hide()
        }
    }
}
