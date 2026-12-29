const express = require("express");
const cors = require("cors");
const path = require("path");
const { GoogleGenerativeAI } = require("@google/generative-ai");

const app = express();

app.use(cors({
    origin: "*",
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type"]
}));

app.use(express.json());

// Disponibiliza a interface na pasta public
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;

// Página inicial
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
});

// Comunicação com a inteligência artificial
app.post("/chat", async (req, res) => {
    try {
        const apiKey = process.env.GEMINI_API_KEY;

        if (!apiKey) {
            return res.status(500).json({
                error: "Chave do Gemini não configurada."
            });
        }

        const mensagem = req.body?.message;

        if (typeof mensagem !== "string" || !mensagem.trim()) {
            return res.status(400).json({
                error: "Envie uma mensagem válida."
            });
        }

        const genAI = new GoogleGenerativeAI(apiKey);

        const model = genAI.getGenerativeModel({
            model: "gemini-3.5-flash-lite"
        });

        const result = await model.generateContent(mensagem.trim());

        return res.status(200).json({
            response: result.response.text()
        });

    } catch (error) {
        console.error("Erro no JARVIS:", error);

        return res.status(500).json({
            error: "Erro ao processar mensagem."
        });
    }
});

app.listen(PORT, "0.0.0.0", () => {
    console.log(`JARVIS iniciado na porta ${PORT}`);
});