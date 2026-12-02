package com.astralore.astra

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.Shader
import android.os.Build
import android.os.IBinder
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.LinearInterpolator
import android.animation.ValueAnimator
import kotlin.math.min
import kotlin.math.sin

/**
 * User-started, draggable ASTRA home-screen orb.
 * Uses Android's explicit overlay permission and a special-use foreground
 * service so Android can keep the overlay alive after the app is backgrounded.
 */
class AstraOrbOverlayService : Service() {
    companion object {
        const val ACTION_STOP = "com.astralore.astra.STOP_FLOATING_ORB"
        private const val CHANNEL_ID = "astra_floating_orb"
        private const val NOTIFICATION_ID = 8401
    }

    private var windowManager: WindowManager? = null
    private var orbView: OrbView? = null
    private var layoutParams: WindowManager.LayoutParams? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        createNotificationChannel()
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        if (orbView == null) showOrb()
        return START_STICKY
    }

    private fun showOrb() {
        if (Build.VERSION.SDK_INT >= 23 && !android.provider.Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }
        try {
            windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
            val size = (76 * resources.displayMetrics.density).toInt()
            val type = if (Build.VERSION.SDK_INT >= 26) {
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            } else {
                WindowManager.LayoutParams.TYPE_SYSTEM_ALERT
            }
            val params = WindowManager.LayoutParams(
                size,
                size,
                type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSLUCENT
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                x = (resources.displayMetrics.widthPixels - size - (18 * resources.displayMetrics.density).toInt()).coerceAtLeast(0)
                y = (resources.displayMetrics.heightPixels * 0.42f).toInt()
            }
            val view = OrbView()
            view.setOnTouchListener(OrbTouchListener(params))
            windowManager?.addView(view, params)
            layoutParams = params
            orbView = view
        } catch (_: Exception) {
            stopSelf()
        }
    }

    private inner class OrbTouchListener(
        private val params: WindowManager.LayoutParams
    ) : View.OnTouchListener {
        private var downRawX = 0f
        private var downRawY = 0f
        private var startX = 0
        private var startY = 0
        private var moved = false

        override fun onTouch(view: View, event: MotionEvent): Boolean {
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startX = params.x
                    startY = params.y
                    moved = false
                    return true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - downRawX).toInt()
                    val dy = (event.rawY - downRawY).toInt()
                    if (kotlin.math.abs(dx) + kotlin.math.abs(dy) > 10) moved = true
                    if (moved) {
                        params.x = (startX + dx).coerceAtLeast(0)
                        params.y = (startY + dy).coerceAtLeast(0)
                        try { windowManager?.updateViewLayout(view, params) } catch (_: Exception) {}
                    }
                    return true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) {
                        val launch = Intent(this@AstraOrbOverlayService, MainActivity::class.java).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                        }
                        try { startActivity(launch) } catch (_: Exception) {}
                    }
                    return true
                }
            }
            return true
        }
    }

    private inner class OrbView : View(this@AstraOrbOverlayService) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private var phase = 0f
        private val animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 3600L
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener {
                phase = it.animatedValue as Float
                invalidate()
            }
        }

        init {
            setLayerType(View.LAYER_TYPE_SOFTWARE, null)
            animator.start()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val cx = width / 2f
            val cy = height / 2f
            val radius = min(width, height) * (0.30f + 0.018f * sin(phase * Math.PI * 2).toFloat())

            paint.style = Paint.Style.FILL
            paint.shader = RadialGradient(
                cx, cy, radius * 1.7f,
                intArrayOf(0x997b68ff.toInt(), 0x446b54ff, 0x006b54ff),
                floatArrayOf(0f, 0.58f, 1f),
                Shader.TileMode.CLAMP
            )
            canvas.drawCircle(cx, cy, radius * 1.7f, paint)
            paint.shader = RadialGradient(
                cx - radius * 0.2f, cy - radius * 0.25f, radius * 1.15f,
                intArrayOf(Color.rgb(235, 229, 255), Color.rgb(133, 111, 255), Color.rgb(35, 25, 91)),
                null,
                Shader.TileMode.CLAMP
            )
            canvas.drawCircle(cx, cy, radius, paint)
            paint.shader = null
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = 1.5f * resources.displayMetrics.density
            paint.color = 0xbbe0d8ff.toInt()
            canvas.drawCircle(cx, cy, radius * 1.12f, paint)
            paint.style = Paint.Style.FILL
        }

        fun stop() { animator.cancel() }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "ASTRA floating orb",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps the ASTRA floating orb available when you leave the app."
                setShowBadge(false)
            }
            (getSystemService(NOTIFICATION_SERVICE) as NotificationManager)
                .createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = PendingIntent.getService(
            this, 1, Intent(this, AstraOrbOverlayService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = if (Build.VERSION.SDK_INT >= 26) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setSmallIcon(R.drawable.ic_astra)
            .setContentTitle("ASTRA orb is active")
            .setContentText("Your floating orb is ready. Tap it to open ASTRA.")
            .setContentIntent(openIntent)
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .addAction(Notification.Action.Builder(null, "Stop orb", stopIntent).build())
            .build()
    }

    override fun onDestroy() {
        orbView?.stop()
        try { orbView?.let { windowManager?.removeView(it) } } catch (_: Exception) {}
        orbView = null
        windowManager = null
        super.onDestroy()
    }
}
