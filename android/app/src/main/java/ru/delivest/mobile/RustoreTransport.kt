package ru.delivest.mobile

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import com.facebook.react.bridge.Promise
import java.util.UUID
import ru.rustore.sdk.pushclient.RuStorePushClient

object RustoreTransport {
  private const val PREFS = "rustore_transport"
  private const val SEEN = "seen_notification_ids"
  private const val MAX_SEEN = 100
  private const val SESSION_PREFS = "stage_diagnostics"
  private const val SESSION = "push_session_id"
  private const val TAP_SESSION = "ru.delivest.mobile.PUSH_SESSION"
  private const val FIXTURE_TOKEN = "fixture_token"
  private const val FIXTURE_UNAVAILABLE = "fixture_unavailable"
  private const val CHANNEL_ID = "delivest_updates"

  private val notificationId = Regex("[A-Za-z0-9_-]{1,128}")
  private const val UUID_PATH = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
  private val campaignPath = Regex("/mobile/campaign/$UUID_PATH", RegexOption.IGNORE_CASE)
  private val orderPath = Regex("/mobile/orders/[a-z0-9_-]+/$UUID_PATH/?", RegexOption.IGNORE_CASE)

  fun initialize(application: Application) {
    channel(application)
    if (enabled() && !fixtureEnabled()) {
      RuStorePushClient.init(application = application, projectId = BuildConfig.PUSH_PROJECT_ID)
    }
  }

  fun getToken(context: Context, promise: Promise) {
    if (!enabled()) {
      promise.resolve(null)
      return
    }

    if (fixtureEnabled()) {
      promise.resolve(fixtureToken(context))
      return
    }

    RuStorePushClient.getToken()
      .addOnSuccessListener { token -> promise.resolve(token) }
      .addOnFailureListener { error -> promise.reject("push_token_failed", error) }
  }

  fun tokenChanged(context: Context) {
    val application = context.applicationContext as MainApplication
    application.reactHost.currentReactContext?.emitDeviceEvent("delivestPushTokenChanged", null)
  }

  fun notificationsAllowed(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return false

    val manager = manager(context)
    return manager.areNotificationsEnabled() &&
      (Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
        manager.getNotificationChannel(CHANNEL_ID)?.importance != NotificationManager.IMPORTANCE_NONE)
  }

  @Synchronized
  fun commitSession(context: Context, editor: SharedPreferences.Editor, sessionId: String?) {
    val previous = session(context)
    if (sessionId == null) editor.remove(SESSION) else editor.putString(SESSION, sessionId)
    check(editor.commit())
    if (previous != sessionId) manager(context).cancelAll()
  }

  fun clearSession(context: Context) =
    commitSession(context, context.getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE).edit(), null)

  fun session(context: Context): String? =
    context.getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE).getString(SESSION, null)

  @Synchronized
  fun notificationTap(context: Context, intent: Intent) {
    if (intent.hasExtra(TAP_SESSION) && !matchesSession(context, intent.getStringExtra(TAP_SESSION))) {
      intent.data = null
    }
  }

  @Synchronized
  fun receive(context: Context, data: Map<String, String>): Boolean {
    val id = data["notification_id"]?.takeIf(notificationId::matches) ?: return false
    val currentSession = data["session_id"] ?: return false
    if (!matchesSession(context, currentSession) || !notificationsAllowed(context)) return false
    val link = allowedLink(data["url"] ?: return false, data["type"]) ?: return false

    val preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val seen = preferences.getString(SEEN, "").orEmpty().split('\n').filter { it.isNotBlank() }
    if (id in seen) return false

    val intent = Intent(context, MainActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      setData(link)
      putExtra(TAP_SESSION, currentSession)
      flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val pendingIntent = PendingIntent.getActivity(context, id.hashCode(), intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val notification = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.stage_icon)
      .setContentTitle(context.getString(R.string.app_name))
      .setContentText("У вас новое уведомление")
      .setContentIntent(pendingIntent)
      .setAutoCancel(true)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .build()

    val recent = (seen.takeLast(MAX_SEEN - 1) + id).joinToString("\n")
    if (!preferences.edit().putString(SEEN, recent).commit()) return false
    manager(context).notify(id, 0, notification)
    return true
  }

  private fun allowedLink(raw: String, type: String?): Uri? {
    if (raw.length > 2048) return null
    val uri = Uri.parse(raw)
    if (uri.scheme != "https" || uri.host != BuildConfig.LINK_HOST || uri.userInfo != null ||
      uri.port !in listOf(-1, 443) || uri.encodedQuery != null || uri.encodedFragment != null) return null
    val path = uri.encodedPath ?: return null
    return when (type) {
      "marketing" -> uri.takeIf { campaignPath.matches(path) }
      "order_status" -> uri.takeIf { orderPath.matches(path) }
      else -> null
    }
  }

  private fun matchesSession(context: Context, sessionId: String?): Boolean =
    sessionId != null && sessionId == session(context)

  private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

  private fun channel(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager(context).createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Delivest", NotificationManager.IMPORTANCE_DEFAULT).apply {
          lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        }
      )
    }
  }

  private fun enabled(): Boolean =
    BuildConfig.PUSH_PROJECT_ID.isNotBlank() && BuildConfig.REGISTRY_APP_ID.isNotBlank()

  fun fixtureEnabled(): Boolean =
    enabled() && BuildConfig.DEBUG && BuildConfig.PROFILE_ENVIRONMENT == "test" &&
      BuildConfig.API_URL.startsWith("http://127.0.0.1:")

  @Synchronized
  private fun fixtureToken(context: Context): String? {
    val preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (preferences.getBoolean(FIXTURE_UNAVAILABLE, false)) return null
    return preferences.getString(FIXTURE_TOKEN, null) ?: "fixture-${UUID.randomUUID()}".also {
      check(preferences.edit().putString(FIXTURE_TOKEN, it).commit())
    }
  }

  @Synchronized
  fun changeFixture(context: Context, operation: String) {
    check(fixtureEnabled())
    val edit = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
    if (operation == "rotate") edit.remove(FIXTURE_TOKEN)
    check(edit.putBoolean(FIXTURE_UNAVAILABLE, operation == "unavailable").commit())
    tokenChanged(context)
  }
}
