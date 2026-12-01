package ru.delivest.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class DeliveryLocationModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  private val main = Handler(Looper.getMainLooper())

  override fun getName() = "DelivestDeliveryLocation"

  @ReactMethod
  fun currentPoint(promise: Promise) {
    main.post { locate(promise) }
  }

  @SuppressLint("MissingPermission")
  private fun locate(promise: Promise) {
    val precise = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)
    if (!precise && !hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION)) {
      promise.reject("permission_denied", "Не разрешён доступ к местоположению.")
      return
    }

    val manager = context.getSystemService(LocationManager::class.java)
    if (manager == null) {
      promise.reject("location_unavailable", "Местоположение недоступно.")
      return
    }
    val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
      .filter { it != LocationManager.GPS_PROVIDER || precise }
      .filter { manager.isProviderEnabled(it) }
    if (providers.isEmpty()) {
      promise.reject("location_unavailable", "Местоположение недоступно.")
      return
    }

    val cached = providers.mapNotNull { provider ->
      try {
        manager.getLastKnownLocation(provider)
      } catch (_: SecurityException) {
        null
      } catch (_: IllegalArgumentException) {
        null
      }
    }.filter {
      it.hasAccuracy() && it.accuracy <= 2_000 &&
        SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos <= 30_000_000_000L
    }.minByOrNull { it.accuracy }
    if (cached != null) {
      promise.resolve(point(cached))
      return
    }

    var completed = false
    var activeProviders = 0
    lateinit var timeout: Runnable
    val listener = object : LocationListener {
      fun finish(location: Location?) {
        if (completed) return
        completed = true
        main.removeCallbacks(timeout)
        try {
          manager.removeUpdates(this)
        } catch (_: SecurityException) {
          // Permission may have changed while the provider was active.
        }
        if (location != null) promise.resolve(point(location))
        else promise.reject("location_unavailable", "Местоположение недоступно.")
      }

      override fun onLocationChanged(location: Location) = finish(location)
      override fun onProviderEnabled(provider: String) = Unit
      override fun onProviderDisabled(provider: String) = Unit
      @Deprecated("Retained for Android versions below 30")
      override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    }
    timeout = Runnable { listener.finish(null) }
    for (provider in providers) {
      try {
        manager.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper())
        activeProviders++
      } catch (_: SecurityException) {
        // The permission can be revoked while the request is starting.
      } catch (_: IllegalArgumentException) {
        // Some devices do not expose the network provider.
      }
    }
    if (activeProviders == 0) listener.finish(null)
    else main.postDelayed(timeout, 12_000)
  }

  private fun hasPermission(permission: String) =
    context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  private fun point(location: Location) = Arguments.createMap().apply {
    putDouble("latitude", location.latitude)
    putDouble("longitude", location.longitude)
  }
}
