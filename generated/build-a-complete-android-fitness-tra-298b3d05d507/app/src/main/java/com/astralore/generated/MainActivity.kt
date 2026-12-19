package com.astralore.generated

import android.content.Intent
import android.os.Bundle
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.isVisible
import com.astralore.generated.ui.auth.LoginActivity
import com.astralore.generated.ui.dashboard.DashboardFragment
import com.astralore.generated.ui.dashboard.DashboardViewModel
import com.google.android.material.bottomnavigation.BottomNavigationView
import com.google.android.material.snackbar.Snackbar

/**
 * FitTrack Main Entry Point.
 * Handles navigation between the Authentication flow and the Main Dashboard.
 * Implements Material Design 3 navigation patterns.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding // Assumed generated via ViewBinding
    private val dashboardViewModel: DashboardViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        
        // In a real build, binding is inflated via layout file
        // For this single-file generation, we use standard setContentView
        setContentView(R.layout.activity_main)

        val navView: BottomNavigationView = findViewById(R.id.nav_view)
        val container: android.widget.FrameLayout = findViewById(R.id.fragment_container)

        // Check if user is authenticated via Repository/Preference placeholder
        val isAuthenticated = checkUserAuthentication()

        if (!isAuthenticated) {
            navigateToLogin()
        } else {
            setupDashboard(navView, container)
        }
    }

    private fun checkUserAuthentication(): Boolean {
        // Placeholder for actual Auth Repository check
        // In production, this queries the Room database or EncryptedSharedPreferences
        return false 
    }

    private fun navigateToLogin() {
        val intent = Intent(this, LoginActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
        }
        startActivity(intent)
        finish()
    }

    private fun setupDashboard(navView: BottomNavigationView, container: android.widget.FrameLayout) {
        // Default selection
        navView.selectedItemId = R.id.navigation_dashboard

        navView.setOnItemSelectedListener { item ->
            when (item.itemId) {
                R.id.navigation_dashboard -> {
                    supportFragmentManager.beginTransaction()
                        .replace(R.id.fragment_container, DashboardFragment())
                        .commit()
                    true
                }
                R.id.navigation_workouts -> {
                    // Placeholder for WorkoutFragment
                    true
                }
                R.id.navigation_profile -> {
                    // Placeholder for ProfileFragment
                    true
                }
                else -> false
            }
        }

        // Initial fragment load
        if (savedInstanceState == null) {
            supportFragmentManager.beginTransaction()
                .replace(R.id.fragment_container, DashboardFragment())
                .commit()
        }
    }

    override fun onResume() {
        super.onResume()
        // Re-verify auth if returning from a login flow
        if (checkUserAuthentication()) {
            // Refresh UI state
        }
    }
}

/**
 * Note: This file assumes the existence of:
 * 1. R.layout.activity_main (containing BottomNavigationView and FrameLayout)
 * 2. LoginActivity class
 * 3. DashboardFragment class
 * 4. DashboardViewModel class
 * 5. R.id.nav_view, R.id.fragment_container, R.id.navigation_dashboard, etc.
 */