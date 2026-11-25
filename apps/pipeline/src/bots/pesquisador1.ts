import { chatJSON } from '../lib/llm';
import { searchWeb } from '../lib/search';
import { track } from '../lib/logger';
import { PautaLLMSchema } from './schemas';
import { EXEMPLO_PAUTA } from './exemplos';
import type { Pauta } from '@newsroom/types';

/**
 * Pesquisador 1 — prospecção de assuntos e tendências para pauta.
 * Recebe a pauta do Editor: o formato é dele, e o tema não pode ser trocado
 * por outro jogo mais recente que apareça na busca.
 */
export async function pesquisar1(pautaEditor: Pauta): Promise<Pauta> {
  const inicio = Date.now();
  const tema = pautaEditor.tituloProvisorio;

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
          'O tema recebido é o assunto da pauta: escolha o melhor ângulo DENTRO dele.',
          'Não troque de jogo, de adversário nem de episódio por outro resultado mais recente.',
          `O formato definido pelo Editor é ${pautaEditor.formato}: mantenha esse formato.`,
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
    // O formato é decisão editorial do Editor: o pesquisador não o troca.
    formato: pautaEditor.formato,
    editoria: data.editoria,
    angulo: data.angulo,
    // Nomes próprios da pauta do Editor: a busca de apuração não pode trocar o
    // confronto nem o assunto por outro resultado que apareça na pesquisa.
    termosDeBusca: pautaEditor.termosDeBusca ?? [],
    oQueComprovar: Array.isArray(data.oQueComprovar)
      ? data.oQueComprovar.join(' ')
      : data.oQueComprovar,
    fontesAVerificar: data.fontesAVerificar ?? [],
    relacaoComPublicadas: [],
    estado: 'ideia',
    prioridade: data.prioridade ?? 'media',
    ultimaAtualizacao: new Date(),
  };

  if (data.formato !== pautaEditor.formato) {
    console.log(
      `[pesquisador1] formato ${data.formato} → ${pautaEditor.formato} (decisão do Editor)`,
    );
  }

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
