// Cérebro Claude, usado só pelo dono (com senha), porque cada resposta é paga.
// Variável: ANTHROPIC_API_KEY.

const Anthropic = require("@anthropic-ai/sdk");

const MODELO = "claude-opus-5-6";
const MAX_RODADAS = 12;
const TEMPO_TOTAL = 240000;

let cliente;

async function conversar({ instrucao, historico, partes, declaracoes, executar }) {
    cliente ??= new Anthropic({ maxRetries: 1 });
    const fim = Date.now() + TEMPO_TOTAL;
    const tools = [
        ...declaracoes.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters })),
        { type: "web_search_20260318", name: "web_search", max_uses: 5 }
    ];
    const messages = [...historico, { role: "user", content: partes }];
    const textos = [];
    let container;

    for (let rodada = 0; rodada < MAX_RODADAS; rodada++) {
        const resposta = await cliente.beta.messages.stream({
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

        container = resposta.container?.id || container;
        const texto = resposta.content.filter((b) => b.type === "text").map((b) => b.text).join("");

        if (resposta.stop_reason === "refusal") return "Não posso ajudar com esse pedido.";
        if (resposta.stop_reason === "pause_turn") {
            textos.push(texto);
            messages.push({ role: "assistant", content: resposta.content });
            continue;
        }
        if (resposta.stop_reason !== "tool_use") return [...textos, texto].join("");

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
    return "Esse pedido precisou de passos demais. Tente dividir em partes menores.";
}

module.exports = { conversar, configurado: () => Boolean(process.env.ANTHROPIC_API_KEY) };
