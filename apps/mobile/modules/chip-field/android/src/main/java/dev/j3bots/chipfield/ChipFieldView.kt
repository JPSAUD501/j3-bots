// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.chipfield

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputType
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextWatcher
import android.util.Base64
import android.util.LruCache
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import androidx.core.view.ViewCompat
import com.facebook.react.common.assets.ReactFontManager
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.roundToInt

/** The marks a chip stands on: a file's, a quoted passage's, and a page's. */
private val MARKS = setOf('\uFFFC', '\uFFF9', '\uFFFA')

/** A space as a keyboard types it, which takes the reply an empty field offers. */
private val SPACES = setOf(" ", "\u00A0", "\u3000")

/** Decodes chip images away from the main thread: one at a time, as they are few and small. */
private val decoder = Executors.newSingleThreadExecutor()

/**
 * The field. Its text is the draft's, each mark covered by its chip (a
 * file's, a quoted passage's or a page's) and each picked mention's text by
 * the mention's chip; the operator edits it as any Android text, and a chip
 * deletes as the one character it stands on. It tells each edit with the whole text, the chips'
 * order and an event count; a value from React that answers an older edit
 * than the field has made is not shown over it. While dictation places words,
 * the ones it may still change are drawn in the placeholder's color.
 *
 * A suggested reply shows whole in place of the placeholder, ending in the
 * space bar's key: a space typed in the empty field, or a tap on the key once
 * the field has the focus, writes it in the field as an edit of the
 * operator's. The field does this itself, so no key typed meanwhile is lost
 * on the way to React and back.
 */
@SuppressLint("ViewConstructor")
class ChipFieldView(context: Context, appContext: AppContext) :
  ExpoView(context, appContext), ChipSource, MentionSource {

  override val shouldUseAndroidLayout = true

  private val onChangeText by EventDispatcher()
  private val onSelectionChange by EventDispatcher()
  private val onFocusChange by EventDispatcher()
  private val onContentHeight by EventDispatcher()
  private val onChipPress by EventDispatcher()
  private val onChipRemove by EventDispatcher()

  var pendingValue: FieldValue? = null
  var pendingChips: List<ChipLook>? = null
  var pendingLook: FieldLook? = null
  var placeholder: String = ""
  var suggestion: SuggestionLook? = null
  var editable: Boolean = true
  var label: String? = null

  /**
   * A selection asked for in a text the field does not hold yet: React may
   * send a command before the value it answers, so the selection waits for a
   * value long enough to take it. An edit of the operator's drops it.
   */
  private var waitingSelection: Pair<Int, Int>? = null

  override var fieldLook = FieldLook()
    private set
  override val density: Float = resources.displayMetrics.density
  private var chips: Map<String, ChipLook> = emptyMap()
  private val images = LruCache<String, Bitmap>(24)
  private val faces = LruCache<String, Bitmap>(24)
  private val loading = mutableSetOf<String>()
  private val main = Handler(Looper.getMainLooper())

  /** The edits the field has told, so a value answering an older one is set aside. */
  private var eventCount = 0
  /** The field's text is being set from React: that is no edit of the operator's. */
  private var applying = false
  private var lastHeight = -1
  /** Whether what was `lastHeight` tall was the suggestion. */
  private var lastSuggesting = false

  private val field = object : EditText(context) {
    override fun onSelectionChanged(selStart: Int, selEnd: Int) {
      super.onSelectionChanged(selStart, selEnd)
      if (!applying && isAttachedToWindow) {
        onSelectionChange(mapOf("start" to selStart, "end" to selEnd))
      }
    }

    private var downX = 0f
    private var downY = 0f
    private var downChip: ChipSpan? = null
    private var downKey = false

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downX = event.x
          downY = event.y
          downChip = chipAt(this, event.x, event.y)
          // The key may stand in the middle of the field, where the operator taps to write words
          // of their own: the tap that opens the keyboard takes nothing.
          downKey = isFocused && onSuggestionKey(event.x, event.y)
          if (downChip != null || downKey) return true
        }
        MotionEvent.ACTION_UP -> {
          if (downKey) {
            downKey = false
            if (onSuggestionKey(event.x, event.y)) {
              focusField()
              takeSuggestion()
            }
            return true
          }
          val chip = downChip
          downChip = null
          if (chip != null) {
            val slop = ViewConfiguration.get(context).scaledTouchSlop
            if (abs(event.x - downX) < slop && abs(event.y - downY) < slop) {
              val (x, y) = textPoint(this, event.x, event.y)
              val look = chips[chip.key]
              if (look?.removable != false && editable && chip.removeArea.contains(x, y)) {
                onChipRemove(mapOf("key" to chip.key))
              } else {
                onChipPress(mapOf("key" to chip.key))
              }
            }
            return true
          }
        }
        MotionEvent.ACTION_CANCEL -> {
          downChip = null
          downKey = false
        }
        MotionEvent.ACTION_MOVE -> if (downChip != null || downKey) return true
      }
      return super.onTouchEvent(event)
    }
  }

  init {
    field.background = null
    field.inputType =
      InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
        InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
    field.gravity = Gravity.TOP or Gravity.START
    field.isVerticalScrollBarEnabled = true
    field.setHorizontallyScrolling(false)
    field.maxLines = Int.MAX_VALUE
    field.includeFontPadding = false
    field.setOnFocusChangeListener { _, focused -> onFocusChange(mapOf("focused" to focused)) }
    field.addTextChangedListener(object : TextWatcher {
      private var wasEmpty = false
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {
        wasEmpty = s.isNullOrEmpty()
      }
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
      override fun afterTextChanged(text: Editable) {
        if (applying) return
        if (wasEmpty && text.toString() in SPACES && takeSuggestion()) return
        waitingSelection = null
        tidy(text)
        tellEdit(text)
      }
    })
    addView(field, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  /** Tells React the text as the operator's edit left it. */
  private fun tellEdit(text: Editable) {
    eventCount += 1
    val (shown, keys) = read(text)
    onChangeText(
      mapOf(
        "text" to shown,
        "keys" to keys,
        "start" to field.selectionStart,
        "end" to field.selectionEnd,
        "eventCount" to eventCount,
      ),
    )
    reportHeight()
  }

  /** Writes the reply on offer in the empty field, the caret after it; false when there is none. */
  private fun takeSuggestion(): Boolean {
    val reply = suggestion?.text ?: return false
    val text = field.text ?: return false
    if (!editable || text.isNotEmpty() && text.toString() !in SPACES) return false
    waitingSelection = null
    applying = true
    try {
      text.replace(0, text.length, reply)
      field.setSelection(text.length)
    } finally {
      applying = false
    }
    tellEdit(text)
    onSelectionChange(mapOf("start" to text.length, "end" to text.length))
    return true
  }

  override fun lookOf(key: String): ChipLook? = chips[key]

  override fun imageOf(look: ChipLook): Bitmap? {
    val path = look.image ?: return null
    images.get(path)?.let { return it }
    if (loading.add(path)) {
      val size = (field.textSize * 2).roundToInt()
      decoder.execute {
        val bitmap = decodeThumbnail(path.removePrefix("file://"), size)
        main.post {
          loading.remove(path)
          if (bitmap != null) {
            images.put(path, bitmap)
            // The editor keeps each block of text it drew; only a change to
            // the chips' spans makes it draw them again.
            relayoutChips()
          }
        }
      }
    }
    return null
  }

  override fun iconOf(look: ChipLook): Bitmap? = look.icon?.let(::faceOf)

  override fun faceOf(face: String): Bitmap? {
    faces.get(face)?.let { return it }
    // A face is a small PNG, read once: decoding it here is quicker than a frame.
    val bytes = runCatching { Base64.decode(face, Base64.DEFAULT) }.getOrNull() ?: return null
    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
    faces.put(face, bitmap)
    return bitmap
  }

  /**
   * Takes out what the operator's edit left that no chip covers: a mark typed
   * or pasted, which is no chip's, and a chip whose mark was deleted; and a
   * mention's chip whose text was edited, which no longer mentions anyone.
   */
  private fun tidy(text: Editable) {
    applying = true
    try {
      for (span in text.getSpans(0, text.length, MentionSpan::class.java)) {
        val start = text.getSpanStart(span)
        val end = text.getSpanEnd(span)
        if (text.subSequence(start, end).toString() != span.token) text.removeSpan(span)
      }
      for (span in text.getSpans(0, text.length, ChipSpan::class.java)) {
        val start = text.getSpanStart(span)
        val end = text.getSpanEnd(span)
        if (end - start != 1 || text[start] !in MARKS) text.removeSpan(span)
      }
      var index = text.length - 1
      while (index >= 0) {
        if (text[index] in MARKS && text.getSpans(index, index + 1, ChipSpan::class.java).isEmpty()) {
          text.delete(index, index + 1)
        }
        index -= 1
      }
    } finally {
      applying = false
    }
  }

  /** The text as React holds it, each chip as its mark, and the chips' keys in order. */
  private fun read(text: Spanned): Pair<String, List<String>> {
    val spans = text.getSpans(0, text.length, ChipSpan::class.java)
      .sortedBy { text.getSpanStart(it) }
    return text.toString() to spans.map { it.key }
  }

  fun applyProps() {
    pendingLook?.let {
      fieldLook = it
      pendingLook = null
      applyLook(it)
    }
    pendingChips?.let { list ->
      chips = list.associateBy { it.key }
      pendingChips = null
      relayoutChips()
    }
    pendingValue?.let { value ->
      pendingValue = null
      if (value.eventCount >= eventCount) show(value)
    }
    field.isFocusable = true
    field.isFocusableInTouchMode = true
    // Setting the key listener restarts the keyboard's input, which loses a
    // key on its way: React sends its props again as the operator types, so
    // the field changes it only when it starts or stops taking edits.
    if (editable != appliedEditable) {
      appliedEditable = editable
      field.showSoftInputOnFocus = editable
      field.isCursorVisible = editable
      field.keyListener = if (editable) editKeys else null
    }
    field.contentDescription = label
    showHint()
    field.invalidate()
    reportHeight()
  }

  /** The key that takes the suggestion shown, and what TalkBack offers to do so. */
  private var suggestionKey: KeySpan? = null
  private var suggestionAction: Int? = null
  /** The suggestion last shown as the hint, by what it says. */
  private var hinted: List<String>? = null

  /** Shows the suggestion as the hint, its key after it, or else the placeholder. */
  private fun showHint() {
    val offered = suggestion
    val says = offered?.let { listOf(it.text, it.key, it.action) }
    if (offered != null && says == hinted) return
    if (says != hinted) {
      hinted = says
      suggestionAction?.let { ViewCompat.removeAccessibilityAction(field, it) }
      suggestionAction = offered?.let {
        ViewCompat.addAccessibilityAction(field, it.action) { _, _ -> takeSuggestion() }
      }
    }
    if (offered == null) {
      suggestionKey = null
      field.hint = placeholder
      return
    }
    val key = KeySpan(offered.key, this)
    suggestionKey = key
    field.hint = SpannableStringBuilder(offered.text).append(" ")
      .append(offered.key, key, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
  }

  /** Whether a touch lands on the suggestion's key, or near enough to it. */
  private fun onSuggestionKey(x: Float, y: Float): Boolean {
    val drawn = suggestionKey?.drawn ?: return false
    if (suggestion == null || !editable || !field.text.isNullOrEmpty()) return false
    val (tx, ty) = textPoint(field, x, y)
    val near = 12 * density
    return tx >= drawn.left - near && tx <= drawn.right + near &&
      ty >= drawn.top - near && ty <= drawn.bottom + near
  }

  private val editKeys = field.keyListener
  /** Whether the field takes edits as last applied; none before the first props. */
  private var appliedEditable: Boolean? = null

  private fun applyLook(look: FieldLook) {
    field.setTextColor(argb(look.textColor))
    field.setHintTextColor(argb(look.mutedColor))
    field.setTextSize(TypedValue.COMPLEX_UNIT_SP, look.fontSize.toFloat())
    if (look.fontFamily.isNotEmpty()) {
      field.typeface =
        ReactFontManager.getInstance().getTypeface(look.fontFamily, Typeface.NORMAL, context.assets)
    }
    val h = (look.paddingHorizontal * density).roundToInt()
    val v = (look.paddingVertical * density).roundToInt()
    field.setPadding(h, v, h, v)
  }

  /** Has the text lay its chips out again, as their looks may have changed their widths. */
  private fun relayoutChips() {
    val text = field.text ?: return
    applying = true
    try {
      for (span in text.getSpans(0, text.length, ChipSpan::class.java)) {
        val start = text.getSpanStart(span)
        val end = text.getSpanEnd(span)
        text.removeSpan(span)
        text.setSpan(span, start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
    } finally {
      applying = false
    }
  }

  /** Shows `value`, unless the field already holds it, with its mentions as chips. */
  private fun show(value: FieldValue) {
    val current = field.text ?: return
    val (text, keys) = read(current)
    if (text != value.text || keys != value.keys) setValue(value)
    showMentions(value.mentions)
  }

  private fun setValue(value: FieldValue) {
    val waiting = waitingSelection?.takeIf { (from, to) -> maxOf(from, to) <= value.text.length }
    if (waiting != null) waitingSelection = null
    val start = waiting?.first ?: field.selectionStart
    val end = waiting?.second ?: field.selectionEnd
    val next = SpannableStringBuilder(value.text)
    var chip = 0
    for (index in value.text.indices) {
      if (value.text[index] !in MARKS) continue
      val key = value.keys.getOrNull(chip) ?: break
      chip += 1
      next.setSpan(ChipSpan(key, this), index, index + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    applying = true
    try {
      field.setText(next)
      val length = next.length
      field.setSelection(start.coerceIn(0, length), end.coerceIn(0, length))
    } finally {
      applying = false
    }
  }

  /**
   * Covers each mention's text with its chip, where it still reads as the
   * mention, and takes away the chips of mentions that are gone. The text is
   * left as it is, so the keyboard's composition goes on.
   */
  private fun showMentions(mentions: List<MentionLook>) {
    val text = field.text ?: return
    val wanted = mentions.filter {
      it.start in 0 until it.end && it.end <= text.length &&
        text.subSequence(it.start, it.end).toString() == it.text
    }
    val shown = text.getSpans(0, text.length, MentionSpan::class.java)
      .sortedBy { text.getSpanStart(it) }
    val same = shown.size == wanted.size &&
      shown.zip(wanted).all { (span, mention) ->
        text.getSpanStart(span) == mention.start && text.getSpanEnd(span) == mention.end &&
          span.token == mention.text && span.face == mention.face && span.fill == argb(mention.fill)
      }
    if (same) return
    applying = true
    try {
      for (span in shown) text.removeSpan(span)
      for (mention in wanted) {
        text.setSpan(
          MentionSpan(mention.text, mention.face, argb(mention.fill), this),
          mention.start,
          mention.end,
          Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
        )
      }
    } finally {
      applying = false
    }
    reportHeight()
  }

  fun focusField() {
    field.requestFocus()
    if (editable) {
      val keyboard = context.getSystemService(InputMethodManager::class.java)
      keyboard?.showSoftInput(field, InputMethodManager.SHOW_IMPLICIT)
    }
  }

  fun blurField() {
    field.clearFocus()
    val keyboard = context.getSystemService(InputMethodManager::class.java)
    keyboard?.hideSoftInputFromWindow(field.windowToken, 0)
  }

  fun select(start: Int, end: Int) {
    val length = field.text?.length ?: 0
    waitingSelection = if (maxOf(start, end) > length) start to end else null
    field.setSelection(start.coerceIn(0, length), end.coerceIn(0, length))
  }

  /**
   * Tells React how tall what the field shows is, in dp, so the field grows
   * with it, and whether that is the suggestion.
   */
  private fun reportHeight() {
    val width = field.width
    if (width <= 0) {
      post { if (field.width > 0) reportHeight() }
      return
    }
    field.measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED),
    )
    val suggesting = suggestion != null && field.text.isNullOrEmpty()
    // A suggestion is as tall as it wraps, which only the measure of the whole field knows.
    val height = field.layout?.height?.takeUnless { suggesting }
      ?.let { it + field.paddingTop + field.paddingBottom } ?: field.measuredHeight
    if (height != lastHeight || suggesting != lastSuggesting) {
      lastHeight = height
      lastSuggesting = suggesting
      onContentHeight(mapOf("height" to height / density, "suggesting" to suggesting))
    }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (w != oldw) post { reportHeight() }
  }

  /** The point of a touch in the text's own coordinates, where chips keep where they were drawn. */
  private fun textPoint(view: EditText, x: Float, y: Float): Pair<Float, Float> =
    (x - view.totalPaddingLeft + view.scrollX) to (y - view.totalPaddingTop + view.scrollY)

  private fun chipAt(view: EditText, x: Float, y: Float): ChipSpan? {
    val text = view.text ?: return null
    val (tx, ty) = textPoint(view, x, y)
    return text.getSpans(0, text.length, ChipSpan::class.java).firstOrNull { span ->
      span.drawn.contains(tx, ty)
    }
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    main.removeCallbacksAndMessages(null)
  }
}

/** `path`'s image, decoded at about `size` pixels on its shorter side; null when it cannot be read. */
private fun decodeThumbnail(path: String, size: Int): Bitmap? {
  val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
  BitmapFactory.decodeFile(path, bounds)
  if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
  var sample = 1
  while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= size) sample *= 2
  return BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
}
