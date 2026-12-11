# Driveway Plus — o que ficou para depois (registrado em 09/12/2026)

## 1. Manter o lead quente (estudar e criar depois)
- Estratégia de follow-up por etapa: lead novo, orçamento enviado, orçamento visto e sem resposta, "só cotando", "daqui a uns meses".
- Cadência e canal (SMS, ligação, e-mail) para cada etapa, sem ser chato e respeitando o STOP (TCPA).
- Prioridade no painel para leads quentes (respondeu rápido, abriu o orçamento, prazo "este mês").
- Mensagens de reativação para orçamentos parados e para clientes antigos (manutenção, selagem, nova obra).

## 2. Perguntas que os clientes fazem — o que precisamos do Raimundo
Para a atendente de IA e as mensagens responderem certo:
- Licença e seguro (número, seguradora, se pode citar)
- Horário de atendimento e quem retorna as ligações (e em quanto tempo)
- Área de atendimento (condados ou raio)
- Faixa de preço que ele aceita citar por telefone (hoje a IA não cita valor)
- Garantia do serviço
- Formas de pagamento e se tem financiamento
- Prazo típico entre aceitar o orçamento e fazer a obra
- Tempo de cura antes de passar carro
- Se faz demolição do concreto antigo, drenagem, licença da prefeitura (permit)
- O que fazer com cliente que reclama de obra antiga (quem liga, em quanto tempo)
Melhor forma de coletar: uma conversa gravada de 30 min com ele + 10 ligações/mensagens reais de clientes.

## 3. Atendente de voz com IA
- Demonstração pronta: `public/ligacao.html` (roteiro em `roteiro-ligacao.md`, revisado no ECC).
- Versão real: número da empresa na Twilio + IA de voz que entende frases livres, lê o endereço de volta e transfere ao vivo em horário comercial.
- Antes de ligar de verdade: aviso de gravação, registro A2P do SMS, respostas do item 2.

## 4. Módulos que faltam
- Twilio (mensagens reais) → caixa única dos canais (SMS, site, Instagram, ligações) → financeiro (QuickBooks, lucro por obra) → marketing (anúncios e origem do lead).

## 5. Antes de usar com clientes reais (revisão ECC de 10/12/2026)
- Privacidade: /api/state com senha (TV com versão sem dados pessoais); entrar no time só por convite do dono; link do orçamento com token.
- Dados: modo piloto sem "Recomeçar demo"; não salvar se o carregamento do Supabase falhar; backup diário; guardar o SQL da trava no repositório.
- Follow-up automático de verdade (agendado a cada 3 dias) e botão "Accept" na página do orçamento; tratar o YES e o STOP do cliente no WhatsApp/SMS.
- WhatsApp/SMS de produção (número próprio, A2P, templates) e checkbox de consentimento no site.
- Render pago (não dorme), OWNER_NAME/OWNER_PHONE do Raimundo, tirar "Demonstration estimate", preços e custos reais.
- Granito (Southeastern): orçamento em faixa até o template + change order; catálogo só como estilo; aprovação da chapa real; checklist pré-template; controle de hold da chapa; remake/quebra; pagamento final na instalação.

## 6. Empresas do Raimundo e a aba de reciclagem (ideia — NÃO começar sem o Davi pedir)
- Raimundo De Sousa ("Ray Sousa"): Driveway Plus of Atlanta LLC (Roswell, 455 Coleman Dr; escritório 2862 Buford Hwy, Duluth; dwplusa.com; ~263 avaliações Google; garantia 5 anos). Drainage Plus (parte da DWPlus). Tucano Stones & Pavers (mesmo endereço, registrada em nome de Eliel B. Moreira; aparece Leo Moreira) — confirmar se é dele ou de sócio.
- Faturamento: ~$400 mil/mês na Driveway Plus (segundo o Davi). Grupo estimado em $5–8 milhões/ano (palpite).
- Integração das empresas: empresa marcada em cada lead/obra, Sky para as três, orçamento com opção concreto x paver e extras (drenagem, muro), time e compras juntos, painel do grupo, comissão de indicação.
- Aba de reciclagem: entrada automática das toneladas de cada obra (500 sq ft ≈ 12 t), portaria de outros empreiteiros, estoque por produto (GAB, #57, rip rap), vendas do Davi (compradores, pedidos, frete, entregas pelo motorista), painel (descarga, vendas, aterro evitado). Sky atende "comprar brita / descarregar concreto".
- Regras: EPD permit-by-rule (avisar em 30 dias), zoneamento, possível licença de ar do britador (confirmar). Para GDOT: fonte aprovada na lista QPL. Venda particular: laudo de peneira.
- 11/12/2026: o Davi disse "ainda não" para a aba. Perguntar antes de começar.
