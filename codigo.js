// Permite que o JARVIS leia o próprio código e PROPONHA mudanças no GitHub.
// Ele nunca altera a versão publicada: cria uma proposta (pull request) para o dono revisar e aceitar.
// Variáveis: GITHUB_TOKEN e GITHUB_REPO (exemplo: usuario/projeto).

const configurado = () => Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_REPO);

const declaracoes = [
    {
        name: "listar_codigo",
        description: "Lista os arquivos do código do próprio JARVIS no GitHub.",
        parameters: { type: "object", properties: {} }
    },
    {
        name: "ler_codigo",
        description: "Lê um arquivo do código do próprio JARVIS. Sempre leia antes de propor mudança.",
        parameters: {
            type: "object",
            properties: { caminho: { type: "string", description: "Exemplo: public/app.js" } },
            required: ["caminho"]
        }
    },
    {
        name: "propor_mudanca",
        description: "Cria no GitHub uma proposta de mudança no código do JARVIS, para o dono revisar. Use só quando o usuário pedir uma mudança no JARVIS. Nada muda no site até o dono aceitar.",
        parameters: {
            type: "object",
            properties: {
                titulo: { type: "string" },
                descricao: { type: "string", description: "O que muda, por quê e como testar" },
                arquivos: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: {
                            caminho: { type: "string" },
                            conteudo: { type: "string", description: "Conteúdo completo. Só para arquivo novo" },
                            trocas: {
                                type: "array",
                                description: "Para arquivo existente: trechos a trocar",
                                items: {
                                    type: "object",
                                    properties: {
                                        antigo: { type: "string", description: "Trecho exato, que aparece uma única vez" },
                                        novo: { type: "string" }
                                    },
                                    required: ["antigo", "novo"]
                                }
                            }
                        },
                        required: ["caminho"]
                    }
                }
            },
            required: ["titulo", "descricao", "arquivos"]
        }
    }
];

async function github(caminho, metodo = "GET", corpo) {
    const resposta = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPO}${caminho}`, {
        method: metodo,
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
            "User-Agent": "assistente-virtual"
        },
        body: corpo && JSON.stringify(corpo),
        signal: AbortSignal.timeout(20000)
    });
    if (!resposta.ok) {
        console.error(`GitHub respondeu ${resposta.status} em ${metodo} ${caminho}`);
        throw new Error(resposta.status === 404 ? "Não encontrado no GitHub." : "O GitHub recusou o pedido.");
    }
    return resposta.json();
}

function conferirCaminho(caminho) {
    const limpo = String(caminho || "");
    if (!/^[\w][\w.\-/]*$/.test(limpo) || limpo.includes("..") || limpo.includes("//") || /(^|\/)\.|\.(p12|jks|pem|key)$/i.test(limpo)) {
        throw new Error("Caminho não permitido.");
    }
    return limpo;
}

async function ler(caminho) {
    const arquivo = await github(`/contents/${conferirCaminho(caminho)}`);
    if (arquivo.type !== "file" || typeof arquivo.content !== "string") throw new Error("Isso não é um arquivo de texto.");
    return { texto: Buffer.from(arquivo.content, "base64").toString("utf8"), sha: arquivo.sha };
}

async function propor({ titulo, descricao, arquivos }, contexto) {
    if (!Array.isArray(arquivos) || !arquivos.length || arquivos.length > 10) throw new Error("Envie de 1 a 10 arquivos.");

    // Prepara tudo antes de criar qualquer coisa no GitHub
    const prontos = [];
    for (const { caminho, conteudo, trocas } of arquivos) {
        conferirCaminho(caminho);
        if (Array.isArray(trocas) && trocas.length) {
            const atual = await ler(caminho);
            let texto = atual.texto;
            for (const { antigo, novo } of trocas) {
                if (!antigo || texto.split(antigo).length !== 2) {
                    throw new Error(`Em ${caminho}, um trecho antigo não aparece exatamente uma vez. Leia o arquivo de novo.`);
                }
                texto = texto.replace(antigo, () => String(novo ?? ""));
            }
            prontos.push({ caminho, texto, sha: atual.sha });
        } else if (typeof conteudo === "string" && conteudo) {
            const existe = await ler(caminho).catch(() => null);
            if (existe) throw new Error(`${caminho} já existe. Use trocas para mudar só o necessário.`);
            prontos.push({ caminho, texto: conteudo });
        } else {
            throw new Error(`Faltou o conteúdo de ${caminho}.`);
        }
    }

    const { default_branch: principal } = await github("");
    const base = await github(`/git/ref/heads/${principal}`);
    const ramo = `jarvis/proposta-${Date.now().toString(36)}`;
    const nome = String(titulo).replace(/\s+/g, " ").slice(0, 100);
    await github("/git/refs", "POST", { ref: `refs/heads/${ramo}`, sha: base.object.sha });
    for (const { caminho, texto, sha } of prontos) {
        await github(`/contents/${caminho}`, "PUT", {
            message: nome, content: Buffer.from(texto, "utf8").toString("base64"), sha, branch: ramo
        });
    }
    const proposta = await github("/pulls", "POST", {
        title: nome, body: String(descricao).slice(0, 5000), head: ramo, base: principal
    });
    contexto.acoes.push({ tipo: "abrir", nome: "proposta no GitHub", url: proposta.html_url });
    return { ok: true, aviso: "Proposta criada. O site só muda se o dono aceitar no GitHub." };
}

async function executar(nome, args, contexto) {
    if (nome === "listar_codigo") {
        const { tree } = await github("/git/trees/HEAD?recursive=1");
        return { arquivos: tree.filter((item) => item.type === "blob").map((item) => item.path).slice(0, 300) };
    }
    if (nome === "ler_codigo") return { texto: (await ler(args.caminho)).texto };
    return propor(args, contexto);
}

module.exports = { configurado, declaracoes, executar };
