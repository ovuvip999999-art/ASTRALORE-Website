package com.astralore.astra

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService

class AstraVoiceInteractionService : VoiceInteractionService() {
    override fun onCreate() {
        super.onCreate()
        activeInstance = this
        Log.i("AstraVoiceInteraction", "VoiceInteractionService created and available")
    }

    override fun onDestroy() {
        if (activeInstance === this) activeInstance = null
        super.onDestroy()
    }

    companion object {
        @Volatile private var activeInstance: AstraVoiceInteractionService? = null

        fun showAssistantFromWakeWord(): Boolean {
            val service = activeInstance ?: return false
            return try {
                service.showSession(Bundle(), VoiceInteractionSession.SHOW_WITH_ASSIST)
                Log.i("AstraVoiceInteraction", "showSession request submitted")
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
