package ru.delivest.mobile

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import com.facebook.react.bridge.Promise
import ru.rustore.sdk.pushclient.RuStorePushClient

object RustoreTransport {
  private const val PREFS = "rustore_transport"
  private const val SEEN = "seen_notification_ids"
  private const val SESSION_PREFS = "stage_diagnostics"
  private const val SESSION = "push_session_id"
  private const val MAX_SEEN = 100

  fun initialize(application: Application) {
    if (enabled()) {
      RuStorePushClient.init(application = application, projectId = BuildConfig.PUSH_PROJECT_ID)
    }
  }

  fun getToken(promise: Promise) {
    if (!enabled()) {
      promise.resolve(null)
      return
    }

    RuStorePushClient.getToken()
      .addOnSuccessListener { token -> promise.resolve(token) }
      .addOnFailureListener { error -> promise.reject("push_token_failed", error) }
  }

  fun notificationsAllowed(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return false
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    return manager.areNotificationsEnabled()
  }

  fun setSession(editor: android.content.SharedPreferences.Editor, sessionId: String?) {
    if (sessionId == null) editor.remove(SESSION) else editor.putString(SESSION, sessionId)
  }

  fun matchesSession(context: Context, sessionId: String?): Boolean =
    sessionId != null && sessionId ==
      context.getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE).getString(SESSION, null)

  private fun enabled(): Boolean =
    BuildConfig.PUSH_PROJECT_ID.isNotBlank() && BuildConfig.REGISTRY_APP_ID.isNotBlank() &&
      !(BuildConfig.DEBUG && BuildConfig.API_URL.startsWith("http://127.0.0.1:"))

  @Synchronized
  fun acceptNotification(context: Context, id: String): Boolean {
    if (!id.matches(Regex("[A-Za-z0-9_-]{1,128}"))) return false
    val preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val seen = preferences.getString(SEEN, "").orEmpty().split('\n').filter { it.isNotBlank() }
    if (id in seen) return false
    return preferences.edit().putString(SEEN, (seen.takeLast(MAX_SEEN - 1) + id).joinToString("\n")).commit()
  }
}
