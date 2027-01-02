package lk.jaan.lan

import android.view.WindowManager
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedInputStream
import java.io.IOException
import java.io.InputStream
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

private class LanException(message: String, cause: Throwable? = null) : CodedException(message, cause)

private class Answer(val status: Int, val body: String, val type: String = JSON)

private const val JSON = "application/json; charset=utf-8"

private class Message(val firstLine: String, val headers: Map<String, String>, val body: String)

/**
 * A very small HTTP server and client for phones on the same Wi-Fi. JavaScript decides every answer.
 * The client uses a plain socket, so unencrypted traffic stays blocked for the rest of the app.
 */
class LanModule : Module() {
  private var server: ServerSocket? = null
  private var workers: ExecutorService? = null
  private var scaleServer: ServerSocket? = null
  private val scales: MutableSet<Socket> = ConcurrentHashMap.newKeySet()
  private val waiting = ConcurrentHashMap<String, CompletableFuture<Answer>>()

  override fun definition() = ModuleDefinition {
    Name("Lan")
    Events("onRequest", "onScaleLine", "onScaleConnected")

    AsyncFunction("start") { port: Int -> start(port) }
    AsyncFunction("stop") { stop() }
    Function("respond") { id: String, status: Int, body: String, contentType: String ->
      waiting.remove(id)?.complete(Answer(status, body, contentType))
      Unit
    }
    Function("getAddress") { address() }
    AsyncFunction("send") { host: String, port: Int, method: String, path: String, authorization: String, body: String, timeoutMs: Int ->
      send(host, port, method, path, authorization, body, timeoutMs)
    }

    AsyncFunction("startScale") { port: Int -> startScale(port) }
    AsyncFunction("stopScale") { stopScale() }

    OnDestroy {
      stop()
      stopScale()
    }
  }

  @Synchronized
  private fun start(port: Int) {
    stop()
    val socket = ServerSocket()
    try {
      socket.reuseAddress = true
      socket.bind(InetSocketAddress(port))
    } catch (e: IOException) {
      socket.close()
      throw LanException("Port $port is already in use on this phone.", e)
    }
    // Fixed limits, so a faulty device on the Wi-Fi cannot use up the phone
    val pool = ThreadPoolExecutor(2, 8, 30, TimeUnit.SECONDS, ArrayBlockingQueue(32))
    server = socket
    workers = pool
    thread(isDaemon = true, name = "lan-server") {
      while (!socket.isClosed) {
        val client = try {
          socket.accept()
        } catch (_: IOException) {
          continue
        }
        try {
          pool.execute { client.use(::handle) }
        } catch (_: RejectedExecutionException) {
          client.close()
        }
      }
    }
    keepScreenOn(true)
  }

  @Synchronized
  private fun stop() {
    if (server == null) return
    server?.close()
    server = null
    workers?.shutdownNow()
    workers = null
    waiting.clear()
    keepScreenOn(false)
  }

  /** The scale is the TCP client, as with the desktop app, and only sends. Nothing is ever sent back. */
  @Synchronized
  private fun startScale(port: Int) {
    stopScale()
    val socket = ServerSocket()
    try {
      socket.reuseAddress = true
      socket.bind(InetSocketAddress(port))
    } catch (e: IOException) {
      socket.close()
      throw LanException("Port $port is already in use on this phone.", e)
    }
    scaleServer = socket
    thread(isDaemon = true, name = "scale-server") {
      while (!socket.isClosed) {
        val client = try {
          socket.accept()
        } catch (_: IOException) {
          continue
        }
        if (scales.size >= MAX_SCALES) {
          client.close()
          continue
        }
        scales.add(client)
        if (socket.isClosed) client.close()
        sendEvent("onScaleConnected", mapOf("count" to scales.size))
        thread(isDaemon = true, name = "scale") { client.use(::readScale) }
      }
    }
  }

  @Synchronized
  private fun stopScale() {
    scaleServer?.close()
    scaleServer = null
    scales.forEach { it.close() }
  }

  private fun readScale(client: Socket) {
    try {
      client.keepAlive = true
      val input = BufferedInputStream(client.getInputStream())
      val line = StringBuilder()
      while (true) {
        val c = input.read()
        if (c < 0) break
        // Scales end a line with CR, LF or both
        if (c == '\r'.code || c == '\n'.code) {
          if (line.isNotBlank()) sendEvent("onScaleLine", mapOf("line" to line.toString()))
          line.setLength(0)
        } else if (line.length < MAX_SCALE_LINE) line.append(c.toChar())
      }
    } catch (_: IOException) {
      // The scale was turned off or this phone stopped listening
    } finally {
      scales.remove(client)
      sendEvent("onScaleConnected", mapOf("count" to scales.size))
    }
  }

  private fun keepScreenOn(on: Boolean) {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
      if (on) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
    }
  }

  private fun handle(client: Socket) {
    try {
      client.soTimeout = 10_000
      val request = read(BufferedInputStream(client.getInputStream()), needsLength = true)
      val parts = request.firstLine.split(" ")
      val answer = if (parts.size < 2) Answer(400, "{}") else ask(client, request, parts)
      val bytes = answer.body.toByteArray()
      val head = "HTTP/1.1 ${answer.status} OK\r\nContent-Type: ${answer.type}\r\nContent-Length: ${bytes.size}\r\n" +
        "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n"
      client.getOutputStream().apply {
        write(head.toByteArray() + bytes)
        flush()
      }
    } catch (_: Exception) {
      // The other phone went away or sent nonsense. There is nobody to tell.
    }
  }

  private fun ask(client: Socket, request: Message, parts: List<String>): Answer {
    val id = UUID.randomUUID().toString()
    val answer = CompletableFuture<Answer>()
    waiting[id] = answer
    sendEvent(
      "onRequest",
      mapOf(
        "id" to id,
        "method" to parts[0],
        "path" to parts[1],
        "authorization" to (request.headers["authorization"] ?: ""),
        "body" to request.body,
        "from" to (client.inetAddress?.hostAddress ?: "")
      )
    )
    return try {
      answer.get(20, TimeUnit.SECONDS)
    } catch (_: Exception) {
      Answer(503, "{\"error\":\"The main phone did not answer. Open MariaPoS on it.\"}")
    } finally {
      waiting.remove(id)
    }
  }

  private fun send(host: String, port: Int, method: String, path: String, authorization: String, body: String, timeoutMs: Int): Map<String, Any> {
    if (listOf(host, method, path, authorization).any { text -> text.any { it == '\r' || it == '\n' } }) throw LanException("Invalid address.")
    var connected = false
    try {
      Socket().use { socket ->
        socket.connect(InetSocketAddress(host, port), minOf(timeoutMs, 5_000))
        connected = true
        socket.soTimeout = timeoutMs
        val bytes = body.toByteArray()
        val head = "$method $path HTTP/1.1\r\nHost: $host:$port\r\nAuthorization: $authorization\r\nContent-Type: application/json\r\n" +
          "Accept: application/json\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n"
        socket.getOutputStream().apply {
          write(head.toByteArray() + bytes)
          flush()
        }
        val answer = read(BufferedInputStream(socket.getInputStream()), needsLength = false)
        val status = answer.firstLine.split(" ").getOrNull(1)?.toIntOrNull() ?: throw IOException("Not an HTTP answer")
        return mapOf("status" to status, "body" to answer.body)
      }
    } catch (e: IOException) {
      throw LanException(
        if (connected) "The main POS did not answer. Check the table before you send again."
        else "Cannot reach the main POS. Check that both are on the same Wi-Fi and MariaPoS is open there.",
        e
      )
    }
  }

  /** Reads one HTTP message. The other side closes the connection after it. */
  private fun read(input: InputStream, needsLength: Boolean): Message {
    var budget = MAX_HEADERS
    fun line(): String {
      val text = StringBuilder()
      while (true) {
        val c = input.read()
        if (c < 0) throw IOException("Connection closed")
        budget -= 1
        if (budget < 0) throw IOException("Headers too long")
        if (c == '\n'.code) return text.toString().trimEnd('\r')
        text.append(c.toChar())
      }
    }
    val first = line()
    val headers = HashMap<String, String>()
    while (true) {
      val header = line()
      if (header.isEmpty()) break
      headers[header.substringBefore(':').trim().lowercase()] = header.substringAfter(':', "").trim()
    }
    val length = headers["content-length"]?.toIntOrNull()
    // A waiter's order is small; a menu sent back can be large
    val limit = if (needsLength) MAX_REQUEST else MAX_ANSWER
    if (length != null && (length < 0 || length > limit)) throw IOException("Too long")
    if (length == null && needsLength) return Message(first, headers, "")
    val body = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (length == null || body.size() < length) {
      val count = input.read(buffer, 0, if (length == null) buffer.size else minOf(buffer.size, length - body.size()))
      if (count < 0) {
        if (length == null) break
        throw IOException("Connection closed")
      }
      body.write(buffer, 0, count)
      if (body.size() > limit) throw IOException("Too long")
    }
    return Message(first, headers, String(body.toByteArray(), Charsets.UTF_8))
  }

  private fun address(): String {
    val found = try {
      NetworkInterface.getNetworkInterfaces().toList()
        .filter { it.isUp && !it.isLoopback }
        .flatMap { net -> net.inetAddresses.toList().filterIsInstance<Inet4Address>().filter { it.isSiteLocalAddress }.map { net.name to it.hostAddress } }
    } catch (_: IOException) {
      emptyList()
    }
    // wlan is Wi-Fi, ap/swlan a hotspot from this phone. Mobile data also has private addresses, but nobody can reach them.
    return (found.firstOrNull { it.first.startsWith("wlan") } ?: found.firstOrNull { it.first.startsWith("ap") || it.first.startsWith("swlan") || it.first.startsWith("eth") })
      ?.second ?: ""
  }

  private companion object {
    const val MAX_SCALES = 4
    const val MAX_SCALE_LINE = 256
    const val MAX_HEADERS = 16 * 1024
    const val MAX_REQUEST = 256 * 1024
    const val MAX_ANSWER = 16 * 1024 * 1024
  }
}
