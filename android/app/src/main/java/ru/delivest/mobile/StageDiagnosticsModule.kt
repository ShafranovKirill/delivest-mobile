package ru.delivest.mobile

import android.app.NotificationManager
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.CookieManager
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.security.KeyStore
import java.util.UUID
import org.json.JSONObject
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class StageDiagnosticsPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(StageDiagnosticsModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

class StageDiagnosticsModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {

  private val preferences = context.getSharedPreferences("stage_diagnostics", Context.MODE_PRIVATE)
  private val alias = "delivest.stage.diagnostics.v1"

  override fun getName() = "StageDiagnostics"

  @ReactMethod
  fun uuid(promise: Promise) = promise.resolve(UUID.randomUUID().toString())

  @ReactMethod
  fun installationId(promise: Promise) = safely(promise) {
    preferences.getString("installation", null) ?: UUID.randomUUID().toString().also {
      check(preferences.edit().putString("installation", it).commit())
    }
  }

  @ReactMethod
  fun read(name: String, promise: Promise) = safely(promise) {
    val value = preferences.getString("sealed_$name", null) ?: return@safely null
    val ciphertext = Base64.decode(value, Base64.NO_WRAP)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, ciphertext.copyOfRange(0, 12)))
    cipher.updateAAD(name.toByteArray())
    cipher.doFinal(ciphertext.copyOfRange(12, ciphertext.size)).decodeToString()
  }

  @ReactMethod
  fun write(name: String, value: String?, promise: Promise) = safely(promise) {
    val edit = preferences.edit()
    if (value == null) {
      edit.remove("sealed_$name")
    } else {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, key())
      cipher.updateAAD(name.toByteArray())
      val sealed = cipher.iv + cipher.doFinal(value.toByteArray())
      edit.putString("sealed_$name", Base64.encodeToString(sealed, Base64.NO_WRAP))
    }
    if (name.endsWith("/session")) {
      val state = value?.let(::JSONObject)
      val sessionId = state?.takeUnless { it.optBoolean("logout") }
        ?.optString("refresh")?.substringBefore('.')?.takeIf { it.isNotBlank() }
      RustoreTransport.setSession(edit, sessionId)
    }
    check(edit.commit())
    null
  }

  @ReactMethod
  fun clearCookies(promise: Promise) {
    com.facebook.react.bridge.UiThreadUtil.runOnUiThread {
      val cookies = CookieManager.getInstance()
      cookies.removeAllCookies {
        cookies.flush()
        promise.resolve(null)
      }
    }
  }

  @ReactMethod
  fun pushToken(promise: Promise) = RustoreTransport.getToken(promise)

  @ReactMethod
  fun notificationsAllowed(promise: Promise) = safely(promise) {
    context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
  }

  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(alias, null) as? SecretKey)?.let { return it }
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
      init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .build())
      generateKey()
    }
  }

  private fun safely(promise: Promise, function: () -> Any?) {
    try {
      promise.resolve(function())
    } catch (error: Exception) {
      promise.reject("diagnostics_native_error", "Не удалось выполнить операцию на устройстве.")
    }
  }
}
