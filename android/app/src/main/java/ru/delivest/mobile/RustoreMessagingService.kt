package ru.delivest.mobile

import ru.rustore.sdk.pushclient.messaging.model.RemoteMessage
import ru.rustore.sdk.pushclient.messaging.service.RuStoreMessagingService

class RustoreMessagingService : RuStoreMessagingService() {
  override fun onNewToken(token: String) {
    RustoreTransport.tokenChanged(this)
  }

  override fun onMessageReceived(message: RemoteMessage) {
    RustoreTransport.receive(this, message.data)
  }
}
