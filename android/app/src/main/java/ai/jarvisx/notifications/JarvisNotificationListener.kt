package ai.jarvisx.notifications

import android.service.notification.NotificationListenerService

/**
 * The service is intentionally passive: Android only binds after the user explicitly
 * enables Notification access in system settings. It does not read or upload content.
 * Notification reading is not enabled in this first stage.
 */
class JarvisNotificationListener : NotificationListenerService()
