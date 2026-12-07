# Guia de produto da Vendrix

A Vendrix será um **copiloto de vendas e desenvolvimento do vendedor**. Ela acompanha a oportunidade até o desfecho e ajuda a pessoa a praticar habilidades nas conversas seguintes. Antes da reunião, o vendedor vê a situação da negociação e um foco de prática. Durante a conversa, recebe orientação e reforço com a fala de referência. Depois, revisa o que foi combinado com o cliente e o que conseguiu aplicar. O primeiro público proposto são equipes B2B consultivas que usam Google Meet, apresentações comerciais e um CRM. Reuniões de parceiros e sócios podem usar critérios próprios.

O [guia de validação](GUIA-VALIDACAO.md) registra as evidências exigidas, o andamento de cada critério e os casos de teste para liberar uma entrega.

## Escopo do produto

| Parte do produto | Entrega para o usuário | Momento de entrada |
| --- | --- | --- |
| **Preparação** | Briefing, tipo e objetivo da reunião, pendências, material e roteiro. A Vendrix usa o contexto disponível e as falas de abertura para escolher a abordagem. A pessoa pode ajustar a escolha no painel. | Piloto |
| **Copiloto ao vivo** | Alertas sobre falas relevantes do interlocutor, direção, ajustes de atuação, reforços positivos, riscos do histórico, informações com fonte e orientação para o próximo tópico ou próximo passo. Pode responder a uma pergunta do vendedor. | Piloto |
| **Portal de reuniões** | Buscar reuniões, reproduzir a mídia, ir para a gravação a partir da fala, consultar e exportar transcrições e revisar título e resumo. | Base local |
| **Biblioteca central com RAG** | Cadastrar PDF, PPTX, DOCX e XLSX uma vez. Consultar trechos da versão disponível, da biblioteca comum ou da oportunidade, com acesso ao arquivo que sustenta a orientação ao vivo. | Base local com serviço de indexação |
| **Análise pós-call** | Organizar falas decisivas, compromissos e feedback por tipo da reunião. O resultado fica acessível no portal com as respectivas evidências. | Piloto |
| **Inteligência da oportunidade** | Linha do tempo de reuniões, pendências, compromissos e decisões com evidência. | Histórico básico no piloto, busca por tópicos na versão para equipes |
| **Desenvolvimento do vendedor** | Área **Meu desenvolvimento** com acertos, pontos de atenção, exemplos da própria atuação e um foco de prática que volta em conversas compatíveis. | Duas habilidades de diagnóstico verificadas em simulação |
| **Agenda comercial** | Lê os calendários escolhidos pelo vendedor, identifica as próximas reuniões pertinentes e prepara o briefing. Uma fase posterior pode sugerir horários e lembretes. | Depois de validar o preparo e a associação com a oportunidade |
| **Integração de funil** | Consulta oportunidades e etapas do CRM e vincula reuniões a elas. O vendedor revisa e autoriza o registro de notas e atividades no CRM. | Depois de validar o histórico e a revisão de compromissos |

O vendedor usa a extensão para preparar e acompanhar a call. No portal, consulta reuniões já realizadas, revisa os registros e administra o acervo usado pelo copiloto. O gestor configura o playbook e revisa evidências de coaching conforme as permissões previstas para a versão da equipe. Quando o CRM estiver conectado, ele é a referência para etapa e responsável pela oportunidade.

A base atual já captura pelo Chrome ou Attendee, transcreve, publica correções e reforços com referências e salva o resultado da sessão. Guarda a aprovação e o próximo passo do piloto por oportunidade. A área **Meu desenvolvimento** registra duas habilidades de diagnóstico por vendedor e recupera o foco em outra conversa compatível. [Arquitetura atual](ARQUITETURA.md#desenvolvimento-do-vendedor) · [Validação do desenvolvimento](GUIA-VALIDACAO.md#casos-de-desenvolvimento-do-vendedor)

## Requisitos do copiloto ao vivo

| Comportamento requerido | Quando orientar | Exemplo de orientação |
| --- | --- | --- |
| **Destacar o que o cliente ou interlocutor disse** | Uma fala traz uma objeção, condição, necessidade, aprovação, dúvida, sinal de interesse ou compromisso pertinente ao objetivo da reunião. A fala do interlocutor pode disparar o alerta. | “Ana, 08:42 — ‘Só conseguimos começar depois da homologação’. Condição explícita para iniciar. Confirme quem aprova e qual é o prazo.” |
| **Direcionar o vendedor** | Uma lacuna do objetivo da reunião pode ser tratada naquele momento. | “Você já ouviu o problema. Pergunte quanto tempo o retrabalho consome hoje.” |
| **Apontar desvios de atuação** | Uma fala ou ação diverge de um critério aplicável da etapa ou de uma regra comercial aprovada. | “Você foi para a solução antes de validar o impacto. Confirme primeiro com o cliente.” Se houver conflito de escopo ou prazo, abrir a fala e a regra vigente. |
| **Reforçar pontos positivos** | O vendedor executou um comportamento útil e há evidência observável. | “Você confirmou o impacto com o cliente. O diagnóstico já tem uma medida para usar na demo.” |
| **Alertar sobre riscos e precedentes** | Um sinal atual retoma uma pendência confirmada, ou corresponde a um precedente autorizado e aplicável. | “O financeiro ainda precisa aprovar. Na última reunião, a cliente disse que o piloto dependia desse aceite.” |
| **Trazer informação no momento certo** | Uma pergunta ou objeção tem resposta no material aprovado. | “A homologação começa após a entrega dos acessos. Confira a página 7 do material.” Se a fonte for insuficiente, sugerir confirmação. |
| **Guiar o próximo tópico ou passo** | O objetivo do tópico atual foi atingido ou o vendedor optou por avançar. Ao encerrar, verificar o próximo compromisso. | “O impacto foi validado. Passe para o fluxo de implantação na página 6.” No fechamento, “Confirme quem envia os acessos e até quando”. |

Um alerta sobre o interlocutor mostra **quem falou, a citação literal e o minuto**, depois **o que isso significa para o objetivo da reunião** e, quando houver uma ação cabível, **o que fazer agora**. Exibir como hipótese a interpretação que ainda precisa de confirmação. Um “pode funcionar” indica abertura para explorar e mantém a decisão em aberto. No pós-call, o mesmo trecho alimenta o registro de sinais e decisões para revisão.

Priorizar sinais, riscos e desvios que ainda podem ser tratados. Somar evidências quando o mesmo ponto reaparecer e retirar a sugestão quando o assunto estiver resolvido, for adiado ou perder relevância. O vendedor pode abrir a evidência, dispensar o cartão, silenciar os avisos e consultar o copiloto sob demanda. Usar exemplos concretos de fala e decisão para o feedback individual. Quem conduz a reunião escolhe se segue a orientação.

### Como acompanhar a apresentação

Na importação, a Vendrix propõe um roteiro a partir do material. O vendedor ou gestor revisa uma vez os tópicos, a ordem, a página de origem e o que indica que cada tópico foi coberto. Durante a reunião, o copiloto usa as falas para identificar progresso e sugere avançar quando o objetivo foi cumprido e as questões relevantes daquele tópico estão tratadas ou adiadas. O vendedor pode corrigir ou adiar o tópico.

No piloto, a página vem do roteiro da apresentação selecionada e o vendedor pode corrigir o tópico ativo. O reconhecimento automático do slide compartilhado é uma evolução a validar com os formatos de apresentação usados pela equipe. A recomendação de mudar de tópico e a confirmação de uma ação entre reuniões são eventos distintos.

## Análise por tipo de reunião

O **tipo da reunião** orienta o copiloto. O **objetivo específico** dá o resultado que se quer alcançar. A **etapa do funil**, quando houver, fornece contexto sobre a oportunidade. Uma oportunidade em negociação pode ter uma demonstração técnica hoje e uma revisão de contrato amanhã. Cada conversa pede sinais, perguntas e entregáveis diferentes.

| Tipo de reunião | O que destacar na fala do interlocutor | Como orientar e o que registrar |
| --- | --- | --- |
| **Prospecção** | Abertura para conversar, problema atual, aderência inicial, objeção de contato e pessoa indicada. | Ajudar a verificar pertinência e conseguir um próximo contato quando houver interesse. Registrar o motivo de avançar, pausar ou encaminhar à pessoa certa. |
| **Diagnóstico e meio de funil** | Dor, impacto, urgência, critérios, decisores e dependências. | Orientar perguntas de aprofundamento e planejar a validação. Registrar o problema confirmado, as lacunas e o passo seguinte. |
| **Apresentação comercial e vendas** | Requisitos, objeções, dúvidas sobre a oferta, comparação com alternativas e interesse explícito. | Relacionar o que o cliente disse com o roteiro e o material. Sugerir o tópico ou a resposta pertinente e registrar reação, dúvidas e compromisso. |
| **Negociação e fechamento** | Contraproposta, condições de compra, aprovação pendente e compromisso de decidir. | Resumir condições e reforçar a distinção entre proposta e acordo. Confirmar ação, responsável e data. |
| **Apresentação ou revisão de contrato** | Pedido de alteração, divergência de escopo, prazo, valor, condição de assinatura ou aceite expresso de uma condição. | Exibir a cláusula ou a versão correspondente quando disponível. Registrar o que a pessoa aceitou na conversa, quem deve revisar as pendências e o estado da assinatura. |
| **Parceiros** | Interesse mútuo, contrapartidas, papéis, responsabilidades e condições para cooperar. | Propor que as partes definam a iniciativa, quem contribui com o quê e quando revisar o acordo. |
| **Sócios** | Propostas, divergências, dependências, decisões internas e compromissos. | Organizar o que foi decidido, o que requer deliberação e quem responde por cada ação. Vincular o registro à pauta interna e às suas permissões. |

Cada perfil versionado define papéis, sinais relevantes, roteiro, fontes, critérios para avisos e estrutura do pós-call. A Vendrix escolhe o perfil automaticamente e registra a partir de qual fala ele vale. A pessoa vê a escolha e pode corrigi-la. O modo geral mantém a análise de falas, decisões e compromissos explícitos quando o tipo ainda está indefinido.

Exemplo com a mesma frase, “Preciso confirmar com o financeiro até sexta”. No meio do funil, o alerta marca uma etapa de decisão e indica esclarecer quem aprova e segundo quais critérios. Na revisão de contrato, sinaliza aceite pendente e orienta confirmar quem valida a versão e quando volta com a resposta. Na reunião de sócios, vira uma ação da pauta interna com responsável e data sujeitos à confirmação. A transcrição permanece citável em todos os casos.

## Escolha automática da abordagem

A equipe cadastra o playbook, as apresentações e os critérios comerciais uma vez. Em cada conversa, a Vendrix deduz o que usar a partir dos dados autorizados que já tem e do que as pessoas dizem. A seleção começa no briefing quando há contexto e evolui durante a conversa à medida que surgem evidências.

1. **Entender o encontro.** Cruzar objetivo declarado na abertura, material selecionado, histórico e compromissos da oportunidade. Pauta, participantes e etapa no CRM ajudam quando estiverem disponíveis. Uma abertura explícita como “Hoje vamos revisar as alterações do contrato” orienta mais do que um título genérico como “Alinhamento”.
2. **Entender a preocupação de quem falou.** Usar a pergunta expressa, o assunto e o papel conhecido do interlocutor para escolher o foco. Na mesma demonstração, a usuária pode perguntar sobre a rotina, a TI sobre permissões e o financeiro sobre custo. Cada fala pede uma resposta diferente, e o objetivo da reunião continua o mesmo.
3. **Escolher o recurso e aplicá-lo na hora certa.** Em um diagnóstico, usar o critério de impacto do SPICED se o cliente descreveu uma dor e o efeito ainda está em aberto. Numa demonstração, buscar o trecho da apresentação que responde à dúvida e verificar qual tópico cabe a seguir. Em contrato, conferir o pedido contra a versão vigente e registrar a aprovação pendente. Em uma reunião de sócios, usar a pauta e o registro de decisão.
4. **Reavaliar o contexto sem interromper.** Uma pergunta isolada sobre preço pode mudar a orientação daquele momento. Uma transição explícita para revisar as cláusulas muda o perfil ativo. Com evidência insuficiente ou conflitante, a Vendrix mantém o último perfil sustentado ou usa o modo geral. A conversa segue com citações e ações confirmadas, e a pessoa pode corrigir o enquadramento.
5. **Explicar a orientação e aproveitar o resultado.** O cartão mostra a fala, a relevância para aquele objetivo e uma ação cabível. O pós-call usa os perfis e as mudanças registradas para mostrar quais pendências foram resolvidas e quais seguem abertas, com evidência. A revisão do vendedor ajuda a priorizar orientações nas conversas seguintes.

### Adaptação ao público

O segmento e o contexto da conta influenciam exemplos, vocabulário e restrições. Uma empresa que declarou ter uma pessoa para implantar precisa ver o esforço de implantação. Uma empresa que declarou exigir homologação formal precisa ver etapas, evidências e responsáveis. A Vendrix usa essas condições quando estão nas falas, no histórico ou nos materiais autorizados.

Dentro da mesma conta, a abordagem acompanha a preocupação expressa pelo interlocutor. A venda adaptativa estuda essa mudança de abordagem durante e entre interações comerciais. [Revisão sobre venda adaptativa](https://link.springer.com/article/10.1007/s11747-025-01096-3)

| Durante uma demonstração da mesma solução | Como a Vendrix orienta |
| --- | --- |
| **Operação** pergunta “O que minha equipe precisa fazer todo dia?” | Mostrar o fluxo de trabalho e conectar o exemplo à rotina que a pessoa descreveu. |
| **TI** pergunta “Quais dados ficam armazenados?” | Abrir a documentação aprovada sobre dados. Confirmar quais requisitos do cliente ainda pedem validação. |
| **Financeiro** pergunta “Como vamos medir se valeu a pena?” | Recuperar o impacto já informado e propor um indicador de sucesso para o piloto. Sinalizar os dados que faltam para calcular o retorno. |
| **Um participante de qualquer área** pergunta sobre cláusula, segurança ou preço | Tratar a preocupação que foi expressa e consultar a fonte correspondente. O cargo ajuda a entender o papel na decisão quando houver evidência. |

O perfil do vendedor ajusta a prioridade do coaching. Se ele costuma validar bem a dor e deixa aprovações em aberto em diagnósticos semelhantes, a Vendrix pode dar prioridade a uma pergunta de decisão quando ela for pertinente. As observações confirmadas sobre a empresa e os interlocutores continuam vinculadas às suas fontes.

## Metodologias e critérios de atuação

| Metodologia | Aplicação proposta na Vendrix |
| --- | --- |
| **SPICED** | Padrão inicial para diagnóstico consultivo. Acompanhar situação, dor, impacto, evento crítico e decisão. Usar os campos em aberto para sugerir a próxima pergunta ou preparar o briefing. [Winning by Design](https://winningbydesign.com/spiced-framework) |
| **MEDDPICC** | Modelo para acompanhar oportunidades complexas ao longo de várias reuniões. Capturar métricas, comprador econômico, critérios e processo de decisão, processo contratual, dor e suas implicações, patrocinador interno e concorrência. [MEDDICC](https://meddicc.com/meddpicc-sales-methodology-and-process) |
| **BANT** | Modelo opcional para triagem inicial em equipes que avaliam orçamento, autoridade, necessidade e prazo. A falta de uma resposta fica como pendência de qualificação. [HubSpot](https://blog.hubspot.com/sales/bant) |
| **SPIN** | Técnica complementar para propor perguntas de situação, problema, implicação e benefício da solução durante o diagnóstico. [Huthwaite International](https://www.huthwaiteinternational.com/spin-methodology) |

A equipe pode configurar uma metodologia principal por processo comercial e indicar os tipos de reunião em que ela se aplica. A Vendrix seleciona o critério pertinente quando há uma lacuna ou decisão que ele ajuda a tratar. A metodologia define o que descobrir sobre a oportunidade. O playbook define a atuação esperada e as condições comerciais aprovadas. O roteiro define os tópicos e a sequência da reunião. A rubrica indica o que observar no comportamento do vendedor ou anfitrião. Reuniões de parceiros e sócios podem usar apenas os critérios do propósito do encontro, como responsabilidades, decisão e pendências.

Exemplo para uma call de diagnóstico com SPICED. **Impacto** é um campo da oportunidade. **Validar o impacto com o cliente** é um critério de coaching. **Mostrar a solução depois de validar o impacto** é uma transição do roteiro. Ao ouvir que o retrabalho ocupa 12 horas por mês, o copiloto pode reconhecer a validação, sugerir o tópico seguinte e relacionar a evidência às duas avaliações. Quando faltarem evidências, o campo fica em aberto e a avaliação fica inconclusiva.

## Memória, cliente e servidor

```mermaid
flowchart LR
    Sources["Apresentação, playbook e histórico"] --> Prep["Briefing e roteiro"]
    Prep --> Context["Escolha automática da abordagem"]
    Call["Falas e papéis observados"] --> Context
    Context --> Live["Orientação ao vivo"]
    Context --> Review["Pós-call e revisão"]
    Review --> History["Oportunidade e perfil do vendedor"]
    History --> Prep
    History --> Live
    Calendar["Google Calendar"] --> Prep
    CRM["CRM"] --> Prep
    Review -->|"Nota ou atividade aprovada"| CRM
```

- **Biblioteca da empresa.** O RAG consulta documentos aprovados por versão e vigência, com página ou slide de referência. Essa fonte sustenta condições da oferta, respostas a objeções e sugestões de pauta.
- **Histórico da oportunidade.** Reúne reuniões, decisões, participantes, objeções e compromissos com evidência. Distinguir informação em aberto, proposta, confirmada ou substituída. Precedentes de outras oportunidades entram como exemplos aprovados da equipe, com os dados do cliente removidos quando o exemplo for compartilhado.
- **Perfil do vendedor.** Guarda observações revisadas, exemplos e o foco de prática vigentes para a pessoa. O servidor usa esse contexto quando a etapa e a fala atual dão oportunidade de aplicar a habilidade. [Pipeline de aprendizado](PLANO-EXECUCAO.md#pipeline-de-memória-e-machine-learning)
- **Extensão.** Captura ou acompanha o bot, exibe a abordagem escolhida, o trecho do interlocutor e a orientação. Permite corrigir o contexto inferido e registra a reação da pessoa. [Arquitetura atual](ARQUITETURA.md)
- **Servidor.** Usa as falas finalizadas da aba ou do Attendee para atualizar objetivo, perfil, assunto e preocupações expressas. Seleciona a metodologia, o roteiro ou a fonte que cabe no momento. Registra os sinais que sustentaram a escolha e, a cada alerta, o papel do falante, o ID do trecho, o minuto, a interpretação e a versão do perfil. A citação vem da transcrição. Processar importação e revisão pós-call em segundo plano. A versão para equipes pede autenticação, autorização por empresa e oportunidade, política de retenção e permissões de acesso aos artefatos. [Sessões e artefatos](server/index.js) · [Plano técnico](PLANO-EXECUCAO.md#seleção-de-contexto-e-orientação-no-servidor)

## Portal do vendedor e RAG centralizado

O portal reaproveita as reuniões e os arquivos já gravados. Cada registro permite abrir o vídeo ou o áudio, buscar falas e ir ao minuto correspondente. O vendedor pode exportar a transcrição e revisar título e resumo. A revisão fica guardada com o registro, que também oferece o resumo original quando disponível. [Uso do portal](README.md#portal-e-biblioteca-comercial)

O material entra pela biblioteca comum ou pela oportunidade selecionada. Docling extrai o texto e a estrutura de PDF, PPTX, DOCX e XLSX, com OCR de PDF em pt-BR e inglês. O segmentador preserva as referências da extração. BGE-M3 gera os embeddings e PostgreSQL com pgvector armazena as versões e consulta os trechos elegíveis. [Arquitetura do RAG](ARQUITETURA.md#portal-e-biblioteca-central) · [Formatos do Docling](https://docling-project.github.io/docling/usage/supported_formats/) · [BGE-M3](https://huggingface.co/BAAI/bge-m3)

Quando o cliente faz uma pergunta, a extensão pode mostrar um trecho relacionado e abrir a versão exata do material no portal. Uma versão nova entra na consulta depois da indexação. O histórico de aprovação, compromissos e desenvolvimento do vendedor continua ligado à própria reunião ou oportunidade. [Recuperação ao vivo](server/live-library.js) · [Persistência da biblioteca](rag/schema.sql)

## Desenvolvimento do vendedor

**Meu desenvolvimento** mostra acertos que a pessoa pode repetir, pontos de atenção com a fala de referência e uma habilidade em prática. Cada observação informa o que se esperava naquela reunião, o que aconteceu e qual trecho sustenta a leitura. O vendedor pode confirmar, corrigir ou descartar a observação. A evolução mostra quantas oportunidades de praticar foram verificadas naquele tipo de conversa e em quais delas o comportamento foi demonstrado.

| Momento | Experiência |
| --- | --- |
| **Antes da call** | Recuperar o foco pessoal quando ele fizer sentido para o objetivo da reunião. Em diagnóstico, por exemplo, lembrar de combinar a data de retorno quando o cliente se comprometer a consultar outra pessoa. |
| **Durante a call** | A fala atual abre uma oportunidade de agir. Mostrar uma pergunta curta se ainda houver tempo. Se o vendedor agiu, retirar a orientação e reforçar o comportamento observado com a fala da sessão. |
| **Depois da call** | Oferecer um trecho para repetir, um ajuste para praticar e o status daquele foco. O vendedor pode abrir a evidência e corrigir a leitura. Quando o sistema tem poucas observações confirmadas, mostrar a amostra e os exemplos. |

**Primeira habilidade.** Perguntar quando retomar uma validação interna. No primeiro diagnóstico, a vendedora ouve “Vou validar com o financeiro” e encerra sem perguntar quando poderia retomar. Ela revisa a fala e escolhe praticar a pergunta. Em outro diagnóstico, com outro cliente, ela pergunta “Quando é melhor eu retomar com você?” e o painel reconhece a aplicação. O foco de prática acompanha a vendedora e pode ser reconhecido mesmo quando ela age antes de uma sugestão. [Casos de desenvolvimento](GUIA-VALIDACAO.md#casos-de-desenvolvimento-do-vendedor)

**Segunda habilidade.** Explorar o impacto do retrabalho. Se a cliente diz que a equipe precisa refazer relatórios, a Vendrix pode sugerir perguntar quanto tempo isso leva ou com que frequência acontece. O reforço cita a pergunta que a vendedora fez. Quando a cliente já informou uma medida na fala, o sistema considera aquele trecho suficiente para a orientação de exploração. A utilização da medida no briefing da demonstração exige vinculá-la à oportunidade com a evidência da cliente. [Casos de impacto](GUIA-VALIDACAO.md#casos-de-desenvolvimento-do-vendedor)

Uma pergunta feita, um retorno combinado e uma venda fechada são resultados com evidências próprias. O histórico pessoal usa a primeira medida para mostrar a prática. A conversa e o CRM, quando integrado, informam o compromisso e o desfecho da oportunidade. O vendedor acompanha o próprio histórico e acessos adicionais seguem as permissões da equipe. [Proposta de armazenamento](PLANO-EXECUCAO.md#guardar-o-aprendizado-do-vendedor)

## Agenda e CRM

**Google Calendar.** Começar com leitura dos calendários que o vendedor seleciona. Mostrar os próximos encontros comerciais e preparar o briefing com o contexto da oportunidade quando o vínculo puder ser verificado. Em caso de ambiguidade, o briefing usa a pauta e o acervo autorizado da empresa, e o vínculo pode ser resolvido depois. Em uma evolução da agenda, usar disponibilidade para sugerir horários. Eventos, convites e alterações entram quando o vendedor autoriza a ação correspondente. [Escopos do Google Calendar](https://developers.google.com/workspace/calendar/api/auth) · [Calendários e eventos](https://developers.google.com/workspace/calendar/api/concepts/events-calendars)

**CRM.** Pipedrive é o primeiro conector proposto se a equipe piloto já o usar. Começar importando a oportunidade, a etapa e o responsável por identificadores estáveis. Depois, oferecer uma nota e uma atividade revisáveis com o próximo passo. Atualizações repetidas devem produzir um único registro. O andamento no funil segue as regras e permissões do CRM. [Negócios no Pipedrive](https://developers.pipedrive.com/docs/api/v1/Deals) · [Atividades](https://developers.pipedrive.com/docs/api/v1/Activities) · [Notas](https://developers.pipedrive.com/docs/api/v1/Notes)

## Marcos até o produto comercial

| Marco | Entrega | Critério de aceite |
| --- | --- | --- |
| **1. Roteiro do piloto** | Definir perfis de diagnóstico e demonstração, selecionar uma equipe, uma apresentação e as regras de atuação aplicáveis. Ensaiar revisão de contrato e uma demo com operação, TI e financeiro. | Vendedor e responsável comercial identificam o objetivo, a evidência e a ação esperada. O ensaio cobre objetivos em conflito com o título, preocupações distintas na mesma reunião e falas ambíguas. |
| **2. Aprendizado em duas reuniões** | Identidade do vendedor, observações revisadas, foco de prática recuperado no encontro seguinte e reforço ao vivo quando houver nova evidência. | Em duas reuniões fictícias de diagnóstico, a mesma pessoa recupera o foco, pode praticar e vê a fala que sustenta a evolução. Atribuição errada, fala revisada e reunião incompatível têm tratamento verificável. |
| **3. Portal e RAG local** | Gestão de reuniões salvas, biblioteca comum e de oportunidade, importação dos quatro formatos e referência ao vivo. | O vendedor abre uma gravação no minuto da fala e consulta um material cadastrado uma vez. A busca recupera a versão elegível com referência à página, ao slide, à aba ou à seção disponível. |
| **4. Versão para equipes** | Autenticação, biblioteca por empresa, sessões concorrentes, histórico pesquisável, briefing, demonstração guiada e mais habilidades. | Dois vendedores trabalham em paralelo, citam as fontes autorizadas e recuperam as sessões com as permissões corretas. |
| **5. Agenda e funil conectados** | Agenda comercial de leitura, associação a oportunidades do CRM e envio revisado de notas e atividades. | A próxima reunião correta recebe um briefing. Uma ação aprovada chega à oportunidade correta no CRM uma única vez. Erros de sincronização aparecem com opção de recuperação. |
| **6. Expansão validada** | Ampliar os perfis para outros tipos de reunião, com metodologias, gestão de agenda, conectores e priorização por aprendizado conforme o uso observado pelas equipes. | Cada expansão demonstra ganho no indicador correspondente, como menor tempo para preparar uma reunião, maior proporção de compromissos claros ou alertas úteis entregues no momento oportuno. |

A versão comercial está pronta quando uma equipe consegue repetir o ciclo de preparo, orientação e acompanhamento de uma oportunidade com permissões, histórico confiável e critérios de coaching que ela entende. A expansão de agenda, formatos e CRMs segue as necessidades observadas após esse ciclo.

### Primeiro ciclo de trabalho

Escopo `vendrix`, projeto `vendrix-meet`. Tarefas propostas. Responsáveis, esforço e datas serão definidos com a capacidade disponível.

| Ordem | Tarefa | Responsabilidade proposta | Dependência | Aceite |
| --- | --- | --- | --- | --- |
| 1 | Definir a primeira habilidade e suas evidências | Produto e comercial | Casos fictícios de diagnóstico | Descrever o que conta como chance de agir, acerto, oportunidade perdida e evidência insuficiente. |
| 2 | Guardar o vínculo e as observações | Servidor | 1 e falas identificadas | Persistir o vendedor e a versão do critério. Corrigir ou reprocessar uma fala atualiza o resultado com o vínculo certo. |
| 3 | Exibir a área pessoal e permitir revisão | Extensão e servidor | 2 | O vendedor vê acertos, ajustes e um foco revisável, com minuto e amostra de reuniões elegíveis. |
| 4 | Retomar o foco e reconhecer uma ação nova | Servidor e extensão | 3 | Ensaiar dois diagnósticos e um caso fora do contexto. Uma fala atual dispara o lembrete quando cabe e um comportamento novo sustenta o reforço. |
| 5 | Ampliar orientação por contexto | Produto, comercial, servidor e extensão | 4 | Usar a prática de impacto já simulada como ponto de partida. Na demonstração, retomar a medida com a fala do cliente e orientar a partir de uma apresentação selecionada. |

**Cenário posterior com material.** Em um diagnóstico, a compradora informa que o retrabalho ocupa 12 horas por mês e que o financeiro precisa aprovar o piloto. O vendedor valida o impacto e confirma quem enviará a lista de acessos. Na demonstração, a Vendrix recupera esses fatos, orienta o avanço ao tópico de implantação e pede a data de envio se ela continuar em aberto. Ao final, a pessoa revisa o compromisso e deixa a aprovação financeira visível para o próximo encontro.

**Indicadores do piloto.** Para desenvolvimento, medir o comportamento demonstrado em oportunidades elegíveis, os reforços corretos e o feedback de utilidade. Para a venda, medir a proporção de reuniões com ação, responsável e prazo confirmados. Conferir a escolha de perfil, os alertas tardios e as intervenções perdidas. Comparar conversas do mesmo tipo antes de ampliar perfis e habilidades. [Critérios de validação](GUIA-VALIDACAO.md#casos-de-desenvolvimento-do-vendedor)
