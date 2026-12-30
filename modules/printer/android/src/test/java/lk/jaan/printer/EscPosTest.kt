package lk.jaan.printer

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class EscPosTest {
  private val white = -1
  private val black = 0xFF000000.toInt()

  /** Reads the commands back into a picture, the way a printer does. */
  private fun decode(data: ByteArray): List<List<Boolean>> {
    val rows = mutableListOf<List<Boolean>>()
    var at = 0
    fun next() = data[at++].toInt() and 0xFF
    while (at < data.size) {
      assertEquals(listOf(0x1D, 0x76, 0x30, 0), List(4) { next() })
      val rowBytes = next() + next() * 256
      val count = next() + next() * 256
      repeat(count) { rows.add(List(rowBytes) { next() }.flatMap { b -> List(8) { bit -> b shr (7 - bit) and 1 == 1 } }) }
    }
    return rows
  }

  @Test fun pictureArrivesUnchangedAcrossBands() {
    val width = 576
    val height = 300
    val pixels = IntArray(width * height) { if ((it * 7919L) % 13 < 4) black else white }
    val seen = decode(EscPos.raster(pixels, width, 5..290))
    assertEquals(286, seen.size)
    for (y in seen.indices) for (x in 0 until width) assertEquals(pixels[(y + 5) * width + x] == black, seen[y][x])
  }

  @Test fun findsOnlyRowsWithInk() {
    val pixels = IntArray(384 * 50) { white }
    assertNull(EscPos.inkRows(pixels, 384))
    pixels[384 * 10 + 383] = black
    pixels[384 * 20] = black
    assertEquals(10..20, EscPos.inkRows(pixels, 384))
    assertEquals(11, decode(EscPos.raster(pixels, 384, 10..20)).size)
  }

  @Test fun commandsAreRight() {
    assertArrayEquals(byteArrayOf(0x1D, 0x57, 0x40, 0x02), EscPos.printWidth(576))
    assertArrayEquals(byteArrayOf(0x1D, 0x57, 0x80.toByte(), 0x01), EscPos.printWidth(384))
    assertEquals(true, EscPos.isBlack(0xFF808080.toInt()))
    assertEquals(false, EscPos.isBlack(0xFFE0E0E0.toInt()))
  }
}
