package com.astralore.generated.data.local

import androidx.room.Database
import androidx.room.RoomDatabase
import androidx.room.TypeConverters
import com.astralore.generated.data.local.dao.UserDao
import com.astralore.generated.data.local.dao.WorkoutDao
import com.astralore.generated.data.model.User
import com.astralore.generated.data.model.Workout
import com.astralore.generated.data.model.Intensity

@Database(
    entities = [
        User::class,
        Workout::class
    ],
    version = 1,
    exportSchema = false
)
@TypeConverters(Converters::class)
abstract class AppDatabase : RoomDatabase() {

    abstract fun userDao(): UserDao

    abstract fun workoutDao(): WorkoutDao

    companion object {
        @Volatile
        private var INSTANCE: AppDatabase? = null

        fun getDatabase(context: android.content.Context): AppDatabase {
            return INSTANCE ?: synchronized(this) {
                val instance = androidx.room.Room.databaseBuilder(
                    context.applicationContext,
                    AppDatabase::class.java,
                    "fittrack_database"
                )
                .fallbackToDestructiveMigration()
                .build()
                INSTANCE = instance
                instance
            }
        }
    }
}

/**
 * TypeConverters for handling complex types like Enums or Date objects in Room.
 */
class Converters {
    @androidx.room.TypeConverter
    fun fromIntensity(value: Intensity): String {
        return value.name
    }

    @androidx.room.TypeConverter
    fun toIntensity(value: String): Intensity {
        return Intensity.valueOf(value)
    }

    @androidx.room.TypeConverter
    fun fromTimestamp(value: Long?): java.util.Date? {
        return value?.let { java.util.Date(it) }
    }

    @androidx.room.TypeConverter
    fun dateToTimestamp(date: java.util.Date?): Long? {
        return date?.time
    }
}