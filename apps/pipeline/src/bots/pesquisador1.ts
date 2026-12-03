import { chatJSON } from '../lib/llm';
import { consultarDiretrizes } from '../lib/diretrizes';
import { searchWeb } from '../lib/search';
import { track } from '../lib/logger';
import { numerosObrigatoriosDaPauta } from '../lib/checagens';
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
  const consulta =
    (pautaEditor.termosDeBusca ?? []).filter(Boolean).join(' ') || tema;

  // Rotina bloqueante: a prospecção só começa depois de consultar as regras de
  // pesquisa, gestão de pautas e confiabilidade de fontes do repositório.
  const [diretrizes, resultados] = await Promise.all([
    consultarDiretrizes('pesquisador1', { completo: true }),
    searchWeb(`${consulta} notícias`, 10),
  ]);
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
          'ANTES DE PROSPECTAR, leia integralmente as REGRAS OBRIGATÓRIAS do repositório',
          'e a CHECKLIST DE CONFORMIDADE. Elas prevalecem sobre o hábito de busca.',
          'Prospecte assuntos e tendências. Escolha UM assunto com maior potencial jornalístico.',
          'O tema recebido é o assunto da pauta: escolha o melhor ângulo DENTRO dele.',
          'Não troque de jogo, de adversário nem de episódio por outro resultado mais recente.',
          `O formato definido pelo Editor é ${pautaEditor.formato}: mantenha esse formato.`,
          'O ângulo factual é decisão do Editor e está no pedido: NÃO o substitua por uma',
          'tese genérica de "importância do jogo na reta final". Refine o título provisório',
          'para que ele diga o fato do ângulo e detalhe oQueComprovar com os dados dos',
          'resultados. Se os resultados mostrarem que o fato do ângulo mudou, diga isso no',
          'título e no ângulo — não ignore a notícia mais recente.',
          'Critérios: atualidade, relevância para o torcedor, aprofundamento possível e originalidade.',
          'Responda em JSON com: tituloProvisorio, formato, editoria, angulo, oQueComprovar,',
          'fontesAVerificar e prioridade.\n' +
          'Exemplo de saída (JSON):\n' +
          EXEMPLO_PAUTA,
        ].join('\n'),
      },
      {
        role: 'user',
        content:
          `REGRAS OBRIGATÓRIAS DO REPOSITÓRIO — leia antes de responder:\n${diretrizes.texto}\n\n` +
          `CHECKLIST DE CONFORMIDADE:\n${diretrizes.checklist}\n\n` +
          `Tema: ${tema}\n` +
          `Ângulo do Editor: ${pautaEditor.angulo}\n` +
          `O que comprovar (Editor): ${pautaEditor.oQueComprovar ?? 'não especificado'}\n\n` +
          `Resultados:\n${lista}`,
      },
    ],
  });

  const pauta: Pauta = {
    id: crypto.randomUUID(),
    tituloProvisorio: data.tituloProvisorio,
    dataCriacao: new Date(),
    // O formato é decisão editorial do Editor: o pesquisador não o troca.
    formato: pautaEditor.formato,
    editoria: data.editoria,
    // O ângulo do Editor carrega a checagem de atualidade; o Pesquisador 1
    // detalha a apuração, mas não troca a tese por uma genérica.
    angulo: pautaEditor.angulo || data.angulo,
    // Nomes próprios da pauta do Editor: a busca de apuração não pode trocar o
    // confronto nem o assunto por outro resultado que apareça na pesquisa.
    termosDeBusca: pautaEditor.termosDeBusca ?? [],
    // Data do evento: sustenta a busca datada da prévia e a validade temporal.
    dataAlvo: pautaEditor.dataAlvo,
    oQueComprovar: [
      Array.isArray(data.oQueComprovar)
        ? data.oQueComprovar.join(' ')
        : data.oQueComprovar,
      // O modelo detalha o "o que comprovar" e costuma apagar a restrição
      // numérica do briefing; ela precisa sobreviver até a apuração.
      numerosObrigatoriosDaPauta(pautaEditor),
    ]
      .filter(Boolean)
      .join(' '),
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
