package com.astralore.generated.data.repository

import com.astralore.generated.data.local.WorkoutDao
import com.astralore.generated.data.local.WorkoutEntity
import com.astralore.generated.data.local.UserDao
import com.astralore.generated.data.local.UserEntity
import kotlinx.coroutines.flow.Flow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Repository implementation for FitTrack.
 * Acts as the single source of truth for both User and Workout data.
 * Orchestrates data flow between the Room DAOs and the ViewModels.
 */
@Singleton
class WorkoutRepository @Inject constructor(
    private val workoutDao: WorkoutDao,
    private val userDao: UserDao
) {

    // --- User Operations ---

    /**
     * Retrieves the current user profile.
     * @param userId The unique identifier for the user.
     */
    fun getUserProfile(userId: String): Flow<UserEntity?> {
        return userDao.getUserById(userId)
    }

    /**
     * Registers a new user in the local database.
     * @param user The UserEntity containing registration details.
     * @return Boolean indicating success.
     */
    suspend fun registerUser(user: UserEntity): Boolean {
        return try {
            userDao.insertUser(user)
            true
        } catch (e: Exception) {
            false
        }
    }

    /**
     * Validates user credentials for login.
     * Note: In a production environment, passwords must be hashed.
     */
    suspend fun authenticateUser(username: String, pass: String): UserEntity? {
        return userDao.getUserByCredentials(username, pass)
    }

    /**
     * Updates user profile information (e.g., weight, height, goals).
     */
    suspend fun updateUserProfile(user: UserEntity) {
        userDao.updateUser(user)
    }

    // --- Workout Operations ---

    /**
     * Returns a stream of all workouts for a specific user.
     */
    fun getWorkoutsForUser(userId: String): Flow<List<WorkoutEntity>> {
        return workoutDao.getWorkoutsByUserId(userId)
    }

    /**
     * Logs a new workout session.
     * @param workout The WorkoutEntity containing type, duration, intensity, and timestamp.
     */
    suspend fun logWorkout(workout: WorkoutEntity) {
        workoutDao.insertWorkout(workout)
    }

    /**
     * Deletes a specific workout session.
     */
    suspend fun deleteWorkout(workoutId: Long) {
        workoutDao.deleteWorkoutById(workoutId)
    }

    /**
     * Retrieves workout statistics for progress visualization.
     * This is used by the Progress Charting component.
     * @param userId The user ID to filter by.
     */
    fun getWorkoutSummary(userId: String): Flow<List<WorkoutEntity>> {
        return workoutDao.getWorkoutsByUserId(userId)
    }

    /**
     * Calculates total active minutes for a specific date range.
     * Useful for dashboard summaries.
     */
    suspend fun getTotalDurationInRange(userId: String, startTime: Long, endTime: Long): Long {
        val workouts = workoutDao.getWorkoutsInRange(userId, startTime, endTime)
        return workouts.sumOf { it.durationMinutes }
    }
}