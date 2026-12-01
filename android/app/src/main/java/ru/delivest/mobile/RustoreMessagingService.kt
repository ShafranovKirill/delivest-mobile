package ru.delivest.mobile

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import ru.rustore.sdk.pushclient.messaging.model.RemoteMessage
import ru.rustore.sdk.pushclient.messaging.service.RuStoreMessagingService

class RustoreMessagingService : RuStoreMessagingService() {
  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    val id = data["notification_id"] ?: return
    val url = data["url"] ?: return
    val type = data["type"] ?: return
    if (type !in setOf("order_status", "marketing")) return
    if (!RustoreTransport.matchesSession(this, data["session_id"])) return
    if (!RustoreTransport.notificationsAllowed(this)) return

    val link = allowedLink(url, type) ?: return
    if (!RustoreTransport.acceptNotification(this, id)) return

    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Delivest", NotificationManager.IMPORTANCE_DEFAULT).apply {
        lockscreenVisibility = android.app.Notification.VISIBILITY_PRIVATE
      })
    }

    val intent = Intent(this, MainActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      setData(link)
      flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val pendingIntent = PendingIntent.getActivity(this, id.hashCode(), intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val notification = NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.drawable.stage_icon)
      .setContentTitle(getString(R.string.app_name))
      .setContentText("У вас новое уведомление")
      .setContentIntent(pendingIntent)
      .setAutoCancel(true)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .build()
    manager.notify(id.hashCode(), notification)
  }

  private fun allowedLink(raw: String, type: String): Uri? {
    if (raw.length > 2048) return null
    val uri = Uri.parse(raw)
    if (uri.scheme != "https" || uri.host != BuildConfig.LINK_HOST ||
      uri.userInfo != null || uri.port !in listOf(-1, 443)) return null
    if (type == "marketing" &&
      (uri.path?.matches(Regex("/mobile/campaign/[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")) != true ||
        uri.query != null || uri.fragment != null)) return null
    return uri
  }

  companion object {
    private const val CHANNEL_ID = "delivest_updates"
  }
}
