package com.astralore.astra

import android.app.Activity
import android.app.PictureInPictureParams
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.animation.ValueAnimator
import android.view.animation.LinearInterpolator
import kotlin.math.min

/**
 * Lightweight, microphone-free ASTRA orb.
 * The Activity is the normal launch path; PiP is an optional system-managed
 * floating window on Android 8.0+.
 */
class AstraOrbActivity : Activity() {
    private lateinit var orb: OrbView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(8, 9, 20)
        window.navigationBarColor = Color.rgb(8, 9, 20)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(24, 32, 24, 24)
            setBackgroundColor(Color.rgb(8, 9, 20))
        }
        orb = OrbView(this)
        root.addView(orb, LinearLayout.LayoutParams(
            (min(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels) * 0.72f).toInt(),
            (min(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels) * 0.72f).toInt()
        ))

        val title = TextView(this).apply {
            text = "ASTRA"
            setTextColor(Color.rgb(238, 234, 255))
            textSize = 22f
            letterSpacing = 0.28f
            gravity = Gravity.CENTER
        }
        root.addView(title, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ))

        val subtitle = TextView(this).apply {
            text = "YOUR AI COMPANION"
            setTextColor(Color.rgb(164, 153, 210))
            textSize = 11f
            letterSpacing = 0.18f
            gravity = Gravity.CENTER
            setPadding(0, 8, 0, 28)
        }
        root.addView(subtitle)

        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        val minimize = Button(this).apply {
            text = "FLOAT"
            setOnClickListener { enterFloatingMode() }
        }
        val close = Button(this).apply {
            text = "CLOSE"
            setOnClickListener { finish() }
        }
        actions.addView(minimize)
        actions.addView(close)
        root.addView(actions)
        setContentView(root)
    }

    private fun enterFloatingMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val params = PictureInPictureParams.Builder()
                    .setAspectRatio(Rational(1, 1))
                    .build()
                enterPictureInPictureMode(params)
            } catch (_: Exception) {
                // Keep the full-screen orb visible if PiP is unavailable.
            }
        }
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: android.content.res.Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (isInPictureInPictureMode) {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else if (!isFinishing) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    override fun onDestroy() {
        if (::orb.isInitialized) orb.stop()
        super.onDestroy()
    }

    private class OrbView(context: android.content.Context) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private var phase = 0f
        private val animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 4200L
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
            val radius = min(width, height) * (0.27f + 0.012f * kotlin.math.sin(phase * Math.PI * 2).toFloat())

            paint.style = Paint.Style.FILL
            paint.shader = RadialGradient(
                cx, cy, radius * 1.75f,
                intArrayOf(0x886d5cff.toInt(), 0x336d5cff, 0x006d5cff),
                floatArrayOf(0f, 0.58f, 1f),
                Shader.TileMode.CLAMP
            )
            canvas.drawCircle(cx, cy, radius * 1.75f, paint)

            paint.shader = RadialGradient(
                cx - radius * 0.22f, cy - radius * 0.28f, radius * 1.2f,
                intArrayOf(Color.rgb(218, 211, 255), Color.rgb(112, 91, 235), Color.rgb(28, 22, 76)),
                null,
                Shader.TileMode.CLAMP
            )
            canvas.drawCircle(cx, cy, radius, paint)
            paint.shader = null

            paint.style = Paint.Style.STROKE
            paint.strokeWidth = maxOf(2f, radius * 0.018f)
            paint.color = 0x99c8bdff.toInt()
            canvas.drawCircle(cx, cy, radius * 1.13f, paint)
            paint.style = Paint.Style.FILL
        }

        fun stop() {
            animator.cancel()
        }
    }
}
