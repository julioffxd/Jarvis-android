// Geradores de imagem do JARVIS, em ordem de preferência:
// 1. Gemini pago (só o dono, se IMAGEM_MODELO estiver configurada)
// 2. FLUX.2 na Cloudflare (cota grátis por dia; variáveis CLOUDFLARE_CONTA e CLOUDFLARE_TOKEN)
// 3. Pollinations sem chave (reserva: uma imagem a cada 45 segundos e logo no canto)
const { GoogleGenerativeAI } = require("@google/generative-ai");

const TAMANHOS = { quadrado: [1024, 1024, "1:1"], retrato: [768, 1344, "9:16"], paisagem: [1344, 768, "16:9"] };
const FLUX_RAPIDO = "@cf/black-forest-labs/flux-2-klein-4b"; // cerca de 95 imagens por dia na cota grátis
const FLUX_MELHOR = "@cf/black-forest-labs/flux-2-klein-9b"; // gasta 13 vezes mais: só as primeiras do dono
const MELHORES_POR_DIA = 2;
const melhores = []; // horários em que o dono usou o modelo melhor
const TEMPO_TOTAL = 115000; // a página desiste em 130 segundos

const tempo = (fim, maximo) => Math.max(1000, Math.min(maximo, fim - Date.now()));

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// O tipo informado pelos geradores nem sempre é o verdadeiro: confere pelo começo do arquivo
function montarImagem(dados) {
    const mime = dados[0] === 0xff && dados[1] === 0xd8 ? "image/jpeg"
        : dados.toString("latin1", 1, 4) === "PNG" ? "image/png"
        : dados.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : "";
    if (!mime) throw new Error("O gerador não devolveu uma imagem.");
    return { mime, dados };
}

// Pedido recusado pelo filtro do gerador: avisa, sem tentar em outro
const recusada = () => Object.assign(
    new Error("O gerador recusou este pedido. Tente descrever a imagem de outro jeito."),
    { recusada: true }
);

async function gerarNoGemini(descricao, proporcao, fim) {
    const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({
        model: process.env.IMAGEM_MODELO,
        generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: proporcao } }
    }, { timeout: tempo(fim, 50000) });
    const { response } = await model.generateContent(descricao);
    const { content, finishReason = "" } = response.candidates?.[0] || {};
    const imagem = content?.parts?.find((parte) => parte.inlineData && !parte.thought)?.inlineData;
    if (imagem) return montarImagem(Buffer.from(imagem.data, "base64"));
    if (response.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCKLIST|RECITATION|SPII/.test(finishReason)) throw recusada();
    throw new Error(`O Gemini não devolveu imagem (${finishReason}).`);
}

const temCloudflare = () => Boolean(process.env.CLOUDFLARE_CONTA && process.env.CLOUDFLARE_TOKEN);

async function gerarNaCloudflare(modelo, { descricao, largura, altura, semente, fim }, tentativa = 1) {
    const corpo = new FormData();
    corpo.append("prompt", descricao);
    corpo.append("width", String(largura));
    corpo.append("height", String(altura));
    corpo.append("seed", String(semente));
    const resposta = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(process.env.CLOUDFLARE_CONTA)}/ai/run/${modelo}`,
        {
            method: "POST",
            headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_TOKEN}` },
            body: corpo,
            signal: AbortSignal.timeout(tempo(fim, 30000))
        }
    );
    const { result, errors } = await resposta.json().catch(() => ({}));
    if (resposta.ok && result?.image) return montarImagem(Buffer.from(result.image, "base64"));

    const { code, message = "" } = errors?.[0] || {};
    const filtrada = /nsfw|flagged/i.test(message);
    // Vale tentar mais uma vez se faltou capacidade (3040) ou se só o resultado foi barrado, não o pedido
    if (tentativa === 1 && (/flagged/i.test(message) || code === 3040 || [408, 500, 502, 503, 504].includes(resposta.status))) {
        await esperar(1500);
        return gerarNaCloudflare(modelo, { descricao, largura, altura, semente: semente + 1, fim }, 2);
    }
    if (filtrada) throw recusada();
    throw new Error(`Cloudflare respondeu ${resposta.status} (${code}): ${message.slice(0, 200)}`);
}

async function gerarNoPollinations(pedido, tentativa = 1) {
    const { descricao, largura, altura, semente, fim } = pedido;
    const resposta = await fetch(
        `https://image.pollinations.ai/prompt/${encodeURIComponent(descricao)}?width=${largura}&height=${altura}&seed=${semente}&safe=true`,
        { signal: AbortSignal.timeout(tempo(fim, 45000)) }
    );
    // O plano gratuito faz uma imagem a cada 45 segundos, somando todos os usuários do site
    if (resposta.status === 402 || resposta.status === 429) {
        const espera = Math.min(60, Math.max(5, Number(resposta.headers.get("retry-after")) || 45));
        throw Object.assign(new Error("Limite do gerador gratuito"), { espera });
    }
    if (resposta.status >= 500 && tentativa === 1) {
        await esperar(1500);
        return gerarNoPollinations(pedido, 2);
    }
    if (!resposta.ok) throw new Error(`Pollinations respondeu ${resposta.status}`);
    return { ...montarImagem(Buffer.from(await resposta.arrayBuffer())), reserva: true };
}

// Olha a imagem pronta e diz o que ficou diferente do pedido ("" se está certa)
async function acharErro({ mime, dados }, descricao, modelo) {
    try {
        const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({
            model: modelo,
            generationConfig: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: "object",
                    properties: {
                        visto: { type: "array", items: { type: "string" } },
                        erros: { type: "array", items: { type: "string" } },
                        correcao: { type: "string" }
                    },
                    required: ["visto", "erros", "correcao"]
                }
            }
        }, { timeout: 12000 });
        const { response } = await model.generateContent([
            { inlineData: { mimeType: mime, data: dados.toString("base64") } },
            // Descrever antes de julgar evita reprovar imagens certas
            "Confira se a imagem cumpre o pedido abaixo. Em visto, liste em inglês o que aparece: quantos de cada coisa, " +
            "as cores de cada um e os textos escritos. Em erros, liste só contradições claras e importantes entre visto e o pedido: " +
            "quantidade diferente, cor claramente trocada, item principal ausente ou texto com letra errada. " +
            "Não conte estilo, qualidade, tons parecidos, elementos extras nem detalhes que não dá para ver. Na dúvida, não é erro. " +
            "Em correcao, se houver erros, escreva em inglês uma frase curta só com o que precisa mudar; senão, deixe vazio.\n\n" +
            `Pedido: ${descricao}`
        ]);
        const { erros, correcao } = JSON.parse(response.text());
        return erros.length && typeof correcao === "string" ? correcao.trim().slice(0, 300) : "";
    } catch (error) {
        console.error("Não deu para conferir a imagem:", error?.status || error?.message);
        return "";
    }
}

async function gerarComFlux(pedido, dono, modeloDeConferencia) {
    let modelo = FLUX_RAPIDO;
    if (dono) {
        const ontem = Date.now() - 24 * 60 * 60 * 1000;
        while (melhores.length && melhores[0] < ontem) melhores.shift();
        if (melhores.length < MELHORES_POR_DIA) modelo = FLUX_MELHOR;
    }
    const imagem = await gerarNaCloudflare(modelo, pedido).catch((error) => {
        if (error.recusada || modelo === FLUX_RAPIDO) throw error;
        modelo = FLUX_RAPIDO;
        return gerarNaCloudflare(modelo, pedido);
    });
    if (modelo === FLUX_MELHOR) melhores.push(Date.now());

    // Conferir e refazer leva até 42 segundos: sem esse tempo, entrega como está
    if (pedido.fim - Date.now() < 45000) return imagem;
    const erro = await acharErro(imagem, pedido.descricao, modeloDeConferencia);
    if (!erro) return imagem;
    // Refaz uma vez, dizendo o que precisa mudar; se não der, fica a primeira
    const corrigido = { ...pedido, descricao: `${pedido.descricao} Important: ${erro}`, semente: pedido.semente + 7 };
    return gerarNaCloudflare(FLUX_RAPIDO, corrigido, 2).catch(() => imagem);
}

async function gerarImagem({ descricao, formato, semente, dono, modeloDeConferencia }) {
    const [largura, altura, proporcao] = TAMANHOS[formato];
    const fim = Date.now() + TEMPO_TOTAL;
    const pedido = { descricao, largura, altura, semente, fim };
    const geradores = [
        dono && process.env.IMAGEM_MODELO && (() => gerarNoGemini(descricao, proporcao, fim)),
        temCloudflare() && (() => gerarComFlux(pedido, dono, modeloDeConferencia)),
        () => gerarNoPollinations(pedido)
    ].filter(Boolean);

    for (const [i, gerar] of geradores.entries()) {
        try {
            return await gerar();
        } catch (error) {
            if (error.recusada || i === geradores.length - 1 || fim - Date.now() < 5000) throw error;
            console.error("Gerador de imagem falhou, usando o próximo:", error.message);
        }
    }
}

module.exports = { gerarImagem, TAMANHOS, MAX_DESCRICAO: 1500 };
