# meus-apps

Apps da família, cada um numa pasta e publicado no Render.

- `quebra-cabeca/` — Quebra-Cabeça da Família
- `memoria/` — Memória da Família
- `leitura/` — Read with Miss Lua (leitura em inglês com fônica)
- `driveway-plus/` — Demonstração para a Driveway Plus (lead → resposta automática → satélite → orçamento → "fechou" → time avisado). É um servidor Node sem dependências: `node driveway-plus/server.js`. WhatsApp real via Twilio se `TWILIO_SID`, `TWILIO_TOKEN` e `TWILIO_WHATSAPP_FROM` existirem; sem elas, os celulares ficam simulados em `celular.html`.
- `grao-avaliacao/` — Avaliação dos clientes do Grão Restaurante no tablet do caixa (dados numa planilha Google via Apps Script; painel em `#painel`)

## Como publicar

`python3 publicar.py`, depois commit e push. O Render atualiza o site e o app no iPad se recarrega sozinho ao ser aberto.
