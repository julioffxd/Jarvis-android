
class ModoChamada {
  constructor({ responder, falar, ouvir, pararDeOuvir }) {
    this.responder = responder;
    this.falarTexto = falar;
    this.ouvirNativo = ouvir;
    this.pararNativo = pararDeOuvir;

    this.ativo = false;
    this.ocupado = false;
    this.inicializado = false;
  }

  async processarMensagem(mensagem) {
    if (!this.ativo || this.ocupado) return;

    const texto = mensagem?.trim();
    if (!texto) return;

    this.ocupado = true;

    try {
      this.pararNativo();

      const resposta = await this.responder(texto);

      if (!this.ativo) return;

      if (resposta) {
        await this.falarTexto(resposta);
      }
    } catch (erro) {
      console.error("Erro no Modo Chamada:", erro);
    } finally {
      this.ocupado = false;

      if (this.ativo) {
        this.escutar();
      }
    }
  }

  iniciar() {
    if (this.inicializado) return;

    this.ativo = true;
    this.inicializado = true;
    this.escutar();
  }

  escutar() {
    if (!this.ativo || this.ocupado) return;

    try {
      this.ouvirNativo();
    } catch (erro) {
      console.error("Erro ao iniciar microfone:", erro);
    }
  }

  encerrar() {
    this.ativo = false;
    this.ocupado = false;
    this.inicializado = false;

    this.pararNativo();
  }
}

window.ModoChamada = ModoChamada;
