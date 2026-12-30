package lk.jaan.printer

import java.io.ByteArrayOutputStream

/** Commands that nearly all receipt printers understand. Bills are sent as pictures, so every language prints. */
internal object EscPos {
  private const val BAND = 128
  val INIT = bytes(0x1B, 0x40)
  val FEED = bytes(0x1B, 0x64, 4)
  val CUT = bytes(0x0A, 0x0A, 0x0A, 0x1D, 0x56, 0x42, 0)
  val OPEN_DRAWER = bytes(0x1B, 0x70, 0, 25, 250)

  fun bytes(vararg values: Int) = ByteArray(values.size) { values[it].toByte() }

  fun printWidth(dots: Int) = bytes(0x1D, 0x57, dots and 0xFF, dots shr 8)

  /** Gray edges of letters count as black, which keeps thin letters readable. */
  fun isBlack(color: Int) = ((color shr 16 and 0xFF) * 30 + (color shr 8 and 0xFF) * 59 + (color and 0xFF) * 11) / 100 < 170

  /** First and last row with something on it, or null for an empty page. */
  fun inkRows(pixels: IntArray, width: Int): IntRange? {
    val first = pixels.indexOfFirst(::isBlack)
    return if (first < 0) null else first / width..pixels.indexOfLast(::isBlack) / width
  }

  /** The rows as pictures of at most [BAND] rows, because cheap printers have little memory. */
  fun raster(pixels: IntArray, width: Int, rows: IntRange): ByteArray {
    val rowBytes = (width + 7) / 8
    val out = ByteArrayOutputStream()
    for (start in rows step BAND) {
      val count = minOf(BAND, rows.last - start + 1)
      out.write(bytes(0x1D, 0x76, 0x30, 0, rowBytes and 0xFF, rowBytes shr 8, count and 0xFF, count shr 8))
      val band = ByteArray(rowBytes * count)
      for (y in 0 until count) for (x in 0 until width) {
        if (isBlack(pixels[(start + y) * width + x])) {
          val at = y * rowBytes + x / 8
          band[at] = (band[at].toInt() or (0x80 shr (x % 8))).toByte()
        }
      }
      out.write(band)
    }
    return out.toByteArray()
  }
}
