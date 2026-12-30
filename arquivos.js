// Arquivos que o usuário envia e arquivos que o JARVIS cria

const PDFDocument = require("pdfkit");
const { Document, HeadingLevel, Packer, Paragraph, TextRun } = require("docx");

const MAX_ARQUIVOS = 4;
const MAX_BASE64 = 6 * 1024 * 1024; // soma dos arquivos enviados
const MAX_TEXTO = 100000;           // caracteres de cada arquivo de texto
const MAX_CRIADO = 200000;          // caracteres de cada arquivo criado

const IMAGENS = ["image/jpeg", "image/png", "image/webp"];
const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// Só o Claude abre estes, com código (modo dono)
const PLANILHAS = {
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    xls: "application/vnd.ms-excel",
    csv: "text/csv",
    docx: WORD,
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
};

const extensaoDe = (nome) => /\.([a-z0-9]+)$/i.exec(nome)?.[1].toLowerCase();

const limparNome = (nome) =>
    String(nome || "").replace(/[\\/:*?"<>|\u0000-\u001F]/g, "-").replace(/^\.+/, "").trim().slice(-80);

// Devolve { imagens, pdfs, textos, planilhas } ou lança um erro que pode ser mostrado ao usuário
function prepararArquivos(lista, comCodigo) {
    const pronto = { imagens: [], pdfs: [], textos: [], planilhas: [] };
    if (lista === undefined) return pronto;
    if (!Array.isArray(lista) || lista.length > MAX_ARQUIVOS) {
        throw new Error(`Envie no máximo ${MAX_ARQUIVOS} arquivos por vez.`);
    }

    let total = 0;
    for (const item of lista) {
        const { nome, mime, dados } = item || {};
        if (typeof nome !== "string" || typeof mime !== "string" || typeof dados !== "string" ||
            !dados || !/^[A-Za-z0-9+/]+={0,2}$/.test(dados)) {
            throw new Error("Arquivo inválido.");
        }
        total += dados.length;
        if (total > MAX_BASE64) throw new Error("Arquivos grandes demais. O limite é de cerca de 4 MB.");

        const arquivo = { nome: nome.replace(/[\r\n]/g, " ").slice(0, 120), mime, dados };
        if (IMAGENS.includes(mime)) {
            pronto.imagens.push(arquivo);
        } else if (mime === "application/pdf") {
            pronto.pdfs.push(arquivo);
        } else if (comCodigo && Object.hasOwn(PLANILHAS, extensaoDe(arquivo.nome) || "")) {
            pronto.planilhas.push({ nome: limparNome(arquivo.nome), mime: PLANILHAS[extensaoDe(arquivo.nome)], dados });
        } else {
            const texto = Buffer.from(dados, "base64").toString("utf8").replace(/^\uFEFF/, "");
            if (texto.includes("\u0000") || texto.includes("\uFFFD")) {
                throw new Error(`Não consigo ler "${arquivo.nome}". Aceito imagens, PDF e arquivos de texto.`);
            }
            if (texto.length > MAX_TEXTO) throw new Error(`"${arquivo.nome}" é longo demais para ler de uma vez.`);
            pronto.textos.push({ nome: arquivo.nome, texto });
        }
    }
    return pronto;
}

const textoDoArquivo = ({ nome, texto }) => `Conteúdo do arquivo "${nome}":\n\n${texto}\n\n(fim do arquivo)`;

function partesGemini({ imagens, pdfs, textos }) {
    return [
        ...[...imagens, ...pdfs].map(({ mime, dados }) => ({ inlineData: { mimeType: mime, data: dados } })),
        ...textos.map((arquivo) => ({ text: textoDoArquivo(arquivo) }))
    ];
}

function partesClaude({ imagens, pdfs, textos }) {
    const base64 = ({ mime, dados }) => ({ type: "base64", media_type: mime, data: dados });
    return [
        ...imagens.map((arquivo) => ({ type: "image", source: base64(arquivo) })),
        ...pdfs.map((arquivo) => ({ type: "document", source: base64(arquivo) })),
        ...textos.map((arquivo) => ({ type: "text", text: textoDoArquivo(arquivo) }))
    ];
}

// ---------- Criação ----------

const TIPOS = {
    pdf: "application/pdf",
    docx: WORD,
    txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json",
    html: "text/html", css: "text/css", js: "text/javascript", py: "text/x-python",
    xml: "application/xml", svg: "image/svg+xml"
};

// Títulos (#), listas (-) e negrito (**) viram formatação no PDF e no Word
function lerLinhas(texto) {
    return texto.replace(/\r/g, "").split("\n").map((linha) => {
        const titulo = /^(#{1,3})\s+(.*)$/.exec(linha);
        const item = /^\s*[-*•]\s+(.*)$/.exec(linha);
        const conteudo = titulo ? titulo[2] : item ? item[1] : linha;
        const trechos = conteudo.split(/(\*\*.+?\*\*)/).filter(Boolean).map((trecho) =>
            /^\*\*.+\*\*$/.test(trecho)
                ? { texto: trecho.slice(2, -2), negrito: true }
                : { texto: trecho, negrito: false });
        return { nivel: titulo ? titulo[1].length : 0, item: Boolean(item), trechos };
    });
}

function criarPdf(texto) {
    return new Promise((resolver, rejeitar) => {
        const pdf = new PDFDocument({ size: "A4", margin: 56 });
        const pedacos = [];
        pdf.on("data", (pedaco) => pedacos.push(pedaco));
        pdf.on("end", () => resolver(Buffer.concat(pedacos)));
        pdf.on("error", rejeitar);

        // As fontes padrão do PDF não têm emojis nem alguns símbolos
        const limpar = (t) => t.replace(/[^\u0020-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]/gu, "");
        for (const { nivel, item, trechos } of lerLinhas(texto)) {
            if (!trechos.length) {
                pdf.moveDown(0.6);
                continue;
            }
            const partes = item ? [{ texto: "•  ", negrito: false }, ...trechos] : trechos;
            if (nivel) pdf.moveDown(0.4);
            pdf.fontSize([11, 20, 16, 13][nivel]);
            partes.forEach((trecho, i) => {
                pdf.font(nivel || trecho.negrito ? "Helvetica-Bold" : "Helvetica")
                    .text(limpar(trecho.texto), { continued: i < partes.length - 1, lineGap: 3 });
            });
            if (nivel) pdf.moveDown(0.3);
        }
        pdf.end();
    });
}

function criarWord(texto) {
    const titulos = [undefined, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
    return Packer.toBuffer(new Document({
        sections: [{
            children: lerLinhas(texto).map(({ nivel, item, trechos }) => new Paragraph({
                heading: titulos[nivel],
                bullet: item ? { level: 0 } : undefined,
                children: trechos.map(({ texto: t, negrito }) => new TextRun({ text: t, bold: negrito || undefined }))
            }))
        }]
    }));
}

async function criarArquivo(nome, conteudo) {
    const texto = String(conteudo ?? "");
    if (!texto.trim()) throw new Error("O arquivo ficaria vazio.");
    if (texto.length > MAX_CRIADO) throw new Error("Conteúdo longo demais para um arquivo.");

    const limpo = limparNome(nome);
    const extensao = extensaoDe(limpo);
    if (!extensao || !Object.hasOwn(TIPOS, extensao)) {
        throw new Error("Formato não disponível. Use: " + Object.keys(TIPOS).join(", "));
    }

    let dados;
    if (extensao === "pdf") dados = await criarPdf(texto);
    else if (extensao === "docx") dados = await criarWord(texto);
    else dados = Buffer.from((extensao === "csv" ? "\uFEFF" : "") + texto, "utf8"); // marca que o Excel precisa

    return { tipo: "arquivo", nome: limpo, mime: TIPOS[extensao], dados: dados.toString("base64") };
}

module.exports = { prepararArquivos, partesGemini, partesClaude, criarArquivo, limparNome };
