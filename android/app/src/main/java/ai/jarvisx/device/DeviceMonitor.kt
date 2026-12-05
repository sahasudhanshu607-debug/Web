package ai.jarvisx.device

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.Debug
import android.os.Environment
import android.os.StatFs
import java.util.Locale

data class DeviceSnapshot(
    val processor: String,
    val architecture: String,
    val ramUsed: Long,
    val ramTotal: Long,
    val appPss: Long,
    val storageUsed: Long,
    val storageTotal: Long,
    val batteryPercent: Int,
    val batteryTempC: Float,
    val cpuAppPercent: Int,
    val gpu: String = "Not exposed by Android for regular apps"
)

object DeviceMonitor {
    fun read(context: Context, previousCpuMs: Long, previousWallMs: Long): DeviceSnapshot {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val memory = ActivityManager.MemoryInfo().also(am::getMemoryInfo)
        val stat = StatFs(Environment.getDataDirectory().path)
        val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = battery?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = battery?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val temp = battery?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1) ?: -1
        val cpuNow = android.os.Process.getElapsedCpuTime()
        val wallNow = android.os.SystemClock.elapsedRealtime()
        val deltaWall = (wallNow - previousWallMs).coerceAtLeast(1L)
        val deltaCpu = (cpuNow - previousCpuMs).coerceAtLeast(0L)
        val cpu = if (previousWallMs == 0L) 0 else ((deltaCpu * 100L) / deltaWall).coerceIn(0L, 100L).toInt()
        val processMemory = Debug.MemoryInfo().also { Debug.getMemoryInfo(it) }.totalPss.toLong()
        return DeviceSnapshot(
            processor = (Build.HARDWARE ?: Build.BOARD).ifBlank { "Unknown processor" },
            architecture = Build.SUPPORTED_ABIS.joinToString().ifBlank { "Unknown" },
            ramUsed = (memory.totalMem - memory.availMem).coerceAtLeast(0L),
            ramTotal = memory.totalMem,
            appPss = processMemory,
            storageUsed = (stat.totalBytes - stat.availableBytes).coerceAtLeast(0L),
            storageTotal = stat.totalBytes,
            batteryPercent = if (level >= 0 && scale > 0) level * 100 / scale else -1,
            batteryTempC = if (temp >= 0) temp / 10f else Float.NaN,
            cpuAppPercent = cpu,
            gpu = "Not exposed by Android for regular apps"
        )
    }

    fun cpuBaseline(): Pair<Long, Long> =
        android.os.Process.getElapsedCpuTime() to android.os.SystemClock.elapsedRealtime()

    fun formatBytes(bytes: Long): String {
        val units = arrayOf("B", "KB", "MB", "GB", "TB")
        var value = bytes.toDouble()
        var index = 0
        while (value >= 1024 && index < units.lastIndex) { value /= 1024; index++ }
        return String.format(Locale.getDefault(), "%.1f %s", value, units[index])
    }
}
