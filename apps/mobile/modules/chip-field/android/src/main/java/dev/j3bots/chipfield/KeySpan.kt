// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.chipfield

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.text.TextPaint
import android.text.style.ReplacementSpan
import kotlin.math.roundToInt

/**
 * The key that takes a suggested reply, drawn over its name after the reply:
 * small, on the chips' quiet fill, in the placeholder's color. It keeps where
 * it was last drawn, in the text's own coordinates, so a tap can be told to
 * land on it.
 */
internal class KeySpan(private val name: String, private val source: ChipSource) :
  ReplacementSpan() {
  val drawn = RectF()

  private val dp get() = source.density
  private fun namePaint(paint: Paint) = TextPaint(paint).apply { textSize = paint.textSize * 0.68f }
  private fun width(paint: Paint) = namePaint(paint).measureText(name) + 12 * dp

  override fun getSize(
    paint: Paint,
    text: CharSequence?,
    start: Int,
    end: Int,
    fm: Paint.FontMetricsInt?,
  ): Int {
    // The key fits its line, which stays as tall as the reply's others.
    if (fm != null) paint.getFontMetricsInt(fm)
    return (width(paint) + 2 * dp).roundToInt()
  }

  override fun draw(
    canvas: Canvas,
    text: CharSequence?,
    start: Int,
    end: Int,
    x: Float,
    top: Int,
    y: Int,
    bottom: Int,
    paint: Paint,
  ) {
    val center = y + (paint.fontMetrics.ascent + paint.fontMetrics.descent) / 2f
    val half = paint.textSize * 0.54f
    drawn.set(x + 2 * dp, center - half, x + 2 * dp + width(paint), center + half)
    val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = argb(source.fieldLook.chipBackground) }
    canvas.drawRoundRect(drawn, 5 * dp, 5 * dp, fill)
    val ink = namePaint(paint)
    canvas.drawText(name, drawn.left + 6 * dp, center - (ink.ascent() + ink.descent()) / 2, ink)
  }
}
