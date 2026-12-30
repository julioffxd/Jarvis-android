// Cérebro Claude, usado só pelo dono (com senha), porque cada resposta é paga.
// Além das ferramentas do JARVIS, ele pesquisa, abre links e executa código nos servidores da Anthropic.
// Variável: ANTHROPIC_API_KEY.

const Anthropic = require("@anthropic-ai/sdk");
const { limparNome } = require("./arquivos");

const MODELO = "claude-opus-5-6";
const MAX_RODADAS = 12;
const TEMPO_TOTAL = 240000;
const TEMPO_ARQUIVO = 30000;
const MAX_ENTREGUES = 6;
const MAX_BYTES = 10 * 1024 * 1024; // soma dos arquivos criados em uma resposta

// Com a pesquisa ou a abertura de links no pedido, a execução de código não tem custo à parte
const FERRAMENTAS_DO_CLAUDE = [
    { type: "web_search_20260318", name: "web_search", max_uses: 5 },
    { type: "web_fetch_20260318", name: "web_fetch", max_uses: 8, max_content_tokens: 50000 },
    { type: "code_execution_20260521", name: "code_execution" }
];

let cliente;

// Arquivos que o código deixou na pasta de saída
function arquivosCriados(blocos) {
    return blocos
        .filter(({ type, content }) => type.endsWith("code_execution_tool_result") && Array.isArray(content?.content))
        .flatMap(({ content }) => content.content.map(({ file_id }) => file_id));
}

// Baixa os arquivos para mostrar na resposta. Devolve os nomes dos que não deu para entregar
async function entregar(ids, acoes) {
    const opcoes = { timeout: TEMPO_ARQUIVO };
    const versoes = new Map(); // o mesmo nome criado de novo substitui o anterior
    const falhas = [];
    const fichas = await Promise.allSettled(ids.map((id) => cliente.files.retrieveMetadata(id, {}, opcoes)));
    for (const { value: ficha, reason } of fichas) {
        if (ficha) versoes.set(limparNome(ficha.filename) || "arquivo", ficha);
        else {
            console.error("Arquivo do Claude:", reason?.message);
            falhas.push("um arquivo");
        }
    }

    let total = 0;
    let entregues = 0;
    for (const [nome, { id, mime_type, size_bytes }] of versoes) {
        if (entregues >= MAX_ENTREGUES || total + size_bytes > MAX_BYTES) {
            falhas.push(nome);
            continue;
        }
        try {
            const dados = Buffer.from(await (await cliente.files.download(id, {}, opcoes)).arrayBuffer());
            acoes.push({ tipo: "arquivo", nome, mime: mime_type, dados: dados.toString("base64") });
            total += size_bytes;
            entregues++;
        } catch (error) {
            console.error("Arquivo do Claude:", error?.message);
            falhas.push(nome);
        }
    }
    return falhas;
}

// Devolve { texto, ambiente }. O ambiente guarda os arquivos do código para a próxima mensagem da conversa
async function conversar({ instrucao, historico, partes, planilhas, ambiente, acoes, declaracoes, executar }) {
    cliente ??= new Anthropic({ maxRetries: 1 });
    const fim = Date.now() + TEMPO_TOTAL;
    const tools = [
        ...declaracoes.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters })),
        ...FERRAMENTAS_DO_CLAUDE
    ];
    const enviados = [];
    const criados = [];
    let container = ambiente;

    const terminar = async (texto) => {
        const falhas = await entregar(criados, acoes);
        const aviso = falhas.length ? `\n\nNão consegui entregar: ${falhas.join(", ")}.` : "";
        return { texto: texto + aviso, ambiente: container };
    };

    try {
        for (const { nome, mime, dados } of planilhas) {
            const file = await Anthropic.toFile(Buffer.from(dados, "base64"), nome, { type: mime });
            const { id } = await cliente.files.upload({ file, expires_in_seconds: 3600 }, { timeout: TEMPO_ARQUIVO });
            enviados.push(id);
        }
        const messages = [
            ...historico,
            { role: "user", content: [...enviados.map((file_id) => ({ type: "container_upload", file_id })), ...partes] }
        ];
        const textos = [];

        for (let rodada = 0; rodada < MAX_RODADAS; rodada++) {
            const pedir = () => cliente.beta.messages.stream({
                model: MODELO,
                max_tokens: 64000,
                thinking: { type: "adaptive" },
                output_config: { effort: "medium" },
                betas: ["server-side-fallback-2026-07-01"],
                fallbacks: "default",
                system: instrucao,
                tools,
                messages,
                ...(container ? { container } : {})
            }, { timeout: Math.max(1000, fim - Date.now()) }).finalMessage();

            const resposta = await pedir().catch((error) => {
                // O ambiente guardado na conversa vence depois de 30 dias: começa outro
                if (rodada || !container || ![400, 404].includes(error?.status)) throw error;
                container = undefined;
                return pedir();
            });

            container = resposta.container?.id || container;
            criados.push(...arquivosCriados(resposta.content));
            const texto = resposta.content.filter((b) => b.type === "text").map((b) => b.text).join("");

            if (resposta.stop_reason === "refusal") return { texto: "Não posso ajudar com esse pedido.", ambiente: container };
            if (resposta.stop_reason === "pause_turn") {
                textos.push(texto);
                messages.push({ role: "assistant", content: resposta.content });
                continue;
            }
            if (resposta.stop_reason !== "tool_use") return await terminar([...textos, texto].join(""));

            const pedidos = resposta.content.filter((b) => b.type === "tool_use");
            const resultados = await Promise.all(pedidos.map(async ({ id, name, input }) => {
                const resultado = await executar(name, input || {});
                return {
                    type: "tool_result",
                    tool_use_id: id,
                    content: JSON.stringify(resultado),
                    ...(resultado?.erro ? { is_error: true } : {})
                };
            }));
            textos.length = 0;
            messages.push({ role: "assistant", content: resposta.content }, { role: "user", content: resultados });
        }
        return await terminar("Esse pedido precisou de passos demais. Tente dividir em partes menores.");
    } finally {
        // Não deixa cópias guardadas na conta da Anthropic
        Promise.allSettled([...enviados, ...criados].map((id) => cliente.files.delete(id)));
    }
}

module.exports = { conversar, configurado: () => Boolean(process.env.ANTHROPIC_API_KEY) };
