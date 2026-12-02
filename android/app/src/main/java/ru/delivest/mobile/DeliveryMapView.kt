package ru.delivest.mobile

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.RectF
import android.view.MotionEvent
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import org.maplibre.android.MapLibre
import org.maplibre.android.annotations.IconFactory
import org.maplibre.android.annotations.Marker
import org.maplibre.android.annotations.MarkerOptions
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapLibreMapOptions
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style

data class PickupMarker(val id: String, val location: LatLng)

class DeliveryMapPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(DeliveryLocationModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(DeliveryMapManager())
}

class DeliveryMapManager : SimpleViewManager<DeliveryMapView>() {
  override fun getName() = "DelivestDeliveryMap"

  override fun createViewInstance(context: ThemedReactContext) = DeliveryMapView(context)

  @ReactProp(name = "initialPoint")
  fun setInitialPoint(view: DeliveryMapView, point: ReadableMap?) {
    view.initialPoint = point?.toLatLng()
  }

  @ReactProp(name = "selectedPoint")
  fun setSelectedPoint(view: DeliveryMapView, point: ReadableMap?) {
    view.selectedPoint = point?.toLatLng()
  }

  @ReactProp(name = "interactive", defaultBoolean = true)
  fun setInteractive(view: DeliveryMapView, interactive: Boolean) {
    view.interactive = interactive
  }

  @ReactProp(name = "gesturesEnabled", defaultBoolean = true)
  fun setGesturesEnabled(view: DeliveryMapView, enabled: Boolean) {
    view.gesturesEnabled = enabled
  }

  @ReactProp(name = "pickupMarkers")
  fun setPickupMarkers(view: DeliveryMapView, markers: ReadableArray?) {
    view.pickupMarkers = if (markers == null) emptyList() else (0 until markers.size()).mapNotNull { index ->
      val marker = markers.getMap(index) ?: return@mapNotNull null
      val id = marker.getString("id") ?: return@mapNotNull null
      PickupMarker(id, marker.toLatLng())
    }
  }

  @ReactProp(name = "selectedBranchId")
  fun setSelectedBranch(view: DeliveryMapView, id: String?) {
    view.selectedBranchId = id
  }

  @ReactProp(name = "markerColor", customType = "Color")
  fun setMarkerColor(view: DeliveryMapView, color: Int?) {
    view.markerColor = color ?: Color.rgb(80, 10, 25)
  }

  @ReactProp(name = "topInset")
  fun setTopInset(view: DeliveryMapView, inset: Float) {
    view.topInset = inset
  }

  override fun onAfterUpdateTransaction(view: DeliveryMapView) {
    super.onAfterUpdateTransaction(view)
    view.updateSelection()
  }

  override fun onDropViewInstance(view: DeliveryMapView) {
    view.onHostDestroy()
    super.onDropViewInstance(view)
  }

  override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> = mapOf(
    "topDeliveryMapReady" to mapOf("registrationName" to "onDeliveryMapReady"),
    "topDeliveryMapError" to mapOf("registrationName" to "onDeliveryMapError"),
    "topDeliveryPointSelected" to mapOf("registrationName" to "onDeliveryPointSelected"),
    "topPickupBranchSelected" to mapOf("registrationName" to "onPickupBranchSelected"),
    "topDeliveryMapZoomChanged" to mapOf("registrationName" to "onDeliveryMapZoomChanged"),
  )

  private fun ReadableMap.toLatLng() = LatLng(getDouble("latitude"), getDouble("longitude"))
}

class DeliveryMapView(private val reactContext: ThemedReactContext) :
  FrameLayout(reactContext), LifecycleEventListener {
  var initialPoint: LatLng? = null
  var selectedPoint: LatLng? = null
  var interactive = true
  var gesturesEnabled = true
  var pickupMarkers: List<PickupMarker> = emptyList()
  var selectedBranchId: String? = null
  var markerColor = Color.rgb(80, 10, 25)
  var topInset = 0f
    set(value) {
      field = value
      updateAttributionMargins()
    }
  private val mapView = createMap(reactContext)
  private var map: MapLibreMap? = null
  private var cameraTarget: LatLng? = null
  private var cameraHasSelection = false
  private var cameraLocked = false
  private var renderedMarkers: Triple<List<PickupMarker>, String?, Int>? = null
  private val branchMarkers = mutableMapOf<Marker, String>()
  private var gestureStartedAt: LatLng? = null
  private var started = false
  private var resumed = false
  private var destroyed = false

  init {
    if (mapView == null) {
      post { emit("topDeliveryMapError") }
    } else {
      addView(mapView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
      reactContext.addLifecycleEventListener(this)
      mapView.addOnDidFailLoadingMapListener { emit("topDeliveryMapError") }
      mapView.getMapAsync(::initializeMap)
    }
  }

  private fun initializeMap(readyMap: MapLibreMap) {
    if (destroyed) return
    map = readyMap
    readyMap.uiSettings.setAttributionGravity(Gravity.TOP or Gravity.END)
    updateAttributionMargins()
    updateSelection()
    readyMap.setOnMarkerClickListener { marker ->
      branchMarkers[marker]?.let { branchId ->
        emit("topPickupBranchSelected", Arguments.createMap().apply { putString("id", branchId) })
      }
      true
    }
    readyMap.addOnMapClickListener { point ->
      if (!interactive) return@addOnMapClickListener false
      readyMap.moveCamera(CameraUpdateFactory.newLatLng(point))
      selectPoint(point)
      true
    }
    readyMap.addOnCameraMoveStartedListener { reason ->
      gestureStartedAt = if (interactive && reason == MapLibreMap.OnCameraMoveStartedListener.REASON_API_GESTURE) {
        readyMap.cameraPosition.target
      } else {
        null
      }
    }
    readyMap.addOnCameraIdleListener {
      if (interactive) emit("topDeliveryMapZoomChanged", Arguments.createMap().apply {
        putDouble("zoom", readyMap.cameraPosition.zoom)
      })
      val start = gestureStartedAt
      gestureStartedAt = null
      val target = readyMap.cameraPosition.target
      if (start != null && target != null && target != start) selectPoint(target)
    }
    readyMap.setStyle(Style.Builder().fromUri(STYLE_URL)) { emit("topDeliveryMapReady") }
  }

  private fun updateAttributionMargins() {
    val density = resources.displayMetrics.density
    val margin = (density * 12).toInt()
    val top = margin + (density * topInset).toInt()
    map?.uiSettings?.setAttributionMargins(margin, top, margin, margin)
  }

  private fun selectPoint(point: LatLng) {
    cameraTarget = point
    cameraHasSelection = true
    emit("topDeliveryPointSelected", Arguments.createMap().apply {
      putDouble("latitude", point.latitude)
      putDouble("longitude", point.longitude)
    })
  }

  private fun createMap(context: ThemedReactContext): MapView? =
    try {
      MapLibre.getInstance(context.applicationContext)
      MapView(context, MapLibreMapOptions.createFromAttributes(context, null).textureMode(true)).apply {
        onCreate(null)
      }
    } catch (_: RuntimeException) {
      null
    } catch (_: LinkageError) {
      null
    }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (!gesturesEnabled) return super.dispatchTouchEvent(event)
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> parent?.requestDisallowInterceptTouchEvent(true)
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
        parent?.requestDisallowInterceptTouchEvent(false)
    }
    return super.dispatchTouchEvent(event)
  }

  fun updateSelection() {
    val selected = selectedPoint
    val target = selected ?: initialPoint ?: DEFAULT_CENTER
    map?.let { readyMap ->
      readyMap.uiSettings.setAllGesturesEnabled(gesturesEnabled)
      updatePickupMarkers(readyMap)
      val hasSelection = selected != null
      val locked = !gesturesEnabled
      if (target != cameraTarget || hasSelection != cameraHasSelection || (hasSelection && locked != cameraLocked)) {
        val zoom = if (!hasSelection) 12.0 else if (interactive) maxOf(16.0, readyMap.cameraPosition.zoom) else 16.0
        val update = CameraUpdateFactory.newLatLngZoom(target, zoom)
        if (cameraTarget == null) readyMap.moveCamera(update) else readyMap.animateCamera(update)
        cameraTarget = target
        cameraHasSelection = hasSelection
        cameraLocked = locked
      }
    }
  }

  private fun updatePickupMarkers(readyMap: MapLibreMap) {
    val next = Triple(pickupMarkers, selectedBranchId, markerColor)
    if (renderedMarkers == next) return
    renderedMarkers = next
    branchMarkers.keys.forEach { readyMap.removeMarker(it) }
    branchMarkers.clear()
    if (pickupMarkers.isEmpty()) return
    val standard = pickupMarkerIcon(false)
    val selected = if (selectedBranchId != null) pickupMarkerIcon(true) else standard
    pickupMarkers.forEach { branch ->
      val icon = if (branch.id == selectedBranchId) selected else standard
      val marker = readyMap.addMarker(MarkerOptions().position(branch.location).icon(icon))
      branchMarkers[marker] = branch.id
    }
  }

  private fun pickupMarkerIcon(selected: Boolean): org.maplibre.android.annotations.Icon {
    val density = resources.displayMetrics.density
    val size = ((if (selected) 48 else 40) * density).toInt()
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    val center = size / 2f
    paint.color = Color.WHITE
    canvas.drawCircle(center, center, center - density, paint)
    if (selected) {
      paint.color = markerColor
      canvas.drawCircle(center, center, center - 3 * density, paint)
    }
    val shop = BitmapFactory.decodeResource(resources, R.drawable.pickup_shop)
    val half = 8 * density
    paint.colorFilter = PorterDuffColorFilter(if (selected) Color.WHITE else markerColor, PorterDuff.Mode.SRC_IN)
    canvas.drawBitmap(shop, null, RectF(center - half, center - half, center + half, center + half), paint)
    return IconFactory.getInstance(reactContext).fromBitmap(bitmap)
  }

  override fun onHostResume() {
    if (destroyed || resumed || mapView == null) return
    if (!started) {
      mapView.onStart()
      started = true
    }
    mapView.onResume()
    resumed = true
  }

  override fun onHostPause() {
    if (!resumed) return
    mapView?.onPause()
    resumed = false
  }

  override fun onHostDestroy() {
    if (destroyed) return
    onHostPause()
    if (started) mapView?.onStop()
    destroyed = true
    reactContext.removeLifecycleEventListener(this)
    mapView?.onDestroy()
  }

  private fun emit(eventName: String, data: WritableMap = Arguments.createMap()) {
    if (destroyed || id == View.NO_ID) return
    UIManagerHelper.getEventDispatcher(reactContext)?.dispatchEvent(
      DeliveryMapEvent(UIManagerHelper.getSurfaceId(this), id, eventName, data),
    )
  }

  private class DeliveryMapEvent(
    surfaceId: Int,
    viewTag: Int,
    private val name: String,
    private val data: WritableMap,
  ) : Event<DeliveryMapEvent>(surfaceId, viewTag) {
    override fun getEventName() = name
    override fun getEventData() = data
    override fun canCoalesce() = false
  }

  private companion object {
    const val STYLE_URL = "https://tiles.openfreemap.org/styles/liberty"
    val DEFAULT_CENTER = LatLng(55.7558, 37.6176)
  }
}
