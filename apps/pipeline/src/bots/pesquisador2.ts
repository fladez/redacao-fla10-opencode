import { chatJSON } from '../lib/llm';
import { loadKnowledgeFile } from '../lib/knowledge';
import { searchWeb, fetchPage, extrairPalavrasChave, filtrarRelevantes, pareceArtigo, janelaNoticias, dominioPrimario } from '../lib/search';
import { dividirFrases, limparMarkdown, quoteUtil, pareceNavegacao, type Bloco } from '../lib/texto';
import { track } from '../lib/logger';
import { padroesConfrontoInvertido, resultadoDoConfrontoInvertido } from '../lib/confronto';
import { preferirTransmissaoOficial } from '../lib/servico';
import { DossieLLMSchema } from './schemas';
import { EXEMPLO_DOSSIE } from './exemplos';
import type { Dossie, Fonte, Fato, Pauta } from '@newsroom/types';

const MAX_BLOCOS = 300;

/** Formatos com recorte histórico aceitam fontes mais antigas que a janela padrão. */
const FORMATOS_HISTORICOS = new Set(['flamengo_na_historia', 'cronica', 'opiniao']);

function janelaParaPauta(pauta: Pauta): number {
  return FORMATOS_HISTORICOS.has(pauta.formato) ? 365 : janelaNoticias();
}

/**
 * Pesquisador 2 — pesquisa profunda para a pauta aprovada.
 * As fontes são divididas em frases numeradas; o modelo indica os índices,
 * e o quote é montado verbatim a partir das frases selecionadas.
 */
export async function pesquisar2(pauta: Pauta): Promise<Dossie> {
  const inicio = Date.now();

  const [pesquisaFontes, criterios] = await Promise.all([
    loadKnowledgeFile('operacao/pesquisa-e-fontes.md'),
    loadKnowledgeFile('fontes/criterios-de-confiabilidade.md'),
  ]);

  const queryTitulo = extrairPalavrasChave(pauta.tituloProvisorio) || pauta.tituloProvisorio;
  const queryAngulo = extrairPalavrasChave(pauta.angulo) || pauta.angulo;

  const dias = janelaParaPauta(pauta);
  const precisaServico = pauta.formato === 'pre_jogo' || pauta.formato === 'onde_assistir';

  // Agenda oficial e transmissão raramente aparecem na busca por notícias:
  // são páginas de serviço, atualizadas fora do ciclo de publicação.
  const ano = (pauta.dataAlvo ?? new Date()).getFullYear();
  const buscaServico = precisaServico
    ? await Promise.all([
        // A página de jogo da CBF (data, local e transmissão oficiais) só
        // aparece com o confronto e o ano na consulta.
        searchWeb(`${pauta.tituloProvisorio} ${ano}`, 8, dias, {
          topico: 'general',
          incluirDominios: ['cbf.com.br'],
        }),
        searchWeb(`${pauta.tituloProvisorio} horário onde assistir`, 10, dias, {
          topico: 'general',
        }),
        searchWeb(`Flamengo ${pauta.tituloProvisorio} data local transmissão`, 10, dias, {
          topico: 'general',
          incluirDominios: ['flamengo.com.br'],
        }),
        searchWeb(`${pauta.tituloProvisorio} transmissão TV canal`, 10, dias, {
          topico: 'general',
          incluirDominios: ['ge.globo.com', 'espn.com.br', 'lance.com.br', 'uol.com.br'],
        }),
      ])
    : [];

  // Serviço sozinho não sustenta o formato: `onde_assistir` tem 550–650
  // palavras e exige momento das equipes, desfalques e escalações. Sem essa
  // busca, o Jornalista só consegue repetir data/horário/local.
  const buscaContexto =
    pauta.formato === 'onde_assistir'
      ? await searchWeb(`${queryTitulo} escalações desfalques momento`, 10, dias)
      : [];

  const [buscaTitulo, buscaAngulo] = await Promise.all([
    searchWeb(queryTitulo, 15, dias),
    searchWeb(queryAngulo, 15, dias),
  ]);

  const seen = new Set<string>();
  const relevantesTitulo = filtrarRelevantes(buscaTitulo, queryTitulo);
  const relevantesAngulo = filtrarRelevantes(buscaAngulo, queryAngulo);
  // Consultas de serviço já são específicas (e a segunda é restrita ao site do
  // clube): o filtro por termos derrubaria a agenda por ela citar só "Flamengo".
  // Fonte primária primeiro — é a que sustenta data, horário e local.
  const servico = buscaServico.flat();
  const relevantesServico = [
    ...servico.filter((r) => dominioPrimario(r.url)),
    ...servico.filter((r) => !dominioPrimario(r.url)),
  ];
  const relevantesContexto = filtrarRelevantes(buscaContexto, queryTitulo);
  const descartados =
    buscaTitulo.length + buscaAngulo.length - relevantesTitulo.length - relevantesAngulo.length;

  // Pauta de jogo: a página do jogo de ida (mando invertido) é outro evento,
  // com tabela, desfalques e transmissão de outro momento.
  const padroesInvertidos = precisaServico
    ? padroesConfrontoInvertido(pauta.tituloProvisorio)
    : [];
  const semJogoDeIda = <T extends { title: string; url: string }>(lista: T[]): T[] =>
    padroesInvertidos.length > 0
      ? lista.filter((r) => !resultadoDoConfrontoInvertido(r.title, r.url, padroesInvertidos))
      : lista;
  const totalAntes = relevantesServico.length + relevantesTitulo.length + relevantesContexto.length + relevantesAngulo.length;
  const servicoLimpo = semJogoDeIda(relevantesServico);
  const tituloLimpo = semJogoDeIda(relevantesTitulo);
  const contextoLimpo = semJogoDeIda(relevantesContexto);
  const anguloLimpo = semJogoDeIda(relevantesAngulo);
  const removidosIda =
    totalAntes - (servicoLimpo.length + tituloLimpo.length + contextoLimpo.length + anguloLimpo.length);
  if (removidosIda > 0) {
    console.log(`[pesquisador2] ${removidosIda} resultado(s) do jogo de ida descartado(s)`);
  }
  if (descartados > 0) {
    console.log(`[pesquisador2] ${descartados} resultado(s) fora do tema descartado(s)`);
  }

  // Serviço primeiro: data, horário e transmissão precisam entrar no dossiê.
  // Serviço ocupa o topo, mas em onde_assistir o contexto também precisa de
  // espaço: são 550–650 palavras e o texto não se sustenta só com data e canal.
  const resultados = (
    pauta.formato === 'onde_assistir'
      ? [
          ...servicoLimpo.slice(0, 2),
          ...contextoLimpo.slice(0, 3),
          ...servicoLimpo.slice(2),
          ...tituloLimpo,
          ...anguloLimpo,
        ]
      : [...servicoLimpo, ...tituloLimpo, ...anguloLimpo]
  )
    .filter((r) => pareceArtigo(r.url) && !seen.has(r.url) && seen.add(r.url))
    .slice(0, 10);

  const blocos: Bloco[] = [];
  for (const r of resultados.slice(0, 6)) {
    // O texto bruto do provedor é o artigo; o fetch é apenas fallback.
    const texto = r.rawContent
      ? limparMarkdown(r.rawContent).slice(0, 12000)
      : await fetchPage(r.url, 12000);
    if (!texto) continue;
    for (const frase of dividirFrases(texto)) {
      if (pareceNavegacao(frase)) continue;
      blocos.push({ url: r.url, titulo: r.title || r.source, frase, data: r.publishedAt });
      if (blocos.length >= MAX_BLOCOS) break;
    }
    if (blocos.length >= MAX_BLOCOS) break;
  }

  const listaBlocos = blocos.map((b, i) => `[${i}] (${b.titulo}) ${b.frase}`).join('\n');

  // Onde assistir tem 550–650 palavras: com poucos fatos o texto repete
  // data, posição e escalação. Mais fatos de contexto sustentam o tamanho.
  const limiteFatos = pauta.formato === 'onde_assistir' ? 12 : 8;

  const { data, tokens, costUsd, model } = await chatJSON({
    schema: DossieLLMSchema,
    messages: [
      {
        role: 'system',
        content: [
          'Você é o Pesquisador 2 da Redação Fla10.',
          `Faça uma pesquisa profunda e levante todos os dados relevantes e suficientes (até ${limiteFatos} fatos).`,
          'Cada fato deve indicar os ÍNDICES das frases do texto fornecido que o sustentam.',
          'O trecho de apoio será montado automaticamente a partir dessas frases, verbatim.',
          'Não invente fatos nem índices. Se um índice não sustenta o fato, ele será descartado.',
          'Classifique a hierarquia: primaria (clube, competição, documento),',
          'jornalistica (veículo com autoria), especializada (técnico/médico/jurídico),',
          'relato (redes sociais).',
          ...(precisaServico
            ? [
                'Para pre_jogo e onde_assistir, levante como fatos SEPARADOS: data do evento,',
                'horário de início, estádio/local e transmissão (TV/streaming). Cada um precisa',
                'de frase de apoio própria — não junte quatro informações em um único fato.',
                'Use a agenda oficial do clube/competição como fonte primária. Não deduza o',
                'horário de outro jogo nem complete a transmissão de memória: se a fonte não',
                'confirmar, deixe aquele fato de fora. Em onde_assistir a transmissão é',
                'obrigatória; sem canal ou plataforma confirmado, o dossiê será recusado',
                'antes da redação.',
                ...(pauta.formato === 'onde_assistir'
                  ? [
                      'Em onde_assistir, além do serviço, levante 3 a 5 fatos de contexto:',
                      'posição e momento das duas equipes, desfalques ou escalações e o que',
                      'o jogo vale na competição. O formato tem 550–650 palavras; sem',
                      'contexto o texto não atinge o tamanho sem repetir informação.',
                      'Some a esses: campanha recente (últimos resultados), arbitragem',
                      'quando oficialmente divulgada e retrospecto do confronto. Cada fato',
                      'precisa de frase de apoio própria — não repita o mesmo dado em dois fatos.',
                      'Se as fontes divergirem sobre a transmissão, vale a oficial',
                      '(CBF/clube) e as demais são descartadas. Não misture transmissão de',
                      'jogos, rodadas ou temporadas diferentes.',
                    ]
                  : []),
              ]
            : []),
          'Exemplo de saída (JSON):\n' + EXEMPLO_DOSSIE,
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `Pauta: ${pauta.tituloProvisorio}`,
          `Ângulo: ${pauta.angulo}`,
          `O que comprovar: ${pauta.oQueComprovar ?? 'não especificado'}`,
          '',
          `Texto das fontes (${blocos.length} frases numeradas):`,
          listaBlocos,
          '',
          'Hierarquia de fontes:',
          pesquisaFontes,
          '',
          'Critérios de confiabilidade:',
          criterios,
        ].join('\n'),
      },
    ],
  });

  const fatos: Fato[] = [];

  for (const f of data.fatos.slice(0, limiteFatos)) {
    const referencias = f.blocos.map((i) => blocos[i]).filter(Boolean);
    if (referencias.length === 0) continue;

    const porFonte = new Map<string, { url: string; titulo: string; frases: string[]; data?: string }>();
    for (const b of referencias) {
      const existente =
        porFonte.get(b.url) ?? { url: b.url, titulo: b.titulo, frases: [], data: b.data };
      existente.frases.push(b.frase);
      porFonte.set(b.url, existente);
    }

    const fontes: Fonte[] = [...porFonte.values()]
      .map((v) => ({
        url: v.url,
        titulo: v.titulo,
        hierarquia: f.hierarquia,
        quote: v.frases.join(' '),
        data: v.data,
      }))
      .filter((fonte) => quoteUtil(fonte.quote ?? ''));

    if (fontes.length === 0) continue;

    fatos.push({
      descricao: f.descricao,
      categoria: 'nao_confirmada',
      fontes,
      score: 0,
      quoteVerificado: true, // o trecho foi copiado do texto fornecido
      divergencias: [],
    });
  }

  const contexto = Array.isArray(data.contextoHistorico)
    ? data.contextoHistorico.join(' ')
    : data.contextoHistorico;

  // Em onde_assistir a transmissão oficial (CBF/clube) vence site secundário.
  let fatosFinais = fatos;
  if (pauta.formato === 'onde_assistir') {
    const preferencia = preferirTransmissaoOficial(fatos);
    fatosFinais = preferencia.fatos;
    if (preferencia.descartados > 0) {
      console.log(
        `[pesquisador2] ${preferencia.descartados} fato(s) de transmissão de fonte ` +
          'secundária descartado(s) em favor da oficial',
      );
    }
  }

  const dossie: Dossie = {
    pautaId: pauta.id,
    fatos: fatosFinais,
    citacoes: data.citacoes,
    dados: data.dados,
    contextoHistorico: contexto,
    entidades: data.entidades,
    links: data.links,
    contradicoes: data.contradicoes ?? [],
    lacunas: data.lacunas ?? [],
  };

  track({
    bot: 'pesquisador2',
    storyId: pauta.id,
    prompt: pauta.tituloProvisorio,
    entrada: pauta,
    saida: dossie,
    tokensUsados: tokens,
    custoUsd: costUsd,
    duracaoMs: Date.now() - inicio,
    modelo: model,
  });

  return dossie;
}
