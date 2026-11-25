import { chatJSON } from '../lib/llm';
import { loadKnowledgeFile } from '../lib/knowledge';
import { searchKnowledge } from '../lib/rag';
import { contextoMemoria } from '../lib/memoria';
import { track } from '../lib/logger';
import { FORMATOS, formatoSugeridoPeloBriefing } from '../lib/formatos';
import { PautaLLMSchema } from './schemas';
import { EXEMPLO_PAUTA } from './exemplos';
import type { Pauta } from '@newsroom/types';

/**
 * Editor — gerencia o trabalho de todos os bots.
 * A partir do briefing, do painel de pautas e das reservas, define a pauta do dia.
 */
export async function editorPlanejar(briefing: string): Promise<Pauta> {
  const inicio = Date.now();

  const [painel, reservas, fluxo, memoria] = await Promise.all([
    searchKnowledge(briefing, 10, 'memoria/painel-de-pautas.md'),
    loadKnowledgeFile('memoria/projetos-e-pautas-reservadas.md'),
    loadKnowledgeFile('operacao/fluxo-de-producao.md'),
    contextoMemoria(12),
  ]);

  const { data, tokens, costUsd, model } = await chatJSON({
    schema: PautaLLMSchema,
    messages: [
      {
        role: 'system',
        content: [
          'Você é o Editor da Redação Fla10, responsável por gerenciar o trabalho de todos os bots.',
          'A partir do briefing, do painel de pautas e das reservas, defina a pauta mais relevante.',
          'Escolha o formato mais adequado e defina ângulo, o que precisa ser comprovado e as fontes a verificar.',
          'Em "termosDeBusca", liste APENAS nomes próprios do assunto (clubes, competição,',
          'pessoas, rivais): são a base das buscas de apuração. O título provisório é editorial',
          'e costuma não servir de consulta — não use adjetivos, resultados ou frases do briefing.',
          'Formatos disponíveis (escolha pelo pedido do briefing, não pelo exemplo):',
          ...Object.entries(FORMATOS).map(([nome, info]) => `- ${nome}: ${info.descricao}`),
          'Se o briefing pedir "onde assistir", "onde ver" ou "onde acompanhar", o formato é onde_assistir.',
          'Se o briefing descrever jogo já disputado ("como foi", placar, gols, virada), o formato é pos_jogo.',
          'pre_jogo é a prévia do jogo (contexto, momento, escalações); onde_assistir é o serviço (canais, horário, local).',
          'Evite duplicar pautas já publicadas ou reservadas.',
          'Responda em JSON, seguindo exatamente estas chaves e tipos:\n' + EXEMPLO_PAUTA,
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `Briefing: ${briefing}`,
          '',
          'Pautas publicadas/reservadas relevantes (para evitar duplicação):',
          painel.length ? painel.join('\n---\n') : '(nenhum registro relevante)',
          '',
          'Memória editorial recente (publicações e decisões):',
          memoria || '(vazia)',
          '',
          'Projetos e pautas reservadas:',
          reservas,
          '',
          'Fluxo de produção:',
          fluxo,
        ].join('\n'),
      },
    ],
  });

  const pauta: Pauta = {
    id: crypto.randomUUID(),
    tituloProvisorio: data.tituloProvisorio,
    dataCriacao: new Date(),
    formato: data.formato,
    editoria: data.editoria,
    angulo: data.angulo,
    termosDeBusca: data.termosDeBusca ?? [],
    oQueComprovar: Array.isArray(data.oQueComprovar)
      ? data.oQueComprovar.join(' ')
      : data.oQueComprovar,
    fontesAVerificar: data.fontesAVerificar ?? [],
    relacaoComPublicadas: [],
    estado: 'aprovada',
    prioridade: data.prioridade ?? 'media',
    ultimaAtualizacao: new Date(),
  };

  // Pedido explícito de serviço vence a classificação do modelo.
  const sugerido = formatoSugeridoPeloBriefing(briefing);
  if (sugerido && pauta.formato !== sugerido) {
    console.log(`[editor] formato ${pauta.formato} → ${sugerido} (pedido explícito no briefing)`);
    pauta.formato = sugerido;
  }

  track({
    bot: 'editor',
    storyId: pauta.id,
    prompt: briefing,
    entrada: { briefing },
    saida: pauta,
    tokensUsados: tokens,
    custoUsd: costUsd,
    duracaoMs: Date.now() - inicio,
    modelo: model,
  });

  return pauta;
}
