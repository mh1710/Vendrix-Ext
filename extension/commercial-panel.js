const approvalLabels = {
  pending: 'Avaliação pendente', conditional: 'Aprovação condicionada', accepted: 'Aceite declarado pelo cliente',
};
const stepLabels = { proposed: 'Próximo passo proposto', conditional: 'Próximo passo condicionado', committed: 'Compromisso declarado' };
const dueLabels = { proposed: 'Data proposta', conditional: 'Data condicionada', committed: 'Prazo' };
const dateFormat = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'short' });

function guidance(approval, step) {
  if (approval?.status === 'pending') return 'Alinhe com o cliente quem avalia e quando retomar a decisão.';
  if (approval?.status === 'conditional') return 'Confirme quem valida a condição e quando o cliente pode dar retorno.';
  if (step?.status === 'proposed' || step?.status === 'conditional') return 'Confirme o próximo passo e a data com o cliente.';
  if (!step) return 'Combine o próximo passo, o responsável e o prazo.';
  if (!step.owner && !step.due) return 'Confirme o responsável e o prazo.';
  if (!step.owner) return 'Confirme quem fica responsável.';
  if (!step.due) return 'Confirme o prazo.';
  return '';
}

export function bindCommercialPanel(section, formatTime) {
  let previous;
  return function render(commercial, { sessionId, guide = false } = {}) {
    const signature = JSON.stringify([commercial, sessionId, guide]);
    if (signature === previous) return;
    previous = signature;
    section.hidden = !commercial;
    if (!commercial) {
      section.replaceChildren();
      return;
    }

    const document = section.ownerDocument;
    const { approval, nextStep } = commercial;
    section.dataset.approval = approval?.status ?? '';
    const openEvidence = new Set([...section.querySelectorAll('details[open]')].map(({ dataset }) => dataset.evidence));
    const content = document.createDocumentFragment();
    const heading = document.createElement('h2');
    heading.textContent = 'Aprovação e próximo passo';
    content.append(heading);
    const facts = [approval, nextStep].filter(Boolean);
    if (facts.every(({ evidence }) => evidence.sessionId !== sessionId)) {
      const origin = document.createElement('p');
      origin.className = 'note';
      origin.textContent = 'Último andamento salvo na oportunidade';
      content.append(origin);
    }
    if (approval) {
      const label = document.createElement('h3');
      label.textContent = approvalLabels[approval.status];
      content.append(label);
      if (approval.condition) {
        const condition = document.createElement('p');
        condition.className = 'note';
        condition.textContent = approval.condition;
        content.append(condition);
      }
    }
    if (nextStep) {
      const label = document.createElement('h3');
      label.textContent = stepLabels[nextStep.status];
      const fields = document.createElement('dl');
      fields.className = 'fields';
      const { due } = nextStep;
      const date = due?.date ? `${dateFormat.format(new Date(due.date))} (${due.expression})` : due?.expression;
      for (const [name, value] of [
        ['Ação', nextStep.action], ['Responsável', nextStep.owner?.label ?? 'A definir'], [dueLabels[nextStep.status], date ?? 'A definir'],
      ]) {
        const term = document.createElement('dt');
        const description = document.createElement('dd');
        term.textContent = name;
        description.textContent = value;
        fields.append(term, description);
      }
      content.append(label, fields);
    }
    const next = guide && guidance(approval, nextStep);
    if (next) {
      const prompt = document.createElement('p');
      prompt.className = 'commercial-guide';
      prompt.textContent = next;
      content.append(prompt);
    }

    const references = new Map();
    for (const { evidence } of facts) {
      references.set(`${evidence.sessionId}:${evidence.segmentId}`, evidence);
    }
    for (const [key, evidence] of references) {
      const details = document.createElement('details');
      details.dataset.evidence = key;
      details.open = openEvidence.has(key);
      const summary = document.createElement('summary');
      const history = evidence.sessionId !== sessionId ? ` · Reunião de ${new Date(evidence.startedAt).toLocaleDateString('pt-BR')}` : '';
      summary.textContent = `Ver fala de ${evidence.label} · ${formatTime(evidence.startMs)}${history}`;
      const quote = document.createElement('blockquote');
      quote.textContent = evidence.text;
      details.append(summary, quote);
      content.append(details);
    }
    section.replaceChildren(content);
  };
}
