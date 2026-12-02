package ru.delivest.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

class PushFixtureReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (!RustoreTransport.fixtureEnabled()) return
    when (val operation = intent.getStringExtra("operation")) {
      "rotate", "unavailable", "restore" -> RustoreTransport.changeFixture(context, operation)
      "deliver" -> {
        val accepted = RustoreTransport.receive(context, mapOf(
          "notification_id" to intent.getStringExtra("id").orEmpty(),
          "url" to intent.getStringExtra("url").orEmpty(),
          "type" to intent.getStringExtra("type").orEmpty(),
          "session_id" to (intent.getStringExtra("session_id") ?: RustoreTransport.session(context)).orEmpty()
        ))
        Log.i("DelivestPushFixture", if (accepted) "Notification posted" else "Notification skipped")
        setResultCode(if (accepted) 1 else 0)
      }
    }
  }
}
