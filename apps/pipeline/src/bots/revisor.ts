import { chatJSON, type LLMMessage } from '../lib/llm';
import { z } from 'zod';
import { consultarDiretrizes } from '../lib/diretrizes';
import { track } from '../lib/logger';
import { FORMATOS } from '../lib/formatos';
import { completarFicha } from '../lib/ficha';
import {
  ajustarPalavraChave,
  checarTexto,
  contarPalavras,
  corrigirAnoDoEvento,
  corrigirAnoNaFicha,
  discursoMetaNoTexto,
  faixaDoDossie,
  normalizarFormatacao,
  removerResumoDoCorpo,
  verificarCronologiaDoDossie,
  verificarRepeticoes,
  type Problema,
} from '../lib/checagens';
import {
  classificarConsistencia,
  descreverSemTrecho,
  normalizarParaBusca,
  trechoPresente,
} from '../lib/consistencia';
import { RevisaoLLMSchema } from './schemas';
import { EXEMPLO_REVISAO } from './exemplos';
import type { Draft, Dossie, PacotePublicacao, RelatorioRevisao } from '@newsroom/types';

function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function formatarProblemas(problemas: Problema[]): string {
  if (problemas.length === 0) return 'Nenhum problema detectado automaticamente.';
  return problemas
    .map((p, i) => `${i + 1}. [${p.tipo}] ${p.trecho}\n   → ${p.sugestao}`)
    .join('\n');
}

function juntarProblemas(a: Problema[], b: Problema[]): Problema[] {
  const vistos = new Set<string>();
  const resultado: Problema[] = [];
  for (const p of [...a, ...b]) {
    const chave = `${p.tipo}:${p.trecho.slice(0, 40).toLowerCase()}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    resultado.push(p);
  }
  return resultado;
}

const CONECTORES = new Set([
  'de', 'da', 'do', 'das', 'dos', 'e', 'para', 'com', 'em', 'por', 'a', 'o', 'as', 'os',
  'no', 'na', 'nos', 'nas', 'que', 'ao', 'aos', 'à', 'às', 'sobre', 'entre', 'como', 'ou',
]);

function encurtar(texto: string, limite: number): string {
  if (texto.length <= limite) return texto;

  const corte = texto.slice(0, limite);
  const espaco = corte.lastIndexOf(' ');
  let base = espaco > limite * 0.6 ? corte.slice(0, espaco) : corte;
  base = base.replace(/[\s:;,.\-–—]+$/, '');

  // Não terminar em conectivo solto ("... repõe a estratégia de").
  const palavras = base.split(' ');
  while (palavras.length > 3 && CONECTORES.has(palavras[palavras.length - 1].toLowerCase())) {
    palavras.pop();
  }

  return palavras.join(' ').replace(/[\s:;,.\-–—]+$/, '');
}

/**
 * Corte de título/subtítulo só quando necessário: se a sugestão do revisor
 * passa do limite mas o título do Jornalista já cabe, fica o do Jornalista.
 * Truncar "… e defende a liderança" no meio deixa o título sem sentido.
 */
function escolherTexto(
  sugerido: string | undefined,
  original: string,
  limite: number,
): string {
  const candidatos = [sugerido?.trim(), original.trim()].filter(
    (texto): texto is string => Boolean(texto),
  );
  const dentroDoLimite = candidatos.find((texto) => texto.length <= limite);
  if (dentroDoLimite) return dentroDoLimite;
  const menor = candidatos.sort((a, b) => a.length - b.length)[0];
  return encurtar(menor ?? original, limite);
}

const CorrecaoSchema = z.object({ textoRevisado: z.string() });

/**
 * Segunda passada focada nos problemas automáticos que sobreviveram à
 * revisão. Sem isso, uma repetição ou um meta-discurso atravessa o Gate 2 com
 * o veredito já fechado: o modelo corrige o que leu, não o que sobrou.
 */
async function corrigirResiduos(entrada: {
  revisado: string;
  residuais: Problema[];
  formato: Draft['formato'];
  dossie?: Dossie;
  diretrizes?: string;
}): Promise<{ corpo: string; tokens: number; costUsd: number; model: string } | null> {
  try {
    const { data, tokens, costUsd, model } = await chatJSON({
      schema: CorrecaoSchema,
      maxTokens: 9000,
      model: process.env.LLM_MODEL_REVISOR,
      messages: [
        {
          role: 'system',
          content: [
            'Você é o Revisor da Redação Fla10.',
            ...(entrada.diretrizes
              ? [
                  'REGRAS OBRIGATÓRIAS DO REPOSITÓRIO (consulte antes de corrigir):',
                  entrada.diretrizes,
                  '',
                ]
              : []),
            'A revisão anterior deixou problemas objetivos no texto.',
            'Reescreva a matéria corrigindo TODOS os problemas listados.',
            'Devolva em "textoRevisado" a matéria COMPLETA, com todas as seções na mesma ordem.',
            'Não resuma nem encurte a matéria: corte apenas as frases que repetem outra já',
            'presente e mantenha os demais parágrafos como estão. O texto corrigido não pode',
            'ficar mais de 10% menor que o original.',
            'Quando o problema for um dado repetido em várias seções, mantenha o dado apenas',
            'na seção que o analisa e reescreva as outras menções com informação daquela seção;',
            'não apague parágrafos inteiros para eliminar a repetição.',
            'Não invente fato novo. Quando o problema for aproveitamento, incorpore fatos',
            'da lista "Fatos apurados" que ainda não aparecem no texto.',
            'Não comente o dossiê nem o que falta:',
            'se uma informação não foi divulgada, diga isso em uma frase direta',
            'sobre o clube ou a competição, ou omita.',
            'Corte a repetição em vez de reescrevê-la com sinônimos.',
            'Mantenha a formatação Fla10: <h3> nos subtítulos, um <br> após </h3>,',
            '<br><br> ao fim de cada parágrafo.',
            'Responda em JSON.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: [
            `Formato: ${entrada.formato}`,
            '',
            'Problemas a corrigir (obrigatório):',
            formatarProblemas(entrada.residuais),
            '',
            'Matéria atual:',
            entrada.revisado,
            '',
            ...(entrada.dossie
              ? [
                  'Fatos apurados (não contrariar nem acrescentar):',
                  ...entrada.dossie.fatos.map((f) => `- [${f.categoria}] ${f.descricao}`),
                  ...(entrada.dossie.fatos.some((f) =>
                    f.fontes.some((x) => (x.quote ?? '').trim().length >= 20),
                  )
                    ? [
                        '',
                        'Trechos literais das fontes (verificados; use para detalhe, sem fato novo):',
                        ...entrada.dossie.fatos
                          .map((f) =>
                            f.fontes
                              .map((x) => (x.quote ?? '').trim())
                              .filter((q) => q.length >= 20)
                              .sort((a, b) => b.length - a.length)[0],
                          )
                          .filter(Boolean)
                          .slice(0, 8),
                      ]
                    : []),
                ]
              : []),
          ].join('\n'),
        },
      ],
    });
    const corpo = normalizarFormatacao(data.textoRevisado || '');
    return corpo ? { corpo, tokens, costUsd, model } : null;
  } catch (err) {
    console.warn(
      `[revisor] correção de resíduos não concluída: ${(err as Error).message.slice(0, 120)}`,
    );
    return null;
  }
}

/**
 * Quando as duas tentativas de revisão falham, o texto segue ao Gate 2 com os
 * problemas automáticos visíveis. A falha do modelo não é reprovação editorial:
 * isso é decidido no gate humano, com base nas checagens objetivas.
 */
export function relatorioSemModelo(
  draft: Draft,
  automaticos: Problema[],
): RelatorioRevisao {
  const corpo = normalizarFormatacao(draft.corpo);
  const seo = {
    ...draft.seo,
    palavraChavePrincipal: ajustarPalavraChave(
      draft.seo.palavraChavePrincipal,
      draft.titulo,
      draft.subtitulo,
    ),
  };
  return {
    draftId: draft.pautaId,
    veredito: 'ajustes',
    scoreQualidade: Math.max(1, 10 - automaticos.length),
    problemas: [
      {
        tipo: 'formatacao',
        trecho: 'revisão automática indisponível',
        sugestao: 'PENDENTE — o texto não foi revisado pelo modelo; decisão final do editor.',
      },
      ...automaticos.map((p) => ({ ...p, sugestao: `PENDENTE — ${p.sugestao}` })),
    ],
    textoRevisado: corpo,
    pacote: {
      pautaId: draft.pautaId,
      titulo: draft.titulo,
      subtitulo: draft.subtitulo,
      slug: slugify(draft.titulo),
      corpo,
      resumoParaIa: draft.resumoParaIa,
      seo,
      fichaTecnica: draft.fichaTecnica,
      creditos: 'Redação Fla10',
      formato: draft.formato,
      dataApuracao: new Date(),
      versao: 1,
    },
  };
}

/**
 * Revisor — revisão final da matéria pronta pelo Jornalista.
 * Combina checagens automáticas (formatação, repetição, tamanho, SEO) com a
 * revisão de texto do modelo, e entrega a matéria pronta para o Gate 2.
 */
export async function revisar(draft: Draft, dossie?: Dossie): Promise<RelatorioRevisao> {
  const inicio = Date.now();
  const formato = FORMATOS[draft.formato];

  // Rotina bloqueante: o Revisor consulta as diretrizes do repositório e o
  // manual do formato antes de emitir qualquer veredito.
  const diretrizes = await consultarDiretrizes('revisor', {
    formato: draft.formato,
    completo: true,
  });

  const automaticos = checarTexto(draft.corpo, draft.formato, draft, dossie);
  if (automaticos.length > 0) {
    console.log(`[revisor] problemas detectados automaticamente: ${automaticos.length}`);
  }

  const faixaRevisao = faixaDoDossie(FORMATOS[draft.formato]?.extensao, dossie);
  const alvoExtensao = faixaRevisao
    ? `${contarPalavras(draft.corpo)} palavras. O textoRevisado deve ficar entre ` +
      `${faixaRevisao.min} e ${faixaRevisao.max} palavras` +
      (faixaRevisao.limitada
        ? ' — o dossiê não sustenta mais que isso, então corte repetição em vez de manter tamanho.'
        : ' (variação máxima de 10%).')
    : '';

  let data: z.infer<typeof RevisaoLLMSchema>;
  let tokens = 0;
  let costUsd = 0;
  let model = process.env.LLM_MODEL ?? 'desconhecido';

  const revisar = (mensagens: LLMMessage[], maxTokens: number) =>
    chatJSON({
      schema: RevisaoLLMSchema,
      maxTokens,
      model: process.env.LLM_MODEL_REVISOR,
      messages: mensagens,
    });

  try {
    let resposta;
    try {
      resposta = await revisar([
      {
        role: 'system',
        content: [
          'Você é o Revisor da Redação Fla10.',
          'Antes de revisar, leia integralmente as REGRAS OBRIGATÓRIAS do repositório',
          `(formato ${draft.formato}) e a CHECKLIST DE CONFORMIDADE.`,
          'Faça a revisão final da matéria:',
          '- factualidade e consistência com os fatos apurados',
          '- gramática, ortografia, repetições e redundâncias',
          '- estrutura, título, subtítulo e abertura',
          '- formatação Fla10: <h3> nos subtítulos, um <br> após </h3>, <br><br> ao fim de cada parágrafo',
          '- Resumo para IA e pacote SEO completos',
          '',
          'Os problemas listados em "detecção automática" são objetivos e precisam ser corrigidos:',
          'corrija todos e devolva em "problemas" apenas o que você também encontrou.',
          'Não comente o dossiê nem o que falta: se uma informação não foi divulgada, diga isso em',
          'uma frase direta sobre o clube ou a competição, ou omita.',
          'Não introduza "os dados disponíveis", "o material fornecido" nem menções à apuração.',
          'Elimine hesitações de apuração no corpo: "atribuído ao clube", "dado atribuído",',
          '"a informação confirmada", "não há informação confirmada", "sem antecipar quem",',
          '"eventuais vagas", "não é necessário atribuir" e "não pode ser tratado como".',
          'Se o dado foi divulgado pelo clube, escreva "segundo o clube" ou apenas afirme o fato.',
          'Frases que apenas comentam o que um número não prova (a série não explica cada jogo,',
          'o saldo sozinho não explica a campanha) são redundância: corte-as.',
          'Não anuncie o futuro como incerto ("o resultado não pode ser tratado como garantia"):',
          'basta dizer que o jogo ainda será disputado.',
          'Blocos marcados como redundância aparecem literalmente repetidos: reescreva as',
          'ocorrências seguintes com outra formulação ou corte a repetição.',
          'Cada parágrafo precisa acrescentar um fato novo do dossiê: corte o que apenas',
          'reformula o que já foi dito, e substitua por um fato que ainda não apareceu.',
          'Se você alterar título, subtítulo ou resumo, devolva os campos titulo, subtitulo e resumoParaIa.',
          'Em "textoRevisado", devolva a matéria COMPLETA, com todas as seções e parágrafos, já corrigida.',
          'Nunca resuma, nunca devolva só um trecho e nunca omita seções.',
          'A ficha técnica do jogo exige partida, data, estádio e competição (e o placar no',
          'pós-jogo). Não exija escalações ou substituições que o dossiê não trouxer.',
          'Mantenha a extensão indicada em "Extensão do corpo"; quando o texto estiver inflado por repetição, corte o excesso em vez de preservar o tamanho.',
          'Em "tipo" use apenas: gramatica, ortografia, repeticao, redundancia, formatacao,',
          'consistencia_fato, tom. Para problemas de apuração use consistencia_fato.',
          'Se houver problemas graves, veredito = reprovado.',
          'Se houver ajustes menores, veredito = ajustes e aplique-os no textoRevisado.',
          'Exemplo de saída (JSON):\n' + EXEMPLO_REVISAO,
          'Responda em JSON.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `Formato: ${draft.formato} — ${formato.descricao}`,
          '',
          'Matéria:',
          `Título: ${draft.titulo}`,
          `Subtítulo: ${draft.subtitulo}`,
          `Resumo para IA: ${draft.resumoParaIa}`,
          '',
          `Extensão do corpo: ${alvoExtensao}`,
          '',
          'Corpo:',
          draft.corpo,
          '',
          ...(dossie
            ? [
                'Fatos apurados (a matéria não pode contrariar nem acrescentar fato novo):',
                ...dossie.fatos.map(
                  (f) => `- [${f.categoria}] ${f.descricao}`,
                ),
                ...(dossie.fatos.some((f) => f.fontes.some((x) => (x.quote ?? '').trim().length >= 20))
                  ? [
                      '',
                      'Trechos literais das fontes (verificados; use para detalhe, sem fato novo):',
                      ...dossie.fatos
                        .map((f) =>
                          f.fontes
                            .map((x) => (x.quote ?? '').trim())
                            .filter((q) => q.length >= 20)
                            .sort((a, b) => b.length - a.length)[0],
                        )
                        .filter(Boolean)
                        .slice(0, 10),
                    ]
                  : []),
                '',
              ]
            : []),
          'Detecção automática (corrigir obrigatoriamente):',
          formatarProblemas(automaticos),
          '',
          'REGRAS OBRIGATÓRIAS DO REPOSITÓRIO — leia antes de revisar:',
          diretrizes.texto,
          '',
          'CHECKLIST DE CONFORMIDADE:',
          diretrizes.checklist,
        ].join('\n'),
      },
      ], 16000);
    } catch (erro) {
      // JSON malformado é falha transitória do modelo, não reprovação da
      // matéria. Segunda tentativa com prompt enxuto e menos tokens de saída.
      console.warn(
        `[revisor] primeira revisão falhou: ${(erro as Error).message.slice(0, 100)}; ` +
          'tentando novamente com formato enxuto',
      );
      resposta = await revisar(
        [
          {
            role: 'system',
            content: [
              'Você é o Revisor da Redação Fla10.',
              'Responda SOMENTE com JSON válido, sem texto fora dele.',
              'Devolva: veredito, scoreQualidade, problemas, textoRevisado e pacote.',
              'Corrija os problemas automáticos, sem introduzir comentários sobre a apuração.',
            ].join('\n'),
          },
          {
            role: 'user',
            content: JSON.stringify(
              {
                titulo: draft.titulo,
                subtitulo: draft.subtitulo,
                corpo: draft.corpo,
                problemasAutomaticos: automaticos,
                faixa: alvoExtensao,
              },
              null,
              2,
            ).slice(0, 24000),
          },
        ],
        8000,
      );
    }

    data = resposta.data;
    tokens = resposta.tokens;
    costUsd = resposta.costUsd;
    model = resposta.model;
  } catch (err) {
    // Duas tentativas falharam: o texto segue ao Gate 2 com os problemas
    // automáticos visíveis, mas sem fingir que o modelo reprovou a matéria.
    console.warn(
      `[revisor] revisão não concluída após 2 tentativas: ${(err as Error).message.slice(0, 120)}`,
    );
    const relatorio = relatorioSemModelo(draft, automaticos);
    track({
      bot: 'revisor',
      storyId: draft.pautaId,
      prompt: 'revisar matéria',
      entrada: draft,
      saida: relatorio,
      tokensUsados: tokens,
      custoUsd: costUsd,
      duracaoMs: Date.now() - inicio,
      modelo: model,
    });
    return relatorio;
  }

  const original = normalizarFormatacao(draft.corpo);
  let revisado = normalizarFormatacao(data.textoRevisado || '');

  const problemasExtras: Problema[] = [];

  // Segurança: revisão que trunca ou esvazia o texto é descartada. A exceção é
  // o corte que remove repetição: dossiê magro rende texto inflado, e enxugar
  // é exatamente a correção esperada.
  const palavrasOriginal = contarPalavras(original);
  const palavrasRevisado = contarPalavras(revisado);
  const repeticaoOriginal = verificarRepeticoes(original).length;
  const repeticaoRevisado = verificarRepeticoes(revisado).length;
  const acimaDoMinimo = !faixaRevisao || palavrasRevisado >= faixaRevisao.min;
  // Enxugar é legítimo sempre que o texto revisado ainda cumpre o piso do
  // formato. A regra antiga (corte só vale se reduzir repetição) barrava uma
  // revisão de 755 → 604 palavras numa faixa de 600–780 e devolvia o texto
  // inflado: o corte estava certo, mas não era detectado como "repetição".
  const corteQueCorrige =
    acimaDoMinimo &&
    palavrasRevisado >= palavrasOriginal * 0.5 &&
    (repeticaoRevisado < repeticaoOriginal || palavrasRevisado >= palavrasOriginal * 0.8);

  if (!revisado || (palavrasRevisado < palavrasOriginal * 0.85 && !corteQueCorrige)) {
    problemasExtras.push({
      tipo: 'formatacao',
      trecho: `${palavrasRevisado} palavras revisadas`,
      sugestao:
        'NOTA — a revisão reduziu demais o texto: mantido o corpo original, ' +
        'que passou pela checagem final.',
    });
    revisado = original;
  }

  // A revisão não pode trocar apuração por comentário sobre o dossiê. Sem
  // fatos para expandir, o modelo passa a explicar o que falta ("os dados
  // disponíveis não especificam"): isso é pior que o texto curto original.
  const metaAntes = discursoMetaNoTexto(original);
  const metaDepois = discursoMetaNoTexto(revisado);
  if (metaDepois.length > metaAntes.length) {
    // Só registra a decisão: o texto que chega ao Gate 2 é o original, não a
    // revisão. Transformar isso em problema criava um `consistencia_fato` sem
    // trecho no original — e o classificador o mantinha ativo para sempre,
    // reprovando um pacote que já não tinha o meta-discurso.
    console.log('[revisor] revisão descartada: introduziu meta-discurso');
    revisado = original;
  }

  const tituloFinal = escolherTexto(data.titulo, draft.titulo, 65);
  const subtituloFinal = escolherTexto(data.subtitulo, draft.subtitulo, 180);

  const seoFinal = { ...draft.seo, ...(data.seo ?? {}) };
  const palavraChaveAjustada = ajustarPalavraChave(
    seoFinal.palavraChavePrincipal,
    tituloFinal,
    subtituloFinal,
  );
  if (palavraChaveAjustada !== seoFinal.palavraChavePrincipal) {
    console.log(`[revisor] palavra-chave ajustada: ${palavraChaveAjustada}`);
    seoFinal.palavraChavePrincipal = palavraChaveAjustada;
  }

  const finalDraft: Draft = {
    ...draft,
    titulo: tituloFinal,
    subtitulo: subtituloFinal,
    resumoParaIa: data.resumoParaIa?.trim() || draft.resumoParaIa,
    seo: seoFinal,
  };

  if (tituloFinal !== (data.titulo?.trim() || draft.titulo)) {
    console.log('[revisor] título encurtado para 65 caracteres');
  }

  // Consistência apontada antes da revisão pode já ter sido corrigida no corpo.
  // Metadados que sobreviveram com o trecho abandonado são regenerados: a meta
  // description é indexada pelo Google e não pode contradizer o texto.
  const apontados = [...data.problemas, ...automaticos, ...problemasExtras];
  const textoVisivel = [finalDraft.titulo, finalDraft.subtitulo, revisado].join('\n');
  const apenasEmMetadados = apontados.filter(
    (p) =>
      p.tipo === 'consistencia_fato' &&
      !trechoPresente(p.trecho, textoVisivel) &&
      trechoPresente(
        p.trecho,
        [
          finalDraft.seo.tituloSeo,
          finalDraft.seo.metaDescription,
          finalDraft.resumoParaIa,
        ].join('\n'),
      ),
  );

  if (apenasEmMetadados.length > 0) {
    const evitar = [...new Set(apenasEmMetadados.map((p) => p.trecho))];

    if (evitar.some((trecho) => trechoPresente(trecho, finalDraft.seo.tituloSeo))) {
      finalDraft.seo.tituloSeo = finalDraft.titulo;
    }
    if (evitar.some((trecho) => trechoPresente(trecho, finalDraft.seo.metaDescription))) {
      finalDraft.seo.metaDescription = descreverSemTrecho(
        finalDraft.subtitulo,
        revisado,
        evitar,
      );
    }
    if (evitar.some((trecho) => trechoPresente(trecho, finalDraft.resumoParaIa))) {
      finalDraft.resumoParaIa =
        descreverSemTrecho(finalDraft.subtitulo, revisado, evitar, 400) ||
        finalDraft.subtitulo;
    }
    console.log('[revisor] metadados regenerados sem o trecho removido do corpo');
  }

  const avaliarResiduos = (texto: string): Problema[] =>
    checarTexto(texto, draft.formato, finalDraft, dossie).map((p) => ({
      ...p,
      sugestao: `PENDENTE — ${p.sugestao}`,
    }));

  // Ficha ausente e cronologia não se resolvem reescrevendo o corpo com as
  // mesmas fontes. Elas entram no relatório, mas não gastam passadas de
  // correção que só podem falhar.
  const SEM_CORRECAO = new Set(['Ficha técnica ausente']);
  const semCorrecao = (p: Problema) => SEM_CORRECAO.has(p.trecho);

  // O revisor também aponta estilo (repetição, redundância, tom) que continua no
  // texto revisado. Sem entrar na correção focada, esse problema chega ao Gate 2
  // como "ajustes" mesmo depois de o texto ter sido reescrito.
  const estiloApontado = apontados
    .filter((p) => p.tipo !== 'consistencia_fato' && trechoPresente(p.trecho, textoVisivel))
    .map((p) => ({ ...p, sugestao: `PENDENTE — ${p.sugestao}` }));

  let residuais = juntarProblemas(
    avaliarResiduos(revisado).filter((p) => !semCorrecao(p)),
    estiloApontado,
  );

  // Problema automático que sobrevive à revisão ganha passadas focadas:
  // repetição e meta-discurso não devem chegar ao Gate 2 como "PENDENTE".
  // Duas tentativas no máximo: a segunda existe porque a primeira correção
  // costuma trocar uma repetição por outra.
  for (let tentativa = 0; tentativa < 2 && residuais.length > 0; tentativa++) {
    const correcao = await corrigirResiduos({
      revisado,
      residuais,
      formato: draft.formato,
      dossie,
      diretrizes: diretrizes.texto,
    });
    if (!correcao) break;
    const palavrasCorrecao = contarPalavras(correcao.corpo);
    const palavrasAtuais = contarPalavras(revisado);
    const piso = faixaRevisao?.min ?? 0;
    // Correção pode crescer um texto que já estava abaixo do piso; o que não
    // pode é derrubar abaixo do piso um texto que já o cumpria.
    const respeitaPiso =
      !faixaRevisao ||
      palavrasCorrecao >= piso ||
      (palavrasAtuais < piso && palavrasCorrecao > palavrasAtuais);
    const naoTruncou =
      palavrasCorrecao >= palavrasAtuais * 0.8 ||
      (!!faixaRevisao &&
        palavrasCorrecao >= faixaRevisao.min &&
        palavrasCorrecao >= palavrasAtuais * 0.5);
    const residuaisCorrigidos = avaliarResiduos(correcao.corpo);
    console.log(
      `[revisor] correção de resíduos: ${residuais.length} → ` +
        `${residuaisCorrigidos.length} em ${palavrasCorrecao} palavras` +
        `${respeitaPiso && naoTruncou ? '' : ' (texto fora do piso)'}`,
    );
    if (respeitaPiso && naoTruncou && residuaisCorrigidos.length < residuais.length) {
      tokens += correcao.tokens;
      costUsd += correcao.costUsd;
      model = correcao.model;
      revisado = correcao.corpo;
      residuais = residuaisCorrigidos;
      console.log(
        `[revisor] correção aplicada: ${residuais.length} problema(s) automático(s) restante(s)`,
      );
    } else {
      console.log('[revisor] correção de resíduos descartada: não melhorou o texto');
      break;
    }
  }

  // Fonte com ficha de ano errado (29/11/2026 publicado como 2025) contamina
  // lead e ficha. A referência é a apuração; corrigimos só o ano vizinho com
  // mês/dia próximos, e acertamos o dia da semana junto.
  const referenciaData = new Date();
  const correcaoData = corrigirAnoDoEvento(revisado, referenciaData);
  if (correcaoData.correcoes.length > 0) {
    console.log(
      `[revisor] ano do evento corrigido: ` +
        correcaoData.correcoes.map((c) => `${c.de} → ${c.para}`).join('; '),
    );
    revisado = correcaoData.corpo;
    finalDraft.fichaTecnica = corrigirAnoNaFicha(finalDraft.fichaTecnica, referenciaData);
  }

  const semResumo = removerResumoDoCorpo(revisado);
  if (semResumo.removido) {
    console.log('[revisor] resumo para IA removido do corpo (fica no campo próprio)');
    revisado = semResumo.corpo;
  }

  // O Revisor pode acrescentar a ficha no corpo; o pacote usa o objeto da
  // ficha, então completamos de novo a partir do texto final.
  if (['onde_assistir', 'pre_jogo', 'pos_jogo'].includes(draft.formato)) {
    finalDraft.fichaTecnica = completarFicha(finalDraft.fichaTecnica, revisado);
  }

  // Meta description curta é metadado, não texto editorial: regenerar a partir
  // do subtítulo e do corpo é mais seguro do que deixar o Gate 2 com pendência.
  const metaAtual = finalDraft.seo.metaDescription?.trim() ?? '';
  if (metaAtual.length < 110 || metaAtual.length > 165) {
    const metaNova = descreverSemTrecho(finalDraft.subtitulo, revisado, [], 160);
    if (metaNova.length >= 110 && metaNova.length <= 165) {
      console.log(
        `[revisor] meta description ajustada: ${metaAtual.length} → ${metaNova.length}`,
      );
      finalDraft.seo.metaDescription = metaNova;
    }
  }

  // Formatação apontada na versão do Jornalista que não existe mais no pacote
  // final (título encurtado, `<br>` normalizado) não deve chegar ao Gate 2 como
  // pendência: o que continua valendo é o que a detecção automática reconhece no
  // texto final.
  // Só chega ao Gate 2 o que continua no texto final. Estilo apontado pelo
  // modelo e já removido na reescrita (ou na correção focada) não é pendência;
  // trecho curto demais para localizar continua valendo, porque não há como
  // provar que saiu.
  const textosFinais = [finalDraft.titulo, finalDraft.subtitulo, revisado];
  const ficha = finalDraft.fichaTecnica;
  const fichaCompleta =
    !!ficha &&
    [ficha.partida, ficha.estadio, ficha.competicao].every(
      (valor) => typeof valor === 'string' && valor.trim().length > 0,
    ) &&
    (!!ficha.data?.trim() || !!ficha.horario?.trim());
  const apontadosValidos = data.problemas.filter((p) => {
    // O modelo reclama da ficha "como um todo", sem trecho: quando a ficha
    // está preenchida, é falso positivo e não pode reprovar a matéria.
    if (fichaCompleta && /ficha\s+t[eé]cnica/i.test(p.trecho)) return false;
    return (
      p.tipo === 'consistencia_fato' ||
      normalizarParaBusca(p.trecho).length < 12 ||
      textosFinais.some((t) => trechoPresente(p.trecho, t))
    );
  });
  // Ficha e cronologia são reavaliadas no texto final: a correção focada pode
  // ter acrescentado os gols, mas não pode preencher a ficha técnica.
  const estruturaisFinais = avaliarResiduos(revisado).filter(semCorrecao);

  const problemas = juntarProblemas(apontadosValidos, [
    ...problemasExtras,
    ...residuais,
    ...estruturaisFinais,
  ]);

  // Só conta como gravidade o que continua no pacote final. O modelo pode ter
  // apontado um trecho que ele mesmo removeu na reescrita.
  const classificacao = classificarConsistencia(
    problemas,
    {
      titulo: draft.titulo,
      subtitulo: draft.subtitulo,
      corpo: original,
      resumoParaIa: draft.resumoParaIa,
      metaDescription: draft.seo.metaDescription,
      tituloSeo: draft.seo.tituloSeo,
    },
    {
      titulo: finalDraft.titulo,
      subtitulo: finalDraft.subtitulo,
      corpo: revisado,
      resumoParaIa: finalDraft.resumoParaIa,
      metaDescription: finalDraft.seo.metaDescription,
      tituloSeo: finalDraft.seo.tituloSeo,
    },
  );
  for (const resolvido of classificacao.resolvidos) {
    resolvido.sugestao =
      `RESOLVIDO na revisão (trecho ausente do pacote final). ${resolvido.sugestao}`;
  }

  const temFormatacaoPendente = residuais.some((p) => p.tipo === 'formatacao');
  let veredito = data.veredito;
  if (veredito === 'ajustes' && problemas.length === 0) {
    veredito = 'aprovado';
    console.log('[revisor] veredito ajustado: pendências resolvidas na correção focada');
  }
  if (veredito === 'aprovado' && temFormatacaoPendente) {
    veredito = 'ajustes';
    console.log('[revisor] veredito ajustado: formatação pendente após a revisão');
  }
  // Problemas factuais e revisão descartada são graves: o editor humano pode
  // aprovar mesmo assim, mas a tela precisa dizer que o texto está reprovado.
  const consistenciaGrave = classificacao.ativos.some((p) => p.tipo === 'consistencia_fato');
  // A cronologia é estrutural: o problema "Gol de X não narrado" não tem
  // trecho literal no corpo, então a classificação por trecho o daria como
  // resolvido. Reavaliar no texto final mantém a reprovação honesta.
  const cronologiaIncompleta =
    verificarCronologiaDoDossie(revisado, draft.formato, dossie).length > 0;
  const revisaoDescartada = problemasExtras.some((p) =>
    p.sugestao.startsWith('NOTA — a revisão reduziu demais'),
  );
  // O corte descartado é nota de processo, não defeito do pacote final: o
  // corpo que chega ao Gate 2 voltou ao original e passou pela checagem de
  // resíduos com piso respeitado. Forçar reprovação aqui derrubava matéria
  // limpa só porque o modelo tentou encurtar demais antes da correção.
  const tamanhoFinalInsuficiente =
    !!faixaRevisao && contarPalavras(revisado) < faixaRevisao.min && revisaoDescartada;
  const fichaAusente = estruturaisFinais.some((p) => p.trecho === 'Ficha técnica ausente');
  const tamanhoForaDaFaixa = residuais.some(
    (p) =>
      p.sugestao.startsWith('Abaixo do previsto') || p.sugestao.startsWith('Acima do previsto'),
  );
  // Meta-discurso é vício editorial, não detalhe de estilo: o texto fala da
  // apuração em vez de narrar o fato. Detectado no pacote final, reprova mesmo
  // que o modelo tenha dado nota alta — o Gate 2 precisa ver o problema.
  const metaDiscurso = discursoMetaNoTexto(revisado);

  if (
    veredito !== 'reprovado' &&
    (consistenciaGrave ||
      cronologiaIncompleta ||
      tamanhoFinalInsuficiente ||
      fichaAusente ||
      tamanhoForaDaFaixa ||
      metaDiscurso.length > 0)
  ) {
    veredito = 'reprovado';
    console.log(
      '[revisor] veredito forçado para reprovado: ' +
        [
          consistenciaGrave ? 'inconsistência factual' : '',
          cronologiaIncompleta ? 'cronologia incompleta' : '',
          tamanhoFinalInsuficiente ? 'tamanho final abaixo do piso' : '',
          fichaAusente ? 'ficha técnica ausente' : '',
          tamanhoForaDaFaixa ? 'tamanho fora da faixa' : '',
          metaDiscurso.length > 0 ? `meta-discurso (${metaDiscurso.join(', ')})` : '',
        ]
          .filter(Boolean)
          .join(', '),
    );
  }

  const pacote: PacotePublicacao = {
    pautaId: draft.pautaId,
    titulo: finalDraft.titulo,
    subtitulo: finalDraft.subtitulo,
    slug: slugify(finalDraft.titulo),
    corpo: revisado,
    resumoParaIa: finalDraft.resumoParaIa,
    seo: finalDraft.seo,
    fichaTecnica: finalDraft.fichaTecnica,
    creditos: 'Redação Fla10',
    formato: draft.formato,
    dataApuracao: new Date(),
    versao: 1,
  };

  const relatorio: RelatorioRevisao = {
    draftId: draft.pautaId,
    veredito,
    scoreQualidade: data.scoreQualidade,
    problemas,
    textoRevisado: revisado,
    pacote,
  };

  track({
    bot: 'revisor',
    storyId: draft.pautaId,
    prompt: 'revisar matéria',
    entrada: draft,
    saida: relatorio,
    tokensUsados: tokens,
    custoUsd: costUsd,
    duracaoMs: Date.now() - inicio,
    modelo: model,
  });

  return relatorio;
}
