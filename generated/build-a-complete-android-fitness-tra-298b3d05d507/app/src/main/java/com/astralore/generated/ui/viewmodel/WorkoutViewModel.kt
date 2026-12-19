package com.astralore.generated.ui.viewmodel

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.astralore.generated.data.model.WorkoutSession
import com.astralore.generated.data.model.WorkoutType
import com.astralore.generated.data.repository.WorkoutRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * ViewModel responsible for managing workout-related UI state and business logic.
 * Implements MVVM pattern to bridge the Repository and the View layer.
 */
class WorkoutViewModel(
    private val repository: WorkoutRepository
) : ViewModel() {

    // UI State for the list of workouts
    private val _workouts = MutableStateFlow<List<WorkoutSession>>(emptyList())
    val workouts: StateFlow<List<WorkoutSession>> = _workouts.asStateFlow()

    // UI State for loading indicators
    private val _isLoading = MutableStateFlow(false)
    val isLoading: StateFlow<Boolean> = _isLoading.asStateFlow()

    // UI State for error messages
    private val _errorMessage = MutableLiveData<String?>()
    val errorMessage: LiveData<String?> = _errorMessage

    // UI State for the currently selected user profile ID
    private val _currentUserId = MutableStateFlow<String?>(null)
    val currentUserId: StateFlow<String?> = _currentUserId.asStateFlow()

    init {
        // Initial data load would typically happen after user authentication
    }

    /**
     * Sets the active user context for data filtering.
     */
    fun setUserId(userId: String) {
        _currentUserId.value = userId
        loadWorkouts(userId)
    }

    /**
     * Fetches all workout sessions for the current user from the repository.
     */
    fun loadWorkouts(userId: String) {
        viewModelScope.launch {
            _isLoading.value = true
            try {
                val result = repository.getWorkoutsForUser(userId)
                _workouts.value = result
            } catch (e: Exception) {
                _errorMessage.postValue("Failed to load workouts: ${e.localizedMessage}")
            } finally {
                _isLoading.value = false
            }
        }
    }

    /**
     * Adds a new workout session.
     * @param type The type of workout (e.g., RUNNING, CYCLING, STRENGTH)
     * @param durationMinutes Duration in minutes
     * @param intensity Intensity level (1-10)
     */
    fun addWorkout(
        type: WorkoutType,
        durationMinutes: Int,
        intensity: Int
    ) {
        val userId = _currentUserId.value ?: return
        
        viewModelScope.launch {
            _isLoading.value = true
            try {
                val newSession = WorkoutSession(
                    userId = userId,
                    type = type,
                    durationMinutes = durationMinutes,
                    intensity = intensity,
                    timestamp = System.currentTimeMillis()
                )
                repository.insertWorkout(newSession)
                // Refresh the list after successful insertion
                loadWorkouts(userId)
            } catch (e: Exception) {
                _errorMessage.postValue("Failed to save workout: ${e.localizedMessage}")
            } finally {
                _isLoading.value = false
            }
        }
    }

    /**
     * Deletes a specific workout session.
     */
    fun deleteWorkout(workoutId: Long) {
        val userId = _currentUserId.value ?: return
        viewModelScope.launch {
            try {
                repository.deleteWorkout(workoutId)
                loadWorkouts(userId)
            } catch (e: Exception) {
                _errorMessage.postValue("Failed to delete workout")
            }
        }
    }

    /**
     * Calculates total active minutes for the current user for progress charts.
     */
    fun getTotalActiveMinutes(): Int {
        return _workouts.value.sumOf { it.durationMinutes }
    }

    /**
     * Calculates average intensity for the current user.
     */
    fun getAverageIntensity(): Double {
        val currentWorkouts = _workouts.value
        if (currentWorkouts.isEmpty()) return 0.0
        return currentWorkouts.map { it.intensity }.average()
    }

    /**
     * Clears error messages after they have been consumed by the UI.
     */
    fun clearError() {
        _errorMessage.value = null
    }

    override fun onCleared() {
        super.onCleared()
        // Cleanup resources if necessary
    }
}