import { chatJSON } from '../lib/llm';
import { searchWeb } from '../lib/search';
import { track } from '../lib/logger';
import { PautaLLMSchema } from './schemas';
import { EXEMPLO_PAUTA } from './exemplos';
import type { Pauta } from '@newsroom/types';

/**
 * Pesquisador 1 — prospecção de assuntos e tendências para pauta.
 */
export async function pesquisar1(tema: string): Promise<Pauta> {
  const inicio = Date.now();

  const resultados = await searchWeb(tema, 10);
  const lista = resultados
    .map((r, i) => `${i + 1}. ${r.title} (${r.source})\n   ${r.snippet}\n   ${r.url}`)
    .join('\n');

  const { data, tokens, costUsd, model } = await chatJSON({
    schema: PautaLLMSchema,
    messages: [
      {
        role: 'system',
        content: [
          'Você é o Pesquisador 1 da Redação Fla10.',
          'Prospecte assuntos e tendências. Escolha UM assunto com maior potencial jornalístico.',
          'Critérios: atualidade, relevância para o torcedor, aprofundamento possível e originalidade.',
          'Responda em JSON com: tituloProvisorio, formato, editoria, angulo, oQueComprovar,',
          'fontesAVerificar e prioridade.\n' +
          'Exemplo de saída (JSON):\n' +
          EXEMPLO_PAUTA,
        ].join('\n'),
      },
      { role: 'user', content: `Tema: ${tema}\n\nResultados:\n${lista}` },
    ],
  });

  const pauta: Pauta = {
    id: crypto.randomUUID(),
    tituloProvisorio: data.tituloProvisorio,
    dataCriacao: new Date(),
    formato: data.formato,
    editoria: data.editoria,
    angulo: data.angulo,
    oQueComprovar: Array.isArray(data.oQueComprovar)
      ? data.oQueComprovar.join(' ')
      : data.oQueComprovar,
    fontesAVerificar: data.fontesAVerificar ?? [],
    relacaoComPublicadas: [],
    estado: 'ideia',
    prioridade: data.prioridade ?? 'media',
    ultimaAtualizacao: new Date(),
  };

  track({
    bot: 'pesquisador1',
    storyId: pauta.id,
    prompt: tema,
    entrada: { tema, resultados },
    saida: pauta,
    tokensUsados: tokens,
    custoUsd: costUsd,
    duracaoMs: Date.now() - inicio,
    modelo: model,
  });

  return pauta;
}
