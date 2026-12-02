package ru.delivest.mobile

import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    RustoreTransport.notificationTap(this, intent)
    super.onCreate(savedInstanceState)
  }

  override fun onNewIntent(intent: Intent) {
    RustoreTransport.notificationTap(this, intent)
    super.onNewIntent(intent)
  }

  override fun getMainComponentName(): String = "Delivest"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      object : DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled) {
        override fun getLaunchOptions(): Bundle = Bundle().apply {
          putString("appId", BuildConfig.PROFILE_ID)
          putString("environment", BuildConfig.PROFILE_ENVIRONMENT)
          putString("displayName", getString(R.string.app_name))
          putString("apiUrl", BuildConfig.API_URL)
          putString("registryAppId", BuildConfig.REGISTRY_APP_ID)
          putBoolean("diagnostics", BuildConfig.STAGE_DIAGNOSTICS)
          putInt("versionCode", BuildConfig.VERSION_CODE)
          putString("linkHost", BuildConfig.LINK_HOST)
          putString("pushProjectId", BuildConfig.PUSH_PROJECT_ID)
          putString("background", BuildConfig.THEME_BACKGROUND)
          putString("primary", BuildConfig.THEME_PRIMARY)
          putString("textColor", BuildConfig.THEME_TEXT)
        }
      }
}
