package ai.jarvisx

import android.app.Application
import net.sqlcipher.database.SQLiteDatabase

class JarvisApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        SQLiteDatabase.loadLibs(this)
    }
}
