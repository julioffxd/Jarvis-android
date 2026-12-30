"use strict";
// Imagens, arquivos, agenda, modo dono e ligação com o aplicativo Android.
// Usa criar() e criarLink(), que estão no app.js.

// No aplicativo Android existe window.JarvisApp; no navegador, não.
const aplicativo = window.JarvisApp || null;

// ---------- Arquivos enviados pelo usuário ----------

const MAX_ANEXOS = 4;
const MAX_ENVIO = 6 * 1024 * 1024; // igual ao limite do servidor
let anexos = [];

function lerBase64(blob) {
  return new Promise((resolver, rejeitar) => {
    const leitor = new FileReader();
    leitor.onload = () => resolver(leitor.result.slice(leitor.result.indexOf(",") + 1));
    leitor.onerror = () => rejeitar(new Error("Não consegui abrir o arquivo."));
    leitor.readAsDataURL(blob);
  });
}

// Fotos do celular são grandes: diminui antes de enviar
async function reduzirImagem(arquivo) {
  const imagem = await createImageBitmap(arquivo);
  const escala = Math.min(1, 1600 / Math.max(imagem.width, imagem.height));
  const tela = document.createElement("canvas");
  tela.width = Math.max(1, Math.round(imagem.width * escala));
  tela.height = Math.max(1, Math.round(imagem.height * escala));
  const desenho = tela.getContext("2d");
  desenho.fillStyle = "white"; // JPEG não tem transparência
  desenho.fillRect(0, 0, tela.width, tela.height);
  desenho.drawImage(imagem, 0, 0, tela.width, tela.height);
  return new Promise((resolver, rejeitar) =>
    tela.toBlob((blob) => blob ? resolver(blob) : rejeitar(new Error("Não consegui abrir a imagem.")), "image/jpeg", 0.85));
}

async function anexar(arquivos) {
  for (const arquivo of arquivos) {
    try {
      if (anexos.length >= MAX_ANEXOS) throw new Error(`Envie no máximo ${MAX_ANEXOS} arquivos por vez.`);
      let blob = arquivo;
      if (arquivo.type.startsWith("image/") && arquivo.type !== "image/svg+xml") {
        blob = await reduzirImagem(arquivo).catch(() => {
          throw new Error(`Não consegui abrir a imagem "${arquivo.name}".`);
        });
      }
      if (!blob.size) throw new Error(`"${arquivo.name}" está vazio.`);
      const dados = blob.size > MAX_ENVIO ? "" : await lerBase64(blob);
      const total = anexos.reduce((soma, anexo) => soma + anexo.dados.length, dados.length);
      if (!dados || total > MAX_ENVIO) throw new Error("Arquivos grandes demais. O limite é de cerca de 4 MB.");
      anexos.push({ nome: arquivo.name, mime: blob.type || "text/plain", dados });
    } catch (error) {
      mostrarMensagem(error.message, "jarvis erro");
    }
  }
  mostrarAnexos();
}

function mostrarAnexos() {
  const lista = document.getElementById("anexos");
  lista.textContent = "";
  lista.hidden = !anexos.length;
  anexos.forEach((anexo) => {
    const botao = criar("button", anexo.nome + "  ×");
    botao.type = "button";
    botao.setAttribute("aria-label", "Tirar o arquivo " + anexo.nome);
    botao.addEventListener("click", () => {
      anexos = anexos.filter((outro) => outro !== anexo);
      mostrarAnexos();
    });
    lista.append(botao);
  });
}

document.getElementById("anexar").addEventListener("click", () => document.getElementById("arquivos").click());
document.getElementById("arquivos").addEventListener("change", async (evento) => {
  const escolhidos = [...evento.target.files];
  evento.target.value = "";
  await anexar(escolhidos);
});

// ---------- Arquivos e imagens criados pelo JARVIS ----------

function botao(texto, aoTocar, classe) {
  const b = criar("button", texto, classe);
  b.type = "button";
  b.addEventListener("click", async () => {
    b.disabled = true;
    try {
      await aoTocar();
    } catch (error) {
      if (error.name !== "AbortError") mostrarMensagem(error.message || "Não deu certo. Tente de novo.", "jarvis erro");
    } finally {
      b.disabled = false;
    }
  });
  return b;
}

// O aplicativo devolve um texto vazio quando deu certo, ou o motivo da falha
function pedirAoAplicativo(resultado) {
  if (resultado) throw new Error(resultado);
}

function botoesDeArquivo(blob, nome) {
  const area = criar("div", "", "acoes");
  if (aplicativo) {
    area.append(
      botao("Baixar", async () => {
        pedirAoAplicativo(aplicativo.salvarArquivo(nome, blob.type, await lerBase64(blob), false));
        mostrarMensagem(`"${nome}" foi salvo na pasta Downloads.`, "jarvis");
      }, "abrir"),
      botao("Compartilhar", async () =>
        pedirAoAplicativo(aplicativo.salvarArquivo(nome, blob.type, await lerBase64(blob), true))));
    return area;
  }
  area.append(botao("Baixar", () => baixar(blob, nome), "abrir"));
  const arquivo = new File([blob], nome, { type: blob.type });
  if (navigator.canShare?.({ files: [arquivo] })) {
    area.append(botao("Compartilhar", () => navigator.share({ files: [arquivo] })));
  }
  return area;
}

function baixar(blob, nome) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = nome;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

function mostrarArquivo({ nome, mime, dados }) {
  const caixa = criar("div", "", "arquivo");
  const bytes = Uint8Array.from(atob(dados), (letra) => letra.charCodeAt(0));
  const blob = new Blob([bytes], { type: mime });
  caixa.append(criar("strong", nome));
  if (["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mime)) { // gráficos
    const img = document.createElement("img");
    img.alt = nome;
    img.src = URL.createObjectURL(blob);
    img.addEventListener("load", () => caixa.scrollIntoView({ block: "nearest" }), { once: true });
    caixa.append(img);
  }
  caixa.append(botoesDeArquivo(blob, nome));
  return caixa;
}

function mostrarImagem(acao, agora) {
  const caixa = criar("div", "", "imagem");

  // Se a pessoa abriu outra conversa enquanto isso, não gasta outra tentativa
  const tentarDepois = (tentativa, ms) => setTimeout(() => {
    if (caixa.isConnected) carregar(tentativa);
  }, ms);

  async function carregar(tentativa = 1) {
    caixa.textContent = "";
    const aviso = caixa.appendChild(criar("p", "Criando a imagem... pode levar até um minuto."));
    const img = document.createElement("img");
    img.alt = acao.descricao;
    try {
      const resposta = await fetch("imagem", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...cabecalhoDono() },
        body: JSON.stringify({ descricao: acao.descricao, formato: acao.formato, semente: acao.semente }),
        signal: AbortSignal.timeout(130000)
      });
      const espera = Number(resposta.headers.get("retry-after"));
      if (resposta.status === 429 && espera > 0 && espera <= 60 && tentativa <= 4) {
        const { error } = await resposta.json().catch(() => ({}));
        aviso.textContent = `${error || "O gerador está ocupado."} Tento de novo em ${espera} segundos.`;
        tentarDepois(tentativa + 1, espera * 1000 + 1000);
        return;
      }
      if (resposta.status >= 500 && tentativa <= 2) {
        aviso.textContent = "O gerador falhou. Já estou tentando de novo...";
        tentarDepois(tentativa + 1, 4000);
        return;
      }
      if (!resposta.ok) {
        const { error } = await resposta.json().catch(() => ({}));
        throw Object.assign(new Error(error || "Não consegui criar a imagem."), { status: resposta.status });
      }
      const blob = await resposta.blob();
      img.src = URL.createObjectURL(blob);
      const extensao = { "image/png": "png", "image/webp": "webp" }[blob.type] || "jpg";
      aviso.replaceWith(img);
      if (resposta.headers.get("x-jarvis-reserva")) {
        caixa.append(criar("p", "Feita pelo gerador reserva, que é mais simples e põe o logo dele no canto."));
      }
      caixa.append(botoesDeArquivo(blob, `jarvis-${acao.semente}.${extensao}`));
    } catch (error) {
      aviso.textContent = error.status ? error.message
        : error.name === "TimeoutError" ? "O gerador demorou demais. Tente de novo."
        : "Não consegui criar a imagem. Confira a internet.";
      caixa.append(botao("Tentar de novo", () => carregar()));
    }
    img.addEventListener("load", () => caixa.scrollIntoView({ block: "nearest" }), { once: true });
  }

  if (agora) carregar();
  else caixa.append(botao("Ver a imagem criada", () => carregar())); // conversa antiga: só gera de novo se pedir
  return caixa;
}

// ---------- Agenda ----------

function mostrarAgenda(evento) {
  const caixa = criar("div", "", "arquivo");
  const quando = new Date(evento.inicio + ":00Z").toLocaleString("pt-BR",
    { timeZone: "UTC", weekday: "long", day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" });
  caixa.append(criar("strong", evento.titulo), criar("p", quando));

  const area = caixa.appendChild(criar("div", "", "acoes"));
  if (aplicativo) {
    area.append(botao("Abrir na agenda", () => pedirAoAplicativo(aplicativo.executar(JSON.stringify(evento))), "abrir"));
    return caixa;
  }

  const compacta = (data) => data.replace(/[-:]/g, "") + "00";
  const google = new URL("https://calendar.google.com/calendar/render");
  google.search = new URLSearchParams({
    action: "TEMPLATE",
    text: evento.titulo,
    dates: `${compacta(evento.inicio)}/${compacta(evento.fim)}`,
    details: evento.descricao,
    location: evento.local
  });
  area.append(criarLink("Google Agenda", google.href, "abrir"), botao("Outra agenda", () => {
    const limpar = (texto) => texto.replace(/\\/g, "\\\\").replace(/([;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
    const linhas = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//JARVIS//PT-BR", "BEGIN:VEVENT",
      `UID:${crypto.randomUUID()}`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`,
      `DTSTART:${compacta(evento.inicio)}`, `DTEND:${compacta(evento.fim)}`,
      `SUMMARY:${limpar(evento.titulo)}`,
      ...(evento.local ? [`LOCATION:${limpar(evento.local)}`] : []),
      ...(evento.descricao ? [`DESCRIPTION:${limpar(evento.descricao)}`] : []),
      "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Lembrete", "TRIGGER:-PT30M", "END:VALARM",
      "END:VEVENT", "END:VCALENDAR", ""
    ];
    baixar(new Blob([linhas.join("\r\n")], { type: "text/calendar" }), "compromisso.ics");
  }));
  return caixa;
}

// ---------- Aparelho (só no aplicativo) ----------

const DO_APARELHO = ["alarme", "timer", "aplicativo", "ligar", "lanterna", "agenda"];

function executarNoAparelho(acoes) {
  if (!aplicativo) return;
  for (const acao of acoes.filter(({ tipo }) => DO_APARELHO.includes(tipo))) {
    const falha = aplicativo.executar(JSON.stringify(acao));
    if (falha) mostrarMensagem(falha, "jarvis erro");
  }
}

// O navegador interno do Android não ouve nem fala: quem faz isso é o aplicativo.
// Ele avisa a página chamando window.jarvisNativo(evento, valor).
let escutaNativa = null;
let falaNativa = null;

class EscutaNativa {
  start() {
    escutaNativa = this;
    aplicativo.ouvir();
  }
  stop() { aplicativo.pararDeOuvir(); }
  abort() {
    escutaNativa = null;
    aplicativo.cancelarEscuta();
    this.onend?.();
  }
}

window.jarvisNativo = (evento, valor) => {
  if (evento === "falou") {
    falaNativa?.(valor === "ok");
    falaNativa = null;
  } else if (escutaNativa) {
    if (evento === "texto") escutaNativa.onresult?.({ results: [[{ transcript: valor }]] });
    if (evento === "erro") escutaNativa.onerror?.({ error: valor });
    if (evento === "fim") {
      const escuta = escutaNativa;
      escutaNativa = null;
      escuta.onend?.();
    }
  }
};

function falarNativo(texto) {
  return new Promise((resolver) => {
    falaNativa?.(false);
    falaNativa = resolver;
    aplicativo.falar(texto);
  });
}

function calarNativo() {
  aplicativo?.calar();
  falaNativa?.(false);
  falaNativa = null;
}

// ---------- Modo dono ----------

const CHAVE_SENHA = "jarvis-senha";
let senhaDono = "";
try {
  senhaDono = localStorage.getItem(CHAVE_SENHA) || "";
} catch {
  // Modo privado
}

const cabecalhoDono = () => senhaDono ? { "X-Jarvis-Senha": encodeURIComponent(senhaDono) } : {};

function guardarSenha(senha) {
  senhaDono = senha;
  try {
    if (senha) localStorage.setItem(CHAVE_SENHA, senha);
    else localStorage.removeItem(CHAVE_SENHA);
  } catch {
    // Vale só enquanto a página estiver aberta
  }
}

function mostrarDono(texto) {
  document.getElementById("tipo-voz").textContent = !vozPropria
    ? "Usando a voz do aparelho. A voz personalizada ainda não foi configurada."
    : senhaDono ? "Usando a voz personalizada do JARVIS."
    : "Usando a voz do aparelho. A voz personalizada só funciona no modo dono.";
  document.getElementById("form-dono").hidden = Boolean(senhaDono);
  document.getElementById("sair-dono").hidden = !senhaDono;
  document.getElementById("estado-dono").textContent = texto ||
    (senhaDono ? "Modo dono ligado neste aparelho." : "Libera o Claude (pago por uso), que abre links, analisa planilhas e cria gráficos e Excel, e as propostas de mudança no código.");
}

document.getElementById("form-dono").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const entrada = document.getElementById("senha-dono");
  const senha = entrada.value;
  if (!senha) return;
  mostrarDono("Conferindo...");
  try {
    const resposta = await fetch("dono", {
      method: "POST",
      headers: { "X-Jarvis-Senha": encodeURIComponent(senha) },
      signal: AbortSignal.timeout(60000)
    });
    const corpoResposta = await resposta.json().catch(() => ({}));
    if (!resposta.ok) return mostrarDono(corpoResposta.error || "Não consegui conferir a senha.");
    guardarSenha(senha);
    entrada.value = "";
    mostrarDono(corpoResposta.claude
      ? "Modo dono ligado: respostas pelo Claude" + (corpoResposta.codigo ? " e propostas de mudança no código." : ".")
      : "Senha certa, mas o Claude ainda não foi configurado no servidor.");
  } catch {
    mostrarDono("Sem conexão com o servidor.");
  }
});
document.getElementById("sair-dono").addEventListener("click", () => {
  guardarSenha("");
  mostrarDono();
});
