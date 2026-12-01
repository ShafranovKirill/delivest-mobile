package ru.delivest.mobile

import android.graphics.Color
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapLibreMapOptions
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.layers.CircleLayer
import org.maplibre.android.style.layers.PropertyFactory
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.Point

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

  @ReactProp(name = "markerColor", customType = "Color")
  fun setMarkerColor(view: DeliveryMapView, color: Int?) {
    view.markerColor = color ?: Color.rgb(98, 61, 176)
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
  )

  private fun ReadableMap.toLatLng() = LatLng(getDouble("latitude"), getDouble("longitude"))
}

class DeliveryMapView(private val reactContext: ThemedReactContext) :
  FrameLayout(reactContext), LifecycleEventListener {
  var initialPoint: LatLng? = null
  var selectedPoint: LatLng? = null
  var markerColor: Int = Color.rgb(98, 61, 176)

  private val mapView = createMap(reactContext)
  private var map: MapLibreMap? = null
  private var source: GeoJsonSource? = null
  private var marker: CircleLayer? = null
  private var cameraTarget: LatLng? = null
  private var cameraHasSelection = false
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
    updateSelection()
    readyMap.addOnMapClickListener { point ->
      emit("topDeliveryPointSelected", Arguments.createMap().apply {
        putDouble("latitude", point.latitude)
        putDouble("longitude", point.longitude)
      })
      true
    }
    readyMap.setStyle(Style.Builder().fromUri(STYLE_URL)) { style ->
      if (destroyed) return@setStyle
      val selected = GeoJsonSource(SELECTION_SOURCE)
      selected.setGeoJson(FeatureCollection.fromFeatures(emptyList()))
      style.addSource(selected)
      val selectionMarker = CircleLayer("delivery-selection", SELECTION_SOURCE).withProperties(
        PropertyFactory.circleRadius(9f),
        PropertyFactory.circleStrokeWidth(3f),
        PropertyFactory.circleStrokeColor(Color.WHITE),
      )
      style.addLayer(selectionMarker)
      source = selected
      marker = selectionMarker
      updateSelection()
      emit("topDeliveryMapReady")
    }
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
      val hasSelection = selected != null
      if (target != cameraTarget || hasSelection != cameraHasSelection) {
        val zoom = if (hasSelection) maxOf(16.0, readyMap.cameraPosition.zoom) else 12.0
        val update = CameraUpdateFactory.newLatLngZoom(target, zoom)
        if (cameraTarget == null) readyMap.moveCamera(update) else readyMap.animateCamera(update)
        cameraTarget = target
        cameraHasSelection = hasSelection
      }
    }
    marker?.setProperties(PropertyFactory.circleColor(markerColor))
    source?.let { layerSource ->
      if (selected == null) layerSource.setGeoJson(FeatureCollection.fromFeatures(emptyList()))
      else layerSource.setGeoJson(Point.fromLngLat(selected.longitude, selected.latitude))
    }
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
    const val SELECTION_SOURCE = "delivery-selection-source"
    val DEFAULT_CENTER = LatLng(55.7558, 37.6176)
  }
}
