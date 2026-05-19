# Chat AI con Workers AI

Cuarto proyecto del recorrido: chatbot con Llama 3.1 corriendo en el edge de Cloudflare.

## Características

- Llama 3.1 8B Instruct (configurable en `wrangler.toml` > `MODEL`)
- Respuesta en streaming (token a token) vía SSE
- Historial persistido en `localStorage` del cliente (cero estado en el servidor)
- System prompt configurable como variable de entorno
- Auth con Bearer token

## Endpoints

| Método | Path | Auth | Qué hace |
|---|---|---|---|
| `GET` | `/` | — | Frontend HTML |
| `POST` | `/api/chat` | Bearer | Recibe `{messages: [{role, content}, ...]}`, devuelve stream SSE |

## Setup

```bash
npm install
npx wrangler login
npx wrangler secret put AUTH_TOKEN
echo 'AUTH_TOKEN="dev-token"' > .dev.vars
npm run dev                            # http://localhost:8787
```

## Deploy

```bash
npm run deploy
```

## Cambiar de modelo

En `wrangler.toml`:

```toml
[vars]
MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"   # más capaz, más Neurons
# o
MODEL = "@cf/meta/llama-3.2-3b-instruct"             # más rápido y barato
```

## Probar la API

```bash
curl -N -X POST https://<tu-worker>.workers.dev/api/chat \
  -H "Authorization: Bearer TU_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Holaa"}]}'
```

(`-N` desactiva el buffer de curl para ver el stream en vivo)
