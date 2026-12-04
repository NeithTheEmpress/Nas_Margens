
const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
};

function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            ...corsHeaders,
            "Content-Type": "application/json"
        }
    });
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);

        if (url.pathname.startsWith("/api/")) {
            if (request.method === "OPTIONS") {
                return new Response(null, { headers: corsHeaders });
            }

            if (url.pathname !== "/api/chat") {
                return json({ error: "Endpoint não encontrado" }, 404);
            }

            if (request.method !== "POST") {
                return json({ error: "Método não permitido" }, 405);
            }

            if (!env.GEMINI_API_KEY) {
                return json({ error: "Chave Gemini não configurada" }, 500);
            }

            try {
                const body = await request.json();

                const systemPrompt = String(body.systemPrompt || "");
                const userPrompt = String(body.userPrompt || "");

                if (!userPrompt || userPrompt.length > 12000 ||
                    systemPrompt.length > 12000) {
                    return json({ error: "Mensagem inválida" }, 400);
                }

                const response = await fetch(
                    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "x-goog-api-key": env.GEMINI_API_KEY
                        },
                        body: JSON.stringify({
                            systemInstruction: {
                                parts: [{ text: systemPrompt }]
                            },
                            contents: [{
                                role: "user",
                                parts: [{ text: userPrompt }]
                            }]
                        })
                    }
                );

                const result = await response.json();

                if (!response.ok) {
                    return json({
                        error: "Falha na API Gemini",
                        details: result
                    }, response.status);
                }

                const text = result.candidates?.[0]?.content?.parts
                    ?.map(part => part.text || "")
                    .join("") || "";

                return json({ text });

            } catch (error) {
                return json({
                    error: "Erro ao processar solicitação"
                }, 500);
            }
        }

        return env.ASSETS.fetch(request);
    }
};
