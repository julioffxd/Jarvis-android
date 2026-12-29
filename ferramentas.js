// Ferramentas que o JARVIS pode usar durante uma resposta

const TEMPO_LIMITE = 8000;

const declaracoes = [
    {
        name: "calcular",
        description: "Resolve uma conta com exatidão. Use para qualquer conta com números. Operadores: + - * / ^ ( ) e raiz(x). Porcentagem: 15% vale 0.15. Use ponto como separador decimal e não use separador de milhar.",
        parameters: {
            type: "object",
            properties: { expressao: { type: "string", description: "Exemplo: (4837*291)-1234" } },
            required: ["expressao"]
        }
    },
    {
        name: "previsao_do_tempo",
        description: "Consulta o tempo agora e a previsão de hoje e dos próximos dias em uma cidade.",
        parameters: {
            type: "object",
            properties: { cidade: { type: "string", description: "Só o nome da cidade, sem estado nem país" } },
            required: ["cidade"]
        }
    },
    {
        name: "noticias",
        description: "Busca manchetes recentes do Brasil, gerais ou sobre um assunto.",
        parameters: {
            type: "object",
            properties: { assunto: { type: "string", description: "Opcional. Vazio para as principais notícias" } }
        }
    },
    {
        name: "pesquisar_internet",
        description: "Pesquisa no Google informações atuais ou que você não sabe com certeza.",
        parameters: {
            type: "object",
            properties: { pergunta: { type: "string" } },
            required: ["pergunta"]
        }
    },
    {
        name: "lembrar",
        description: "Salva na memória duradoura, no aparelho do usuário, um fato curto. Use só quando o usuário pedir para lembrar ou guardar algo. Nunca salve senhas, documentos ou dados bancários.",
        parameters: {
            type: "object",
            properties: { fato: { type: "string", description: "Frase curta. Exemplo: A cor favorita do usuário é roxo" } },
            required: ["fato"]
        }
    },
    {
        name: "esquecer",
        description: "Apaga um item da memória duradoura quando o usuário pedir.",
        parameters: {
            type: "object",
            properties: { numero: { type: "integer", description: "Número do item na lista de memórias" } },
            required: ["numero"]
        }
    },
    {
        name: "abrir_app",
        description: "Mostra ao usuário um botão que abre um aplicativo ou site. Não abre sozinho: o usuário precisa tocar no botão.",
        parameters: {
            type: "object",
            properties: {
                app: {
                    type: "string",
                    enum: ["youtube", "whatsapp", "maps", "spotify", "instagram", "gmail", "google", "netflix"]
                },
                busca: { type: "string", description: "Opcional. O que procurar no app, ou o texto da mensagem no WhatsApp" }
            },
            required: ["app"]
        }
    }
];

// ---------- Calculadora (sem eval) ----------

function calcular(expressao) {
    const texto = String(expressao).slice(0, 300).toLowerCase()
        .replace(/\s+/g, "").replace(/[×x]/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/\*\*/g, "^");
    let i = 0;

    function soma() {
        let valor = produto();
        while (texto[i] === "+" || texto[i] === "-") {
            valor = texto[i++] === "+" ? valor + produto() : valor - produto();
        }
        return valor;
    }
    function produto() {
        let valor = sinal();
        while (texto[i] === "*" || texto[i] === "/") {
            if (texto[i++] === "*") {
                valor *= sinal();
            } else {
                const divisor = sinal();
                if (divisor === 0) throw new Error("Divisão por zero.");
                valor /= divisor;
            }
        }
        return valor;
    }
    function sinal() {
        if (texto[i] === "-") { i++; return -sinal(); }
        if (texto[i] === "+") { i++; return sinal(); }
        return potencia();
    }
    function potencia() {
        const base = numero();
        if (texto[i] === "^") { i++; return base ** sinal(); }
        return base;
    }
    function numero() {
        let valor;
        if (texto.startsWith("raiz(", i)) {
            i += 5;
            valor = Math.sqrt(soma());
            if (texto[i++] !== ")") throw new Error("Falta fechar parênteses.");
        } else if (texto[i] === "(") {
            i++;
            valor = soma();
            if (texto[i++] !== ")") throw new Error("Falta fechar parênteses.");
        } else {
            const achado = /^(\d+(\.\d+)?|\.\d+)/.exec(texto.slice(i));
            if (!achado) throw new Error("Expressão inválida.");
            i += achado[0].length;
            valor = Number(achado[0]);
        }
        while (texto[i] === "%") { i++; valor /= 100; }
        return valor;
    }

    const resultado = soma();
    if (i !== texto.length) throw new Error("Expressão inválida.");
    if (!Number.isFinite(resultado)) throw new Error("Resultado impossível ou grande demais.");

    const limpo = Number(resultado.toPrecision(15)); // evita 0.30000000000000004
    return {
        resultado: limpo.toLocaleString("pt-BR", { maximumFractionDigits: 10 }),
        aproximado: Math.abs(limpo) > Number.MAX_SAFE_INTEGER
    };
}

// ---------- Informações em tempo real ----------

async function buscar(url) {
    const resposta = await fetch(url, { signal: AbortSignal.timeout(TEMPO_LIMITE) });
    if (!resposta.ok) throw new Error("Serviço fora do ar.");
    return resposta;
}

const CLIMA = {
    0: "céu limpo", 1: "quase sem nuvens", 2: "parcialmente nublado", 3: "nublado",
    45: "neblina", 48: "neblina com geada", 51: "garoa fraca", 53: "garoa", 55: "garoa forte",
    56: "garoa congelante", 57: "garoa congelante forte", 61: "chuva fraca", 63: "chuva", 65: "chuva forte",
    66: "chuva congelante", 67: "chuva congelante forte", 71: "neve fraca", 73: "neve", 75: "neve forte",
    77: "grãos de neve", 80: "pancadas de chuva fracas", 81: "pancadas de chuva", 82: "pancadas de chuva fortes",
    85: "pancadas de neve", 86: "pancadas de neve fortes", 95: "trovoadas", 96: "trovoadas com granizo",
    99: "trovoadas com granizo forte"
};

async function previsaoDoTempo(cidade) {
    const nome = String(cidade || "").trim().slice(0, 80);
    if (!nome) throw new Error("Pergunte a cidade ao usuário.");

    const busca = await (await buscar(
        `https://geocoding-api.open-meteo.com/v1/search?count=5&language=pt&name=${encodeURIComponent(nome)}`
    )).json();
    const lugares = busca.results || [];
    const lugar = lugares.find((item) => item.country_code === "BR") || lugares[0];
    if (!lugar) throw new Error("Cidade não encontrada.");

    const dados = await (await buscar(
        `https://api.open-meteo.com/v1/forecast?latitude=${lugar.latitude}&longitude=${lugar.longitude}` +
        "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m" +
        "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
        "&timezone=auto&forecast_days=4"
    )).json();

    return {
        lugar: [lugar.name, lugar.admin1, lugar.country].filter(Boolean).join(", "),
        agora: {
            temperatura: `${dados.current.temperature_2m} °C`,
            sensacao: `${dados.current.apparent_temperature} °C`,
            umidade: `${dados.current.relative_humidity_2m}%`,
            vento: `${dados.current.wind_speed_10m} km/h`,
            condicao: CLIMA[dados.current.weather_code] || "indefinida"
        },
        dias: dados.daily.time.map((data, i) => ({
            data,
            minima: `${dados.daily.temperature_2m_min[i]} °C`,
            maxima: `${dados.daily.temperature_2m_max[i]} °C`,
            chance_de_chuva: `${dados.daily.precipitation_probability_max[i] ?? "?"}%`,
            condicao: CLIMA[dados.daily.weather_code[i]] || "indefinida"
        }))
    };
}

function limparXml(texto) {
    return texto
        .replace(/<!\[CDATA\[|\]\]>/g, "")
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"")
        .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
        .trim();
}

async function noticias(assunto) {
    const termo = String(assunto || "").trim().slice(0, 100);
    const regiao = "hl=pt-BR&gl=BR&ceid=BR:pt-419";
    const url = termo
        ? `https://news.google.com/rss/search?q=${encodeURIComponent(termo + " when:7d")}&${regiao}`
        : `https://news.google.com/rss?${regiao}`;
    const xml = await (await buscar(url)).text();

    const pegar = (item, campo) =>
        limparXml(new RegExp(`<${campo}[^>]*>([\\s\\S]*?)</${campo}>`).exec(item)?.[1] || "");
    const manchetes = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 6).map(([, item]) => ({
        titulo: pegar(item, "title"),
        fonte: pegar(item, "source"),
        data: pegar(item, "pubDate")
    }));
    if (!manchetes.length) throw new Error("Nenhuma notícia encontrada.");
    return { manchetes };
}

// ---------- Aplicativos ----------

const APPS = {
    youtube: ["YouTube", "https://www.youtube.com/", "https://www.youtube.com/results?search_query="],
    whatsapp: ["WhatsApp", "https://wa.me/", "https://wa.me/?text="],
    maps: ["Google Maps", "https://www.google.com/maps", "https://www.google.com/maps/search/?api=1&query="],
    spotify: ["Spotify", "https://open.spotify.com/", "https://open.spotify.com/search/"],
    instagram: ["Instagram", "https://www.instagram.com/"],
    gmail: ["Gmail", "https://mail.google.com/"],
    google: ["Google", "https://www.google.com/", "https://www.google.com/search?q="],
    netflix: ["Netflix", "https://www.netflix.com/", "https://www.netflix.com/search?q="]
};

function abrirApp(app, busca) {
    if (!Object.hasOwn(APPS, app)) throw new Error("Aplicativo não disponível.");
    const [nome, inicio, pesquisa] = APPS[app];
    const termo = String(busca || "").trim().slice(0, 300);
    return { tipo: "abrir", nome, url: termo && pesquisa ? pesquisa + encodeURIComponent(termo) : inicio };
}

// ---------- Execução ----------

// contexto: { acoes, memorias, pesquisar }. As ações são executadas pela página.
async function executar(nome, args, contexto) {
    try {
        switch (nome) {
            case "calcular":
                return calcular(args.expressao);
            case "previsao_do_tempo":
                return await previsaoDoTempo(args.cidade);
            case "noticias":
                return await noticias(args.assunto);
            case "pesquisar_internet":
                return await contexto.pesquisar(String(args.pergunta || "").slice(0, 500));
            case "lembrar": {
                const fato = String(args.fato || "").replace(/\s+/g, " ").trim().slice(0, 200);
                if (!fato) throw new Error("Nada para lembrar.");
                contexto.acoes.push({ tipo: "lembrar", texto: fato });
                return { ok: true, aviso: "Salvo neste aparelho." };
            }
            case "esquecer": {
                const fato = contexto.memorias[Number(args.numero) - 1];
                if (!fato) throw new Error("Esse item não existe na lista.");
                contexto.acoes.push({ tipo: "esquecer", texto: fato });
                return { ok: true, apagado: fato };
            }
            case "abrir_app":
                contexto.acoes.push(abrirApp(args.app, args.busca));
                return { ok: true, aviso: "O botão apareceu. O usuário precisa tocar nele." };
            default:
                throw new Error("Ferramenta desconhecida.");
        }
    } catch (error) {
        const demorou = error?.name === "TimeoutError" || error?.name === "TypeError";
        return { erro: demorou ? "O serviço não respondeu." : error.message };
    }
}

module.exports = { declaracoes, executar, calcular };
