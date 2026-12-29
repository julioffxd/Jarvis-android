package br.jarvis.assistente

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.net.Uri
import android.os.Bundle
import android.provider.AlarmClock
import android.provider.CalendarContract
import android.provider.MediaStore
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.text.Normalizer
import java.text.SimpleDateFormat
import java.util.Locale

/** Mostra a página do JARVIS e dá a ela acesso às funções do aparelho. */
class MainActivity : Activity() {

    private companion object {
        const val ENDERECO = "https://jarvis-android-2-kq65.onrender.com/"
        const val PEDIDO_ARQUIVOS = 1
        const val PEDIDO_MICROFONE = 2
    }

    private lateinit var pagina: WebView
    private var arquivos: ValueCallback<Array<Uri>>? = null
    private var escuta: SpeechRecognizer? = null
    private var voz: TextToSpeech? = null
    private var vozPronta = false

    @Volatile
    private var falaAtual = 0

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(estado: Bundle?) {
        super.onCreate(estado)
        window.statusBarColor = Color.parseColor("#07111f")
        window.navigationBarColor = Color.parseColor("#0b1928")

        voz = TextToSpeech(this) { situacao ->
            vozPronta = situacao == TextToSpeech.SUCCESS
            if (vozPronta) prepararVoz()
        }

        pagina = WebView(this)
        pagina.setBackgroundColor(Color.parseColor("#07111f"))
        pagina.settings.javaScriptEnabled = true
        pagina.settings.domStorageEnabled = true
        pagina.settings.mediaPlaybackRequiresUserGesture = false
        pagina.settings.allowFileAccess = false
        pagina.webViewClient = Navegacao()
        pagina.webChromeClient = Janelas()
        pagina.addJavascriptInterface(Ponte(), "JarvisApp")
        setContentView(pagina)
        pagina.loadUrl(ENDERECO)
    }

    override fun onDestroy() {
        escuta?.destroy()
        voz?.shutdown()
        pagina.destroy()
        super.onDestroy()
    }

    @Deprecated("Suficiente para uma tela só")
    override fun onBackPressed() {
        moveTaskToBack(true)
    }

    private fun avisarPagina(evento: String, valor: String = "") {
        runOnUiThread {
            pagina.evaluateJavascript(
                "window.jarvisNativo?.(${JSONObject.quote(evento)}, ${JSONObject.quote(valor)})", null
            )
        }
    }

    // ---------- Página ----------

    private inner class Navegacao : WebViewClient() {
        // Só o JARVIS abre aqui dentro. O resto vai para o navegador ou para o aplicativo certo.
        override fun shouldOverrideUrlLoading(view: WebView, pedido: WebResourceRequest): Boolean {
            val destino = pedido.url
            if (destino.scheme == "https" && destino.host == Uri.parse(ENDERECO).host) return false
            if (destino.scheme == "https" || destino.scheme == "http") {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, destino))
                } catch (_: ActivityNotFoundException) {
                    // Nenhum navegador no aparelho
                }
            }
            return true
        }

        override fun onReceivedError(view: WebView, pedido: WebResourceRequest, erro: WebResourceError) {
            if (!pedido.isForMainFrame) return
            view.loadDataWithBaseURL(
                null,
                """<body style="background:#07111f;color:white;font:18px sans-serif;text-align:center;padding:40vh 24px 0">
                   Sem conexão com o JARVIS.<br><br><a style="color:#36c5ff" href="$ENDERECO">Tentar de novo</a>""",
                "text/html", "utf-8", null
            )
        }
    }

    private inner class Janelas : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView, resposta: ValueCallback<Array<Uri>>, opcoes: FileChooserParams
        ): Boolean {
            arquivos?.onReceiveValue(null)
            arquivos = resposta
            val escolher = Intent(Intent.ACTION_GET_CONTENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            return try {
                startActivityForResult(escolher, PEDIDO_ARQUIVOS)
                true
            } catch (_: ActivityNotFoundException) {
                arquivos = null
                false
            }
        }
    }

    @Deprecated("Suficiente para uma tela só")
    override fun onActivityResult(pedido: Int, resultado: Int, dados: Intent?) {
        super.onActivityResult(pedido, resultado, dados)
        if (pedido != PEDIDO_ARQUIVOS) return
        val varios = dados?.clipData
        val escolhidos = when {
            resultado != RESULT_OK || dados == null -> null
            varios != null -> Array(varios.itemCount) { varios.getItemAt(it).uri }
            else -> dados.data?.let { arrayOf(it) }
        }
        arquivos?.onReceiveValue(escolhidos)
        arquivos = null
    }

    // ---------- Ouvir ----------

    private fun ouvir() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), PEDIDO_MICROFONE)
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) return falhaAoOuvir("service-not-allowed")

        escuta?.destroy()
        val nova = SpeechRecognizer.createSpeechRecognizer(this)
        escuta = nova
        nova.setRecognitionListener(object : RecognitionListener {
            override fun onPartialResults(resultado: Bundle?) = enviarTexto(resultado)

            override fun onResults(resultado: Bundle?) {
                enviarTexto(resultado)
                avisarPagina("fim")
            }

            override fun onError(erro: Int) = falhaAoOuvir(
                when (erro) {
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network"
                    SpeechRecognizer.ERROR_AUDIO -> "audio-capture"
                    else -> "no-speech"
                }
            )

            override fun onReadyForSpeech(dados: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(volume: Float) {}
            override fun onBufferReceived(dados: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(tipo: Int, dados: Bundle?) {}
        })
        nova.startListening(
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        )
    }

    private fun enviarTexto(resultado: Bundle?) {
        val texto = resultado?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
        if (!texto.isNullOrBlank()) avisarPagina("texto", texto)
    }

    private fun falhaAoOuvir(motivo: String) {
        avisarPagina("erro", motivo)
        avisarPagina("fim")
    }

    override fun onRequestPermissionsResult(pedido: Int, permissoes: Array<out String>, respostas: IntArray) {
        super.onRequestPermissionsResult(pedido, permissoes, respostas)
        if (pedido != PEDIDO_MICROFONE) return
        if (respostas.firstOrNull() == PackageManager.PERMISSION_GRANTED) ouvir() else falhaAoOuvir("not-allowed")
    }

    // ---------- Falar ----------

    private fun prepararVoz() {
        val motor = voz ?: return
        motor.setLanguage(Locale("pt", "BR"))
        motor.setPitch(0.85f)
        motor.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) {}
            override fun onDone(id: String?) = terminou(id, "ok")

            @Deprecated("Exigido pelo Android")
            override fun onError(id: String?) = terminou(id, "erro")

            // Avisos de uma fala que já foi cancelada são ignorados
            private fun terminou(id: String?, valor: String) {
                if (id == falaAtual.toString()) avisarPagina("falou", valor)
            }
        })
    }

    // ---------- Funções que a página pode chamar ----------
    // As que devolvem texto devolvem vazio quando deu certo, ou o motivo da falha.

    private inner class Ponte {
        @JavascriptInterface
        fun ouvir() = runOnUiThread { this@MainActivity.ouvir() }

        @JavascriptInterface
        fun pararDeOuvir() = runOnUiThread { escuta?.stopListening() }

        @JavascriptInterface
        fun cancelarEscuta() = runOnUiThread { escuta?.cancel() }

        @JavascriptInterface
        fun falar(texto: String) {
            val id = ++falaAtual
            val comecou = vozPronta &&
                voz?.speak(texto, TextToSpeech.QUEUE_FLUSH, null, id.toString()) == TextToSpeech.SUCCESS
            if (!comecou) avisarPagina("falou", "erro")
        }

        @JavascriptInterface
        fun calar() {
            falaAtual++
            voz?.stop()
        }

        @JavascriptInterface
        fun executar(pedido: String): String = tentar { executarAcao(JSONObject(pedido)) }

        @JavascriptInterface
        fun salvarArquivo(nome: String, tipo: String, base64: String, compartilhar: Boolean): String = tentar {
            val dados = Base64.decode(base64, Base64.DEFAULT)
            val descricao = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, nome)
                put(MediaStore.MediaColumns.MIME_TYPE, tipo.substringBefore(';'))
            }
            val endereco = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, descricao)
                ?: error("O Android não deixou salvar o arquivo.")
            contentResolver.openOutputStream(endereco)?.use { it.write(dados) }
                ?: error("O Android não deixou salvar o arquivo.")
            if (compartilhar) {
                val enviar = Intent(Intent.ACTION_SEND)
                    .setType(tipo.substringBefore(';'))
                    .putExtra(Intent.EXTRA_STREAM, endereco)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                startActivity(Intent.createChooser(enviar, nome))
            }
        }

        private fun tentar(acao: () -> Unit): String = try {
            acao()
            ""
        } catch (_: ActivityNotFoundException) {
            "Não encontrei um aplicativo que faça isso neste celular."
        } catch (_: SecurityException) {
            "O Android não permitiu essa ação."
        } catch (erro: Exception) {
            erro.message ?: "Não deu certo."
        }
    }

    private fun executarAcao(acao: JSONObject) {
        when (acao.getString("tipo")) {
            "alarme" -> {
                val dias = acao.getJSONArray("dias")
                val alarme = Intent(AlarmClock.ACTION_SET_ALARM)
                    .putExtra(AlarmClock.EXTRA_HOUR, acao.getInt("hora"))
                    .putExtra(AlarmClock.EXTRA_MINUTES, acao.getInt("minuto"))
                    .putExtra(AlarmClock.EXTRA_MESSAGE, acao.getString("nome"))
                    .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
                if (dias.length() > 0) {
                    alarme.putExtra(AlarmClock.EXTRA_DAYS, ArrayList(List(dias.length()) { dias.getInt(it) }))
                }
                startActivity(alarme)
            }

            "timer" -> startActivity(
                Intent(AlarmClock.ACTION_SET_TIMER)
                    .putExtra(AlarmClock.EXTRA_LENGTH, acao.getInt("segundos"))
                    .putExtra(AlarmClock.EXTRA_MESSAGE, acao.getString("nome"))
                    .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
            )

            "agenda" -> startActivity(
                Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
                    .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, horario(acao.getString("inicio")))
                    .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, horario(acao.getString("fim")))
                    .putExtra(CalendarContract.Events.TITLE, acao.getString("titulo"))
                    .putExtra(CalendarContract.Events.EVENT_LOCATION, acao.getString("local"))
                    .putExtra(CalendarContract.Events.DESCRIPTION, acao.getString("descricao"))
            )

            "ligar" -> startActivity(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", acao.getString("numero"), null)))
            "aplicativo" -> abrirAplicativo(acao.getString("nome"))
            "lanterna" -> usarLanterna(acao.getBoolean("ligada"))
            else -> error("Esta versão do aplicativo ainda não faz isso. Atualize o JARVIS.")
        }
    }

    private fun horario(texto: String): Long =
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.US).parse(texto)?.time ?: error("Data inválida.")

    private fun abrirAplicativo(nome: String) {
        fun simplificar(texto: String) = Normalizer.normalize(texto.lowercase(), Normalizer.Form.NFD)
            .replace(Regex("[^a-z0-9]"), "")

        val procurado = simplificar(nome)
        val instalados = packageManager
            .queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { simplificar(it.loadLabel(packageManager).toString()) to it.activityInfo.packageName }
        val achado = instalados.find { it.first == procurado }
            ?: instalados.find { procurado.isNotEmpty() && it.first.startsWith(procurado) }
            ?: instalados.find { procurado.isNotEmpty() && it.first.contains(procurado) }
        val abrir = achado?.let { packageManager.getLaunchIntentForPackage(it.second) }
            ?: error("Não encontrei o aplicativo \"$nome\" neste celular.")
        startActivity(abrir)
    }

    private fun usarLanterna(ligada: Boolean) {
        val cameras = getSystemService(CameraManager::class.java)
        val comFlash = cameras.cameraIdList.find {
            cameras.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
        } ?: error("Este celular não tem lanterna.")
        cameras.setTorchMode(comFlash, ligada)
    }
}
