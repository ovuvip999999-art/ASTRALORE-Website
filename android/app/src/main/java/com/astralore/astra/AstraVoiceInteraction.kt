package com.astralore.astra

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService

class AstraVoiceInteractionService : VoiceInteractionService() {
    override fun onCreate() {
        super.onCreate()
        activeInstance = this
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
                true
            } catch (_: Exception) {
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
        startVoiceActivity(launch)
        hide()
    }
}
