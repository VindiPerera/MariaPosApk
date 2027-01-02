package lk.jaan.printer

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.util.UUID
import kotlin.math.ceil

private class PrinterException(message: String, cause: Throwable? = null) : CodedException(message, cause)

class PrintJob : Record {
  @Field val address: String = ""
  @Field val pdf: String = ""
  @Field val dots: Int = 576
  @Field val trim: Double = 0.0
  @Field val cut: Boolean = true
  @Field val drawer: Boolean = false
}

/** Prints on a paired Bluetooth receipt printer. JavaScript asks for the Bluetooth permission first. */
@SuppressLint("MissingPermission")
class PrinterModule : Module() {
  // A printer accepts one connection at a time
  private val turn = Mutex()

  override fun definition() = ModuleDefinition {
    Name("Printer")

    AsyncFunction("getPairedDevices") Coroutine { ->
      withContext(Dispatchers.IO) {
        guarded {
          adapter().bondedDevices.map {
            mapOf(
              "name" to (it.name ?: it.address),
              "address" to it.address,
              "isPrinter" to (it.bluetoothClass?.majorDeviceClass == BluetoothClass.Device.Major.IMAGING)
            )
          }
        }
      }
    }

    AsyncFunction("print") Coroutine { job: PrintJob ->
      withContext(Dispatchers.IO) { turn.withLock { print(job) } }
    }

    AsyncFunction("toPicture") Coroutine { pdf: String ->
      withContext(Dispatchers.IO) { picture(pdf) }
    }
  }

  private fun adapter(): BluetoothAdapter {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
      ?: throw PrinterException("This phone has no Bluetooth.")
    if (!adapter.isEnabled) throw PrinterException("Bluetooth is off. Turn it on and try again.")
    return adapter
  }

  private inline fun <T> guarded(work: () -> T): T = try {
    work()
  } catch (e: SecurityException) {
    throw PrinterException("Allow \"Nearby devices\" for MariaPoS in Android settings.", e)
  }

  private suspend fun print(job: PrintJob) = guarded {
    // The picture is made first, so the printer is not kept waiting
    val pages = if (job.pdf.isEmpty()) emptyList() else render(job)
    if (job.pdf.isNotEmpty() && pages.isEmpty()) throw PrinterException("The page to print was empty.")
    val socket = connect(job.address)
    try {
      val started = SystemClock.elapsedRealtime()
      val out = socket.outputStream
      out.write(EscPos.INIT)
      if (job.drawer) out.write(EscPos.OPEN_DRAWER)
      if (pages.isNotEmpty()) {
        out.write(EscPos.printWidth(job.dots))
        pages.forEach { out.writeInPieces(it) }
        out.write(if (job.cut) EscPos.CUT else EscPos.FEED)
      }
      out.flush()
      // Closing too early throws away what is still on its way. A slow printer does about 400 rows a second.
      val rows = pages.sumOf { it.size } / (job.dots / 8)
      val left = rows * 1000L / 400 - (SystemClock.elapsedRealtime() - started)
      delay(left.coerceIn(700, 10_000))
    } catch (e: IOException) {
      throw PrinterException("The connection to the printer was lost. Check the paper and the printer, then print again.", e)
    } finally {
      try { socket.close() } catch (_: IOException) { }
    }
  }

  private fun OutputStream.writeInPieces(data: ByteArray) {
    for (start in data.indices step 1024) write(data, start, minOf(1024, data.size - start))
  }

  private suspend fun connect(address: String): BluetoothSocket {
    if (!BluetoothAdapter.checkBluetoothAddress(address)) throw PrinterException("Choose the printer again in Settings.")
    val device = adapter().getRemoteDevice(address)
    var problem: IOException? = null
    // Some printers refuse the secure kind, and some need a moment after the last job
    for (attempt in 0 until 3) {
      val socket = if (attempt == 1) device.createInsecureRfcommSocketToServiceRecord(SERIAL) else device.createRfcommSocketToServiceRecord(SERIAL)
      try {
        socket.connect()
        return socket
      } catch (e: IOException) {
        problem = e
        try { socket.close() } catch (_: IOException) { }
        delay(400)
      }
    }
    throw PrinterException("Cannot connect to the printer. Check that it is on, near this phone, and not in use by another phone.", problem)
  }

  /** Every page as print commands, without the empty space above and below. */
  private fun render(job: PrintJob): List<ByteArray> {
    val result = mutableListOf<ByteArray>()
    ParcelFileDescriptor.open(File(job.pdf), ParcelFileDescriptor.MODE_READ_ONLY).use { file ->
      PdfRenderer(file).use { pdf ->
        for (index in 0 until pdf.pageCount) {
          pdf.openPage(index).use { page ->
            val scale = (job.dots / (page.width * (1 - 2 * job.trim))).toFloat()
            val height = ceil(page.height * scale).toInt()
            val bitmap = Bitmap.createBitmap(job.dots, height, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            val matrix = Matrix().apply {
              setTranslate((-page.width * job.trim).toFloat(), 0f)
              postScale(scale, scale)
            }
            page.render(bitmap, null, matrix, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
            val pixels = IntArray(job.dots * height)
            bitmap.getPixels(pixels, 0, job.dots, 0, 0, job.dots, height)
            bitmap.recycle()
            EscPos.inkRows(pixels, job.dots)?.let { ink ->
              // A few empty rows keep the lines on both sides of a page break apart
              result.add(EscPos.raster(pixels, job.dots, ink.first..minOf(ink.last + 6, height - 1)))
            }
          }
        }
      }
    }
    return result
  }

  /** All pages under each other, cut off below the last thing on them. */
  private fun picture(path: String): String {
    ParcelFileDescriptor.open(File(path), ParcelFileDescriptor.MODE_READ_ONLY).use { file ->
      PdfRenderer(file).use { pdf ->
        if (pdf.pageCount > MAX_PICTURE_PAGES) throw PrinterException("This is too long for a picture. Share it as a PDF.")
        val heights = (0 until pdf.pageCount).map { index -> pdf.openPage(index).use { ceil(it.height * PICTURE_WIDTH / it.width.toFloat()).toInt() } }
        // Half the memory of a normal bitmap. A page is drawn on a normal one first, because Android asks for that.
        val whole = Bitmap.createBitmap(PICTURE_WIDTH, heights.sum(), Bitmap.Config.RGB_565)
        try {
          val canvas = Canvas(whole)
          canvas.drawColor(Color.WHITE)
          var top = 0
          var used = 1
          for (index in heights.indices) {
            val height = heights[index]
            val bitmap = Bitmap.createBitmap(PICTURE_WIDTH, height, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            pdf.openPage(index).use { it.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY) }
            canvas.drawBitmap(bitmap, 0f, top.toFloat(), null)
            val row = IntArray(PICTURE_WIDTH)
            for (y in height - 1 downTo 0) {
              bitmap.getPixels(row, 0, PICTURE_WIDTH, 0, y, PICTURE_WIDTH, 1)
              if (row.any { it != Color.WHITE }) {
                used = top + y + 1
                break
              }
            }
            bitmap.recycle()
            top += height
          }
          val end = minOf(used + PICTURE_EDGE, whole.height)
          val cut = if (end < whole.height) Bitmap.createBitmap(whole, 0, 0, PICTURE_WIDTH, end) else whole
          val target = File(path.removeSuffix(".pdf") + ".png")
          target.outputStream().use { cut.compress(Bitmap.CompressFormat.PNG, 100, it) }
          if (cut !== whole) cut.recycle()
          return target.path
        } finally {
          whole.recycle()
        }
      }
    }
  }

  private companion object {
    const val PICTURE_WIDTH = 1240
    const val PICTURE_EDGE = 60
    const val MAX_PICTURE_PAGES = 10

    /** The standard Bluetooth serial port. */
    val SERIAL: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
  }
}
