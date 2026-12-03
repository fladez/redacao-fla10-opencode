import { chatJSON } from '../lib/llm';
import { consultarDiretrizes } from '../lib/diretrizes';
import { searchWeb, fetchPage, lembrarTexto, extrairPalavrasChave, nomesProprios, filtrarRelevantes, pareceArtigo, janelaNoticias, dominioPrimario, dataPublicacaoDaPagina, dataNoCaminhoDaUrl, datasCoincidem, type SearchResult } from '../lib/search';
import { dividirFrases, limparMarkdown, quoteUtil, pareceNavegacao, type Bloco } from '../lib/texto';
import { track } from '../lib/logger';
import { padroesConfrontoInvertido, resultadoDoConfrontoInvertido } from '../lib/confronto';
import { preferirTransmissaoOficial } from '../lib/servico';
import { DossieLLMSchema, FatosDeFonteSchema } from './schemas';
import { EXEMPLO_DOSSIE } from './exemplos';
import { normalizarParaBusca } from '../lib/consistencia';
import type { Dossie, Fonte, Fato, Pauta } from '@newsroom/types';

const MAX_BLOCOS = 400;

/**
 * Veículos que publicam prévia de jogo com data, escalação e desfalques.
 * A busca aberta por "prévia" devolve pouco; restringir a estes domínios
 * recupera a página de serviço do confronto.
 */
const VEICULOS_ESPORTIVOS = [
  'ge.globo.com',
  'espn.com.br',
  'lance.com.br',
  'uol.com.br',
  'gazetaesportiva.com',
  'trivela.com.br',
  'flapress.com.br',
  'terfaro.com',
  'rodadadofut.com.br',
];

/** Formatos com recorte histórico aceitam fontes mais antigas que a janela padrão. */
const FORMATOS_HISTORICOS = new Set(['flamengo_na_historia', 'cronica', 'opiniao']);

function janelaParaPauta(pauta: Pauta): number {
  return FORMATOS_HISTORICOS.has(pauta.formato) ? 365 : janelaNoticias();
}

export interface FatoDoModelo {
  descricao: string;
  hierarquia: Fato['fontes'][number]['hierarquia'];
  blocos: number[];
}

/** Mais que isso de uma matéria só é repetição da mesma fonte no dossiê. */
export const FATOS_POR_MATERIA = 3;

/**
 * O modelo concentra a extração nas primeiras matérias que leu, mesmo com oito
 * fontes boas no texto: o dossiê nasce com duas fontes e a reportagem não tem
 * com o que sustentar o tamanho. A seleção é redistribuída antes de montar o
 * dossiê — no máximo 3 fatos por matéria e um fato por vez de cada domínio
 * (round-robin) — para que cada veículo contribua com o que apurou.
 *
 * Formatos com ordem própria ficam de fora: em prévia e onde_assistir o serviço
 * (data, horário, estádio, transmissão) precisa sair na sequência apurada, e no
 * pós-jogo a cronologia é o texto.
 */
export function diversificarFatos(
  fatos: FatoDoModelo[],
  blocos: Bloco[],
  limite: number,
  preservarOrdem: boolean,
): FatoDoModelo[] {
  if (preservarOrdem) return fatos.slice(0, limite);

  const porMateria = new Map<string, number>();
  const porDominio = new Map<string, FatoDoModelo[]>();
  const ordemDosDominios: string[] = [];
  const excedentes: FatoDoModelo[] = [];

  for (const fato of fatos) {
    const url =
      fato.blocos.map((i) => blocos[i]?.url).find((u): u is string => Boolean(u)) ??
      fato.descricao;
    const usados = porMateria.get(url) ?? 0;
    if (usados >= FATOS_POR_MATERIA) {
      excedentes.push(fato);
      continue;
    }
    porMateria.set(url, usados + 1);

    let dominio = url;
    try {
      dominio = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      // Fato sem URL válida fica num grupo próprio, sem competir com as fontes.
    }
    if (!porDominio.has(dominio)) {
      porDominio.set(dominio, []);
      ordemDosDominios.push(dominio);
    }
    porDominio.get(dominio)?.push(fato);
  }

  const selecionados: FatoDoModelo[] = [];
  let adicionou = true;
  while (adicionou && selecionados.length < limite) {
    adicionou = false;
    for (const dominio of ordemDosDominios) {
      const proximo = porDominio.get(dominio)?.shift();
      if (!proximo) continue;
      selecionados.push(proximo);
      adicionou = true;
      if (selecionados.length >= limite) break;
    }
  }

  // A cota é preferência, não sentença: quando as fontes diversificadas não
  // preenchem o dossiê, os fatos excedentes voltam. Cortar apuração boa só
  // porque veio da mesma matéria encurtava a reportagem sem ganho editorial.
  for (const fato of excedentes) {
    if (selecionados.length >= limite) break;
    selecionados.push(fato);
  }
  return selecionados;
}

/**
 * A extração única sai das duas primeiras matérias mesmo com sete fontes no
 * texto. Para reportagem, as fontes que ficaram de fora recebem uma passada
 * própria: até três fatos por matéria, com os índices locais remapeados para o
 * texto completo. Assim o dossiê diversifica de fato, não só na ordem.
 */
async function complementarFatos(
  fatosBase: FatoDoModelo[],
  blocos: Bloco[],
  pauta: Pauta,
  alvoFontes: number,
  limiteFatos: number,
  checklist: string,
): Promise<FatoDoModelo[]> {
  const porFonte = new Map<string, { titulo: string; indices: number[] }>();
  blocos.forEach((bloco, i) => {
    const fonte = porFonte.get(bloco.url) ?? { titulo: bloco.titulo, indices: [] };
    fonte.indices.push(i);
    porFonte.set(bloco.url, fonte);
  });

  const usadas = new Set(
    fatosBase
      .flatMap((f) => f.blocos.map((i) => blocos[i]?.url))
      .filter((url): url is string => Boolean(url)),
  );
  const faltando = [...porFonte.entries()].filter(([url]) => !usadas.has(url));
  if (faltando.length === 0) return fatosBase;

  const extras: FatoDoModelo[] = [];
  const conhecidos = fatosBase.map((f) => f.descricao);

  for (const [url, fonte] of faltando.slice(0, 4)) {
    if (usadas.size >= alvoFontes) break;
    const indices = fonte.indices.slice(0, 40);
    if (indices.length < 5) continue;

    const linhas = indices
      .map((i, local) => `[${local}] ${blocos[i].frase}`)
      .join('\n');
    let fatosDaFonte: FatoDoModelo[] = [];
    try {
      const { data } = await chatJSON({
        schema: FatosDeFonteSchema,
        maxTokens: 2000,
        messages: [
          {
            role: 'system',
            content: [
              'Você é o Pesquisador 2 da Redação Fla10.',
              'Checklist de diretrizes consultadas:',
              checklist,
              `Pauta: ${pauta.tituloProvisorio}. Ângulo: ${pauta.angulo}.`,
              `Esta é a matéria "${fonte.titulo}": extraia até 3 fatos que ELA sustenta.`,
              'Responda SOMENTE com JSON no formato:',
              '{"fatos":[{"descricao":"fato apurado","hierarquia":"jornalistica","blocos":[0,1]}]}.',
              'Cada fato indica os índices LOCAIS das frases abaixo. Não invente índices.',
              'Não repita fatos já apurados:',
              ...conhecidos.slice(0, 20).map((d) => `- ${d}`),
            ].join('\n'),
          },
          { role: 'user', content: linhas },
        ],
      });
      if (!Array.isArray(data.fatos)) throw new Error('fatos não é uma lista');
      fatosDaFonte = data.fatos;
    } catch (erro) {
      // Passada complementar é oportunidade de diversificar, não etapa crítica:
      // um JSON malformado aqui não pode encerrar o dossiê principal.
      console.log(
        `[pesquisador2] passada por fonte ignorada (${fonte.titulo.slice(0, 40)}): ` +
          String(erro).slice(0, 160),
      );
      continue;
    }

    let adicionados = 0;
    for (const fato of fatosDaFonte.slice(0, 3)) {
      const globais = fato.blocos
        .map((local) => indices[local])
        .filter((i): i is number => i !== undefined);
      if (globais.length === 0) continue;
      extras.push({ descricao: fato.descricao, hierarquia: fato.hierarquia, blocos: globais });
      adicionados += 1;
    }
    if (adicionados > 0) usadas.add(url);
    console.log(
      `[pesquisador2] passada por fonte: ${adicionados} fato(s) de ${fonte.titulo.slice(0, 50)}`,
    );
  }

  return [...fatosBase, ...extras].slice(0, limiteFatos);
}

/**
 * O provedor de busca às vezes indexa data errada (o ge datou de 17/11 um artigo
 * de 19/11). A página é a fonte mais próxima do fato, mas a data dela só é
 * aceita quando coincide com a do próprio caminho da URL: isso evita trocar a
 * data de publicação por data de atualização.
 */
async function dataConfiavel(resultado: SearchResult): Promise<string | undefined> {
  if (!resultado.publishedAt) return dataPublicacaoDaPagina(resultado.url);

  const caminho = dataNoCaminhoDaUrl(resultado.url);
  if (!caminho) return resultado.publishedAt;

  const pagina = await dataPublicacaoDaPagina(resultado.url);
  if (!pagina || !datasCoincidem(pagina, caminho)) return resultado.publishedAt;
  if (datasCoincidem(resultado.publishedAt, pagina)) return resultado.publishedAt;

  console.log(
    `[pesquisador2] data corrigida pela página: ${resultado.publishedAt} → ${pagina} ` +
      `(${resultado.url})`,
  );
  return pagina;
}

const ATRIBUICAO =
  /\b(disse|afirmou|declarou|explicou|avaliou|criticou|completou|destacou|reclamou|rebateu|lamentou|garantiu)\b/i;

/**
 * Falas diretas que o modelo esquece de listar. Só entra frase com aspas e verbo
 * de atribuição: sem saber quem falou, a citação não serve ao Jornalista.
 */
function citacoesLiterais(blocos: Bloco[]): string[] {
  const achados: string[] = [];
  for (const bloco of blocos) {
    const frase = bloco.frase.trim();
    if (frase.length < 60 || frase.length > 400) continue;
    const temAspas = /[“"'][^”"']{25,}[”"']/.test(frase);
    if (temAspas && ATRIBUICAO.test(frase)) achados.push(frase);
  }
  return [...new Set(achados)].slice(0, 6);
}

/**
 * Pesquisador 2 — pesquisa profunda para a pauta aprovada.
 * As fontes são divididas em frases numeradas; o modelo indica os índices,
 * e o quote é montado verbatim a partir das frases selecionadas.
 */
export async function pesquisar2(pauta: Pauta): Promise<Dossie> {
  const inicio = Date.now();

  // Rotina bloqueante: a pesquisa profunda só começa depois de consultar as
  // regras de pesquisa, apuração e confiabilidade de fontes do repositório.
  const diretrizes = await consultarDiretrizes('pesquisador2', { completo: true });

  const queryAngulo = extrairPalavrasChave(pauta.angulo) || pauta.angulo;

  // Base de consulta: os nomes próprios da pauta (clube, adversário,
  // competição). O título provisório é editorial e, sozinho, não recupera
  // match report, lances nem entrevistas.
  const termos =
    (pauta.termosDeBusca ?? []).map((t) => t.trim()).filter(Boolean).length > 1
      ? (pauta.termosDeBusca ?? []).map((t) => t.trim()).filter(Boolean)
      : nomesProprios(`${pauta.tituloProvisorio} ${pauta.angulo}`);
  const baseConfronto = [...new Set(termos)].slice(0, 2).join(' ');

  const dias = janelaParaPauta(pauta);
  const precisaServico = pauta.formato === 'pre_jogo' || pauta.formato === 'onde_assistir';
  // Prévia precisa de escalações e desfalques; não de cobertura de jogo.
  const precisaPrevia = pauta.formato === 'pre_jogo';
  // Prévia de jogo não bebe em notícia de três semanas: transmissão, desfalque
  // e escalação mudam na semana da partida.
  const diasPrevia = precisaPrevia ? Math.min(dias, 7) : dias;
  // Reportagem de campanha é pauta de número atual: matéria de três semanas
  // atrás ainda fala em "precisa somar 11 pontos" e desmente o título já
  // conquistado. A janela cai para dez dias, como na classificação.
  const diasReportagem = pauta.formato === 'reportagem' ? Math.min(dias, 10) : dias;
  // Pós-jogo sem a ficha da partida vira análise de tabela: busca própria por
  // gols, autores e dados do jogo, publicados depois da bola rolar.
  const precisaFicha = pauta.formato === 'pos_jogo';

  // Agenda oficial e transmissão raramente aparecem na busca por notícias:
  // são páginas de serviço, atualizadas fora do ciclo de publicação.
  // A consulta usa o confronto curto: o título editorial ("...: Um confronto
  // decisivo na reta final") não recupera a página de jogo nem a prévia.
  const ano = (pauta.dataAlvo ?? new Date()).getFullYear();
  const buscaServico = precisaServico
    ? await Promise.all([
        // A página de jogo da CBF (data, local e transmissão oficiais) só
        // aparece com o confronto e o ano na consulta.
        searchWeb(`${baseConfronto} ${ano}`, 8, dias, {
          topico: 'general',
          incluirDominios: ['cbf.com.br'],
        }),
        searchWeb(`${baseConfronto} horário onde assistir`, 10, dias, {
          topico: 'general',
        }),
        searchWeb(`${baseConfronto} data local transmissão`, 10, dias, {
          topico: 'general',
          incluirDominios: ['flamengo.com.br'],
        }),
        searchWeb(`${baseConfronto} transmissão TV canal`, 10, diasPrevia, {
          incluirDominios: VEICULOS_ESPORTIVOS,
        }),
      ])
    : [];

  // Serviço sozinho não sustenta o formato: `onde_assistir` tem 550–650
  // palavras e exige momento das equipes, desfalques e escalações. Sem essa
  // busca, o Jornalista só consegue repetir data/horário/local.
  // Classificação muda a cada rodada: notícia de dias atrás publica pontuação
  // vencida. A tabela da CBF é página de serviço (linhas, não frases) e o
  // extrator a descarta; a classificação atualizada vem em notícia recente.
  const precisaTabela = /\b(lider|classifica|tabela|pontos|invenc|invict)/i.test(
    `${pauta.tituloProvisorio} ${pauta.angulo}`,
  );

  const [
    buscaContexto,
    buscaPrevia,
    buscaTabela,
    buscaTabelaOficial,
    buscaAgenda,
    buscaFicha,
    buscaLances,
    buscaCitacoes,
    buscaEstatisticas,
    buscaArbitragem,
    buscaCampanhaA,
    buscaCampanhaB,
    buscaData,
    buscaReportagem,
  ] = await Promise.all([
    pauta.formato === 'onde_assistir' || precisaPrevia
      ? searchWeb(`${baseConfronto} escalações desfalques`, 10, diasPrevia)
      : Promise.resolve([]),
    precisaPrevia
      ? searchWeb(`${baseConfronto} prévia`, 10, diasPrevia)
      : Promise.resolve([]),
    // Arbitragem oficial e campanha do adversário são o que falta para a
    // prévia sair do só "posição na tabela": são fatos datados, com fonte
    // própria, que sustentam parágrafos sem repetir a mesma tese.
    precisaPrevia
      ? searchWeb(`${baseConfronto} arbitragem árbitro`, 8, diasPrevia)
      : Promise.resolve([]),
    // Campanha é por time: a consulta com os dois nomes só devolve a página
    // do confronto, e o filtro que exige os dois termos derruba a notícia do
    // clube que fala apenas de si.
    precisaPrevia && termos[0]
      ? searchWeb(`${termos[0]} últimos jogos`, 6, diasPrevia)
      : Promise.resolve([]),
    precisaPrevia && termos[1]
      ? searchWeb(`${termos[1]} últimos jogos`, 6, diasPrevia)
      : Promise.resolve([]),
    // A consulta datada ("confronto 29/11/2026") é a que separa esta prévia
    // do jogo de ida, publicado meses antes com o mesmo par de times.
    precisaPrevia && pauta.dataAlvo
      ? searchWeb(
          `${baseConfronto} ${String(pauta.dataAlvo.getDate()).padStart(2, '0')}/` +
            `${String(pauta.dataAlvo.getMonth() + 1).padStart(2, '0')}/` +
            `${pauta.dataAlvo.getFullYear()}`,
          10,
          diasPrevia,
        )
      : Promise.resolve([]),
    precisaTabela
      ? searchWeb(`classificação Brasileirão série A ${ano} pontos`, 6, 6, {
          topico: 'news',
        })
      : Promise.resolve([]),
    precisaTabela
      ? searchWeb(`tabela classificação Brasileirão série A ${ano}`, 4, dias, {
          topico: 'general',
          incluirDominios: ['cbf.com.br'],
        })
      : Promise.resolve([]),
    // O próximo adversário envelhece rápido nas notícias: a agenda é a única
    // fonte que diz qual é o jogo mais próximo e em que data.
    precisaTabela
      ? searchWeb(`Flamengo próximos jogos calendário ${ano}`, 6, dias, {
          topico: 'general',
        })
      : Promise.resolve([]),
    precisaFicha
      ? searchWeb(`${baseConfronto} ficha técnica`, 10, dias)
      : Promise.resolve([]),
    // Cronologia não é só gol: finalização, defesa, trave e substituição dão
    // a narrativa que o formato pede e a análise de tabela não traz.
    // Consultas longas (base + "defesas finalizações") não retornam cobertura:
    // o provedor precisa do confronto e de um sufixo curto.
    precisaFicha
      ? searchWeb(`${baseConfronto} lances`, 10, dias)
      : Promise.resolve([]),
    // Vozes da partida: coletiva e entrevista pós-jogo rendem a citação direta
    // que sustenta análise sem inventar intenção.
    precisaFicha
      ? searchWeb(`${baseConfronto} entrevista`, 10, dias)
      : Promise.resolve([]),
    precisaFicha
      ? searchWeb(`${baseConfronto} estatísticas`, 8, dias)
      : Promise.resolve([]),
    // Reportagem é apuração documental, não prévia de confronto: a consulta
    // pelo assunto principal traz as matérias que sustentam as seções, e o
    // filtro de relevância usa um termo só para não derrubar o que fala apenas
    // do clube.
    pauta.formato === 'reportagem' && termos[0]
      ? Promise.all([
          searchWeb(`${termos[0]} brasileirão 2026`, 10, diasReportagem),
          searchWeb(`${termos[0]} título campanha`, 8, diasReportagem),
          termos[1]
            ? searchWeb(`${termos[1]} brasileirão reta final`, 8, diasReportagem)
            : Promise.resolve([]),
        ])
      : Promise.resolve([]),
  ]);

  // Pauta de número atual (pontos, posição, série) não pode beber em notícia
  // de três semanas: a janela de notícias cai para uma semana e a matéria da
  // rodada anterior deixa de competir com a da rodada atual.
  const diasNoticia = precisaTabela ? Math.min(dias, 7) : diasReportagem;

  const assunto = pauta.formato === 'reportagem' ? termos[0] ?? baseConfronto : baseConfronto;
  const [buscaTitulo, buscaAngulo] = await Promise.all([
    searchWeb(assunto, 15, diasNoticia),
    searchWeb(queryAngulo, 15, diasNoticia),
  ]);

  const seen = new Set<string>();
  const relevantesTitulo = filtrarRelevantes(buscaTitulo, assunto);
  const relevantesAngulo = filtrarRelevantes(buscaAngulo, queryAngulo);
  const relevantesReportagem = filtrarRelevantes(
    (buscaReportagem as SearchResult[][]).flat(),
    assunto,
  );
  // Consultas de serviço já são específicas (e a segunda é restrita ao site do
  // clube): o filtro por termos derrubaria a agenda por ela citar só "Flamengo".
  // Fonte primária primeiro — é a que sustenta data, horário e local.
  const servico = buscaServico.flat();
  const relevantesServico = [
    ...servico.filter((r) => dominioPrimario(r.url)),
    ...servico.filter((r) => !dominioPrimario(r.url)),
  ];
  const relevantesContexto = filtrarRelevantes(buscaContexto, baseConfronto);
  const relevantesPrevia = filtrarRelevantes(buscaPrevia, baseConfronto);
  const relevantesTabela = [
    ...buscaTabela.slice(0, 2),
    ...buscaAgenda.slice(0, 1),
    ...buscaTabelaOficial.slice(0, 1),
  ];
  // A ficha vem de cobertura do jogo; "melhores momentos" costuma trazer o
  // relato com autores e minutos que a análise de tabela omite.
  const relevantesFicha = filtrarRelevantes(buscaFicha, baseConfronto);
  const relevantesLances = filtrarRelevantes(buscaLances, baseConfronto);
  const relevantesCitacoes = filtrarRelevantes(buscaCitacoes, baseConfronto);
  const relevantesEstatisticas = filtrarRelevantes(buscaEstatisticas, baseConfronto);
  const relevantesArbitragem = filtrarRelevantes(buscaArbitragem, baseConfronto);
  const relevantesCampanhaA = filtrarRelevantes(buscaCampanhaA, termos[0] ?? baseConfronto);
  const relevantesCampanhaB = filtrarRelevantes(buscaCampanhaB, termos[1] ?? baseConfronto);
  const relevantesData = filtrarRelevantes(buscaData, baseConfronto);
  if (precisaFicha) {
    console.log(
      `[pesquisador2] base "${baseConfronto}" · buscas: ficha ${relevantesFicha.length}/${buscaFicha.length}, ` +
        `lances ${relevantesLances.length}/${buscaLances.length}, ` +
        `vozes ${relevantesCitacoes.length}/${buscaCitacoes.length}, ` +
        `estatísticas ${relevantesEstatisticas.length}/${buscaEstatisticas.length}`,
    );
  }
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
  const totalAntes =
    relevantesServico.length +
    relevantesTitulo.length +
    relevantesContexto.length +
    relevantesPrevia.length +
    relevantesAngulo.length +
    relevantesArbitragem.length +
    relevantesCampanhaA.length +
    relevantesCampanhaB.length +
    relevantesData.length +
    relevantesReportagem.length;
  const servicoLimpo = semJogoDeIda(relevantesServico);
  const tituloLimpo = semJogoDeIda(relevantesTitulo);
  const contextoLimpo = semJogoDeIda(relevantesContexto);
  const previaLimpa = semJogoDeIda(relevantesPrevia);
  const anguloLimpo = semJogoDeIda(relevantesAngulo);
  const arbitragemLimpa = semJogoDeIda(relevantesArbitragem);
  const campanhaALimpa = semJogoDeIda(relevantesCampanhaA);
  const campanhaBLimpa = semJogoDeIda(relevantesCampanhaB);
  const dataLimpa = semJogoDeIda(relevantesData);
  const removidosIda =
    totalAntes -
    (servicoLimpo.length +
      tituloLimpo.length +
      contextoLimpo.length +
      previaLimpa.length +
      anguloLimpo.length +
      arbitragemLimpa.length +
      campanhaALimpa.length +
      campanhaBLimpa.length +
      dataLimpa.length);
  if (removidosIda > 0) {
    console.log(`[pesquisador2] ${removidosIda} resultado(s) do jogo de ida descartado(s)`);
  }
  if (descartados > 0) {
    console.log(`[pesquisador2] ${descartados} resultado(s) fora do tema descartado(s)`);
  }

  // Serviço primeiro: data, horário e transmissão precisam entrar no dossiê.
  // Serviço ocupa o topo, mas em onde_assistir o contexto também precisa de
  // espaço: são 550–650 palavras e o texto não se sustenta só com data e canal.
  // A tabela oficial entra logo depois dos primeiros resultados: número de
  // notícia anterior à última rodada não serve para pontos e posição.
  // Em pós-jogo a cobertura do jogo vem primeiro: sem gols e autores o texto
  // vira análise de tabela.
  // Release de agência é publicado igual em vários portais: título repetido é
  // a mesma matéria e ocuparia duas das oito vagas de fonte.
  const titulosVistos = new Set<string>();
  const resultados = (
    pauta.formato === 'pos_jogo'
      ? [
          ...relevantesFicha.slice(0, 3),
          ...relevantesLances.slice(0, 2),
          ...relevantesCitacoes.slice(0, 2),
          ...relevantesEstatisticas.slice(0, 1),
          ...tituloLimpo.slice(0, 2),
          ...relevantesTabela.slice(0, 2),
          ...relevantesFicha.slice(3),
          ...relevantesLances.slice(2),
          ...relevantesCitacoes.slice(2),
          ...relevantesEstatisticas.slice(1),
          ...tituloLimpo.slice(2, 4),
          ...relevantesTabela.slice(2),
          ...anguloLimpo,
        ]
      : pauta.formato === 'onde_assistir'
        ? [
            ...servicoLimpo.slice(0, 2),
            ...contextoLimpo.slice(0, 3),
            ...relevantesTabela,
            ...servicoLimpo.slice(2),
            ...tituloLimpo,
            ...anguloLimpo,
          ]
        : pauta.formato === 'pre_jogo'
          ? [
              ...servicoLimpo.slice(0, 2),
              ...contextoLimpo.slice(0, 3),
              ...previaLimpa.slice(0, 2),
              ...arbitragemLimpa.slice(0, 2),
              ...campanhaALimpa.slice(0, 2),
              ...campanhaBLimpa.slice(0, 2),
              ...dataLimpa,
              ...relevantesTabela,
              ...servicoLimpo.slice(2),
              ...contextoLimpo.slice(3),
              ...previaLimpa.slice(2),
              ...tituloLimpo,
              ...anguloLimpo,
            ]
          : [
              ...relevantesReportagem.slice(0, 4),
              ...tituloLimpo.slice(0, 2),
              ...relevantesReportagem.slice(4),
              ...relevantesTabela.slice(0, 2),
              ...tituloLimpo.slice(2, 4),
              ...relevantesTabela.slice(2),
              ...anguloLimpo,
            ]
  )
    .filter((r) => pareceArtigo(r.url) && !seen.has(r.url) && seen.add(r.url))
    .filter((r) => {
      const titulo = normalizarParaBusca(r.title ?? '');
      if (titulo && titulosVistos.has(titulo)) return false;
      if (titulo) titulosVistos.add(titulo);
      return true;
    })
    .filter((r) => {
      // Fonte fora da janela não entra no dossiê: o provedor devolve matéria da
      // rodada anterior (ou do jogo de ida, meses atrás) e o modelo usa o
      // número antigo como se fosse atual. Sem data alguma, a fonte é mantida.
      const bruto = r.publishedAt ?? dataNoCaminhoDaUrl(r.url);
      if (!bruto) return true;
      const data = new Date(bruto);
      if (Number.isNaN(data.getTime())) return true;
      const janelaFontes = precisaPrevia ? Math.min(diasPrevia, 10) : diasNoticia;
      if (data.getTime() >= Date.now() - janelaFontes * 86_400_000) return true;
      console.log(
        `[pesquisador2] fonte fora da janela de ${janelaFontes} dias descartada: ${r.url}`,
      );
      return false;
    })
    .slice(0, 10);

  const blocos: Bloco[] = [];
  const limiteArtigos =
    pauta.formato === 'pos_jogo' ? 8 : precisaPrevia || pauta.formato === 'reportagem' ? 8 : 6;
  // Sem teto por matéria, um texto longo consome os 400 blocos sozinho e as
  // demais fontes nunca chegam ao modelo — foi assim que a reportagem saiu com
  // duas fontes de oito lidas. Cada veículo recebe uma cota de frases.
  const frasesPorFonte = Math.max(30, Math.ceil(MAX_BLOCOS / limiteArtigos));
  const janelaFontes = precisaPrevia ? Math.min(diasPrevia, 10) : diasNoticia;
  const limiteFontes = Date.now() - janelaFontes * 86_400_000;
  for (const r of resultados.slice(0, limiteArtigos)) {
    // O texto bruto do provedor é o artigo; o fetch é apenas fallback.
    let texto = r.rawContent
      ? limparMarkdown(r.rawContent).slice(0, 12000)
      : await fetchPage(r.url, 12000);
    // Veículo esportivo derruba a primeira requisição com frequência; sem a
    // segunda tentativa a fonte some do dossiê sem aviso e o modelo fica com
    // duas matérias quando havia oito.
    if (!texto && !r.rawContent) texto = await fetchPage(r.url, 12000);
    if (!texto) {
      console.log(`[pesquisador2] fonte sem texto (fetch vazio): ${r.url}`);
      continue;
    }
    // A busca aberta devolve página de anos atrás sem data no provedor. A data
    // declarada pela página resolve, mas ela só é confiável quando coincide com
    // a do caminho da URL; para descartar fonte velha, qualquer data serve.
    const data = await dataConfiavel(r);
    const quando = data ? new Date(data) : null;
    if (quando && !Number.isNaN(quando.getTime()) && quando.getTime() < limiteFontes) {
      console.log(
        `[pesquisador2] fonte antiga descartada (${data?.slice(0, 10)}): ${r.url}`,
      );
      continue;
    }
    // O apurador verifica o quote relendo a URL. Página dinâmica que o fetch
    // não reproduz derrubaria fatos verdadeiros: o texto lido aqui é a versão
    // que sustenta o quote e deve ser a mesma usada na verificação.
    lembrarTexto(r.url, texto);
    let frasesDaFonte = 0;
    for (const frase of dividirFrases(texto)) {
      if (pareceNavegacao(frase)) continue;
      blocos.push({ url: r.url, titulo: r.title || r.source, frase, data });
      frasesDaFonte += 1;
      if (frasesDaFonte >= frasesPorFonte) break;
      if (blocos.length >= MAX_BLOCOS) break;
    }
    if (blocos.length >= MAX_BLOCOS) break;
  }

  const fontesNoTexto = new Set(blocos.map((b) => b.url));
  console.log(
    `[pesquisador2] ${blocos.length} frase(s) de ${fontesNoTexto.size} fonte(s) enviadas ao modelo`,
  );

  const listaBlocos = blocos
    .map((b, i) => {
      const data = b.data ? new Date(b.data) : null;
      const quando =
        data && !Number.isNaN(data.getTime()) ? ` · ${data.toISOString().slice(0, 10)}` : '';
      return `[${i}] (${b.titulo}${quando}) ${b.frase}`;
    })
    .join('\n');

  // Onde assistir tem 550–650 palavras: com poucos fatos o texto repete
  // data, posição e escalação. Reportagem também precisa de matéria-prima
  // para sustentar seções sem reafirmar a mesma tese. Prévia segue o mesmo
  // raciocínio: 600–780 palavras não se sustentam com oito fatos.
  const limiteFatos =
    pauta.formato === 'onde_assistir'
      ? 12
      : pauta.formato === 'reportagem'
        ? 18
        : pauta.formato === 'pos_jogo'
          ? 18
          : precisaPrevia
            ? 14
            : 8;

  const { data, tokens, costUsd, model } = await chatJSON({
    schema: DossieLLMSchema,
    maxTokens: 8000,
    messages: [
      {
        role: 'system',
        content: [
          'Você é o Pesquisador 2 da Redação Fla10.',
          'ANTES DE PESQUISAR, leia integralmente as REGRAS OBRIGATÓRIAS do repositório',
          'e a CHECKLIST DE CONFORMIDADE. Elas prevalecem sobre o hábito de busca.',
          `Faça uma pesquisa profunda e levante todos os dados relevantes e suficientes (até ${limiteFatos} fatos).`,
          'Cada fato deve indicar os ÍNDICES das frases do texto fornecido que o sustentam.',
          'Distribua os fatos entre as fontes: no máximo 3 fatos da mesma matéria.',
          'Página de placar/agregador (FOX Sports, SofaScore) não sustenta campanha nem',
          'desfalque; use a notícia do clube ou o veículo com autoria.',
          'O trecho de apoio será montado automaticamente a partir dessas frases, verbatim.',
          'Não invente fatos nem índices. Se um índice não sustenta o fato, ele será descartado.',
          'Não afirme qual é o próximo adversário sem a data do jogo na fonte: o calendário',
          'muda a cada rodada e notícia de dias atrás ainda chama de "próximo" o adversário',
          'que já foi enfrentado.',
          'Série de invencibilidade é por competição: não some jogos de torneios diferentes e',
          'não use contagem que não bata com a data da última derrota no Brasileirão.',
          ...(precisaFicha
            ? [
                'Esta pauta é de pós-jogo: a ficha da partida é obrigatória, não só a análise.',
                'Registre em fatos SEPARADOS: o placar final; cada gol com autor e minuto;',
                'cada lance decisivo (defesa, trave, finalização, substituição, cartão,',
                'anulação) que as frases trouxerem; a ficha (data, horário, estádio,',
                'competição, arbitragem) e os números do jogo (público, posse, finalizações).',
                'Um lance por fato:',
                'uma cronologia rica é o que sustenta o texto, não só os gols.',
                'Priorize a cobertura publicada depois do jogo (match report). Prévia, palpite,',
                'prognóstico e odds não servem para resultado, mesmo que citem placar.',
                'Não troque a narração do jogo por estatísticas de campanha: pontos, saldo e',
                'probabilidade de título são contexto, não substituem gols e autores.',
                'Preencha "citacoes" SÓ com fala direta entre aspas, copiada do texto,',
                'identificando quem falou (ex.: "Fulano, técnico do Flamengo: \'...\'").',
                'Se não houver fala direta nas frases, deixe "citacoes" vazio: não parafraseie.',
                'Preencha "dados" com os números do jogo em descricao/valor/fonte',
                '(ex.: posse de bola | 60% | ge). Não repita em "dados" o que já é fato.',
                'Preencha "links" com as URLs das fontes que sustentam os fatos.',
                'Se um dado do jogo não estiver nas frases, não invente: registre a lacuna.',
              ]
            : []),
          ...(precisaTabela
            ? [
                'Esta pauta envolve classificação: pontos, posição e saldo de gols devem vir',
                'da classificação atualizada entre as fontes (tabela oficial quando presente).',
                'Notícia publicada dias atrás traz a pontuação da rodada anterior — descarte',
                'esse número, mesmo que ele apareça em mais de uma matéria.',
                'Registre em fatos SEPARADOS os pontos e a posição do Flamengo e do vice-líder',
                '(com o nome do clube), sempre pela tabela oficial: sem o número do rival não',
                'é possível calcular a diferença de pontos.',
                'Se as fontes citarem adversários diferentes como "próximo", vale o jogo com',
                'a data mais próxima de hoje — a agenda entre as fontes traz essa data.',
                'Sem data confirmada, não inclua o fato.',
              ]
            : []),
          ...(pauta.formato === 'reportagem'
            ? [
                'Reportagem é apuração documental, não prévia: levante fatos de veículos',
                'diferentes, não só da primeira matéria do texto. Números, datas e falas',
                'de uma fonte só não sustentam o formato; um fato repetido em duas matérias',
                'é um fato, não dois.',
                'Aproveite o material: cada resultado, número, data, desfalque, declaração e',
                'passagem da campanha é um fato próprio, não um resumo do parágrafo. Use os',
                'fatos que as frases sustentarem, até o limite, sem repetir o mesmo dado.',
              ]
            : []),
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
                  : [
                      'Em pre_jogo, além do serviço, levante como fatos SEPARADOS:',
                      'campanha recente das duas equipes (últimos resultados), desfalques',
                      'confirmados, provável escalação, arbitragem quando oficialmente',
                      'divulgada e o que a partida vale na competição. A prévia tem',
                      '600–780 palavras: sem esses fatos o texto repete a mesma tese.',
                      'Cada fato precisa de frase de apoio própria — não repita o mesmo',
                      'dado em dois fatos. Desfalque de notícia antiga pode já ter voltado:',
                      'vale a informação mais recente.',
                    ]),
              ]
            : []),
          'Exemplo de saída (JSON):\n' + EXEMPLO_DOSSIE,        ].join('\n'),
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
          'REGRAS OBRIGATÓRIAS DO REPOSITÓRIO — leia antes de extrair:',
          diretrizes.texto,
          '',
          'CHECKLIST DE CONFORMIDADE:',
          diretrizes.checklist,
        ].join('\n'),
      },
    ],
  });

  const fatos: Fato[] = [];

  const preservarOrdem =
    pauta.formato === 'pre_jogo' ||
    pauta.formato === 'onde_assistir' ||
    pauta.formato === 'pos_jogo';
  // Reportagem: as fontes que a extração única ignorou recebem uma passada
  // própria. Sem isso, o dossiê de 900 palavras nasce de duas matérias.
  let fatosCrus = data.fatos;
  if (pauta.formato === 'reportagem') {
    try {
      fatosCrus = await complementarFatos(
        data.fatos,
        blocos,
        pauta,
        5,
        limiteFatos,
        diretrizes.checklist,
      );
    } catch (erro) {
      console.log(`[pesquisador2] passada por fonte abortada: ${String(erro).slice(0, 160)}`);
    }
  }
  const fatosDoModelo = diversificarFatos(fatosCrus, blocos, limiteFatos, preservarOrdem);
  if (fatosDoModelo.length < fatosCrus.length) {
    console.log(
      `[pesquisador2] seleção mantém ${fatosDoModelo.length} de ${fatosCrus.length} fato(s) ` +
        '(limite do dossiê)',
    );
  }

  for (const f of fatosDoModelo) {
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

    // Prévia e serviço: dado do evento (data, horário, local, transmissão,
    // arbitragem) precisa vir da página do próprio confronto. Sem isso, uma
    // rodada antiga que só fala do Flamengo "confirma" o canal do outro jogo.
    // Escalação e desfalque ficam de fora: a nota do clube sobre seu elenco
    // cita só um time e ainda assim é a fonte correta para a prévia.
    if (pauta.formato === 'pre_jogo' || pauta.formato === 'onde_assistir') {
      const evento =
        /\b(data|hor[áa]rio|est[áa]dio|local|transmiss[ãa]o|onde assistir|arbitragem|[áa]rbitro|ingressos)\b/i.test(
          f.descricao,
        );
      const times = termos.slice(0, 2).map((termo) => normalizarParaBusca(termo)).filter(Boolean);
      if (evento && times.length === 2) {
        const citados = fontes.filter((fonte) => {
          const contexto = normalizarParaBusca(
            `${fonte.titulo ?? ''} ${fonte.url} ${fonte.quote ?? ''}`,
          );
          return times.every((time) => contexto.includes(time));
        });
        if (citados.length === 0) {
          console.log(
            `[pesquisador2] fato de evento fora da página do confronto descartado: ` +
              f.descricao.slice(0, 80),
          );
          continue;
        }
      }
    }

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

  // Citação, dado e link precisam existir no texto lido: o modelo pode
  // parafrasear ou inventar, e o Jornalista usaria isso como fala de fonte.
  const textoDosBlocos = normalizarParaBusca(blocos.map((b) => b.frase).join(' '));
  const urlsDosBlocos = new Set(blocos.map((b) => b.url));

  const citacoesDoModelo = data.citacoes.filter((citacao) => {
    const normalizada = normalizarParaBusca(citacao);
    return normalizada.length >= 20 && textoDosBlocos.includes(normalizada);
  });
  const citacoes = [...new Set([...citacoesDoModelo, ...citacoesLiterais(blocos)])];
  const dados = data.dados.filter((dado) => {
    const normalizado = normalizarParaBusca(dado.valor);
    return normalizado.length > 0 && textoDosBlocos.includes(normalizado);
  });
  const links = [
    ...new Set([
      ...data.links.filter((link) => urlsDosBlocos.has(link)),
      // O modelo nunca vê as URLs (só títulos); o link útil vem do fato.
      ...fatos.flatMap((fato) => fato.fontes.map((fonte) => fonte.url)),
    ]),
  ].slice(0, 12);

  if (data.citacoes.length !== citacoesDoModelo.length) {
    console.log(
      `[pesquisador2] ${data.citacoes.length - citacoesDoModelo.length} citação(ões) sem trecho de apoio descartada(s)`,
    );
  }
  if (data.dados.length !== dados.length) {
    console.log(
      `[pesquisador2] ${data.dados.length - dados.length} dado(s) sem trecho de apoio descartado(s)`,
    );
  }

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
    citacoes,
    dados,
    contextoHistorico: contexto,
    entidades: data.entidades,
    links,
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
