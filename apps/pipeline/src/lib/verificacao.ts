import type { Fato } from '@newsroom/types';
import { fetchPage, textoLembrado } from './search';

const cache = new Map<string, string>();

export async function fetchPageCached(url: string, maxChars = 20000): Promise<string> {
  const chave = `${maxChars}:${url}`;
  if (cache.has(chave)) return cache.get(chave)!;
  const lembrado = textoLembrado(url);
  const texto = lembrado ?? (await fetchPage(url, maxChars));
  cache.set(chave, texto);
  return texto;
}

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Números escritos por extenso viram dígitos para a checagem de apoio.
 * "um" fica de fora: quase sempre é artigo, não quantidade.
 */
const NUMEROS_EM_PALAVRAS: Record<string, string> = {
  dois: '2',
  duas: '2',
  tres: '3',
  quatro: '4',
  cinco: '5',
  seis: '6',
  sete: '7',
  oito: '8',
  nove: '9',
  dez: '10',
  onze: '11',
  doze: '12',
  quinze: '15',
  vinte: '20',
  trinta: '30',
  quarenta: '40',
  cinquenta: '50',
  sessenta: '60',
  setenta: '70',
  oitenta: '80',
  noventa: '90',
  cem: '100',
};

function normalizarNumeros(texto: string): string {
  return normalizar(texto).replace(
    /\b(dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem)\b/g,
    (palavra) => NUMEROS_EM_PALAVRAS[palavra] ?? palavra,
  );
}

function numerosDe(texto: string): string[] {
  // Datas não são quantidade: "18/11/2026" costuma aparecer por extenso no
  // trecho e não deve derrubar um fato por causa do formato.
  const semDatas = normalizarNumeros(texto).replace(
    /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g,
    ' ',
  );
  return (semDatas.match(/\d[\d.,]*\d|\d/g) ?? [])
    .map((numero) => numero.replace(/[.,]/g, ''))
    .filter((numero) => Number(numero) >= 10);
}

/**
 * O trecho escolhido sustenta os números da afirmação? Um quote que não traz
 * "45.000" não prova público de 45 mil — mesmo estando literalmente na página.
 * O modelo escolhe blocos por proximidade e às vezes cita cabeçalho de notícia
 * que fala do jogo sem conter o dado.
 */
export function quoteSustentaNumeros(descricao: string, quotes: string[]): boolean {
  const numeros = [...new Set(numerosDe(descricao))];
  if (numeros.length === 0) return true;
  const base = normalizarNumeros(quotes.join(' '));
  const digitos = new Set(
    (base.match(/\d[\d.,]*\d|\d/g) ?? []).map((numero) => numero.replace(/[.,]/g, '')),
  );
  // "29 de novembro de 2026" costuma virar "neste domingo (29)" no trecho.
  // O dia está na fonte; o ano é o contexto da publicação, não um número
  // que a frase precise repetir literalmente.
  const meses =
    'janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro';
  const datas = new RegExp(`\\b(\\d{1,2})\\s+de\\s+(${meses})\\s+de\\s+(\\d{4})\\b`, 'gi');
  for (const data of normalizar(descricao).matchAll(datas)) {
    if (new RegExp(`\\b${data[1]}\\b`).test(base)) digitos.add(data[3]);
  }
  return numeros.every((numero) => digitos.has(numero));
}

/** Usa um trecho menor para tolerar diferenças de formatação da página. */
function trechoVerificavel(quote: string): string {
  const n = normalizar(quote);
  return n.length > 80 ? n.slice(0, 80) : n;
}

/**
 * Páginas que montam o texto em células (grade de jogos, tabelas) concatenam
 * pedaços sem espaço: a fonte publica "16:30 Sábado", o scraper entrega
 * "16:30Sábado". Comparar sem espaço e sem pontuação evita recusar um quote
 * que está na página só por causa da marcação.
 */
function compacto(texto: string): string {
  return normalizar(texto).replace(/[^a-z0-9]+/g, '');
}

/** Candidatos de verificação: o quote pode vir com migalha de navegação na frente. */
function candidatosVerificaveis(quote: string): string[] {
  const partes = quote
    .split(/(?<=[.!?])\s+/)
    .map((p) => normalizar(p))
    .filter((p) => p.length >= 25)
    .map(trechoVerificavel);

  const inteiro = trechoVerificavel(quote);
  return [...new Set([...partes, inteiro])];
}

function candidatosCompactos(quote: string): string[] {
  const partes = quote
    .split(/(?<=[.!?])\s+/)
    .map((p) => compacto(p).slice(0, 120))
    .filter((p) => p.length >= 25);

  const inteiro = compacto(quote).slice(0, 120);
  return [...new Set([...partes, ...sufixosCompactos(quote), inteiro])];
}

/**
 * O quote pode vir com migalha de navegação colada na frente ("Início ›
 * Futebol › Brasileirão <frase>"). Testar sufixos por palavra encontra a frase
 * mesmo quando o prefixo não existe na página.
 */
function sufixosCompactos(quote: string): string[] {
  const palavras = normalizar(quote).split(' ').filter(Boolean);
  const sufixos: string[] = [];
  for (let inicio = 0; inicio < palavras.length; inicio++) {
    const compacta = compacto(palavras.slice(inicio).join(' '));
    if (compacta.length >= 30 && compacta.length <= 160) sufixos.push(compacta);
  }
  return sufixos;
}

/** O texto da fonte contém o quote? Tolera acento, espaço e pontuação. */
export function quoteContidoNaPagina(quote: string, texto: string): boolean {
  if (!quote.trim() || !texto.trim()) return false;
  // Quote curtíssimo ("Globo") aparece em qualquer página; não sustenta fato.
  if (normalizar(quote).length < 11) return false;
  const base = normalizar(texto);
  if (candidatosVerificaveis(quote).some((c) => c && base.includes(c))) {
    return true;
  }
  const baseCompacta = compacto(texto);
  if (baseCompacta.length === 0) return false;
  return candidatosCompactos(quote).some((c) => c.length >= 25 && baseCompacta.includes(c));
}

/**
 * Verifica se o quote de cada fato aparece na página da fonte.
 * É a verificação determinística que sustenta (ou derruba) a afirmação.
 */
export async function verificarQuotes(fatos: Fato[]): Promise<boolean[]> {
  return Promise.all(
    fatos.map(async (fato) => {
      const fontes = fato.fontes.filter((f) => f.quote && f.quote.trim().length > 10);
      if (fontes.length === 0) return false;

      for (const fonte of fontes.slice(0, 2)) {
        const texto = await fetchPageCached(fonte.url);
        if (!texto) continue;
        if (quoteContidoNaPagina(fonte.quote!, texto)) return true;
      }
      return false;
    }),
  );
}

const TOLERANCIA_PADRAO_DIAS = 90;

/** Distância máxima aceitável entre a data da fonte e a data da pauta. */
export function toleranciaFonteDias(): number {
  const bruto = Number(process.env.TOLERANCIA_FONTE_DIAS);
  return Number.isFinite(bruto) && bruto > 0 ? bruto : TOLERANCIA_PADRAO_DIAS;
}

/** Menor distância (em dias) entre a data das fontes do fato e a referência. */
export function distanciaFonteDias(fato: Fato, referencia: Date): number | null {
  const distancias = fato.fontes
    .map((f) => (f.data ? new Date(f.data) : null))
    .filter((d): d is Date => !!d && !Number.isNaN(d.getTime()))
    .map((d) => Math.abs(referencia.getTime() - d.getTime()) / 86_400_000);

  return distancias.length > 0 ? Math.min(...distancias) : null;
}

/**
 * Fonte antiga demais para sustentar fato apresentado como atual.
 * Sem data legível não há penalidade — a ausência de data não é prova de erro.
 */
export function fonteForaDaJanela(
  fato: Fato,
  referencia: Date,
  tolerancia = toleranciaFonteDias(),
): boolean {
  const distancia = distanciaFonteDias(fato, referencia);
  return distancia !== null && distancia > tolerancia;
}
