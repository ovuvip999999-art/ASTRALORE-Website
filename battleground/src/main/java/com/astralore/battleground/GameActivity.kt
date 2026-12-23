package com.astralore.battleground

import android.app.Activity
import android.os.Bundle
import android.view.View
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.graphics.Color

class GameActivity : Activity() {
    private lateinit var game: WebView
    @Suppress("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.BLACK
        window.navigationBarColor = Color.BLACK
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_FULLSCREEN or
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        )
        game = WebView(this)
        game.setBackgroundColor(Color.rgb(9, 15, 23))
        game.settings.javaScriptEnabled = true
        game.settings.domStorageEnabled = true
        game.settings.loadsImagesAutomatically = true
        game.settings.allowFileAccess = true
        game.settings.allowContentAccess = false
        game.webChromeClient = WebChromeClient()
        game.webViewClient = WebViewClient()
        setContentView(game)
        game.loadUrl("file:///android_asset/battleground/index.html")
    }
    override fun onDestroy() {
        game.destroy()
        super.onDestroy()
    }
}
