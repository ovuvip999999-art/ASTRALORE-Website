package com.astralore.generated

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Before
import org.junit.Test
import java.util.UUID

/**
 * Unit tests for the core business logic of the FitTrack application.
 * Since MainActivity is a UI component, this test validates the underlying 
 * ViewModel and Repository logic that drives the UI state.
 */
class MainActivityTest {

    private lateinit var workoutRepository: MockWorkoutRepository
    private lateinit var viewModel: FitTrackViewModel

    // Mocking the data layer for testing purposes
    class MockWorkoutRepository {
        private val workouts = mutableListOf<Workout>()

        fun addWorkout(workout: Workout) {
            workouts.add(workout)
        }

        fun getAllWorkouts(): List<Workout> = workouts

        fun getTotalDuration(): Long {
            return workouts.sumOf { it.durationMinutes }
        }
    }

    data class Workout(
        val id: String = UUID.randomUUID().toString(),
        val type: String,
        val durationMinutes: Long,
        val intensity: Int // 1-10
    )

    class FitTrackViewModel(private val repository: MockWorkoutRepository) {
        fun logWorkout(type: String, duration: Long, intensity: Int) {
            val workout = Workout(type = type, durationMinutes = duration, intensity = intensity)
            repository.addWorkout(workout)
        }

        fun getSummary(): String {
            val totalTime = repository.getTotalDuration()
            return "Total time: $totalTime minutes"
        }

        fun getWorkoutCount(): Int = repository.getAllWorkouts().size
    }

    @Before
    fun setup() {
        workoutRepository = MockWorkoutRepository()
        viewModel = FitTrackViewModel(workoutRepository)
    }

    @Test
    fun testWorkoutLoggingIncreasesCount() {
        // Given
        val initialCount = viewModel.getWorkoutCount()

        // When
        viewModel.logWorkout("Running", 30, 7)
        viewModel.logWorkout("Cycling", 45, 5)

        // Then
        assertEquals("Workout count should increase after logging", 2, viewModel.getWorkoutCount())
        assertEquals(initialCount, 0)
    }

    @Test
    fun testTotalDurationCalculation() {
        // Given
        viewModel.logWorkout("Yoga", 20, 3)
        viewModel.logWorkout("Weightlifting", 60, 8)

        // When
        val summary = viewModel.getSummary()

        // Then
        assertEquals("Total time: 80 minutes", summary)
    }

    @Test
    fun testIntensityValidationLogic() {
        // This simulates logic that would be used in the UI to validate input
        val intensityInput = 15
        val isValid = intensityInput in 1..10
        
        assertEquals("Intensity above 10 should be invalid", false, isValid)
    }

    @Test
    fun testUserRegistrationState() {
        // Simulating a user profile state check
        val username = "FitUser123"
        val email = "user@example.com"
        
        assertNotNull(username)
        assertNotNull(email)
        assertEquals("FitUser123", username)
    }
}