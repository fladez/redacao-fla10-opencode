import { textoPlano, type Problema } from './checagens';

/** Comparação sem acento, caixa ou pontuação: trechos são citações literais. */
export function normalizarParaBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Um trecho só é verificável quando aparece literalmente no texto. Abaixo de
 * 12 caracteres a busca casaria com qualquer palavra e daria falso positivo.
 */
export function trechoPresente(trecho: string, texto: string): boolean {
  const alvo = normalizarParaBusca(trecho);
  if (alvo.length < 12) return false;
  return normalizarParaBusca(texto).includes(alvo);
}

export interface PacoteTextual {
  titulo: string;
  subtitulo: string;
  corpo: string;
  resumoParaIa: string;
  metaDescription: string;
  tituloSeo: string;
}

export interface ClassificacaoConsistencia {
  /** Problemas factuais que continuam no pacote final (ou não são verificáveis). */
  ativos: Problema[];
  /** Problemas cujo trecho citado saiu de todo o pacote final. */
  resolvidos: Problema[];
}

/**
 * Separa inconsistências factuais já corrigidas das que permanecem.
 *
 * O modelo aponta problemas da versão que recebeu; depois ele mesmo reescreve
 * o texto. Se o trecho citado existia no original e desapareceu do pacote
 * final, o problema foi resolvido e não deve reprovar a matéria. Trechos que
 * não aparecem literalmente no original (paráfrases) continuam ativos: sem
 * essa âncora não há como afirmar que a correção aconteceu.
 */
export function classificarConsistencia(
  problemas: Problema[],
  original: PacoteTextual,
  final: PacoteTextual,
): ClassificacaoConsistencia {
  const textoOriginal = [
    original.titulo,
    original.subtitulo,
    original.corpo,
    original.resumoParaIa,
    original.metaDescription,
    original.tituloSeo,
  ].join('\n');
  const textoFinal = [
    final.titulo,
    final.subtitulo,
    final.corpo,
    final.resumoParaIa,
    final.metaDescription,
    final.tituloSeo,
  ].join('\n');

  const ativos: Problema[] = [];
  const resolvidos: Problema[] = [];
  for (const problema of problemas) {
    if (problema.tipo !== 'consistencia_fato') {
      ativos.push(problema);
      continue;
    }
    const ancorado = trechoPresente(problema.trecho, textoOriginal);
    const persistente = trechoPresente(problema.trecho, textoFinal);
    if (ancorado && !persistente) resolvidos.push(problema);
    else ativos.push(problema);
  }
  return { ativos, resolvidos };
}

const LIMITE_FRASE = 160;

function frases(texto: string): string[] {
  return textoPlano(texto)
    .split(/(?<=[.!?])\s+/)
    .map((frase) => frase.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * Reconstrói uma descrição (meta description ou resumo para IA) a partir do
 * subtítulo e do corpo, descartando frases que carreguem o trecho factual
 * abandonado. Sempre prefere frases inteiras: cortar no meio inventa sentido.
 */
export function descreverSemTrecho(
  subtitulo: string,
  corpo: string,
  evitar: string[],
  limite = LIMITE_FRASE,
): string {
  const proibidos = evitar.map(normalizarParaBusca).filter((alvo) => alvo.length >= 12);
  const contemProibido = (frase: string) => {
    const normalizada = normalizarParaBusca(frase);
    return proibidos.some((alvo) => normalizada.includes(alvo));
  };

  const candidatas = [...frases(subtitulo), ...frases(corpo)].filter(
    (frase) => !contemProibido(frase),
  );

  let saida = '';
  for (const frase of candidatas) {
    const proxima = saida ? `${saida} ${frase}` : frase;
    if (proxima.length > limite) {
      if (!saida && frase.length > limite) {
        const corte = frase.slice(0, limite);
        saida = corte.slice(0, Math.max(corte.lastIndexOf(' '), 1)).replace(/[\s,;:.\-–—]+$/, '');
      }
      break;
    }
    saida = proxima;
  }
  return saida;
}
