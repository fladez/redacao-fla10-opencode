import type { Dossie, Draft, Fato, Pauta } from '@newsroom/types';
import { FORMATOS } from './formatos';

export interface Problema {
  tipo: 'gramatica' | 'ortografia' | 'repeticao' | 'redundancia' | 'formatacao' | 'consistencia_fato' | 'tom';
  trecho: string;
  sugestao: string;
}

const TAGS_PROIBIDAS = ['h1', 'h2', 'p', 'div', 'span', 'ul', 'ol', 'li', 'table', 'blockquote'];

function textoPlano(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Palavras funcionais que não indicam conteúdo novo em um parágrafo. */
const STOPWORDS_CONTEUDO = new Set([
  'que', 'para', 'com', 'como', 'mais', 'muito', 'pelo', 'pela', 'pelos', 'pelas',
  'nosso', 'nossa', 'entre', 'sobre', 'depois', 'antes', 'ainda', 'tambem', 'entao',
  'assim', 'isso', 'isto', 'esse', 'essa', 'este', 'esta', 'desse', 'desta', 'disso',
  'aquilo', 'seu', 'sua', 'seus', 'suas', 'foram', 'seria', 'estava', 'estavam',
  'sendo', 'porque', 'enquanto', 'durante', 'segundo', 'contra', 'desde', 'apos',
  'atraves', 'podendo', 'devem', 'podem', 'deve', 'apenas', 'cada', 'todo', 'toda',
  'todos', 'todas', 'agora', 'hoje', 'ontem', 'sempre', 'nunca', 'mesmo', 'mesma',
  'outro', 'outra', 'outros', 'outras', 'quais', 'qualquer', 'nenhum', 'nenhuma',
]);

function contarPalavras(texto: string): number {
  const limpo = textoPlano(texto);
  return limpo ? limpo.split(/\s+/).length : 0;
}

function paragrafos(corpo: string): string[] {
  return corpo
    .split(/<br\s*\/?>\s*<br\s*\/?>/i)
    .map((p) => p.trim())
    .filter(Boolean);
}

function frases(texto: string): string[] {
  return textoPlano(texto)
    .split(/(?<=[.!?])\s+/)
    .map((f) => f.trim())
    .filter((f) => f.length > 0);
}

/** Estrutura HTML no padrão Fla10: <h3> + <br>, parágrafos fechados com <br><br>. */
export function verificarFormatacao(corpo: string): Problema[] {
  const problemas: Problema[] = [];

  for (const tag of TAGS_PROIBIDAS) {
    const ocorrencia = corpo.match(new RegExp(`<${tag}[^>]*>[\\s\\S]*?</${tag}>|<${tag}[^>]*>`, 'i'));
    if (ocorrencia) {
      problemas.push({
        tipo: 'formatacao',
        trecho: ocorrencia[0].slice(0, 80),
        sugestao: `Remover <${tag}>: o padrão Fla10 usa apenas <h3>, <b>/<i>, <br> e <br><br>.`,
      });
    }
  }

  const h3SemBr = corpo.match(/<h3[^>]*>[\s\S]*?<\/h3>(?!\s*<br\s*\/?>)/i);
  if (h3SemBr) {
    problemas.push({
      tipo: 'formatacao',
      trecho: h3SemBr[0].slice(0, 80),
      sugestao: 'Inserir um <br> imediatamente após o </h3>.',
    });
  }

  const h3Vazio = corpo.match(/<h3[^>]*>\s*<\/h3>/i);
  if (h3Vazio) {
    problemas.push({
      tipo: 'formatacao',
      trecho: h3Vazio[0],
      sugestao: 'Remover subtítulo vazio.',
    });
  }

  if (/<br\s*\/?>\s*<br\s*\/?>\s*<br\s*\/?>/i.test(corpo)) {
    problemas.push({
      tipo: 'formatacao',
      trecho: '<br><br><br>',
      sugestao: 'Usar no máximo <br><br> entre parágrafos.',
    });
  }

  if (!/<br\s*\/?>\s*<br\s*\/?>\s*$/i.test(corpo.trim())) {
    problemas.push({
      tipo: 'formatacao',
      trecho: corpo.trim().slice(-60),
      sugestao: 'Encerrar o corpo com <br><br>.',
    });
  }

  return problemas;
}

/** Correções de formatação que não dependem de julgamento editorial. */
/** Remove seções que são campos do pacote, não partes da matéria. */
function removerSecoesDePacote(texto: string): string {
  return texto
    .replace(
      /<h[1-6][^>]*>\s*(?:resumo\s+para\s+ia|resumo\s+para\s+a\s+ia|pacote\s+seo|seo)\s*<\/h[1-6]>\s*(?:<br\s*\/?>)*[\s\S]*?(?=<h[1-6][^>]*>|$)/gi,
      '',
    )
    .trim();
}

export function normalizarFormatacao(corpo: string): string {
  let texto = removerSecoesDePacote(corpo)
    .replace(/<h[12](\s[^>]*)?>/gi, '<h3>')
    .replace(/<\/h[12]>/gi, '</h3>')
    .replace(/<p(\s[^>]*)?>/gi, '')
    .replace(/<\/p>/gi, '<br><br>')
    .replace(/<div(\s[^>]*)?>/gi, '')
    .replace(/<\/div>/gi, '')
    .replace(/<strong>/gi, '<b>')
    .replace(/<\/strong>/gi, '</b>')
    .replace(/<em>/gi, '<i>')
    .replace(/<\/em>/gi, '</i>')
    .replace(/<h3[^>]*>\s*<h3[^>]*>/gi, '<h3>')
    // Subtítulo emitido duas vezes seguidas (vício comum do modelo).
    .replace(
      /(<h3[^>]*>([\s\S]*?)<\/h3>\s*(?:<br\s*\/?>)+)\s*<h3[^>]*>\s*\2\s*<\/h3>\s*(?:<br\s*\/?>)+/gi,
      '$1',
    )
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>\s*<br\s*\/?>\s*<\/h3>/gi, '<h3>$1</h3><br>')
    .replace(/<\/h3>\s*<\/h3>/gi, '</h3>')
    // Um único <br> depois do subtítulo; o parágrafo que vem depois já fecha
    // com <br><br>. Sem isso o modelo entrega </h3><br><br> e a checagem reprova.
    .replace(/(<\/h3>)\s*(?:<br\s*\/?>\s*){2,}/gi, '$1<br>')
    .replace(/(<br\s*\/?>[\s]*){3,}/gi, '<br><br>')
    .replace(/[ \t]+\n/g, '\n')
    .trim();

  // Um <br> obrigatório depois de cada subtítulo.
  texto = texto.replace(/<h3([^>]*)>([\s\S]*?)<\/h3>\s*(?!<br)/gi, '<h3$1>$2</h3><br>');

  if (!/<br\s*\/?>\s*<br\s*\/?>\s*$/i.test(texto)) texto += '<br><br>';

  return texto;
}

/** Repetições e redundâncias: frases duplicadas, blocos de palavras e aberturas iguais. */
export function verificarRepeticoes(corpo: string): Problema[] {
  const problemas: Problema[] = [];
  const lista = frases(corpo);

  const vistas = new Map<string, string>();
  for (const frase of lista) {
    const chave = normalizar(frase);
    if (chave.length < 30) continue;
    if (vistas.has(chave)) {
      problemas.push({
        tipo: 'repeticao',
        trecho: frase.slice(0, 90),
        sugestao: 'Frase repetida no texto: remover ou reescrever a segunda ocorrência.',
      });
    } else {
      vistas.set(chave, frase);
    }
  }

  // Blocos de 7 palavras que se repetem (redundância sem frase idêntica).
  const contagem = new Map<string, number>();
  for (const frase of lista) {
    const palavras = normalizar(frase).split(' ').filter(Boolean);
    for (let i = 0; i + 7 <= palavras.length; i++) {
      const bloco = palavras.slice(i, i + 7).join(' ');
      contagem.set(bloco, (contagem.get(bloco) ?? 0) + 1);
    }
  }
  const repetidos: string[] = [];
  const candidatos = [...contagem.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1]);

  for (const [bloco, n] of candidatos) {
    const palavras = new Set(bloco.split(' '));
    // Janelas deslizantes do mesmo trecho não são problemas distintos.
    const sobreposto = repetidos.some((ja) => {
      const outra = new Set(ja.split(' '));
      const comuns = [...palavras].filter((w) => outra.has(w)).length;
      return comuns / Math.max(palavras.size, outra.size) > 0.6;
    });
    if (sobreposto) continue;

    repetidos.push(bloco);
    problemas.push({
      tipo: 'redundancia',
      trecho: bloco,
      sugestao: `Expressão repetida ${n}×: variar a formulação ou cortar a repetição.`,
    });
    if (repetidos.length >= 4) break;
  }

  // Parágrafos que começam igual (tique de escrita).
  const aberturas = new Map<string, number>();
  for (const p of paragrafos(corpo)) {
    const inicio = normalizar(textoPlano(p)).split(' ').slice(0, 3).join(' ');
    if (inicio.split(' ').length < 3) continue;
    aberturas.set(inicio, (aberturas.get(inicio) ?? 0) + 1);
  }
  for (const [inicio, n] of aberturas) {
    if (n >= 3) {
      problemas.push({
        tipo: 'tom',
        trecho: inicio,
        sugestao: `${n} parágrafos começam com "${inicio}": variar as aberturas.`,
      });
    }
  }

  // O mesmo dado numérico em três seções diferentes: a matéria repete a
  // contagem em vez de avançar (pontos em toda seção, gols em toda seção).
  const secoes = corpo
    .split(/<h3[^>]*>[\s\S]*?<\/h3>/i)
    .slice(1)
    .map((secao) => normalizar(textoPlano(secao)))
    .filter(Boolean);
  if (secoes.length >= 3) {
    const dados = new Map<string, number>();
    for (const secao of secoes) {
      const naSecao = new Set(
        [
          ...secao.matchAll(
            /\b(?:\d{1,3}(?:\.\d{3})?|um|dois|três|tres|quatro|cinco|seis)\s+(?:gols?|pontos?|minutos?|jogos?|partidas?|vitórias?|vitorias?|empates?)\b/g,
          ),
        ].map((m) => m[0]),
      );
      for (const dado of naSecao) dados.set(dado, (dados.get(dado) ?? 0) + 1);
    }
    const dadosRepetidos = [...dados.entries()]
      .filter(([, n]) => n >= 3)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
    for (const [dado, n] of dadosRepetidos) {
      problemas.push({
        tipo: 'redundancia',
        trecho: dado,
        sugestao: `"${dado}" aparece em ${n} seções: manter o dado na seção que o analisa e cortar as outras menções.`,
      });
    }
  }

  // Parágrafo sem informação nova: todas as palavras de conteúdo já apareceram
  // antes e não há número novo. É padding, não análise.
  const conteudoVisto = new Set<string>();
  const numerosVistos = new Set<string>();
  const paragrafosLista = paragrafos(corpo);
  for (let i = 0; i < paragrafosLista.length; i++) {
    const puro = normalizar(textoPlano(paragrafosLista[i]));
    const palavras = puro.split(' ').filter((w) => w.length > 4 && !STOPWORDS_CONTEUDO.has(w));
    const numeros = (puro.match(/\d[\d.,]*/g) ?? []).map((n) => n.replace(/\D/g, ''));

    if (i > 0 && palavras.length >= 12) {
      const antigas = palavras.filter((w) => conteudoVisto.has(w)).length;
      const numerosNovos = numeros.filter((n) => !numerosVistos.has(n)).length;
      if (antigas / palavras.length >= 0.9 && numerosNovos === 0) {
        problemas.push({
          tipo: 'redundancia',
          trecho: textoPlano(paragrafosLista[i]).slice(0, 90),
          sugestao:
            'Parágrafo sem informação nova (repete o que já foi dito e não traz número novo): ' +
            'cortar ou substituir por um fato do dossiê que ainda não apareceu.',
        });
      }
    }
    for (const w of palavras) conteudoVisto.add(w);
    for (const n of numeros) numerosVistos.add(n);
  }

  // Fechamento que repete a abertura.
  const blocos = paragrafos(corpo);
  if (blocos.length >= 4) {
    const primeiro = new Set(normalizar(textoPlano(blocos[0])).split(' ').filter((w) => w.length > 3));
    const ultimo = normalizar(textoPlano(blocos[blocos.length - 1]))
      .split(' ')
      .filter((w) => w.length > 3);
    if (ultimo.length > 8) {
      const comuns = ultimo.filter((w) => primeiro.has(w)).length;
      if (comuns / ultimo.length > 0.75) {
        problemas.push({
          tipo: 'redundancia',
          trecho: textoPlano(blocos[blocos.length - 1]).slice(0, 90),
          sugestao: 'O fechamento repete a abertura: encerrar com informação nova.',
        });
      }
    }
  }

  return problemas;
}

/** Faixa de palavras declarada para o formato, quando existir. */
export function faixaPalavras(extensao?: string): { min: number; max: number } | null {
  if (!extensao) return null;
  // "2.200–2.700 palavras" → [2200, 2700]
  const numeros = (extensao.match(/\d{1,3}(?:\.\d{3})+|\d+/g) ?? []).map((n) =>
    Number(n.replace(/\./g, '')),
  );
  if (numeros.length < 2) return null;
  return { min: Math.min(...numeros), max: Math.max(...numeros) };
}

/** Quanto um fato, uma citação ou um dado rendem de texto sem repetição. */
const PALAVRAS_POR_FATO = 110;
const PALAVRAS_POR_CITACAO = 45;
const PALAVRAS_POR_DADO = 35;
const PALAVRAS_MINIMAS = 250;

/**
 * Quanto texto o dossiê consegue sustentar.
 *
 * Um fato bem apurado rende um parágrafo (afirmação, mecanismo, consequência).
 * Insistir além disso não produz apuração: produz repetição, que é justamente
 * o vício de dossiê magro.
 */
export function capacidadeDoDossie(dossie: Pick<Dossie, 'fatos' | 'citacoes' | 'dados'>): number {
  const aproveitaveis = dossie.fatos.filter(
    (f) => f.categoria !== 'hipotese' && f.categoria !== 'nao_confirmada',
  );
  return (
    aproveitaveis.length * PALAVRAS_POR_FATO +
    dossie.citacoes.length * PALAVRAS_POR_CITACAO +
    dossie.dados.length * PALAVRAS_POR_DADO
  );
}

/**
 * Faixa do formato ajustada ao dossiê.
 *
 * Com dossiê suficiente, vale a extensão editorial do formato. Com dossiê
 * magro, o alvo cai para o que os fatos sustentam — melhor uma matéria mais
 * curta do que 2.200 palavras repetindo oito fatos.
 */
export function faixaDoDossie(
  extensao: string | undefined,
  dossie?: Pick<Dossie, 'fatos' | 'citacoes' | 'dados'>,
): { min: number; max: number; capacidade: number; limitada: boolean } | null {
  const faixa = faixaPalavras(extensao);
  if (!faixa) return null;

  const capacidade = dossie ? capacidadeDoDossie(dossie) : Number.POSITIVE_INFINITY;
  if (!dossie || capacidade >= faixa.min) {
    return { ...faixa, capacidade, limitada: false };
  }

  const min = Math.max(PALAVRAS_MINIMAS, Math.floor(capacidade * 0.75));
  const max = Math.max(min + 120, Math.min(faixa.max, Math.ceil(capacidade * 1.1)));
  return { min, max, capacidade, limitada: true };
}

/** Tamanho previsto para o formato, considerando o que o dossiê sustenta. */
export function verificarTamanho(
  corpo: string,
  formato: Draft['formato'],
  dossie?: Pick<Dossie, 'fatos' | 'citacoes' | 'dados'>,
): Problema[] {
  const faixa = faixaDoDossie(FORMATOS[formato]?.extensao, dossie);
  if (!faixa) return [];

  const { min, max, limitada } = faixa;
  const palavras = contarPalavras(corpo);
  const referencia = limitada
    ? `o dossiê sustenta ${min}–${max} palavras`
    : `previsto ${min}–${max}`;

  if (palavras < min) {
    return [
      {
        tipo: 'formatacao',
        trecho: `${palavras} palavras`,
        sugestao: `Abaixo do previsto (${referencia}): desenvolver o texto com apuração, não com repetição.`,
      },
    ];
  }
  if (palavras > max * 1.15) {
    return [
      {
        tipo: 'formatacao',
        trecho: `${palavras} palavras`,
        sugestao: limitada
          ? `Acima do que o dossiê sustenta (${min}–${max}): enxugar a repetição em vez de esticar o texto.`
          : `Acima do previsto (${min}–${max}): enxugar o texto.`,
      },
    ];
  }
  return [];
}

/** Título, subtítulo, resumo e SEO dentro dos limites de exibição. */
export function verificarMetadados(draft: Draft): Problema[] {
  const problemas: Problema[] = [];
  const titulo = draft.titulo.trim();
  const subtitulo = draft.subtitulo.trim();
  const meta = draft.seo?.metaDescription?.trim() ?? '';
  const resumo = draft.resumoParaIa.trim();

  if (titulo.length > 65) {
    problemas.push({
      tipo: 'formatacao',
      trecho: titulo.slice(0, 70),
      sugestao: `Título com ${titulo.length} caracteres: cortar para até 65.`,
    });
  }
  if (subtitulo.length > 180) {
    problemas.push({
      tipo: 'formatacao',
      trecho: subtitulo.slice(0, 70),
      sugestao: `Subtítulo com ${subtitulo.length} caracteres: cortar para até 180.`,
    });
  }
  if (meta && (meta.length < 110 || meta.length > 165)) {
    problemas.push({
      tipo: 'formatacao',
      trecho: meta.slice(0, 70),
      sugestao: `Meta description com ${meta.length} caracteres: ajustar para 120–160.`,
    });
  }
  if (resumo.length < 80) {
    problemas.push({
      tipo: 'formatacao',
      trecho: resumo.slice(0, 70),
      sugestao: 'Resumo para IA muito curto: explicar o fato principal em 2–3 frases.',
    });
  }

  const palavraChave = draft.seo?.palavraChavePrincipal?.trim().toLowerCase();
  if (palavraChave) {
    const alvo = normalizar(`${titulo} ${subtitulo}`);
    const faltando = palavraChave
      .split(/\s+/)
      .map((w) => normalizar(w))
      .filter((w) => w.length > 2 && !alvo.includes(w));
    if (faltando.length > 0) {
      problemas.push({
        tipo: 'formatacao',
        trecho: palavraChave,
        sugestao: `Palavra-chave ausente no título/subtítulo: faltam "${faltando.join('", "')}".`,
      });
    }
  }

  return problemas;
}

/** Palavras sem valor de busca quando é preciso derivar a palavra-chave do título. */
const PALAVRAS_VAZIAS = new Set([
  'a', 'o', 'as', 'os', 'e', 'ou', 'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na',
  'nos', 'nas', 'ao', 'aos', 'para', 'com', 'sem', 'por', 'sobre', 'entre', 'como',
  'mais', 'menos', 'apos', 'ainda', 'onde', 'quando', 'porque', 'pelo', 'pela',
  'pelos', 'pelas', 'este', 'esta', 'esse', 'essa', 'isso', 'aquele', 'aquela',
  'seu', 'sua', 'seus', 'suas', 'nao', 'sim', 'uma', 'uns', 'umas',
]);

/**
 * Mantém a palavra-chave coerente com o título final. Se o revisor encurtou o
 * título e algum termo da palavra-chave desapareceu, o termo é descartado; se
 * sobrar pouco, a palavra-chave é derivada do próprio título.
 */
export function ajustarPalavraChave(
  palavraChave: string,
  titulo: string,
  subtitulo: string,
): string {
  const alvo = new Set(normalizar(`${titulo} ${subtitulo}`).split(' ').filter(Boolean));
  const partes = palavraChave.trim().split(/\s+/).filter(Boolean);

  const mantidas = partes.filter((parte) => {
    const termo = normalizar(parte);
    if (PALAVRAS_VAZIAS.has(termo)) return false;
    return termo.length <= 2 || alvo.has(termo);
  });
  if (mantidas.length >= 2 || (mantidas.length === 1 && partes.length === 1)) {
    return mantidas.join(' ').replace(/[.,;:!?]+$/, '');
  }

  const derivadas = normalizar(titulo)
    .split(' ')
    .filter((w) => w.length > 3 && !PALAVRAS_VAZIAS.has(w));
  const derivada = derivadas.slice(0, 4).join(' ');
  return derivada || palavraChave;
}

/**
 * Discurso sobre o próprio dossiê no lugar da apuração do fato.
 * Uma única menção ao "material disponível" já é meta-discurso; expressões
 * fracas (o clube não informa) só contam quando dominam o texto.
 */
const EXPRESSOES_META_FORTES = [
  'o dossie',
  'o material fornecido',
  'o material disponivel',
  'as fontes fornecidas',
  'as fontes disponiveis',
  'os dados disponiveis',
  'nao foi possivel apurar',
  // Hesitação de apuração que vaza para o texto: o leitor quer o fato, não o
  // grau de confiança com que ele foi classificado.
  'atribuido ao clube',
  'atribuida ao clube',
  'dado atribuido',
  'nao ha informacao confirmada',
  'sem antecipar quem',
  'eventuais vagas',
  'informacao confirmada',
  'condicao confirmada',
  'dado confirmado',
  'o que se confirma',
  'nao e necessario atribuir',
  'nao pode ser tratado como',
  'nao pode ser tratada como',
  // Frase que explica ao leitor o que o texto NÃO faz com a apuração: é
  // comentário editorial sobre o próprio material, não fato de jogo.
  'nao depende de atribuir',
  'nao exige que',
  'sem exigir que',
  'sem antecipar',
  'o ponto confirmado',
  'caracteristicas que nao estao estabelecidas',
  'fatores verificaveis',
  // Frases de preenchimento: falam do que o jogo não decide em vez de narrar.
  'sem tratar',
  'sem que seja necessario',
  'sera definido em campo',
  'nao determina o que',
  'a forma como cada equipe',
  'conhecida com a bola rolando',
  'sem necessidade de',
  'nao autorizam',
  'sem atribuir ao',
  'nao deve ser confundido',
  'sem alterar o dado',
  'compõem o quadro',
  'sem que isso determine',
  'sem que o jogo dependa',
  'nao se confunde',
  'o dado nao substitui',
];

const EXPRESSOES_META_FRACAS = ['nao informa', 'nao especifica'];

function contarOcorrencias(texto: string, expressao: string): number {
  let total = 0;
  let posicao = texto.indexOf(expressao);
  while (posicao !== -1) {
    total++;
    posicao = texto.indexOf(expressao, posicao + expressao.length);
  }
  return total;
}

/**
 * Expressões de meta-discurso encontradas no texto (vazio quando não há).
 * Uma única menção ao "material disponível" já é meta-discurso; expressões
 * fracas (o clube não informa) só contam quando dominam o texto.
 */
export function discursoMetaNoTexto(corpo: string): string[] {
  const base = normalizar(textoPlano(corpo));
  const fortes = EXPRESSOES_META_FORTES.filter((expressao) => base.includes(expressao));
  const fracas = EXPRESSOES_META_FRACAS.reduce(
    (total, expressao) => total + contarOcorrencias(base, expressao),
    0,
  );
  return [...fortes, ...(fracas >= 3 ? [`menções a informação ausente (${fracas}x)`] : [])];
}

function verificarDiscursoMeta(corpo: string): Problema[] {
  const encontradas = discursoMetaNoTexto(corpo);
  if (encontradas.length === 0) return [];

  return [
    {
      tipo: 'consistencia_fato',
      trecho: encontradas.join('; '),
      sugestao:
        'O texto comenta o dossiê e as lacunas da apuração em vez de narrar o fato: ' +
        'reescrever a matéria a partir dos fatos apurados.',
    },
  ];
}

/** Um nome que aparece como fora e como provável titular é erro factual. */
const CONTEXTO_FORA =
  /\b(desfalca|desfalques|fora|suspenso|suspensa|les[ãa]o|n[ãa]o viajou|n[ãa]o contar[áa]|ausente|impedido)\b/i;
const CONTEXTO_ESCALACAO =
  /\b(prov[áa]vel escala[çc][ãa]o|escala[çc][ãa]o prov[áa]vel|prov[áa]veis|aparecem na prov[áa]vel|time prov[áa]vel|escala[çc][ãa]o divulgada)\b/i;
const NOMES_RUIDO = new Set([
  'o', 'os', 'a', 'as', 'no', 'na', 'nos', 'nas', 'pelo', 'pela', 'com', 'sem',
  'segundo', 'ja', 'apos', 'entre', 'para', 'como', 'que', 'ele', 'ela', 'esses',
  'essas', 'este', 'esta', 'flamengo', 'coritiba', 'coxa', 'rubro negro',
  'brasileirao', 'campeonato', 'serie a', 'couto pereira', 'estadio', 'curitiba',
  'nubank parque', 'maracana', 'rodada', 'titulo', 'conmebol', 'libertadores',
]);

function nomesDaFrase(frase: string): string[] {
  return [
    ...frase.matchAll(/\b[A-ZÀ-Ý][a-zà-ÿ]+(?:\s+[A-ZÀ-Ý][a-zà-ÿ]+){0,2}\b/g),
  ]
    .map((encontrado) => encontrado[0].trim())
    .filter((nome) => !NOMES_RUIDO.has(normalizar(nome)));
}

export function conflitoEscalacaoDesfalque(corpo: string): string[] {
  const fora = new Set<string>();
  const escalacao = new Set<string>();
  for (const frase of frases(corpo)) {
    const nomes = nomesDaFrase(frase);
    if (CONTEXTO_FORA.test(frase)) {
      for (const nome of nomes) fora.add(normalizar(nome));
    }
    if (CONTEXTO_ESCALACAO.test(frase)) {
      for (const nome of nomes) escalacao.add(normalizar(nome));
    }
  }
  return [...fora].filter((nome) => escalacao.has(nome));
}

function verificarConflitoEscalacaoDesfalque(corpo: string): Problema[] {
  const conflitos = conflitoEscalacaoDesfalque(corpo);
  if (conflitos.length === 0) return [];

  return [
    {
      tipo: 'consistencia_fato',
      trecho: conflitos.join(', '),
      sugestao:
        'O mesmo jogador aparece como desfalque e como provável titular: retirar o nome ' +
        'da lista de prováveis (ou da lista de ausências) e manter o restante.',
    },
  ];
}

/** O resumo para IA é um campo separado; não pode virar seção da matéria. */
function verificarResumoNoCorpo(corpo: string): Problema[] {
  const titulos = [...corpo.matchAll(/<h3[^>]*>(.*?)<\/h3>/gi)].map((m) =>
    normalizar(textoPlano(m[1])),
  );
  const temTitulo = titulos.some((titulo) => /^resumo( para ia)?$/.test(titulo));
  const paragrafo = /^\s*(?:<[^>]+>\s*)*(?:<strong>|<b>)?\s*resumo\s+para\s+ia\s*[:\-–]/i.test(
    corpo,
  );
  if (!temTitulo && !paragrafo) return [];

  return [
    {
      tipo: 'formatacao',
      trecho: paragrafo ? 'Resumo para IA:' : '<h3>Resumo para IA</h3>',
      sugestao:
        'Remover o resumo do corpo: ele é um campo separado (resumoParaIa) e não uma seção da matéria.',
    },
  ];
}

/**
 * Remove o resumo para IA que o Revisor às vezes cola no topo do corpo.
 * O texto continua no campo `resumoParaIa`; no corpo ele duplicaria a matéria.
 */
export function removerResumoDoCorpo(corpo: string): { corpo: string; removido: boolean } {
  let resultado = corpo;

  const secao = /<h3[^>]*>\s*(?:<[^>]+>\s*)*resumo(?:\s+para\s+ia)?\s*(?:<\/[^>]+>\s*)*<\/h3>[\s\S]*?(?=<h3|$)/i;
  if (secao.test(resultado)) resultado = resultado.replace(secao, '');

  const paragrafo = /^\s*(?:<[^>]+>\s*)*(?:<strong>|<b>)?\s*resumo\s+para\s+ia\s*[:\-–]\s*[\s\S]*?(?:<br\s*\/?>\s*<br\s*\/?>|<\/p>|$)/i;
  if (paragrafo.test(resultado)) resultado = resultado.replace(paragrafo, '');

  const limpo = resultado.trim();
  return { corpo: limpo, removido: limpo !== corpo.trim() };
}

/** Formatos de jogo que exigem ficha técnica no pacote final. */
const FORMATOS_COM_FICHA = new Set(['onde_assistir', 'pre_jogo', 'pos_jogo']);
export function verificarFichaTecnica(
  corpo: string,
  formato: Draft['formato'],
  draft: Pick<Draft, 'fichaTecnica'>,
): Problema[] {
  if (!FORMATOS_COM_FICHA.has(formato)) return [];

  const problemas: Problema[] = [];
  const ficha = draft.fichaTecnica;
  const preenchida =
    !!ficha &&
    Object.values(ficha).some(
      (valor) => typeof valor === 'string' && valor.trim().length > 0,
    );

  if (!preenchida) {
    problemas.push({
      tipo: 'formatacao',
      trecho: 'Ficha técnica ausente',
      sugestao:
        `Preencher a fichaTecnica do jogo (partida, data, estádio e competição): ` +
        `o formato ${formato} exige a ficha, mesmo mínima.`,
    });
  } else {
    const faltando: string[] = [];
    if (!ficha?.partida?.trim()) faltando.push('partida');
    if (!(ficha?.data?.trim() || ficha?.horario?.trim())) faltando.push('data/horário');
    if (!ficha?.estadio?.trim()) faltando.push('estádio');
    if (!ficha?.competicao?.trim()) faltando.push('competição');
    if (faltando.length > 0) {
      problemas.push({
        tipo: 'formatacao',
        trecho: `Ficha técnica incompleta: ${faltando.join(', ')}`,
        sugestao:
          'Completar a ficha com os dados do dossiê; se a data não estiver apurada, ' +
          'registrar a lacuna em vez de copiar a data da ficha da fonte sem conferir.',
      });
    }
  }

  // Pós-jogo sem os gols: o placar aparece, mas nenhum autor ou minuto.
  if (formato === 'pos_jogo') {
    const texto = textoPlano(corpo);
    const placar = texto.match(/\b(\d+)\s*a\s*(\d+)\b/);
    const comGols = placar && Number(placar[1]) + Number(placar[2]) > 0;
    const autores =
      /\b(?:gol|gols)\s+de\b|\bmarcou\b|\bmarcaram\b|\bautor(?:es)? do gol\b/i.test(texto) ||
      /\b(?:abriu o placar|empatou|virou|fez o (?:gol|segundo)|completou|cobrou|convertou)\b/i.test(
        texto,
      );
    const minutos = /\b\d{1,3}\s*(?:'|’|min(?:utos)?)\b/i.test(texto);
    if (comGols && !autores && !minutos) {
      problemas.push({
        tipo: 'formatacao',
        trecho: 'Cronologia do jogo ausente',
        sugestao:
          'Narrar os gols com autor e minuto: o pós-jogo não pode ficar só no ' +
          'impacto na tabela.',
      });
    }
  }

  return problemas;
}

/** Nomes que aparecem em fatos de gol sem serem o autor. */
const NOMES_QUE_NAO_SAO_AUTOR = new Set([
  'flamengo', 'coritiba', 'palmeiras', 'brasileirao', 'campeonato', 'estadio',
  'couto', 'pereira', 'curitiba', 'maracana', 'rio', 'janeiro', 'sao', 'paulo',
  'brasil', 'copa', 'libertadores', 'sul', 'americana', 'serie', 'rodada',
]);

const VERBO_DE_GOL =
  /\b(?:gol|gols|marcou|marcaram|empatou|virou|abriu o placar|fez o gol|converteu|descontou|anotou)\b/i;

/** Primeiro nome próprio do fato, que nos fatos de gol é o autor. */
function autorDoGol(descricao: string): string | null {
  if (!VERBO_DE_GOL.test(descricao)) return null;
  const nomes =
    descricao.match(
      /\b[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+(?:\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+)*/g,
    ) ?? [];
  for (const nome of nomes) {
    const primeiro = normalizar(nome).split(/\s+/)[0];
    if (NOMES_QUE_NAO_SAO_AUTOR.has(primeiro)) continue;
    return nome;
  }
  return null;
}

/**
 * Pós-jogo com 2 a 2 precisa narrar os quatro gols. A checagem de cronologia
 * só olhava se *algum* autor aparecia; assim, o gol de empate do Coritiba
 * podia sumir e o texto ainda passava. Aqui cada autor confirmado no dossiê
 * precisa estar no corpo.
 */
export function verificarCronologiaDoDossie(
  corpo: string,
  formato: Draft['formato'],
  dossie?: Pick<Dossie, 'fatos' | 'citacoes' | 'dados'>,
): Problema[] {
  if (formato !== 'pos_jogo' || !dossie) return [];
  const texto = normalizar(textoPlano(corpo));
  const vistos = new Set<string>();
  const faltando: string[] = [];

  for (const fato of dossie.fatos) {
    if (fato.categoria !== 'confirmada' && fato.categoria !== 'atribuida') continue;
    const autor = autorDoGol(fato.descricao);
    if (!autor) continue;
    const chave = normalizar(autor);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    if (!texto.includes(chave)) faltando.push(autor);
  }

  if (faltando.length === 0) return [];
  return [
    {
      tipo: 'consistencia_fato',
      trecho: `Gol de ${faltando.join(', ')} não narrado`,
      sugestao:
        'Narrar todos os gols confirmados no dossiê, com autor e momento do jogo; ' +
        'o placar não fecha se um dos gols fica de fora.',
    },
  ];
}

/** Números que identificam um fato; separador de milhar não conta ("68.545" = 68545). */
function numerosDe(texto: string): string[] {
  return (texto.match(/\d[\d.,]*\d|\d/g) ?? [])
    .map((numero) => numero.replace(/\D/g, ''))
    .filter((numero) => numero.length >= 2);
}

/**
 * Ano do evento trocado pela fonte.
 *
 * A ficha de uma cobertura de 29/11/2026 trazia "29 de novembro de 2025" e o
 * Jornalista copiou o ano errado para o lead e para a ficha técnica. A data de
 * publicação da fonte é de 2026; o ano do texto é que estava errado. Corrigimos
 * apenas o caso inequívoco: ano vizinho (referência ±1) e mês/dia a até 10 dias
 * da referência. Datas históricas (2019, 2024) ficam intactas.
 */
const MESES_NOME: Record<string, number> = {
  janeiro: 0, fevereiro: 1, marco: 2, abril: 3, maio: 4, junho: 5,
  julho: 6, agosto: 7, setembro: 8, outubro: 9, novembro: 10, dezembro: 11,
};

const DIAS_SEMANA = [
  'domingo', 'segunda-feira', 'terça-feira', 'quarta-feira',
  'quinta-feira', 'sexta-feira', 'sábado',
];

const DIAS_SEMANA_NUMERO: Record<string, number> = {
  domingo: 0, segunda: 1, 'segunda feira': 1, terca: 2, 'terca feira': 2,
  quarta: 3, 'quarta feira': 3, quinta: 4, 'quinta feira': 4,
  sexta: 5, 'sexta feira': 5, sabado: 6,
};

const DATA_EXTENSO_COM_DIA = new RegExp(
  `(?:\\b(domingo|segunda(?:-feira)?|terça(?:-feira)?|terca(?:-feira)?|` +
    `quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|s[áa]bado)\\b\\s*,?\\s*)?` +
    `\\b(\\d{1,2})\\s+de\\s+` +
    `(janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)` +
    `\\s+de\\s+(\\d{4})\\b`,
  'gi',
);

const DATA_NUMERICA = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;

export interface CorrecaoData {
  de: string;
  para: string;
}

export function corrigirAnoDoEvento(
  corpo: string,
  referencia: Date,
): { corpo: string; correcoes: CorrecaoData[] } {
  const ano = referencia.getUTCFullYear();
  const alvo = Date.UTC(ano, referencia.getUTCMonth(), referencia.getUTCDate());
  const limite = 10 * 86_400_000;
  const correcoes: CorrecaoData[] = [];

  const dentroDaJanela = (dia: number, mes: number): boolean => {
    if (mes < 0 || mes > 11 || dia < 1 || dia > 31) return false;
    return Math.abs(Date.UTC(ano, mes, dia) - alvo) <= limite;
  };

  let resultado = corpo.replace(
    DATA_EXTENSO_COM_DIA,
    (match, semana: string | undefined, dia: string, mesNome: string, anoTexto: string) => {
      const mes = MESES_NOME[normalizar(mesNome)];
      const anoNum = Number(anoTexto);
      if (mes === undefined || Math.abs(anoNum - ano) !== 1) return match;
      if (!dentroDaJanela(Number(dia), mes)) return match;

      const data = new Date(Date.UTC(ano, mes, Number(dia)));
      const diaSemanaCorreto = DIAS_SEMANA[data.getUTCDay()];
      const diaSemanaAtual = semana ? DIAS_SEMANA_NUMERO[normalizar(semana)] : undefined;
      const trocarDia = !!semana && diaSemanaAtual !== data.getUTCDay();
      const diaFinal = trocarDia ? diaSemanaCorreto : semana;
      const novo =
        (diaFinal ? `${diaFinal}${semana ? ', ' : ''}` : '') +
        `${dia} de ${mesNome} de ${ano}`;
      correcoes.push({ de: match, para: novo });
      return novo;
    },
  );

  resultado = resultado.replace(DATA_NUMERICA, (match, dia: string, mes: string, anoTexto: string) => {
    const mesNum = Number(mes) - 1;
    const anoNum = Number(anoTexto);
    if (Math.abs(anoNum - ano) !== 1) return match;
    if (!dentroDaJanela(Number(dia), mesNum)) return match;
    const novo = `${dia}/${mes}/${ano}`;
    correcoes.push({ de: match, para: novo });
    return novo;
  });

  return { corpo: resultado, correcoes };
}

/** A ficha técnica repete a data do corpo: corrige o ano nos dois lugares. */
export function corrigirAnoNaFicha(
  ficha: Draft['fichaTecnica'],
  referencia: Date,
): Draft['fichaTecnica'] {
  if (!ficha) return ficha;
  const corrigida = { ...ficha };
  for (const [chave, valor] of Object.entries(corrigida)) {
    if (typeof valor !== 'string') continue;
    const { corpo } = corrigirAnoDoEvento(valor, referencia);
    (corrigida as Record<string, string>)[chave] = corpo;
  }
  return corrigida;
}

/**
 * Fatos cujos números não aparecem no texto: apuração que ficou fora da matéria.
 * Fato sem número fica de fora da conta — não há como medir paráfrase.
 */
export function fatosNaoAproveitados(corpo: string, fatos: Fato[]): Fato[] {
  const numeros = new Set(numerosDe(textoPlano(corpo)));
  return fatos.filter((fato) => {
    const doFato = numerosDe(fato.descricao);
    if (doFato.length === 0) return false;
    return !doFato.some((numero) => numeros.has(numero));
  });
}

/** Citações do dossiê que não aparecem no texto (comparadas pelas primeiras palavras). */
export function citacoesNaoAproveitadas(corpo: string, citacoes: string[]): string[] {
  const texto = normalizar(textoPlano(corpo));
  return citacoes.filter((citacao) => {
    const inicio = normalizar(citacao).split(' ').slice(0, 6).join(' ');
    return inicio.split(' ').length >= 5 && !texto.includes(inicio);
  });
}

/**
 * Pós-jogo com dossiê rico e texto magro: fatos com números ignorados e nenhuma
 * citação usada. Não é erro factual; é matéria que desperdiça apuração.
 */
function verificarAproveitamento(
  corpo: string,
  formato: Draft['formato'],
  dossie?: Pick<Dossie, 'fatos' | 'citacoes' | 'dados'>,
): Problema[] {
  if (formato !== 'pos_jogo' || !dossie) return [];

  const confirmados = dossie.fatos.filter(
    (f) =>
      f.categoria === 'confirmada' ||
      f.categoria === 'contexto' ||
      f.categoria === 'atribuida',
  );
  const naoUsados = fatosNaoAproveitados(corpo, confirmados);
  const problemas: Problema[] = [];

  if (naoUsados.length >= 2) {
    problemas.push({
      tipo: 'formatacao',
      trecho: `${naoUsados.length} fatos do dossiê não usados`,
      sugestao:
        'Incorporar os fatos apurados que ficaram de fora: ' +
        naoUsados
          .slice(0, 3)
          .map((f) => f.descricao)
          .join(' / '),
    });
  }

  const citacoes = dossie.citacoes ?? [];
  if (citacoes.length > 0 && citacoesNaoAproveitadas(corpo, citacoes).length === citacoes.length) {
    problemas.push({
      tipo: 'formatacao',
      trecho: 'Citação disponível não aproveitada',
      sugestao: `Usar a citação com atribuição: "${citacoes[0].slice(0, 120)}"`,
    });
  }

  return problemas;
}

/** Todas as checagens automáticas de uma matéria. */
/** Ressalvas genéricas: comentam o que o dado não prova em vez de informar. */
const RESSALVAS_GENERICAS: Array<[RegExp, string]> = [
  [/\b(?:sem|nao) garant(?:e|em|ir)\b/, 'não garante'],
  [/\bnao (?:define|definem)\b/, 'não define'],
  [/\bnao (?:determina|determinam)\b/, 'não determina'],
  [/\b(?:sem que .{0,40}determine)\b/, 'sem que determine'],
  [/\bnao (?:substitui|substituem)\b/, 'não substitui'],
  [/\b(?:segue|permanece|continua) (?:aberta|em aberto)\b/, 'disputa segue aberta'],
  [/\bseguir[áa] dependendo\b/, 'seguirá dependendo'],
  [/\bdepender[áa] do que acontecer\b/, 'dependerá do que acontecer'],
  [/\bs[óo] o tempo dir[áa]\b/, 'só o tempo dirá'],
];

/**
 * Frases que não informam: comentam a apuração, fazem ressalva genérica ou
 * anunciam o óbvio. O prompt já as proíbe, mas o modelo as reintroduz; a
 * limpeza determinística garante que não cheguem ao Gate 2.
 */
const FRASES_DE_PREENCHIMENTO: RegExp[] = [
  /\b(?:o dossi[êe]|o material (?:fornecido|dispon[íi]vel)|as fontes (?:fornecidas|dispon[íi]veis)|os dados dispon[íi]veis)\b/i,
  /\b(?:n[ãa]o foi (?:informad[ao]|divulgad[ao])|n[ãa]o h[áa] (?:informa[çc][ãa]o|dados)|informa[çc][ãa]o confirmada|dado confirmado|condi[çc][ãa]o confirmada)\b/i,
  /\bsem antecipar\b/i,
  /\bn[ãa]o cabe (?:projetar|antecipar|tratar)\b/i,
  /\bn[ãa]o (?:define|definem|determina|determinam|explica|explicam)\b/i,
  /\bn[ãa]o (?:garante|garantem|substitui|substituem)\b/i,
  /\b(?:segue|permanece|continua) (?:aberta|em aberto)\b/i,
  /\bsem (?:transformar|tratar) [^.]{0,60} em previs[ãa]o\b/i,
  /\bn[ãa]o se confunde\b/i,
  /\bo dado n[ãa]o substitui\b/i,
  /\bsem que seja necess[áa]rio\b/i,
  /\bser[áa] definido em campo\b/i,
  /\bcomp[õo]em o quadro\b/i,
  /\bsem atribuir\b/i,
  /\bsem que isso determine\b/i,
  /\bsem que o jogo dependa\b/i,
  /\bn[ãa]o autoriza(?:m)?\b/i,
  /\bn[ãa]o deve ser confundid[ao]\b/i,
  /\bsem alterar o dado\b/i,
  /\bsem necessidade de\b/i,
  /\bsem exigir que\b/i,
  /\bn[ãa]o depende de atribuir\b/i,
  /\bo ponto confirmado\b/i,
  /\bcaracter[íi]sticas que n[ãa]o est[ãa]o estabelecidas\b/i,
  /\bfatores verific[áa]veis\b/i,
  /\bserve como par[âa]metro\b/i,
  /\bn[ãa]o permitem? (?:projetar|prever|antecipar)\b/i,
];

/**
 * Remove as frases de preenchimento de um parágrafo, preservando o restante.
 * Frases factuais que apenas contêm uma ressalva no fim também são cortadas:
 * a expansão posterior repõe o tamanho com fato novo, não com a ressalva.
 */
export function limparFrasesDePreenchimento(texto: string): string {
  const frases = texto.split(/(?<=[.!?])\s+/);
  return frases
    .filter((frase) => !FRASES_DE_PREENCHIMENTO.some((padrao) => padrao.test(frase)))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Duas ou mais ressalvas genéricas: o texto comenta a incerteza em vez do fato. */
export function verificarRessalvas(corpo: string): Problema[] {
  const base = normalizar(textoPlano(corpo));
  const encontradas = RESSALVAS_GENERICAS.filter(([padrao]) => padrao.test(base)).map(
    ([, rotulo]) => rotulo,
  );
  if (encontradas.length < 2) return [];
  return [
    {
      tipo: 'tom',
      trecho: encontradas.join('; '),
      sugestao:
        'Ressalvas genéricas sobre o que o dado não prova: cortar e apresentar o fato ' +
        'direto; uma ressalva só vale quando a própria condição é notícia.',
    },
  ];
}

export function checarTexto(
  corpo: string,
  formato: Draft['formato'],
  draft: Draft,
  dossie?: Pick<Dossie, 'fatos' | 'citacoes' | 'dados'>,
): Problema[] {
  return [
    ...verificarResumoNoCorpo(corpo),
    ...verificarDiscursoMeta(corpo),
    ...verificarConflitoEscalacaoDesfalque(corpo),
    ...verificarFormatacao(corpo),
    ...verificarFichaTecnica(corpo, formato, draft),
    ...verificarCronologiaDoDossie(corpo, formato, dossie),
    ...verificarAproveitamento(corpo, formato, dossie),
    ...verificarRepeticoes(corpo),
    ...verificarRessalvas(corpo),
    ...verificarTamanho(corpo, formato, dossie),
    ...verificarMetadados(draft),
  ].slice(0, 12);
}

/**
 * Número escrito no briefing é restrição, não sugestão: quando a apuração
 * traz um número diferente para a mesma unidade, o fato honesto à fonte ainda
 * contradiz o que o editor pediu. Melhor descartá-lo antes da redação do que
 * deixar o Jornalista substituir "duas rodadas" por "três" no título, no corpo
 * e no SEO sem ninguém perceber.
 */
const NUMEROS_POR_EXTENSO: Record<string, number> = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
  treze: 13, quatorze: 14, quinze: 15, dezesseis: 16, dezessete: 17,
  dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40,
  cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
  cem: 100, duzentos: 200, trezentos: 300,
};

const UNIDADES_NUMERO = [
  'rodada', 'jogo', 'partida', 'ponto', 'vitoria', 'empate', 'derrota', 'gol',
  'titulo', 'ano', 'dia', 'semana', 'mes', 'minuto', 'cartao', 'fase', 'etapa',
  'item', 'exercicio', 'questao',
];

const PADRAO_NUMERO_UNIDADE = new RegExp(
  `\\b(\\d+|${Object.keys(NUMEROS_POR_EXTENSO).join('|')})\\s+(${UNIDADES_NUMERO.join('|')})s?\\b`,
  'gi',
);

function paresNumeroUnidade(texto: string): Map<string, Set<number>> {
  const pares = new Map<string, Set<number>>();
  const normalizado = normalizar(texto);
  for (const encontrado of normalizado.matchAll(PADRAO_NUMERO_UNIDADE)) {
    const valor = /^\d+$/.test(encontrado[1])
      ? Number(encontrado[1])
      : NUMEROS_POR_EXTENSO[encontrado[1]];
    if (valor === undefined || !Number.isFinite(valor)) continue;
    const unidade = encontrado[2].replace(/s$/, '');
    // "duas rodadas de antecedência" e "38 rodadas de campeonato" são números
    // diferentes da mesma unidade, mas não competem entre si. O qualificador
    // evita descartar a segunda por causa da primeira.
    const resto = normalizado.slice(encontrado.index + encontrado[0].length);
    let chave = unidade;
    if (unidade === 'rodada') {
      if (/^\s*(?:de\s+)?(antecedencia|sobra)\b/.test(resto)) chave = 'rodada:antecedencia';
      else if (/^\s*restantes?\b/.test(resto)) chave = 'rodada:restantes';
    }
    const valores = pares.get(chave) ?? new Set<number>();
    valores.add(valor);
    pares.set(chave, valores);
  }
  return pares;
}

/** Reencontra a marca deixada pelo Editor depois que outro bot reescreve a pauta. */
export function numerosObrigatoriosDaPauta(pauta: Pick<Pauta, 'oQueComprovar'>): string {
  return pauta.oQueComprovar?.match(/Números obrigatórios do briefing:[^.]*\./)?.[0] ?? '';
}

/** Números explícitos do briefing, preservados na pauta para a guarda abaixo. */
export function restricoesNumericasDoTexto(texto: string): string[] {
  const restricoes: string[] = [];
  for (const [unidade, valores] of paresNumeroUnidade(texto)) {
    for (const valor of valores) restricoes.push(`${valor} ${unidade}`);
  }
  return restricoes;
}

export function descartarFatosQueContradizemBriefing(
  briefing: Pick<Pauta, 'tituloProvisorio' | 'angulo' | 'oQueComprovar'>,
  fatos: Fato[],
): { fatos: Fato[]; descartados: string[] } {
  const permitidos = new Map<string, Set<number>>();
  for (const texto of [
    briefing.tituloProvisorio,
    briefing.angulo,
    briefing.oQueComprovar ?? '',
  ]) {
    for (const [unidade, valores] of paresNumeroUnidade(texto)) {
      const atuais = permitidos.get(unidade) ?? new Set<number>();
      for (const valor of valores) atuais.add(valor);
      permitidos.set(unidade, atuais);
    }
  }
  if (permitidos.size === 0) return { fatos, descartados: [] };

  const descartados: string[] = [];
  const mantidos = fatos.filter((fato) => {
    for (const [unidade, valores] of paresNumeroUnidade(fato.descricao)) {
      const aceitos = permitidos.get(unidade);
      if (!aceitos) continue;
      if ([...valores].some((valor) => !aceitos.has(valor))) {
        descartados.push(fato.descricao);
        return false;
      }
    }
    return true;
  });
  return { fatos: mantidos, descartados };
}

export { contarPalavras, textoPlano };
