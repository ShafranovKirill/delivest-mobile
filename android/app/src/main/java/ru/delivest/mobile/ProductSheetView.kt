package ru.delivest.mobile

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.animation.DecelerateInterpolator
import android.widget.ScrollView
import androidx.core.view.children
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.uimanager.events.Event
import com.facebook.react.uimanager.events.NativeGestureUtil
import com.facebook.react.views.view.ReactViewGroup
import com.facebook.react.views.view.ReactViewManager
import kotlin.math.abs

class ProductSheetPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = emptyList()
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(ProductSheetManager())
}

private class ProductSheetManager : ReactViewManager() {
  override fun getName() = "DelivestProductSheet"
  override fun createViewInstance(context: ThemedReactContext) = ProductSheetView(context)
  override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> =
    mapOf("topProductSheetDismiss" to mapOf("registrationName" to "onProductSheetDismiss"))
}

private class ProductSheetView(private val reactContext: ThemedReactContext) : ReactViewGroup(reactContext) {
  // The modal supplies two direct native children, the tappable backdrop and the sheet.
  private val sheet get() = getChildAt(1)
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private val flingSpeed = resources.displayMetrics.density * 650
  private var pointerId = -1
  private var downX = 0f
  private var downY = 0f
  private var startOffset = 0f
  private var canDrag = false
  private var dragging = false
  private var velocity: VelocityTracker? = null
  private var settleAnimation: ValueAnimator? = null

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    val panel = sheet ?: return super.dispatchTouchEvent(event)
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> beginTouch(event, panel)
      MotionEvent.ACTION_MOVE -> if (move(event, panel)) return true
      MotionEvent.ACTION_POINTER_UP -> if (event.getPointerId(event.actionIndex) == pointerId) {
        if (finishTouch(event, panel, cancelled = true)) return true
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (
        finishTouch(event, panel, cancelled = event.actionMasked == MotionEvent.ACTION_CANCEL)
      ) return true
    }
    return dragging || super.dispatchTouchEvent(event)
  }

  private fun beginTouch(event: MotionEvent, panel: View) {
    velocity?.recycle()
    velocity = null
    dragging = false
    val insideSheet = event.y >= panel.top + panel.translationY && panel.height > 0
    val scroll = panel.childrenScrollView()
    val scrollPosition = IntArray(2)
    scroll?.getLocationOnScreen(scrollPosition)
    val onScrolledContent = scroll != null && scroll.canScrollVertically(-1) &&
      event.rawY >= scrollPosition[1] && event.rawY < scrollPosition[1] + scroll.height
    canDrag = insideSheet && (!onScrolledContent || panel.translationY > 0f)
    if (!canDrag) return

    settleAnimation?.cancel()
    pointerId = event.getPointerId(0)
    downX = event.x
    downY = event.y
    startOffset = panel.translationY
    velocity = VelocityTracker.obtain().also { it.addMovement(event) }
  }

  private fun move(event: MotionEvent, panel: View): Boolean {
    val pointer = event.findPointerIndex(pointerId)
    if ((!canDrag && !dragging) || pointer < 0) return dragging
    val dy = event.getY(pointer) - downY
    if (!dragging) {
      val dx = event.getX(pointer) - downX
      if (abs(dy) <= touchSlop && abs(dx) <= touchSlop) return false
      if (abs(dx) >= abs(dy) || (dy < 0 && startOffset == 0f)) {
        canDrag = false
        return false
      }
      val cancel = MotionEvent.obtain(event)
      cancel.action = MotionEvent.ACTION_CANCEL
      super.dispatchTouchEvent(cancel)
      cancel.recycle()
      NativeGestureUtil.notifyNativeGestureStarted(this, event)
      dragging = true
    }

    velocity?.addMovement(event)
    setOffset(panel, startOffset + dy)
    return true
  }

  private fun finishTouch(event: MotionEvent, panel: View, cancelled: Boolean): Boolean {
    val wasDragging = dragging
    dragging = false
    canDrag = false
    val tracker = velocity
    velocity = null
    tracker?.addMovement(event)
    tracker?.computeCurrentVelocity(1000)
    val speed = tracker?.getYVelocity(pointerId) ?: 0f
    tracker?.recycle()
    pointerId = -1
    if (wasDragging) NativeGestureUtil.notifyNativeGestureEnded(this, event)
    if (wasDragging || (tracker != null && panel.translationY > 0f)) {
      val offset = panel.translationY
      val dismiss = wasDragging && !cancelled &&
        ((speed > flingSpeed && offset > 2 * touchSlop) ||
          (speed >= -flingSpeed && offset >= panel.height * 0.30f))
      settle(panel, dismiss)
    }
    return wasDragging
  }

  private fun setOffset(panel: View, offset: Float) {
    if (panel.height == 0) return
    panel.translationY = offset.coerceIn(0f, panel.height.toFloat())
    getChildAt(0)?.alpha = 1f - panel.translationY / panel.height
  }

  private fun settle(panel: View, dismiss: Boolean) {
    settleAnimation?.cancel()
    settleAnimation = ValueAnimator.ofFloat(panel.translationY, if (dismiss) panel.height.toFloat() else 0f).apply {
      duration = 210
      interpolator = DecelerateInterpolator()
      addUpdateListener { setOffset(panel, it.animatedValue as Float) }
      addListener(object : AnimatorListenerAdapter() {
        private var cancelled = false
        override fun onAnimationCancel(animation: Animator) { cancelled = true }
        override fun onAnimationEnd(animation: Animator) {
          settleAnimation = null
          if (dismiss && !cancelled && isAttachedToWindow) {
            UIManagerHelper.getEventDispatcher(reactContext)?.dispatchEvent(
              ProductSheetDismissEvent(UIManagerHelper.getSurfaceId(this@ProductSheetView), id),
            )
          }
        }
      })
      start()
    }
  }

  override fun onDetachedFromWindow() {
    settleAnimation?.cancel()
    velocity?.recycle()
    velocity = null
    super.onDetachedFromWindow()
  }

  private fun View.childrenScrollView() = (this as? ReactViewGroup)?.children?.filterIsInstance<ScrollView>()?.firstOrNull()

  private class ProductSheetDismissEvent(surfaceId: Int, viewTag: Int) : Event<ProductSheetDismissEvent>(surfaceId, viewTag) {
    override fun getEventName() = "topProductSheetDismiss"
  }
}
