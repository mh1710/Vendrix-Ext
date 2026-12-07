# Plano de execução da Vendrix para Google Meet

A Vendrix deve preparar o vendedor com o histórico da oportunidade, acompanhar uma reunião autorizada e oferecer orientação com base no que foi dito. Ao encerrar, a sessão deve reunir vídeo da aba, áudio em duas trilhas, transcrição com rótulos de falante e resumo com decisões, objeções e próximos passos.

O [guia de produto](GUIA-PRODUTO.md) define a escolha automática de abordagem, a adaptação ao público, os alertas sobre falas de interlocutores e os marcos de pós-call, agenda e CRM.

O [guia de validação](GUIA-VALIDACAO.md) acompanha o aceite por critério. A primeira lacuna demonstrada em simulação é conferir se a fala citada sustenta a conclusão antes de publicar um insight.

## Prioridade do próximo ciclo

O **portal de reuniões e a biblioteca RAG centralizada** formam a base desta entrega. A extensão acompanha a conversa e consulta a biblioteca. O portal administra as sessões salvas e recebe PDF, PPTX, DOCX e XLSX. A demonstração guiada pode aproveitar essa base para recuperar medidas da oportunidade e associar o roteiro às páginas da apresentação. [Portal no guia de produto](GUIA-PRODUTO.md#portal-do-vendedor-e-rag-centralizado) · [Arquitetura](ARQUITETURA.md#portal-e-biblioteca-central)

### Lacunas na arquitetura atual

| Área | Constatação no código | Melhoria prioritária |
| --- | --- | --- |
| Memória no servidor | `memory.json` guarda playbook, contexto e notas da oportunidade. A biblioteca central guarda arquivos originais e trechos versionados em PostgreSQL com pgvector. [Memória](server/memory.js) · [Biblioteca](rag/schema.sql) | Reunir medidas e outros fatos revisados no briefing da oportunidade. Avaliar busca híbrida para termos, siglas e valores exatos. |
| Portal | O servidor apresenta a mídia, a transcrição, o resumo e os trechos consultados nas sessões salvas. O vendedor pode revisar título e resumo. [Portal](server/portal.js) | Acrescentar permissões por usuário e empresa e a linha do tempo navegável da oportunidade para a versão compartilhada. |
| Orientação ao vivo | A busca usa até três falas e o modelo recebe até nove falas recentes. As chamadas têm intervalo mínimo de 25 s, ou 40 s com Groq. O servidor confere os IDs citados. As regras imediatas cobrem prazo, orçamento e aprovação. [Copiloto](server/coaching.js) · [Regras imediatas](server/seller-feedback.js) | Disparar por pergunta, objeção ou compromisso relevante, com limite de frequência por tópico. Conferir preço, escopo e prazo no trecho autorizado e descartar a sugestão se o assunto já mudou. |
| Histórico comercial | O resumo sai em Markdown e pode usar uma amostra da transcrição em reuniões longas. Uma nota vira memória quando o vendedor escolhe uma fala e salva o texto revisado. [Resumo](server/summary.js) · [Vínculo das notas](server/memory.js) | Percorrer a transcrição final em blocos para propor fatos, objeções e próximos passos. Depois da revisão, registrar evidência, status, responsável e prazo quando confirmados. |
| Desenvolvimento do vendedor | O vínculo com o perfil, as observações revisáveis e a retomada de um foco foram exercitados na instalação local. As habilidades cobrem retorno e impacto de retrabalho em diagnóstico. [Persistência](server/seller-store.js) · [Motor de desenvolvimento](server/development.js) | Ampliar a rubrica e os exemplos em pt-BR. Para servidor compartilhado, autorizar acesso por usuário, empresa e perfil. |
| Servidor compartilhado | O Node escuta em loopback, verifica a origem da extensão e aceita uma sessão por processo. A sessão segue ocupada até terminar o processamento final. Fechar o WebSocket aciona o encerramento, inclusive o pedido de saída do bot. [Entrada e encerramento](server/index.js) · [Finalização do Attendee](server/attendee-session.js) | Antes do piloto remoto, autenticar usuários, autorizar por empresa e oportunidade, persistir sessões e mover pós-processamento para jobs recuperáveis. Distinguir uma desconexão transitória de um encerramento confirmado. |
| Extensão | O endereço do servidor está fixo no cliente e na política de conexão do manifesto. O painel relembra a última oportunidade pelo `localStorage`, expõe as referências como texto e limita a visualização às 100 falas finais mais recentes. [Protocolo](extension/protocol.js) · [Manifesto](extension/manifest.json) · [Seleção](extension/memory-panel.js) · [Referências](extension/coaching-panel.js) | Preparar a configuração autorizada do servidor para o piloto remoto. Confirmar a oportunidade da reunião, mostrar a disponibilidade da biblioteca, abrir a fonte citada e consultar o histórico salvo no servidor. |

Em uma consulta local com fontes fictícias, “Em quanto tempo fica pronto?” recuperou apenas uma nota sobre envio de contrato. “Qual o cronograma de implantação?” encontrou o trecho sobre implantação. O caso entra na avaliação de recuperação em pt-BR.

### Responsabilidades do cliente e do servidor

- **Extensão Chrome.** O service worker valida a aba e solicita a captura após a ação do usuário. O offscreen mantém a mídia e a conexão. O painel confirma a oportunidade, mostra briefing e insights, abre as fontes e recebe a revisão dos compromissos. Na análise pelo Attendee, orientar a seleção dos vendedores e clientes assim que os nomes aparecem, pois o fluxo atual depende desses papéis para compor o contexto. A biblioteca pode ficar em uma tela da extensão acessível fora de reuniões. [Papéis atuais](server/participants.js) · [Captura em segundo plano no Chrome](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture)
- **Servidor Node.** Unificar os eventos de fala final da aba e do Attendee para consulta, análise e extração. Usar HTTPS para biblioteca, briefing, histórico e status de jobs, e WSS para mídia e eventos ao vivo no piloto remoto. O servidor decide o escopo com base no usuário e na oportunidade confirmada, monta o contexto e valida as saídas. Um worker com fila persistente indexa documentos e processa a transcrição final para gerar resumo e propor compromissos, com tentativas idempotentes. [Adaptadores e canais atuais](ARQUITETURA.md#componentes-e-configuração)
- **Persistência.** Proposta de Postgres com busca textual e `pgvector` para empresas, oportunidades, versões de documentos, trechos, compromissos e jobs. Guardar arquivos originais e gravações em armazenamento privado com acesso autorizado. Importar playbook, oportunidades e notas do `memory.json` preservando IDs e referências a sessões. [Busca híbrida com pgvector](https://github.com/pgvector/pgvector#hybrid-search)

```mermaid
flowchart LR
    Docs["Apresentações, propostas e playbook"] --> Import["Importação no servidor"]
    Import --> Base["Biblioteca e histórico da oportunidade"]
    Speech["Falas finais da aba ou do Attendee"] --> Copilot["Briefing e orientação no servidor"]
    Base --> Copilot
    Copilot --> Panel["Painel Vendrix"]
    Speech --> Review["Compromissos para revisão"]
    Review -->|"Fatos aprovados com evidência"| Base
```

### Funcionamento da memória comercial

1. **Biblioteca da empresa.** Guardar apresentações, playbooks, FAQs e condições comerciais aprovadas com título, versão, vigência e página ou slide. Associar cada entrada à empresa e, quando for privada de um cliente, à oportunidade desde a primeira importação. Indexar em segundo plano e apresentar o estado da importação no painel. Na substituição, publicar a versão nova após concluir o índice e retirar a antiga das consultas ativas. Revogações devem valer também para cache e acesso às referências.
2. **Histórico da oportunidade.** Vincular propostas, notas e fatos comerciais à oportunidade certa. Tratar os achados da IA como candidatos à revisão. Preservar a fala, o minuto e o status de cada fato. Preparar o vendedor com objeções em aberto, decisores a confirmar e compromissos pendentes. Se a oportunidade estiver indefinida, usar apenas o material aprovado para toda a empresa.
3. **Contexto da reunião.** Consultar a biblioteca e o histórico autorizados a partir do tópico em discussão. Combinar busca semântica, para reconhecer paráfrases, com busca textual, para nomes, termos técnicos e valores exatos. Entregar ao modelo poucos trechos relevantes, com referência estável, usando os documentos como dados. Quando a evidência faltar ou estiver ambígua, sugerir uma pergunta de confirmação ou omitir a afirmação. Tratar falha de recuperação como indisponibilidade da orientação contextual, com captura e transcrição independentes.

### Ordem de entrega da biblioteca

| Etapa | Trabalho | Aceite |
| --- | --- | --- |
| 1. Portal e material com fonte | Implementar o portal, a importação dos quatro formatos, OCR de PDF, busca semântica por escopo e referências clicáveis no painel. Exercitar o fluxo integrado depois de ligar as duas frentes. | O vendedor abre uma fala na gravação, revisa o resumo e recupera um material importado uma vez. A busca usa a versão vigente e apenas a biblioteca comum e a oportunidade selecionada. |
| 2. Briefing e continuidade | Buscar fatos e pendências antes da captura. Extrair objeções, decisões e próximos passos no pós-call para revisão. Guardar a associação reunião–oportunidade no servidor e consultar falas antigas pelo ID da sessão. Registrar se a orientação levou a uma ação útil. | Um compromisso confirmado na primeira reunião aparece, com o minuto de evidência, no briefing da segunda. Uma sugestão de ação pendente de confirmação aparece com status próprio. |
| 3. Piloto remoto | Implementar login e autorização, HTTPS/WSS, limite de sessões por usuário ou empresa, retenção, exclusão e acesso aos arquivos. Persistir o ciclo da sessão e o ID do bot. Publicar o fim da captura assim que os dados básicos estiverem salvos e concluir resumo e obtenção dos artefatos em jobs. | Dois vendedores podem trabalhar em paralelo. Reabrir o painel recupera o estado. Uma queda mostra o trecho salvo e a lacuna. Um job interrompido é retomado sem duplicar o resultado. |
| 4. Entrada contínua de material | Acrescentar sincronização de uma pasta aprovada no Drive, se for a fonte usada no piloto, e medir cobertura de tabelas e gráficos. | Alterações e remoções da fonte são refletidas no acervo e nas consultas. O painel indica quando uma página ou slide teve extração incompleta. [Registro de mudanças do Drive](https://developers.google.com/workspace/drive/api/guides/manage-changes) |

### Avaliação comercial

Montar uma amostra inicial de 20 perguntas em pt-BR com as fontes esperadas, incluindo paráfrases, siglas, versões conflitantes, perguntas sem resposta e documentos restritos a outra oportunidade. Como metas propostas, recuperar a evidência correta entre as três primeiras em pelo menos 80% dos casos com fonte autorizada e obter zero citações de outro escopo ou afirmações de preço, prazo e escopo sem respaldo. Comparar com a busca atual na mesma amostra.

Em duas reuniões autorizadas da mesma oportunidade, medir quantos insights foram úteis para uma decisão ou um próximo passo, quantas pendências confirmadas reapareceram no briefing e o tempo entre a fala final e a sugestão exibida. Registrar a latência de transcrição, busca e geração separadamente. A reunião real valida o valor da orientação e a qualidade das fontes em conjunto.

## Copiloto ao vivo e aprendizado com reuniões gravadas

A Vendrix deve orientar o vendedor quando ainda há uma ação útil na conversa. As gravações permitem revisar o que funcionou, identificar comportamentos recorrentes e descobrir em que momento um aviso teria ajudado. O primeiro recorte proposto usa diagnóstico e demonstração da mesma oportunidade para acompanhar o roteiro e confirmar um próximo passo com responsável e prazo. [Requisitos do copiloto](GUIA-PRODUTO.md#requisitos-do-copiloto-ao-vivo)

### O que mostrar durante a conversa

| Momento | Ajuda oferecida | Evidência |
| --- | --- | --- |
| Uma fala do interlocutor muda o entendimento sobre a reunião | Destacar o que foi dito e interpretar seu efeito conforme o objetivo e o tipo da reunião. Acionar o alerta a partir da fala relevante, mesmo quando a equipe ainda está ouvindo. | Citação literal, falante e minuto. |
| O cliente faz uma pergunta ou levanta uma objeção | Mostrar uma resposta curta apoiada pelo material vigente ou uma pergunta para esclarecer a objeção. | Fala do cliente e página do playbook, proposta ou apresentação. |
| Surge uma lacuna para avançar a venda | Sugerir uma pergunta específica de diagnóstico compatível com a etapa. Exemplo “Além de você, quem precisa aprovar a homologação?” | Fala atual e pendência da oportunidade. Guardar o histórico individual do vendedor para priorizar entre lacunas pertinentes. |
| A conversa caminha para o encerramento | Mostrar a ação combinada e indicar o campo em aberto. Exemplo “Piloto acordado. Confirme quem envia os acessos e até quando.” | Falas que sustentam o acordo e distinção entre ação proposta e confirmada. |

Exibir um cartão por vez. Disparar por um evento comercial e retirar o cartão quando o vendedor já tratou do ponto ou o assunto mudou. Ao vivo, sinalizar o avanço quando uma pendência é resolvida. No pós-call, mostrar um comportamento específico para repetir e um ajuste prioritário, ambos com a fala e o minuto. A extensão apresenta a orientação e recebe a avaliação. O servidor usa as falas finalizadas da aba e do Attendee para manter o estado comercial, recuperar fontes e decidir se vale exibir o insight. O LLM tem hoje um intervalo mínimo de 25 s entre chamadas, ou 40 s com Groq. Medir o atraso até a orientação ao calibrar o disparo. [Publicação das falas](server/index.js) · [Orientação atual](server/coaching.js)

### Seleção de contexto e orientação no servidor

1. **Capturar as evidências disponíveis.** No piloto, usar falas finalizadas, playbook e material já cadastrado, mais o histórico da oportunidade quando houver um vínculo conhecido. Agenda e CRM podem acrescentar sinais posteriormente. O servidor registra tipo, objetivo e versão do perfil separadamente do modo de captura e mantém as preocupações observadas por interlocutor. [Entrada das falas finais](server/index.js)
2. **Inferir e aplicar o contexto.** O modelo propõe objetivo, tipo de reunião, foco do interlocutor e lacunas com IDs das falas que os sustentam. O servidor valida as referências e aplica os perfis e regras permitidos pela equipe. Objetivo explicitado ou sinais coerentes entre si sustentam a seleção. Um título genérico, a etapa do CRM ou uma palavra isolada fornecem contexto inicial. Se o papel do falante estiver em aberto, usar a preocupação expressa para orientar a resposta e manter o papel em aberto. Quando houver conflito ou pouca evidência sobre o tipo, usar a última abordagem sustentada ou manter o acompanhamento factual. A escolha automática aparece no painel e pode ser corrigida.
3. **Escolher a próxima ação.** Aplicar a regra comercial vigente e levar em conta o objetivo, as pendências da oportunidade, o interesse expresso e a ação que ainda cabe. Usar um critério da metodologia quando ele ajudar a resolver a lacuna. Para uma dúvida factual, consultar só fontes pertinentes e autorizadas, com versão e página. Gerar uma orientação curta. Um objetivo novo sustentado altera o perfil. Uma preocupação nova dentro do mesmo objetivo altera o foco daquele cartão.
4. **Liberar o cartão e registrar a decisão.** Reaproveitar a validação de evidência do `coaching.js`. Antes de publicar, conferir se o tópico e a revisão do contexto continuam atuais e se o ponto ainda está aberto. Guardar tipo, objetivo, foco, fonte, versão do perfil, instante da escolha e correções. O pós-call usa o histórico de contexto para explicar decisões e produzir entregáveis adequados a cada trecho. [Motor ao vivo](server/coaching.js) · [Persistência da sessão](server/index.js)

| Ensaio com a transcrição em ordem | Escolha esperada |
| --- | --- |
| Título genérico “Alinhamento” e a abertura anuncia uma revisão do contrato. | Selecionar revisão de contrato pela fala, buscar a versão aprovada e destacar pendências de cláusula ou assinatura. |
| Demo com uma analista de operação, TI e financeiro. | Manter a demo e adaptar a orientação à pergunta de cada pessoa. Uma pergunta de segurança pede a fonte técnica, ainda que venha de quem está no financeiro. |
| A conversa começa em diagnóstico e a equipe explicita que agora vai revisar cláusulas. | Iniciar com os critérios de diagnóstico e alterar a abordagem a partir da transição, registrando a fala que sustentou a mudança. |
| Durante o diagnóstico, o cliente diz que quer revisar o contrato na semana seguinte. | Registrar a revisão como um próximo passo. Os critérios de diagnóstico continuam ativos para o restante da conversa. |
| Uma fala vaga menciona preço e a oportunidade pode ser de duas contas. | Destacar a fala com fonte, conservar a abordagem geral ou anterior e usar o acervo autorizado da equipe até haver vínculo confiável. |
| O vendedor corrige o enquadramento enquanto o modelo prepara uma orientação. | Usar o perfil corrigido nas próximas sugestões, descartar o resultado que perdeu o contexto e guardar a revisão para o pós-call. |

[Perfis e critérios do produto](GUIA-PRODUTO.md#escolha-automática-da-abordagem)

Os experimentos de Luo et al. com agentes de vendas encontraram efeitos diferentes por grupo e melhora no grupo testado quando parte do feedback foi reduzida. Em outro estudo, Mäntyvaara et al. derivaram indicadores de chamadas B2B em finlandês e apontaram a necessidade de validar idioma, limiares e impacto longitudinal. Para a Vendrix, vale medir quantos alertas chegam a tempo e ajudam o vendedor em reuniões em português. [Luo et al., Journal of Marketing](https://journals.sagepub.com/doi/abs/10.1177/0022242920956676) · [Mäntyvaara et al., Array](https://www.theseus.fi/bitstream/handle/10024/918074/mantyvaaraj_etal_ai-assisted-sales-coaching.pdf?sequence=1#page=2)

### Projetos abertos pesquisados

O **Gong** oferece uma referência de produto para a Vendrix. Trackers encontram termos ou conceitos e levam ao minuto da gravação. Scorecards avaliam chamadas por critérios configuráveis. Na oportunidade, os briefs e alertas mostram o que precisa de atenção ao longo das interações. O Gong Assistant também responde a perguntas com referência às fontes. [Trackers](https://help.gong.io/docs/about-trackers) · [Scorecards](https://help.gong.io/docs/about-scorecards) · [Assistente](https://help.gong.io/docs/guide-review-a-call-with-gong-ai) · [Visão de oportunidades](https://help.gong.io/docs/review-your-pipeline-on-a-deal-board)

**Sales Coach · MIT.** O motor guarda a definição de cada tracker e suas ocorrências, com falante, minuto, citação e motivo. A busca por conceitos verifica se a citação aparece na fala. O módulo de perguntas reúne fontes de uma oportunidade e associa cada citação ao trecho do player. A fila de tarefas usa reserva temporária e repetição após falha. Na Vendrix, portar o contrato dos trackers, a validação de referências e a lógica de jobs para o Node. Usar os IDs de fala e papéis confirmados e exigir evidência para cada afirmação relevante da resposta. Analisar a gravação em blocos com sobreposição, pois o prompt de trackers do projeto limita a entrada ao início que cabe no orçamento. [Motor de trackers](https://github.com/Yz613/Sales-Coach/blob/144c6d94908f51764e293df0d635e7a2b564026d/src/lib/revenue/alerts.ts#L44-L104) · [Perguntas com evidência](https://github.com/Yz613/Sales-Coach/blob/144c6d94908f51764e293df0d635e7a2b564026d/src/lib/revenue/ask.ts#L227-L257) · [Fila recuperável](https://github.com/Yz613/Sales-Coach/blob/144c6d94908f51764e293df0d635e7a2b564026d/src/lib/revenue/jobs.ts#L270-L299) · [Licença](https://github.com/Yz613/Sales-Coach/blob/144c6d94908f51764e293df0d635e7a2b564026d/LICENSE)

**GTM Superintelligence · Apache-2.0.** Extrair a estrutura das rubricas versionadas por etapa, os contratos de transcrição e avaliação e as dimensões de saúde da oportunidade. O pipeline classifica a reunião, aplica a rubrica e consolida relatórios de várias chamadas para avaliar uma oportunidade. Adaptar o conteúdo para pt-BR e aproveitar os provedores já configurados na Vendrix. Salvar o resultado por habilidade com a evidência verificável. Um critério inconclusivo fica com esse status, pois converter uma nota ausente em zero distorceria o perfil individual. [Rubrica de diagnóstico](https://github.com/attentiontech/gtm-superintelligence/blob/15d60c01293721c39e0b8937fe9cbf09fcb21cc4/scorecards/discovery.yaml) · [Contrato da avaliação](https://github.com/attentiontech/gtm-superintelligence/blob/15d60c01293721c39e0b8937fe9cbf09fcb21cc4/schemas/coaching_report.schema.json) · [Pipeline de avaliação](https://github.com/attentiontech/gtm-superintelligence/blob/15d60c01293721c39e0b8937fe9cbf09fcb21cc4/src/gtmsi/pipeline.py#L116-L146) · [Saúde da oportunidade](https://github.com/attentiontech/gtm-superintelligence/blob/15d60c01293721c39e0b8937fe9cbf09fcb21cc4/src/gtmsi/scoring/__init__.py#L40-L81) · [Licença](https://github.com/attentiontech/gtm-superintelligence/blob/15d60c01293721c39e0b8937fe9cbf09fcb21cc4/LICENSE)

**Parley · Apache-2.0.** Adaptar as funções que esperam o fim da fala, invalidam respostas atrasadas, fazem o cartão expirar e verificam itens em aberto com as falas novas. O fluxo publicado solicita a geração ao Parley Cloud. A Vendrix pode aplicar a lógica de tempo ao `coaching.js` e gerar a orientação com o histórico e os materiais da oportunidade. O cálculo de adoção do Parley usa similaridade textual em falas posteriores. Usá-lo como sinal para revisão, junto com a reação do vendedor ao cartão. [Validade dos cartões](https://github.com/pathorsAI/parley/blob/08aad5bbacf488980eea536c6ea0ac6b8e763147/src/lib/meeting/liveSuggest.ts#L128-L174) · [Contexto incremental](https://github.com/pathorsAI/parley/blob/08aad5bbacf488980eea536c6ea0ac6b8e763147/src/lib/meeting/agendaDelta.ts#L59-L111) · [Chamada ao serviço](https://github.com/pathorsAI/parley/blob/08aad5bbacf488980eea536c6ea0ac6b8e763147/src/lib/meeting/liveSuggestRun.ts#L74-L125) · [Adoção da sugestão](https://github.com/pathorsAI/parley/blob/08aad5bbacf488980eea536c6ea0ac6b8e763147/src/lib/meeting/suggestAdoption.ts#L26-L52) · [Licença](https://github.com/pathorsAI/parley/blob/08aad5bbacf488980eea536c6ea0ac6b8e763147/LICENSE)

**ORCA Call Intelligence · Apache-2.0.** Aproveitar o desenho com tabelas de reuniões, falas e eventos comerciais, índice vetorial no Postgres e registro de duração e falha por etapa. A consulta semântica do ORCA tem filtro opcional por papel. A versão da Vendrix precisa filtrar empresa e oportunidade antes de ordenar resultados. Preservar o texto pesquisável quando a geração de embeddings estiver pendente e usar `segmentId` nos eventos para identificar a fala precisa. Na importação de gravações externas, o WhisperX pode alinhar palavras e separar falantes. [Modelo de eventos e falas](https://github.com/Alexey0424/orca-call-intelligence/blob/4542a0e80ba60c44aadf2c5cb27fbe6201bb3b31/call-analysis-api/db.py#L228-L327) · [Busca por falas](https://github.com/Alexey0424/orca-call-intelligence/blob/4542a0e80ba60c44aadf2c5cb27fbe6201bb3b31/rag-api/retrieval.py#L46-L72) · [Indexação](https://github.com/Alexey0424/orca-call-intelligence/blob/4542a0e80ba60c44aadf2c5cb27fbe6201bb3b31/call-analysis-api/pipeline/persistence.py#L424-L495) · [Licença](https://github.com/Alexey0424/orca-call-intelligence/blob/4542a0e80ba60c44aadf2c5cb27fbe6201bb3b31/LICENSE) · [Créditos](https://github.com/Alexey0424/orca-call-intelligence/blob/4542a0e80ba60c44aadf2c5cb27fbe6201bb3b31/NOTICE) · [WhisperX](https://github.com/m-bain/whisperX)

O contrato público da Attention aceita falas ordenadas, timestamps e papéis. Uma conversão com dados fictícios da Vendrix preservou esses campos e o vínculo entre cada turno exportado e seu `segmentId` local. Na incorporação de código ou rubricas, registrar revisão de origem, licença e avisos aplicáveis no repositório. [Contrato de transcrição da Attention](https://github.com/attentiontech/gtm-superintelligence/blob/15d60c01293721c39e0b8937fe9cbf09fcb21cc4/schemas/transcript.schema.json)

### Inteligência da oportunidade

**Primeira entrega.** Quando a transcrição final estiver salva, um job no Node aplica três trackers em pt-BR. Começar por objeção, processo de decisão e próximo passo. Cada ocorrência guarda reunião, oportunidade, trecho, versão do tracker, falante e horário. Usar esse mesmo evento para filtrar gravações, mostrar o trecho e atualizar a linha do tempo da oportunidade. Reprocessar uma transcrição revisada deve atualizar as ocorrências sem duplicá-las. [Gravação das transcrições atuais](server/index.js)

**Segunda entrega.** Usar os eventos para responder perguntas da oportunidade e aplicar uma rubrica de diagnóstico ao vendedor. O histórico registra o que foi proposto, confirmado ou segue pendente. Uma avaliação individual inclui os trechos revisados pertinentes à habilidade. As fontes comerciais da biblioteca entram para conferir condições da oferta.

**Orientação ao vivo.** Reaproveitar os eventos e o estado confirmado para sugerir a pergunta mais útil no momento. O servidor prioriza o aviso e transmite a referência. O painel mostra um cartão, abre a fala citada e registra a reação. A lista de reuniões e a linha do tempo da oportunidade têm uma tela acessível fora da captura. [Motor atual](server/coaching.js) · [Painel atual](extension/coaching-panel.js)

**Critério de aceite.** Na primeira reunião fictícia, o cliente afirma que o financeiro precisa aprovar. Na segunda, informa que a TI aprovou o piloto. A Vendrix mantém a aprovação financeira em aberto, mostra a aprovação técnica confirmada e abre o minuto de cada fala. À pergunta sobre o que impede o avanço, a resposta cita as duas reuniões da oportunidade. Ao surgir um momento para lidar com a pendência, o painel sugere confirmar o responsável pelo aceite financeiro e o prazo.

### Pipeline de memória e machine learning

```mermaid
flowchart LR
    Recording["Reunião gravada e papéis confirmados"] --> Rubric["Avaliação por etapa da venda"]
    Rubric --> Review["Evidências revisadas"]
    Review --> Profile["Perfil individual por habilidade"]
    Profile --> Decision["Priorização da orientação ao vivo"]
    Context["Fala atual, materiais e oportunidade"] --> Decision
    Decision --> Feedback["Orientação exibida e ação do vendedor"]
    Feedback --> Review
```

1. **Extrair observações no pós-call.** Reutilizar `transcript.json` e os papéis em `metadata.json`. Reconciliar o falante da sessão com o usuário vendedor antes de formar histórico individual. Processar a reunião final por blocos, com uma rubrica versionada por tipo de conversa. Separar comportamento do vendedor e reação do cliente. Para cada critério, distinguir comportamento observado, oportunidade perdida, situação em que o critério não se aplica e evidência insuficiente. Salvar a reunião, o trecho, o minuto, a habilidade e a versão da análise. [Artefatos salvos](server/index.js)
2. **Atualizar o perfil com observações revisadas.** Agregar por vendedor, habilidade e etapa. Guardar exemplos de boas perguntas e de lacunas, a data e a frequência entre oportunidades observáveis. Dar peso à experiência recente e mostrar o tamanho da amostra. O vendedor pode corrigir uma atribuição e rever o foco sugerido. Vincular o perfil e suas evidências às permissões da empresa e recomputá-lo após correção ou remoção da fonte.
3. **Aplicar a memória no momento certo.** A biblioteca sustenta afirmações sobre a oferta. A oportunidade fornece fatos e pendências da conta. O perfil escolhe qual habilidade reforçar quando existe uma oportunidade de agir. Usar regras para eventos claros e um modelo de texto para interpretar paráfrases e formular a orientação com as fontes autorizadas. Aceitar avaliações como útil, já tratei e fora de contexto. Registrar com o ID do card o instante de exibição, a avaliação recebida e a ação observada. [Dispensa no painel atual](extension/coaching-panel.js)
4. **Medir a priorização.** Usar as regras por contexto como referência. Quando houver exemplos revisados de sugestões úteis, tardias e indevidas, uma regressão logística é uma candidata para ordenar os alertas. Usar sinais disponíveis no instante da decisão, como etapa, evidência, recência e histórico do vendedor. Comparar com uma orientação genérica em reuniões posteriores e em oportunidades reservadas para avaliação. Manter todos os trechos de uma reunião no mesmo grupo e registrar as oportunidades de intervenção que o detector deixou passar. [Regras de ML do Google](https://developers.google.com/machine-learning/guides/rules-of-ml) · [Validação por grupos](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.GroupKFold.html)

Exemplo fictício. Em seis diagnósticos com oportunidade de confirmar o responsável e o prazo, a vendedora confirmou ambos em dois. Em cinco conversas ela validou o impacto do problema com o cliente. No próximo diagnóstico, ao ouvir “vamos tocar o piloto”, o copiloto pode priorizar “Quem fica responsável pelos acessos e qual a data de envio?”. Na revisão, pode mostrar um trecho concreto em que a vendedora validou o impacto e um trecho para praticar o fechamento. A proporção confirmada mede o comportamento observado. Avanço e fechamento da oportunidade são resultados separados, também influenciados pela conta e pela etapa.

#### Guardar o aprendizado do vendedor

O servidor registra e calcula a evolução. A rodada local usa `seller-coaching.json` com o padrão de escrita atômica da memória comercial. A versão compartilhada prevê IDs de empresa, vendedor e sessão, autorização de leitura e escrita e restrições de unicidade. A busca por identificação, habilidade e data atende à primeira entrega. O RAG da biblioteca continua destinado a fontes comerciais, como apresentações e condições da oferta. [Armazenamento atual](server/seller-store.js) · [Persistência proposta](#responsabilidades-do-cliente-e-do-servidor)

| Registro | Campos necessários na primeira entrega |
| --- | --- |
| **Vendedor** | Identificador persistente dentro da empresa ou instalação local e nome de exibição. Uma associação confirmada liga cada `speakerId` da sessão a esse vendedor. O microfone pode usar a identidade local selecionada. Com dois vendedores, confirmar o vínculo de cada voz. |
| **Observação da habilidade** | Vendedor, sessão, data da reunião, tipo de reunião, habilidade e versão da rubrica. Guardar a chance de agir, o resultado observado, os IDs das falas com minuto e revisão, a origem da análise, o estado da revisão e quem revisou. Para oportunidade perdida, guardar a fala que abriu a chance e o contexto de como a conversa encerrou o assunto. |
| **Foco de prática** | Habilidade, comportamento que a pessoa vai praticar, contextos aplicáveis e observações de origem. Permitir escolher, ajustar ou encerrar o foco e ligar as ocasiões nas quais houve nova evidência. |
| **Interação ao vivo** | ID da orientação, destinatário, momento da exibição, trecho que abriu a janela e eventual trecho da resposta. Registrar reação informada pela pessoa e resultado observado em campos próprios. Uma fala posterior parecida é um indício de adoção. |

Confirmar ou corrigir o vínculo antes de atualizar o perfil. Uma revisão que muda a fala ou sua autoria substitui a observação anterior na projeção do perfil. Reprocessar a mesma chance de praticar deve manter um único resultado ativo por vendedor, sessão e critério. Ao atualizar pontos fortes e pontos de atenção, usar observações revisadas em contextos comparáveis e mostrar o total avaliado. Casos sem chance de agir ou com transcrição insuficiente ficam fora do denominador. As regras ficam versionadas para que mudanças na rubrica sejam visíveis.

No briefing, o servidor recupera o foco vigente pelo vendedor identificado. Ao vivo, cruza o foco com o perfil da reunião e a fala final que abriu oportunidade de agir. Se a pessoa aplica a habilidade, retira a orientação que perdeu validade e pode reconhecer o comportamento pela nova evidência. No pós-call, consolida e envia os casos para revisão. A extensão mostra a orientação e permite rever as falas e o vínculo. O histórico de clientes continua vinculado à oportunidade autorizada. [Referência de validade de cartões](../projetos-ref/parley/src/lib/meeting/liveSuggest.ts#L157)

### Primeira entrega e avaliação

1. **Persistir e revisar uma habilidade.** Começar com “alinhar a data de retorno quando houver uma validação pendente do cliente” em diagnóstico. Em uma reunião fictícia, guardar uma chance perdida com evidência e abrir o foco de prática na área pessoal. Testar duas vozes de vendedores, correção de autoria e reprocessamento.
2. **Guiar e reforçar no reencontro.** Reproduzir falas da segunda reunião em ordem, com o mesmo vendedor e outra oportunidade. Conferir que a dica aparece na abertura certa e que a prática gera um reforço citável. Cobrir também a pessoa que age antes da dica e uma reunião sem chance de aplicar o critério. [Casos de desenvolvimento](GUIA-VALIDACAO.md#casos-de-desenvolvimento-do-vendedor)
3. **Levar o impacto para uma demonstração guiada.** Persistir a medida declarada pelo cliente com a fala de referência. Testar uma apresentação versionada, uma pergunta cuja resposta esteja no material e uma dúvida que precise de confirmação. A orientação cita a página vigente e sugere avançar quando o tópico atual estiver coberto.

## Arquitetura escolhida

```mermaid
flowchart LR
  MIC[Microfone do vendedor] --> EXT[Extensão Chrome]
  MEET[Áudio da aba do Meet] --> EXT
  VIDEO[Vídeo da aba do Meet] --> EXT
  EXT -->|PCM em duas trilhas| SRV[Servidor Vendrix]
  EXT -->|Vídeo WebM| SRV
  SRV -->|Eventos em tempo real| EXT
  SRV --> WAV[Gravação em duas trilhas]
  SRV --> WEBM[Gravação do vídeo da aba]
  SRV --> STT[Transcrição e diarização]
  STT --> POST[Transcrição final e resumo]
  RAG[Memória comercial antes da call] -.-> LIVE[Copiloto com evidências]
  STT -.-> LIVE
  LIVE -.-> EXT
```

O MVP usa Chrome com Manifest V3, um documento offscreen e um painel lateral. O servidor Node usa um WebSocket bidirecional para receber os três canais e devolver eventos. As trilhas de áudio compartilham o mesmo relógio e são armazenadas em WAV estéreo. O vídeo é transmitido e salvo em WebM separado, na mesma sessão. A imagem corresponde à aba do Meet, incluindo o compartilhamento de tela quando estiver visível. [Guia de captura no Chrome](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture)

As duas trilhas PCM de 16 bits a 16 kHz enviam cerca de 0,51 Mbit/s e ocupam cerca de 230 MB por hora, sem contar cabeçalhos. A 800 kbit/s, o vídeo acrescentaria cerca de 360 MB por hora. O tamanho real varia com a imagem e o encoder. Antes de aumentar o volume do piloto, medir armazenamento e bitrate real, comparar compressão de áudio em Opus e avaliar o efeito sobre o reconhecimento das vozes.

O Call.md é a referência para captura em duas fontes, transcrição e resumo. As funções dependentes do Electron e o armazenamento local do Call.md dão lugar à extensão e ao servidor da Vendrix. A Google anunciou o desligamento da Meet Media API em 15 de janeiro de 2027. A Meet REST API continua disponível e pode ser avaliada para reconciliar nomes e trechos após a reunião quando uma transcrição nativa tiver sido gerada e o usuário tiver acesso ao artefato. [Call.md](../../call.md/README.md) · [Notas de versão do Google Meet](https://developers.google.com/workspace/meet/release-notes) · [Trechos da transcrição oficial do Meet](https://developers.google.com/workspace/meet/api/guides/artifacts)

O canal do microfone tem o papel **Você**. O canal da aba tem várias vozes misturadas. Para o primeiro piloto, o servidor separa as trilhas e transcreve cada uma em português do Brasil; aplica o diarizador na trilha remota. O resultado esperado são rótulos para as pessoas que falaram e chegaram audíveis à aba. Nos casos de sobreposição, eco, voz curta ou atribuição incerta, devemos medir o erro e permitir correção. A associação de cada rótulo a um nome é uma etapa de confirmação. [Deepgram Nova-3 em português](https://developers.deepgram.com/changelog/2026/5/13) · [Diarização em streaming](https://developers.deepgram.com/docs/diarization/)

## Alternativas para a captura

| Provedor | Código e operação | Diarização e vídeo no Meet |
| --- | --- | --- |
| Recall.ai | API gerenciada. Os exemplos de integração têm código aberto e a captura roda no serviço do fornecedor. | Áudio ao vivo por participante, com até 16 falantes simultâneos, e gravação. O áudio de compartilhamento fica fora do fluxo separado. [Áudio por participante](https://docs.recall.ai/docs/how-to-get-separate-audio-per-participant-realtime) · [Gravações](https://docs.recall.ai/docs/recordings-and-media) |
| Meeting BaaS | Núcleo sob BSL 1.1 com restrições comerciais e conversão para Apache 2.0 após 18 meses de cada release. A instalação documentada usa Kubernetes. | Streaming de áudio misturado e eventos de falante. A versão 2.9 compõe câmeras e compartilhamento em MP4. [Licença](https://www.meetingbaas.com/en/legal/license) · [Instalação](https://docs.meetingbaas.com/self-hosting) · [Streaming](https://docs.meetingbaas.com/api-v2/streaming) · [Versão 2.9](https://docs.meetingbaas.com/api-v2/releases/v2-9-0) |
| Attendee | API gerenciada e código disponível para instalação própria. A Elastic License 2.0 restringe oferecer acesso hospedado a um conjunto substancial das funções do software. | Legendas ou transcrição de áudio com nome por participante. A API entrega a transcrição durante a reunião e o MP4 ao final. Há interfaces separadas de áudio e vídeo em tempo real para outra etapa. [Repositório](https://github.com/attendee-labs/attendee) · [Licença](https://github.com/attendee-labs/attendee/blob/main/LICENSE) · [Transcrição](https://docs.attendee.dev/guides/transcription) · [Gravação](https://docs.attendee.dev/api-reference/tag/bots/get/api/v1/bots/object_id/recording) |
| Vexa | Núcleo estável v0.12.28 sob Apache 2.0, com implantação própria. | Transcrição atribuída por falante disponível por API. O caminho de gravação documentado nessa versão entrega áudio. [Repositório](https://github.com/Vexa-ai/vexa) · [Gravação v0.12.28](https://github.com/Vexa-ai/vexa/blob/v0.12.28/docs/docs/api/meetings.mdx) |

O **Attendee** é a escolha para o piloto. A consulta de transcrição na própria API permite testar a atribuição por nome e a gravação de vídeo com o servidor local da Vendrix. A extensão envia o código da sala ao servidor após a confirmação, o bot entra como participante e a Vendrix atualiza o painel pelo WebSocket. O servidor baixa o MP4 no fim e usa a transcrição para o resumo. O histórico comercial recebe notas revisadas e vinculadas a uma fala. A opção padrão **Aba do Chrome** transmite seus três canais ao servidor, com os sinais acústicos calculados a partir das duas trilhas de áudio. [Instalação e teste](README.md#piloto-com-bot-attendee)

Para validar as duas fontes, usar uma reunião autorizada com um vendedor e dois convidados, alternar falas, sobrepor algumas frases e compartilhar uma aba com som. Medir atribuição de falante, cobertura do texto, latência até o painel, entrada e saída do bot, reprodução do MP4 e custo por hora útil. O piloto usa a API. A eventual oferta hospedada de uma instância própria precisa de avaliação das condições da licença.

## Marcos

| Marco | Entrega | Critério de aceite |
| --- | --- | --- |
| 1. Captura e retorno | Extensão Chrome, microfone, áudio e vídeo da aba, WebSocket e gravação no servidor. | Uma reunião consentida gera dois canais audíveis e vídeo da aba. Encerrar produz um WAV e um WebM reproduzíveis. Fechar a aba ou cair a conexão preserva os dados recebidos. |
| 2. Diarização e pós-call | Calibrar a transcrição ao vivo, consolidar a transcrição rotulada e gerar o resumo com a IA. O adaptador inicial já está no servidor local. | Em reuniões em pt-BR com um vendedor e dois convidados, conferir as falas por voz, a ordem dos trechos, as sobreposições e a referência ao minuto no resumo. Antes de um piloto remoto, implementar WSS, autenticação, isolamento por empresa, controle de acesso e retenção dos artefatos. |
| 3. Memória antes da call | A extensão cadastra oportunidades e playbook. O servidor recupera passagens por termos e reaproveita notas revisadas com referência a uma fala. | Duas sessões simuladas recuperam uma nota da primeira call sem incluir dados de outra oportunidade. Avaliar com material e reuniões reais. |
| 4. Copiloto em tempo real | O servidor envia falas recentes, contexto recuperado e sinais de áudio ao provedor selecionado. O painel apresenta uma pergunta ou um próximo passo com referências e opção de dispensa. | Conferir as referências e medir a latência e a frequência de sugestões em reuniões de teste. Gemini, GPT da OpenAI e Groq usam a mesma interface local. |
| 5. Sentimento e sinais de conversa | O painel exibe sentimentos expressos em falas remotas, com a fala usada como evidência. O servidor estima pausas, atividade simultânea nas duas trilhas e ritmo do vendedor. | Em amostras autorizadas com revisão humana, medir quando o sistema dispara uma sugestão justificável e quando deve se abster. Medir desempenho com variação de sotaque, microfone e ruído. |

Para a memória comercial, o servidor mantém dois acervos com regras de acesso próprias. O playbook da empresa fornece material de vendas, produtos e objeções típicas. A oportunidade fornece fatos confirmados, compromissos e histórico daquele cliente. Antes da conversa, o vendedor pode revisar o briefing. Ao fim, novos fatos entram com referência à reunião e ao trecho, após revisão. Começar com uma busca simples sobre documentos de teste é suficiente para validar a qualidade do contexto recuperado.

Para sentiment analysis, a unidade é o trecho ou tópico comercial. Uma fala como “o prazo nos preocupa” permite apresentar uma preocupação declarada e sugerir investigar a data limite. Para Affective Computing, a primeira hipótese é usar sinais observáveis, como fala sobreposta, para orientar o vendedor a dar espaço ou fazer uma pergunta. Rótulos emocionais inferidos da voz exigem validação e autorização específicas. A orientação de teste deve mostrar a evidência e permitir que o vendedor descarte a sugestão.

## Primeira rodada

Estimativas para uma pessoa, a confirmar. O escopo é `vendrix` e o projeto é `vendrix-meet`. Responsável e datas da validação ainda estão em aberto e dependem da disponibilidade de participantes e provedores de teste.

| ID | Tarefa | Status | Esforço | Dependência | Aceite |
| --- | --- | --- | --- | --- | --- |
| VM-01 | Capturar e transmitir microfone, som e vídeo da aba | Testado no Chrome com mídia de teste | 3–5 h | Chrome com extensão carregada | A gravação tem duas trilhas de áudio e vídeo reproduzível da aba. |
| VM-02 | Gravar sessão e devolver eventos ao painel | Testado com respostas simuladas | 2–4 h | VM-01 e servidor Node | WAV, WebM e metadados são salvos e uma sessão interrompida preserva os dados recebidos. |
| VM-03 | Validar reunião no Meet | Pendente de reunião de teste | 1–2 h | VM-01, VM-02 e dois participantes | Checar permissões, dispositivos, escuta de cada trilha, vídeo com compartilhamento de tela e fechamento da aba. |
| VM-04 | Avaliar diarização e resumo em pt-BR | Pendente de provedores e reunião de teste | 2–4 h | VM-03, chaves e três participantes | Anotar quem falou a cada trecho de referência, medir o tempo até a transcrição e revisar o resumo contra a reunião. |

Use uma reunião curta, com falas alternadas e um trecho de sobreposição, para localizar as primeiras limitações. Registre diferenças entre os trechos esperados e reconhecidos por falante, além dos segundos entre a fala e a versão exibida. Em caso de problema, interrompa a sessão no painel ou feche a aba, pare o servidor e desative a extensão pelo Chrome. [Instalação e teste local](README.md)
