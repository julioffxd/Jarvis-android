"use strict";

const $ = (id) => document.getElementById(id);
const corpo = document.body;
const mensagens = $("mensagens");
const campo = $("campo");
const enviar = $("enviar");
const microfone = $("microfone");
const menu = $("menu");

const SAUDACAO = "Sistemas online e operacionais. Como posso ajudar você hoje?";
const CHAVE = "jarvis-dados";
const MAX_CONVERSAS = 30;   // conversas guardadas neste aparelho
const MAX_SALVAS = 100;     // mensagens guardadas por conversa
const MAX_ENVIADAS = 20;    // mensagens recentes que o JARVIS recebe
const MAX_TEXTO = 8000;     // caracteres por mensagem recente
const MAX_MEMORIAS = 50;

// ---------- Dados guardados no aparelho ----------

let dados = carregar();

function carregar() {
  let salvo = {};
  try {
    salvo = JSON.parse(localStorage.getItem(CHAVE)) || {};
  } catch {
    // Dados estragados: começa do zero
  }
  const conversas = (Array.isArray(salvo.conversas) ? salvo.conversas : [])
    .filter((c) => c && typeof c.id === "string" && Array.isArray(c.itens))
    .map((c) => ({
      id: c.id,
      ambiente: typeof c.ambiente === "string" ? c.ambiente : undefined,
      itens: c.itens.filter((m) => m && (m.role === "user" || m.role === "model") && typeof m.text === "string")
    }));
  return {
    conversas,
    atual: typeof salvo.atual === "string" ? salvo.atual : novoId(),
    memorias: (Array.isArray(salvo.memorias) ? salvo.memorias : []).filter((m) => typeof m === "string"),
    falar: salvo.falar !== false,
    continua: salvo.continua === true
  };
}

function salvar() {
  dados.conversas = dados.conversas.filter((c) => c.itens.length).slice(-MAX_CONVERSAS);
  for (const c of dados.conversas) c.itens = c.itens.slice(-MAX_SALVAS);
  dados.memorias = dados.memorias.slice(-MAX_MEMORIAS);
  try {
    localStorage.setItem(CHAVE, JSON.stringify(dados));
  } catch {
    // Sem espaço ou em modo privado: vale só enquanto a página estiver aberta
  }
}

function novoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function itensDe(id) {
  return dados.conversas.find((c) => c.id === id)?.itens || [];
}

// ---------- Texto formatado, sempre sem usar HTML vindo da IA ----------

function criar(tag, texto, classe) {
  const elemento = document.createElement(tag);
  if (texto) elemento.textContent = texto;
  if (classe) elemento.className = classe;
  return elemento;
}

function criarLink(texto, url, classe) {
  let destino;
  try {
    destino = new URL(url);
  } catch {
    return document.createTextNode(texto);
  }
  if (destino.protocol !== "https:" && destino.protocol !== "http:") return document.createTextNode(texto);
  const link = criar("a", texto, classe);
  link.href = destino.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function escreverLinha(pai, texto) {
  const padrao = /`([^`]+)`|\*\*(.+?)\*\*|\*([^\s*](?:[^*]*[^\s*])?)\*|\[([^\]]+)\]\(([^\s)]+)\)/g;
  let fim = 0;
  for (const parte of texto.matchAll(padrao)) {
    pai.append(texto.slice(fim, parte.index));
    if (parte[1]) pai.append(criar("code", parte[1]));
    else if (parte[2]) escreverLinha(pai.appendChild(criar("strong")), parte[2]);
    else if (parte[3]) pai.append(criar("em", parte[3]));
    else pai.append(criarLink(parte[4], parte[5]));
    fim = parte.index + parte[0].length;
  }
  pai.append(texto.slice(fim));
}

function criarCodigo(codigo) {
  const bloco = criar("div", "", "codigo");
  const botao = criar("button", "Copiar código");
  botao.type = "button";
  botao.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(codigo);
      botao.textContent = "Copiado";
    } catch {
      botao.textContent = "Não foi possível copiar";
    }
    setTimeout(() => { botao.textContent = "Copiar código"; }, 2000);
  });
  const pre = criar("pre");
  pre.append(criar("code", codigo));
  bloco.append(pre, botao);
  return bloco;
}

function criarTabela(linhas) {
  const tabela = criar("table");
  linhas.forEach((linha, n) => {
    if (n === 1) return; // linha de traços
    const tr = tabela.appendChild(criar("tr"));
    for (const celula of linha.trim().replace(/^\||\|$/g, "").split("|")) {
      escreverLinha(tr.appendChild(criar(n ? "td" : "th")), celula.trim());
    }
  });
  const caixa = criar("div", "", "tabela");
  caixa.append(tabela);
  return caixa;
}

function escreverTexto(pai, texto) {
  const linhas = texto.replace(/\r/g, "").split("\n");
  const item = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/;
  const separador = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  let i = 0;

  while (i < linhas.length) {
    const linha = linhas[i];

    if (/^\s*```/.test(linha)) {
      const codigo = [];
      while (++i < linhas.length && !/^\s*```/.test(linhas[i])) codigo.push(linhas[i]);
      i++;
      pai.append(criarCodigo(codigo.join("\n")));
    } else if (linha.includes("|") && separador.test(linhas[i + 1] || "") && linhas[i + 1].includes("|")) {
      const tabela = [];
      while (i < linhas.length && linhas[i].includes("|")) tabela.push(linhas[i++]);
      pai.append(criarTabela(tabela));
    } else if (item.test(linha)) {
      const numerada = Boolean(item.exec(linha)[1]);
      const lista = pai.appendChild(criar(numerada ? "ol" : "ul"));
      if (numerada) lista.start = Number(item.exec(linha)[1]);
      while (i < linhas.length) {
        const achado = item.exec(linhas[i]);
        if (!achado || Boolean(achado[1]) !== numerada) break;
        escreverLinha(lista.appendChild(criar("li")), achado[2]);
        i++;
      }
    } else if (/^\s*#{1,6}\s/.test(linha)) {
      escreverLinha(pai.appendChild(criar("h3")), linha.replace(/^\s*#+\s*/, ""));
      i++;
    } else if (!linha.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(linha)) {
      i++;
    } else {
      const p = pai.appendChild(criar("p"));
      escreverLinha(p, linha);
      i++;
      while (i < linhas.length && linhas[i].trim() && !item.test(linhas[i]) &&
             !/^\s*(```|#{1,6}\s|\|)/.test(linhas[i])) {
        p.append(criar("br"));
        escreverLinha(p, linhas[i++]);
      }
    }
  }
}

function textoParaFalar(texto) {
  const limpo = texto
    .replace(/```[\s\S]*?(```|$)/g, " O código está na tela. ")
    .replace(/^\s*\|.*$/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s*(#{1,6}|[-*•])\s+/gm, "")
    .replace(/[*_`#]/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (limpo.length <= 1400) return limpo;
  const corte = limpo.slice(0, 1400);
  return corte.slice(0, corte.lastIndexOf(" ")) + "... O restante está na tela.";
}

// ---------- Mensagens ----------

// nova: falso quando a mensagem vem de uma conversa guardada
function mostrarMensagem(texto, classe, acoes = [], nova = true) {
  const div = criar("div", "", "mensagem " + classe);
  if (classe === "usuario") div.textContent = texto;
  else escreverTexto(div, texto);

  const links = acoes.filter((a) => a?.tipo === "abrir" || a?.tipo === "fonte");
  if (links.length) {
    const area = div.appendChild(criar("div", "", "acoes"));
    for (const { tipo, nome, url } of links) {
      area.append(criarLink(tipo === "abrir" ? "Abrir " + nome : nome, url, tipo));
    }
  }
  for (const acao of acoes) {
    if (acao?.tipo === "imagem") div.append(mostrarImagem(acao, nova));
    if (acao?.tipo === "arquivo") div.append(mostrarArquivo(acao));
    if (acao?.tipo === "agenda") div.append(mostrarAgenda(acao));
  }
  mensagens.append(div);
  mensagens.scrollTop = mensagens.scrollHeight;
}

function mostrarConversa() {
  mensagens.textContent = "";
  mostrarMensagem(SAUDACAO, "jarvis");
  for (const { role, text, acoes } of itensDe(dados.atual)) {
    mostrarMensagem(text, role === "user" ? "usuario" : "jarvis", Array.isArray(acoes) ? acoes : [], false);
  }
}

// ---------- Estado na tela ----------

let conectado = null;
let pensando = false;

const ESTADOS = {
  pronto: "Assistente virtual online",
  offline: "Sem conexão",
  ouvindo: "Ouvindo...",
  pensando: "Pensando...",
  falando: "Falando..."
};

function atualizarEstado() {
  const estado = pensando ? "pensando" : ouvindo ? "ouvindo" : falando ? "falando"
    : conectado === false ? "offline" : "pronto";
  corpo.dataset.estado = estado;
  $("estado").textContent = conectado === null && estado === "pronto" ? "Conectando..." : ESTADOS[estado];
  microfone.setAttribute("aria-label",
    ouvindo ? "Parar de ouvir" : falando ? "Parar de falar" : "Falar com o JARVIS");
  for (const botao of [enviar, $("anexar"), $("nova"), $("apagar-tudo")]) botao.disabled = pensando;
}

async function verificarConexao() {
  try {
    const resposta = await fetch("status", { cache: "no-store", signal: AbortSignal.timeout(60000) });
    const { voz } = await resposta.json();
    conectado = resposta.ok;
    vozPropria = voz === true;
  } catch {
    conectado = false;
  }
  atualizarEstado();
}

// ---------- Voz do JARVIS ----------

const audio = new Audio();
let vozPropria = false;
let falando = false;
let fala = 0; // muda a cada fala, para cancelar a anterior

function pararFala() {
  fala++;
  falando = false;
  audio.pause();
  window.speechSynthesis?.cancel();
  calarNativo();
  atualizarEstado();
}

async function falarTexto(texto) {
  const limpo = textoParaFalar(texto);
  pararFala();
  if (!limpo) return true;
  const minha = fala;
  falando = true;
  atualizarEstado();

  let falou = false;
  if (vozPropria && senhaDono) falou = await falarComVozPropria(limpo, minha);
  if (!falou && minha === fala) falou = await falarComAparelho(limpo, minha);

  if (minha !== fala) return false; // interrompida
  falando = false;
  atualizarEstado();
  return falou;
}

async function falarComVozPropria(texto, minha) {
  let endereco;
  try {
    const resposta = await fetch("voz", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cabecalhoDono() },
      body: JSON.stringify({ texto }),
      signal: AbortSignal.timeout(25000)
    });
    if (!resposta.ok) return false;
    endereco = URL.createObjectURL(await resposta.blob());
    if (minha !== fala) return false;
    audio.src = endereco;
    await new Promise((resolver, rejeitar) => {
      audio.onended = audio.onpause = resolver;
      audio.onerror = rejeitar;
      audio.play().catch(rejeitar);
    });
    return true;
  } catch {
    return false;
  } finally {
    if (endereco) URL.revokeObjectURL(endereco);
  }
}

function escolherVoz() {
  const vozes = speechSynthesis.getVoices().filter((v) => /^pt[-_]BR/i.test(v.lang));
  return vozes.find((v) => /daniel|ant[oô]nio|felipe|ricardo|male|masculin/i.test(v.name) && !/female/i.test(v.name))
    || vozes[0] || null;
}

async function falarComAparelho(texto, minha) {
  if (aplicativo) return falarNativo(texto);
  if (!("speechSynthesis" in window)) return false;
  // Em pedaços, porque o Chrome corta falas longas
  const pedacos = texto.match(/.{1,180}(?:[.!?;:,]\s|\s|$)|.{1,180}/g) || [];
  for (const pedaco of pedacos) {
    if (minha !== fala) return false;
    const ok = await new Promise((resolver) => {
      const u = new SpeechSynthesisUtterance(pedaco);
      const voz = escolherVoz();
      if (voz) u.voice = voz;
      u.lang = "pt-BR";
      u.pitch = 0.85;
      // Alguns aparelhos nunca avisam que a fala terminou
      const limite = setTimeout(() => resolver(false), 4000 + pedaco.length * 150);
      const terminar = (certo) => { clearTimeout(limite); resolver(certo); };
      u.onend = () => terminar(true);
      u.onerror = () => terminar(false);
      speechSynthesis.speak(u);
    });
    if (!ok) return false;
  }
  return true;
}

// ---------- Microfone ----------

const Reconhecimento = aplicativo ? EscutaNativa : window.SpeechRecognition || window.webkitSpeechRecognition;
let reconhecimento = null;
let ouvindo = false;

const ERROS_MICROFONE = {
  "not-allowed": "Preciso da permissão do microfone. Libere nas configurações do site, no navegador.",
  "service-not-allowed": "Este navegador não permite reconhecimento de voz. Tente pelo Chrome.",
  "audio-capture": "Não encontrei um microfone neste aparelho.",
  "network": "O reconhecimento de voz precisa de internet."
};

function ouvir() {
  if (!Reconhecimento) {
    mostrarMensagem("Este navegador não tem reconhecimento de voz. Tente pelo Chrome no Android.", "jarvis erro");
    return;
  }
  if (ouvindo || pensando) return;
  pararFala();

  const sessao = new Reconhecimento();
  reconhecimento = sessao;
  sessao.lang = "pt-BR";
  sessao.interimResults = true;
  let ouvido = "";

  sessao.onresult = (evento) => {
    ouvido = [...evento.results].map((r) => r[0].transcript).join(" ").replace(/\s+/g, " ").trim();
    campo.value = ouvido;
  };
  sessao.onerror = ({ error }) => {
    if (ERROS_MICROFONE[error]) mostrarMensagem(ERROS_MICROFONE[error], "jarvis erro");
    if (error !== "no-speech") ouvido = "";
  };
  sessao.onend = () => {
    if (reconhecimento !== sessao) return;
    reconhecimento = null;
    ouvindo = false;
    atualizarEstado();
    if (ouvido) mandar(ouvido, true);
  };

  try {
    sessao.start();
    ouvindo = true;
  } catch {
    reconhecimento = null;
  }
  atualizarEstado();
}

function cancelarEscuta() {
  const sessao = reconhecimento;
  reconhecimento = null;
  ouvindo = false;
  sessao?.abort();
  atualizarEstado();
}

microfone.addEventListener("click", () => {
  if (ouvindo) reconhecimento?.stop(); // envia o que já ouviu
  else if (falando) pararFala();
  else ouvir();
});

// ---------- Envio ----------

// Conta ao JARVIS o que houve em cada mensagem além do texto
function textoComContexto({ role, text, nota }) {
  return { role, text: (text + (nota ? `\n(${nota})` : "")).slice(0, MAX_TEXTO) };
}

async function mandar(texto, porVoz = false) {
  const enviados = anexos;
  const mensagem = texto.trim().slice(0, 4000) || (enviados.length ? "Analise o que enviei." : "");
  if (!mensagem || pensando) return;

  if (ouvindo) cancelarEscuta();
  pararFala();
  const conversa = dados.atual;
  const nomes = enviados.map(({ nome }) => nome).join(", ");
  mostrarMensagem(mensagem + (nomes ? `\n[${nomes}]` : ""), "usuario");
  anexos = [];
  mostrarAnexos();
  campo.value = "";
  pensando = true;
  atualizarEstado();

  let resposta = null;
  try {
    const perguntar = () => fetch("chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cabecalhoDono() },
      body: JSON.stringify({
        message: mensagem,
        history: itensDe(conversa).slice(-MAX_ENVIADAS).map(textoComContexto),
        memorias: dados.memorias,
        arquivos: enviados,
        ambiente: dados.conversas.find((c) => c.id === conversa)?.ambiente,
        aparelho: aplicativo ? "app" : "web"
      }),
      signal: AbortSignal.timeout(senhaDono ? 300000 : 90000)
    });
    let pedido = await perguntar();
    // Erro do Render (sem JSON) enquanto o servidor acorda ou troca de versão: tenta mais uma vez.
    // No modo dono não, para não repetir uma proposta já enviada ao GitHub
    if (!senhaDono && pedido.status >= 502 && !(pedido.headers.get("content-type") || "").includes("json")) {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      pedido = await perguntar();
    }
    const dadosResposta = await pedido.json().catch(() => ({}));
    if (!pedido.ok || typeof dadosResposta.response !== "string") {
      throw new Error(dadosResposta.error || "Erro na comunicação.");
    }

    conectado = true;
    resposta = dadosResposta.response;
    const acoes = Array.isArray(dadosResposta.acoes) ? dadosResposta.acoes : [];
    mostrarMensagem(resposta, "jarvis", acoes);
    executarNoAparelho(acoes);

    for (const { tipo, texto: fato } of acoes) {
      if (tipo === "lembrar" && !dados.memorias.includes(fato)) dados.memorias.push(fato);
      if (tipo === "esquecer") dados.memorias = dados.memorias.filter((m) => m !== fato);
    }

    // Só entra no histórico o que foi respondido
    let destino = dados.conversas.find((c) => c.id === conversa);
    if (!destino) dados.conversas.push(destino = { id: conversa, itens: [] });
    // Onde o Claude guardou os arquivos desta conversa, para poder mudar depois
    if (dadosResposta.ambiente) destino.ambiente = dadosResposta.ambiente;
    const nota = [
      nomes && `Arquivos enviados nesta mensagem: ${nomes}`,
      ...acoes.filter((a) => a.tipo === "imagem").map((a) => `Imagem criada em resposta: ${a.descricao}`),
      ...acoes.filter((a) => a.tipo === "arquivo").map((a) => `Arquivo criado em resposta: ${a.nome}`)
    ].filter(Boolean).join(". ");
    destino.itens.push(
      { role: "user", text: mensagem, ...(nota ? { nota } : {}) },
      // Arquivos criados são grandes demais para guardar aqui
      { role: "model", text: resposta, acoes: acoes.filter((a) => ["abrir", "fonte", "imagem", "agenda"].includes(a.tipo)) }
    );
    salvar();
  } catch (error) {
    const rede = ["TypeError", "TimeoutError", "AbortError"].includes(error.name);
    if (rede) conectado = false;
    mostrarMensagem("Não consegui responder: " +
      (rede ? "sem conexão com o servidor. Tente novamente." : error.message), "jarvis erro");
    if (!campo.value) campo.value = mensagem;
    if (!anexos.length) {
      anexos = enviados;
      mostrarAnexos();
    }
  } finally {
    pensando = false;
    atualizarEstado();
  }

  if (resposta === null) return;
  const falou = dados.falar ? await falarTexto(resposta) : true;
  // Só volta a ouvir se a pessoa falou, a resposta terminou e a página está visível
  if (porVoz && falou && dados.continua && !pensando && !ouvindo && !menu.open &&
      document.visibilityState === "visible") ouvir();
}

$("formulario").addEventListener("submit", (evento) => {
  evento.preventDefault();
  mandar(campo.value);
});

// ---------- Menu ----------

function criarItem(texto, rotuloApagar, aoApagar, aoAbrir, atual) {
  const li = criar("li");
  const principal = criar(aoAbrir ? "button" : "span", texto);
  if (aoAbrir) {
    principal.type = "button";
    principal.setAttribute("aria-current", String(atual));
    principal.disabled = pensando;
    principal.addEventListener("click", aoAbrir);
  }
  const apagar = criar("button", "", "icone");
  apagar.type = "button";
  apagar.textContent = "×";
  apagar.disabled = pensando;
  apagar.setAttribute("aria-label", rotuloApagar + ": " + texto);
  apagar.addEventListener("click", aoApagar);
  li.append(principal, apagar);
  return li;
}

function mostrarMenu() {
  const conversas = $("lista-conversas");
  conversas.textContent = "";
  for (const c of [...dados.conversas].reverse()) {
    conversas.append(criarItem(c.itens[0].text.slice(0, 60), "Apagar conversa", () => {
      if (!confirm("Apagar esta conversa?")) return;
      dados.conversas = dados.conversas.filter((outra) => outra.id !== c.id);
      if (dados.atual === c.id) novaConversa();
      salvar();
      mostrarMenu();
    }, () => {
      pararFala();
      dados.atual = c.id;
      salvar();
      mostrarConversa();
      menu.close();
    }, c.id === dados.atual));
  }
  if (!dados.conversas.length) conversas.append(criar("li", "Nenhuma conversa salva."));

  const memorias = $("lista-memorias");
  memorias.textContent = "";
  for (const fato of dados.memorias) {
    memorias.append(criarItem(fato, "Esquecer", () => {
      dados.memorias = dados.memorias.filter((m) => m !== fato);
      salvar();
      mostrarMenu();
    }));
  }
  if (!dados.memorias.length) memorias.append(criar("li", "Nada guardado ainda."));

  $("falar-respostas").checked = dados.falar;
  $("conversa-continua").checked = dados.continua;
  mostrarDono();
}

function novaConversa() {
  pararFala();
  dados.atual = novoId();
  salvar();
  mostrarConversa();
}

$("nova").addEventListener("click", novaConversa);
$("abrir-menu").addEventListener("click", () => {
  if (ouvindo) cancelarEscuta();
  mostrarMenu();
  menu.showModal();
});
$("fechar-menu").addEventListener("click", () => menu.close());
menu.addEventListener("click", (evento) => {
  if (evento.target !== menu) return;
  const { left, right, top, bottom } = menu.getBoundingClientRect();
  const dentro = evento.clientX >= left && evento.clientX <= right && evento.clientY >= top && evento.clientY <= bottom;
  if (!dentro) menu.close();
});
$("falar-respostas").addEventListener("change", (evento) => {
  dados.falar = evento.target.checked;
  if (!dados.falar) pararFala();
  salvar();
});
$("conversa-continua").addEventListener("change", (evento) => {
  dados.continua = evento.target.checked;
  salvar();
});
$("apagar-tudo").addEventListener("click", () => {
  if (!confirm("Apagar todas as conversas e memórias deste aparelho?")) return;
  dados.conversas = [];
  dados.memorias = [];
  novaConversa();
  mostrarMenu();
});

// ---------- Instalação e início ----------

let convite = null;
window.addEventListener("beforeinstallprompt", (evento) => {
  evento.preventDefault();
  convite = evento;
  $("instalar").hidden = false;
});
$("instalar").addEventListener("click", async () => {
  await convite?.prompt();
  convite = null;
  $("instalar").hidden = true;
});

// Mantém tudo igual quando o JARVIS está aberto em duas abas
window.addEventListener("storage", (evento) => {
  if (evento.key !== CHAVE && evento.key !== null) return;
  const atual = dados.atual;
  dados = { ...carregar(), atual };
  if (!pensando) mostrarConversa();
  if (menu.open) mostrarMenu();
});
window.addEventListener("online", verificarConexao);
window.addEventListener("offline", () => { conectado = false; atualizarEstado(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && ouvindo) cancelarEscuta();
});

if ("serviceWorker" in navigator && !aplicativo) navigator.serviceWorker.register("sw.js").catch(() => {});

mostrarConversa();
atualizarEstado();
verificarConexao();
