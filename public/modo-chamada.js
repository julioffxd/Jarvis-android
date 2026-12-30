class ModoChamada {
  constructor(responder) {
    this.responder = responder;
    this.ativo = false;
    this.ocupado = false;

    const Reconhecimento =
      window.SpeechRecognition ||
      window.webkitSpeechRecognition;

    if (!Reconhecimento) {
      alert("Reconhecimento de voz indisponível neste navegador.");
      return;
    }

    this.rec = new Reconhecimento();
    this.rec.lang = "pt-BR";
    this.rec.continuous = false;
    this.rec.interimResults = false;

    this.rec.onresult = async (evento) => {
      const mensagem = evento.results[0][0].transcript;
      this.ocupado = true;

      try {
        const resposta = await this.responder(mensagem);
        await this.falar(resposta);
      } catch (erro) {
        console.error("Erro na chamada:", erro);
      } finally {
        this.ocupado = false;
        this.escutar();
      }
    };

    this.rec.onend = () => {
      if (this.ativo && !this.ocupado) {
        setTimeout(() => this.escutar(), 400);
      }
    };
  }

  iniciar() {
    if (!this.rec) return;
    this.ativo = true;
    this.escutar();
  }

  escutar() {
    if (!this.ativo || this.ocupado) return;

    try {
      this.rec.start();
    } catch (erro) {
      console.log(erro);
    }
  }

  falar(texto) {
    return new Promise((resolve) => {
      const voz = new SpeechSynthesisUtterance(texto);
      voz.lang = "pt-BR";
      voz.onend = resolve;
      voz.onerror = resolve;
      speechSynthesis.speak(voz);
    });
  }

  encerrar() {
    this.ativo = false;
    this.rec?.abort();
    speechSynthesis.cancel();
  }
}

window.ModoChamada = ModoChamada;