# Guia de validação e acompanhamento da Vendrix

Use este guia para verificar as afirmações da IA, acompanhar os critérios de uma reunião e decidir se cada entrega está pronta para o piloto. Cada conclusão precisa indicar a evidência e o estado em que se encontra.

## Verificação das afirmações da IA

| O que a Vendrix apresenta | Evidência exigida | Saída quando a evidência é insuficiente |
| --- | --- | --- |
| **O que alguém disse** | Trecho literal da transcrição, falante, reunião e minuto. Se houver dúvida sobre a atribuição, revisar o áudio ou marcar o falante em aberto. | Mostrar a fala com a atribuição disponível e sinalizar a dúvida. |
| **O que a fala significa** | A interpretação precisa corresponder ao trecho e ao objetivo da reunião. Interesse, condição, proposta e aprovação têm significados distintos. | Mostrar a fala e identificar a interpretação como indício ou pedir confirmação. |
| **Preço, prazo, escopo ou condições da oferta** | Fonte comercial aprovada e vigente, com versão, página ou slide, válida para aquela oferta e oportunidade. | Informar que a condição precisa ser confirmada. |
| **Responsável, data, aprovação ou compromisso do cliente** | Fala ou registro autorizado que confirme a ação, o responsável e o prazo que serão apresentados. Verificar cada campo separadamente. | Manter campos pendentes. Apresentar uma proposta como proposta até haver aceite. |
| **Coaching positivo ou corretivo** | Comportamento observável, falante correto e critério de atuação aplicável ao perfil da reunião. | Registrar como inconclusivo ou fazer uma pergunta de esclarecimento quando útil. |
| **Precedente ou risco do histórico** | Fala ou nota revisada da oportunidade autorizada. Exemplos de outros clientes usam referências aprovadas e adequadas ao caso. | Descrever a condição a verificar e manter o estado da conta atual em aberto. |

**Antes de publicar.** Gerar cartões críticos a partir de campos estruturados com evidência para cada afirmação. O servidor confere IDs, autorização, vigência e compatibilidade entre a fonte e o fato. A citação literal vem do texto salvo. Valores, datas, autorias e estados críticos precisam ser coerentes com a fonte. Quando o suporte não puder ser confirmado, exibir o que o trecho sustenta, sugerir confirmação ou dispensar o cartão. Uma referência válida pode acompanhar uma conclusão sem respaldo. Por isso a avaliação registra a exatidão da citação e o suporte ao conteúdo separadamente. [ALCE](https://aclanthology.org/2023.emnlp-main.398/) · [RAGTruth](https://aclanthology.org/2024.acl-long.585/)

**Ensaio da base `886abc4` em 7 de dezembro de 2026.** A fala fictícia era “Ainda preciso avaliar o piloto com o financeiro”. O modelo simulado respondeu “O cliente já aprovou o piloto. Combine a implantação.” O servidor bloqueou a resposta com um ID inexistente e publicou a afirmação com o ID do trecho fictício. O critério de suporte à afirmação ficou **reprovado**.

**Primeiro fluxo, verificado em simulação.** A mesma resposta do modelo foi suprimida. O cartão manteve a avaliação pendente com o trecho original, classificou uma data condicionada e registrou o aceite explícito com o responsável e o prazo citados. Uma revisão do Attendee retirou o aceite anterior e invalidou a resposta que dependia dele. O estado final foi salvo com a sessão e recuperado em outra reunião da mesma oportunidade. [Fluxo no servidor](server/commercial.js) · [Teste do fluxo completo](test/stream.test.js#L200) · [Teste de revisão](test/stream.test.js#L872)

Para acompanhar o fluxo no painel, escolha **Análise em tempo real** e atribua o papel **Cliente** ao interlocutor. Escolha a oportunidade antes de iniciar para recuperar o último andamento e guardar o novo. **Ver fala** abre o trecho com falante e minuto. O estado representa a declaração capturada. O prazo relativo usa o fuso informado pelo Chrome, e datas como “na terça” conservam a expressão da fala. A cobertura inicial usa padrões explícitos em português para aprovação do piloto e os próximos passos de início e envio da lista. [Painel comercial](extension/commercial-panel.js)

## Andamento dos critérios da reunião

Para cada critério aplicável, mostrar o tipo da reunião, o estado, a última atualização, a evidência e o próximo passo quando houver. Um estado pode mudar durante a call ou após revisão. O histórico da oportunidade guarda a transição e as evidências que a sustentam. Um compromisso aceito pode ter o critério de confirmação atendido e a execução ainda pendente.

| Estado | O que significa |
| --- | --- |
| **Em aberto** | O critério se aplica e a confirmação ainda falta. |
| **Indício** | Existe informação parcial ou condicional. A pergunta seguinte pode esclarecer o ponto. |
| **Confirmado** | A fala ou fonte autorizada sustenta o critério na modalidade exibida. Um dado relatado pelo cliente aparece como relato. |
| **Em conflito** | Duas evidências relevantes divergem. Mostrar a divergência para revisão. |
| **Não aplicável** | O perfil ou o objetivo atual dispensa o critério. Ele fica fora da avaliação daquela reunião. |

Em um mesmo diagnóstico fictício, dor, impacto, decisão e próximo passo podem avançar em ritmos diferentes.

| Critério | Estado | Evidência | Próxima ação |
| --- | --- | --- | --- |
| Dor identificada | Confirmado | Cliente, 02:15. “A equipe refaz a mesma conferência toda semana.” | Usar o exemplo da conferência para explicar a solução. |
| Impacto quantificado | Em aberto | O cliente descreveu a frequência e ainda não informou o tempo gasto. | Perguntar quantas horas a conferência consome por semana. |
| Aprovação financeira | Em aberto | Cliente, 08:42. “Ainda preciso avaliar o piloto com o financeiro.” | Confirmar quem participa da avaliação e quando haverá retorno. |
| Próximo passo | Indício | Vendedor, 11:05. “Podemos fazer a revisão na terça?” | Aguardar o aceite antes de guardar a data como combinada. |

## Situação da entrega por critério

Base inicial conferida na ramificação `experimento/attendee`, revisão `886abc4`, em 7 de dezembro de 2026. Os 25 testes da suíte `npm test` passaram com mídia e provedores simulados. O ensaio de suporte à afirmação acima foi adicional.

Atualize cada linha com o resultado da última verificação, a data, a versão e a referência à evidência. **Planejado** indica uma entrega prevista no guia. **Parcial** indica um componente existente e um aceite ainda aberto. **Verificado em simulação** e **Verificado em piloto** indicam que o comportamento descrito foi observado na amostra correspondente. **Reprovado** indica que o último ensaio falhou no critério. Registrar também quem revisou e qual é o próximo caso de teste.

| Critério | Estado atual | Evidência ou lacuna | Aceite que comprova o avanço |
| --- | --- | --- | --- |
| Captura, transcrição e papéis | Verificado em simulação | A suíte simula o servidor recebendo áudio e vídeo da aba, legendas do Attendee e papéis. Exercita também a preservação dos dados recebidos. [Testes da sessão](test/stream.test.js) | Em reunião autorizada, conferir cobertura, falante e minuto com o áudio. |
| Respaldo da afirmação | **Verificado em simulação no fluxo do piloto** | A regressão bloqueia a declaração de aprovação sem respaldo e preserva a citação da pendência. [Teste do fluxo completo](test/stream.test.js#L199) | Medir a cobertura das falas reais e ampliar a validação para preço, escopo e outros compromissos. |
| Destacar a fala do cliente | Parcial | O cartão comercial abre a citação com falante e minuto. O painel também exibe o sentimento expresso com sua referência. [Painel comercial](extension/commercial-panel.js) | Conferir a utilidade da condição exibida a tempo e ampliar a cobertura a outros sinais do cliente. |
| Direcionar o vendedor | Parcial | O cartão indica a próxima pergunta para avaliação, condição e campos pendentes. Há sugestões em outros assuntos. [Painel comercial](extension/commercial-panel.js) · [Orientação imediata](server/seller-feedback.js) | Medir em que momento a próxima pergunta ajuda o vendedor a esclarecer a lacuna. |
| Apontar desvio de atuação | Parcial | A regra imediata observa mudança de assunto em alguns cenários. [Correções simuladas](test/stream.test.js#L389) | Mostrar o desvio observado e o critério de atuação aplicável, ambos verificáveis. |
| Reforçar ponto positivo | Parcial | A regra reconhece perguntas de esclarecimento e a suíte exercita o caso. [Afirmações simuladas](test/stream.test.js#L389) | O reforço descreve o comportamento observado e abre a fala correta. |
| Alertar sobre riscos e precedentes | Parcial | Uma oportunidade recupera o último estado da aprovação e do próximo passo, além das notas revisadas. [Teste do fluxo completo](test/stream.test.js#L199) · [Teste da memória](test/stream.test.js#L312) | Em replay da reunião seguinte, verificar se a pendência reaparece com fonte e no momento em que cabe retomá-la. |
| Trazer informação do material | Parcial | Há recuperação de playbook digitado. A importação e a vigência dos documentos estão no plano. [Memória atual](server/memory.js) | Responder a uma paráfrase com a página da versão vigente, a condição aplicável e a fonte acessível. |
| Guiar o próximo tópico ou compromisso | Parcial | O cartão distingue proposta, condição e compromisso declarado e indica quando falta responsável ou prazo. [Painel comercial](extension/commercial-panel.js) · [Roteiro de apresentação](GUIA-PRODUTO.md#como-acompanhar-a-apresentação) | Em uma apresentação, propor o tópico seguinte quando o atual estiver coberto. |
| Escolher perfil e metodologia automaticamente | Planejado | Os perfis e as regras de seleção estão especificados. [Seleção no servidor](PLANO-EXECUCAO.md#seleção-de-contexto-e-orientação-no-servidor) | Reconhecer o objetivo pelas evidências, adaptar-se quando ele mudar e manter o modo geral quando houver ambiguidade. |
| Adaptar a orientação ao público | Planejado | Há cenários com preocupações distintas na mesma demonstração. [Adaptação ao público](GUIA-PRODUTO.md#adaptação-ao-público) | Usar a preocupação expressa para escolher a ação, inclusive quando ela difere do que se esperaria pelo cargo. |
| Responder sob demanda | Planejado | O guia prevê consulta do vendedor durante a reunião. [Requisitos ao vivo](GUIA-PRODUTO.md#requisitos-do-copiloto-ao-vivo) | A resposta usa as fontes da reunião e da oportunidade autorizada e cita a evidência ou indica o que falta. |
| Pós-call e histórico da oportunidade | Verificado em simulação no fluxo do piloto | O resultado e os arquivos da sessão guardam aprovação e próximo passo com evidência. A reunião seguinte recupera esse estado quando seleciona a mesma oportunidade. [Teste do fluxo completo](test/stream.test.js#L199) | Repetir em duas reuniões autorizadas e medir se o vendedor consegue retomar a pendência com a fonte. |
| Perfil de coaching do vendedor | Verificado em simulação para retorno e impacto do retrabalho | Cadastro local, vínculo por voz, revisão e foco persistem por vendedor. A sessão seguinte recupera o foco e reconhece a nova pergunta. [Teste de desenvolvimento](test/stream.test.js#L1069) · [Teste de impacto](test/stream.test.js#L1251) | Medir outras formulações em pt-BR e a prática em conversas comparáveis. |
| Acesso e isolamento | Parcial | O servidor local restringe a origem. A memória filtra notas por oportunidade. [Servidor local](server/index.js#L427-L470) · [Teste da memória](test/stream.test.js#L199) | Em ambiente compartilhado, autorização por pessoa e empresa. Busca e citações acessam somente as oportunidades permitidas. |
| Agenda e CRM | Planejado | Os conectores estão no guia. [Agenda e CRM](GUIA-PRODUTO.md#agenda-e-crm) | Preparar a reunião certa e registrar a ação revisada uma vez no negócio correto. |

## Casos de validação

| Caso de teste | Resultado esperado |
| --- | --- |
| **Citação válida com conclusão incorreta** | “Preciso avaliar com o financeiro” fica como avaliação pendente. A afirmação de que o piloto foi aprovado fica bloqueada. |
| **Proposta sem aceite** | A data sugerida pelo vendedor fica como proposta. Se o cliente aceitar depois, a mudança registra a fala exata. |
| **Trecho e falante trocados** | Se o vendedor repetir algo do cliente, o texto aparece como fala do vendedor. O alerta usa a fala original quando ela estiver disponível. |
| **Documentos divergentes ou vencidos** | Localizar a versão vigente e a condição aplicável. Se a vigência estiver em dúvida, indicar o conflito e pedir confirmação. |
| **Conta diferente e evidência parecida** | A consulta usa apenas fontes permitidas dentro da conta e da oportunidade. Um exemplo de outra conta só entra pelo acervo aprovado de precedentes. |
| **Demo com TI, operação e financeiro** | Cada orientação responde à preocupação da fala atual. Uma pergunta de custo pode vir da TI e mantém a demonstração como perfil ativo. |
| **Diagnóstico que muda para revisão de contrato** | Manter o perfil enquanto a revisão for assunto futuro. Aplicar o checklist de contrato quando a mudança de objetivo estiver sustentada e registrar o momento. |
| **Tópico concluído e sugestão atrasada** | Exibir o próximo tópico enquanto ele for pertinente. Retirar a sugestão se o vendedor já tratou da pendência ou mudou para outro ponto. |
| **Dados parciais ou fonte indisponível** | Preservar transcrição e fatos observáveis. O cartão ou resumo indica o que ficou em aberto e evita preencher detalhes por estimativa. |

Começar com esses casos fictícios e depois com trechos autorizados em pt-BR de diagnóstico e demonstração. Anotar perfil, falante, janela de intervenção, afirmações permitidas, fontes e o resultado esperado. No replay ao vivo, liberar as falas em ordem e fornecer só o contexto que estava disponível no momento. A revisão pós-call pode usar a transcrição completa. Uma pessoa revisa a relação entre interpretação, fala e ação em uma amostra rotulada para calibrar as verificações automáticas.

**Critério inicial de liberação.** Proposta para o piloto. Exigir referências acessíveis e pertinentes em todos os casos críticos da amostra e zero confusões de empresa, falante, preço, prazo, escopo ou aprovação nesses casos. Registrar o total revisado. Acompanhar também a proporção de afirmações sustentadas, alertas úteis entregues em tempo, intervenções perdidas e mudanças de perfil indevidas. Revisar em português nos tipos de reunião priorizados e repetir os casos afetados quando mudar o modelo, o guia de atuação ou a fonte comercial. Os resultados descrevem a amostra avaliada.

## Aceite integrado do portal e do RAG

Verificar após concluir o portal, a ingestão, a busca e a referência ao vivo.

A rodada local passou os 32 testes da aplicação. No Chrome, uma sessão fictícia foi localizada, aberta no ponto indicado pela transcrição e revisada. A consulta do portal e a citação na extensão também foram exercitadas com uma biblioteca simulada. [Teste de integração](test/stream.test.js#L1314)

Com Docling, Tesseract, BGE-M3 e PostgreSQL 17 com pgvector, quatro arquivos fictícios passaram pelo servidor Vendrix. A busca encontrou a página de um PDF escaneado em português, o slide da apresentação, a seção do DOCX e a aba exata da planilha. A busca por oportunidade, a ativação de uma revisão e a abertura da fonte histórica também foram verificadas. Em um ambiente Python com as dependências da biblioteca, `python -m unittest discover -s rag` cobre a regressão de abas. [Teste de abas](rag/test_ingest.py)

No Docker Compose, a biblioteca rodou com PostgreSQL 16 e pgvector. O portal recuperou as referências dos quatro formatos e o arquivo original da proposta após a revisão. A recriação do contêiner do PostgreSQL preservou as cinco versões indexadas e seus vetores. Em uma reunião fictícia, a citação chegou ao painel e ficou arquivada junto com a fala. O teste também verificou o áudio e a edição do resumo.

A consulta pelo portal excedeu o prazo padrão na VM emulada. O roteiro ampliou os prazos para verificar o fluxo funcional. A medição da latência ao vivo em hardware nativo segue pendente.

| Caso | Resultado esperado |
| --- | --- |
| Reabrir uma sessão gravada pela aba e uma pelo Attendee | O portal lista ambas, abre a mídia e permite saltar até a fala. Título e resumo revisados reaparecem sem alterar o original. |
| PDF escaneado, PPTX, DOCX e XLSX com duas abas | Cada importação chega ao índice com texto legível e localização verificável. A página, o slide, a aba ou a seção vem da extração. |
| Uma versão vigente, uma atualização em processamento e material de outro cliente | A consulta usa a versão pronta vigente, no escopo comum ou da oportunidade selecionada. O histórico de uma citação continua abrindo sua versão original. |
| Pergunta com paráfrase no Meet | A extensão mostra a fala do cliente e o trecho relacionado. Uma revisão da legenda ou mudança de pergunta retira o trecho anterior. |

## Casos de desenvolvimento do vendedor

O primeiro critério é **perguntar quando retomar uma validação interna do cliente** numa reunião de diagnóstico. A fala do cliente indica a oportunidade de agir. A fala do vendedor permite verificar se a habilidade foi demonstrada. A confirmação de uma data pelo cliente alimenta o compromisso comercial daquela oportunidade.

**Rodada local.** A suíte de 31 testes cobre reforço em outra oportunidade, atribuição entre vendedores, retirada de um reforço após revisão da legenda e mudanças no tipo de reunião. O ensaio de impacto trata o caso em que a cliente já informou 12 horas por mês e verifica se uma pergunta sobre prazo de implantação fica fora da avaliação de retrabalho. Depois, a pergunta de impacto gera um reforço mesmo com a estimativa ainda pendente. [Ensaio entre reuniões](test/stream.test.js#L1069) · [Revisão de legenda](test/stream.test.js#L1169) · [Contexto aplicável](test/stream.test.js#L1208) · [Ensaio de impacto](test/stream.test.js#L1251)

| Caso fictício | Resultado esperado |
| --- | --- |
| Na primeira reunião, a cliente diz “Vou validar com o financeiro”. O vendedor tem tempo para perguntar quando retomar e encerra sem abordar isso. | O pós-call propõe uma observação revisável de oportunidade perdida e um foco de prática. A observação traz a fala da cliente e o trecho de encerramento ou mudança de pauta. |
| O mesmo vendedor, em outro diagnóstico, ouve “Vou alinhar isso com operações”. | A memória pessoal ajuda a priorizar a pergunta sobre retorno dentro da janela útil. O painel usa a fala do cliente atual. O histórico continua vinculado ao vendedor e respeita o acesso às fontes. |
| O vendedor pergunta “Quando é melhor retomar com você?” antes ou depois do lembrete. O cliente fica de decidir. | A fala do vendedor sustenta o reforço positivo e a prática entra na revisão. A confirmação do retorno continua em aberto. Quando houver exibição, seu horário e a ação observada ficam registrados. |
| Em outra conversa, o assunto já foi tratado, o cliente sai imediatamente ou o tipo de reunião torna o critério inadequado. | A orientação expira ou é suprimida. Uma chance inexistente ou impossível de verificar fica fora da medida de evolução. |
| Na mesma sessão, dois vendedores falam. Uma legenda revisada muda a autoria ou o conteúdo. | O reforço é retirado ou corrigido, e o perfil usa o vínculo e a fala válidos. Repetir o processamento atualiza a observação da mesma chance uma vez. |
| O vendedor tem uma nova observação aprovada ou descarta um registro antigo. | A área pessoal atualiza os exemplos, a amostra elegível e o foco vigente. Os dados do outro vendedor permanecem fora da consulta. |

Em cada caso, anotar o vendedor, o tipo de reunião, a versão do critério, a fala que abriu a chance, a resposta e o instante em que a orientação teria valor. A simulação verifica identidade, pertinência, tempo e evidência. A rodada posterior compara orientação genérica e pessoal em reuniões comparáveis. A evolução deve indicar quantas chances foram observadas e se o comportamento reapareceu em encontros nos quais o vendedor agiu por conta própria. Uma melhora de conversão precisa de evidência comercial adicional.

## Decisões do produto com o Consigliere

Para cada proposta, registrar a premissa, a evidência disponível, a maior dúvida, o ensaio que pode confirmar ou contrariar a ideia e a decisão após a revisão. Quando a evidência só comprovar viabilidade técnica, registrar a utilidade comercial como hipótese a testar.

| Proposta | O que já sabemos | O que decide o próximo passo |
| --- | --- | --- |
| Escolher a abordagem automaticamente | O plano tem perfis e sinais esperados para a seleção. | Em replay em ordem, verificar se o perfil certo entra antes do momento em que a orientação seria útil. |
| Adaptar orientações ao público | Uma mesma reunião pode conter preocupações diferentes. | Comparar a orientação genérica e a contextual em trechos iguais. Um revisor verifica a evidência, a utilidade naquele momento e se o sistema atribuiu a preocupação à pessoa certa. |
| Usar o acervo comercial nas sugestões | A busca atual por termos já recupera playbook e notas. | Verificar recuperação da página vigente, interpretação da fonte e orientação útil em duas reuniões da mesma oportunidade. |
| Ensinar com memória pessoal | Sales Coach guarda trajetória e ajustes anteriores. GTM Superintelligence reúne acertos, dificuldades e exercícios. [Código e limites](../projetos-ref/README.md#desenvolvimento-do-vendedor-nas-referências) | Comparar com a sugestão genérica. Testar se a mesma pessoa consegue identificar o que praticar, encontra a ocasião de aplicar e reconhece o comportamento numa conversa posterior. |

**Próxima rodada.** Levar a medida relatada pelo cliente ao briefing e testar a orientação durante a demonstração de uma apresentação cadastrada. Verificar vínculo com a oportunidade, validade da página e momento de sugerir o tópico seguinte. [Primeira entrega e avaliação](PLANO-EXECUCAO.md#primeira-entrega-e-avaliação)
