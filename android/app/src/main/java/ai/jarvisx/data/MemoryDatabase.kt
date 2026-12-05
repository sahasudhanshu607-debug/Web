package ai.jarvisx.data

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.TypeConverters
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import net.sqlcipher.database.SupportFactory
import java.security.SecureRandom
import android.util.Base64

@Entity(tableName = "entries")
data class Entry(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val text: String,
    val kind: String,
    val createdAt: Long = System.currentTimeMillis()
)

@Dao
interface EntryDao {
    @Query("SELECT * FROM entries ORDER BY createdAt DESC") suspend fun all(): List<Entry>
    @Insert suspend fun insert(entry: Entry)
    @Query("DELETE FROM entries WHERE id = :id") suspend fun delete(id: Long)
    @Query("DELETE FROM entries") suspend fun deleteAll()
}

@Database(entities = [Entry::class], version = 1, exportSchema = false)
abstract class MemoryDatabase : RoomDatabase() {
    abstract fun entries(): EntryDao

    companion object {
        @Volatile private var instance: MemoryDatabase? = null
        fun get(context: Context): MemoryDatabase = instance ?: synchronized(this) {
            instance ?: build(context.applicationContext).also { instance = it }
        }

        private fun build(context: Context): MemoryDatabase {
            val masterKey = MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
            val secrets = EncryptedSharedPreferences.create(
                context, "jarvis_db_key", masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
            val encoded = secrets.getString("passphrase", null) ?: ByteArray(32).also {
                SecureRandom().nextBytes(it)
            }.let { Base64.encodeToString(it, Base64.NO_WRAP) }
                .also { secrets.edit().putString("passphrase", it).apply() }
            val factory = SupportFactory(Base64.decode(encoded, Base64.NO_WRAP))
            return Room.databaseBuilder(context, MemoryDatabase::class.java, "jarvis_memory.db")
                .openHelperFactory(factory)
                .build()
        }
    }
}
