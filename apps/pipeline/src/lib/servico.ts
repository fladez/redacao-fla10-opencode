import type { Fato, FormatoMateria } from '@newsroom/types';
import { dominioPrimario } from './search';

/** Formatos cujo serviço depende de saber onde o torcedor assiste. */
const FORMATOS_COM_TRANSMISSAO = new Set<FormatoMateria>(['onde_assistir']);

const PALAVRAS_TRANSMISSAO = new Set([
  'tv',
  'televisao',
  'transmissao',
  'transmitido',
  'transmitida',
  'streaming',
  'premiere',
  'sportv',
  'espn',
  'ppv',
]);

const EXPRESSOES_TRANSMISSAO = [
  'onde assistir',
  'pay per view',
  'prime video',
  'disney plus',
  'caze tv',
  'canal do',
];

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** O texto cita canal, plataforma ou transmissão? */
export function mencionaTransmissao(texto: string): boolean {
  const normalizado = normalizar(texto);
  if (!normalizado) return false;
  const palavras = new Set(normalizado.split(' '));
  for (const palavra of PALAVRAS_TRANSMISSAO) {
    if (palavras.has(palavra)) return true;
  }
  return EXPRESSOES_TRANSMISSAO.some((expressao) => normalizado.includes(expressao));
}

/** Só fato utilizável sustenta o serviço; quote de fonte não confirmada não conta. */
function fatoUtilizavel(fato: Fato): boolean {
  return (
    fato.categoria === 'confirmada' ||
    fato.categoria === 'contexto' ||
    fato.categoria === 'atribuida'
  );
}

/** O fato fala de transmissão, qualquer que seja a categoria atribuída. */
export function fatoFalaDeTransmissao(fato: Fato): boolean {
  if (mencionaTransmissao(fato.descricao)) return true;
  return fato.fontes.some((fonte) => fonte.quote && mencionaTransmissao(fonte.quote));
}

export function fatoDeTransmissao(fato: Fato): boolean {
  return fatoUtilizavel(fato) && fatoFalaDeTransmissao(fato);
}

export interface PreferenciaTransmissao {
  fatos: Fato[];
  descartados: number;
}

/**
 * A transmissão é a informação mais delicada do `onde_assistir`: emissora
 * errada invalida a matéria. Quando a agenda oficial (CBF/clube) e um site
 * secundário divergem, a oficial vence e o restante é descartado — dois fatos
 * de canais diferentes na mesma pauta viram contradição na redação.
 */
export function preferirTransmissaoOficial(fatos: Fato[]): PreferenciaTransmissao {
  const deTransmissao = fatos.filter(fatoFalaDeTransmissao);
  const temOficial = deTransmissao.some((fato) =>
    fato.fontes.some((fonte) => dominioPrimario(fonte.url)),
  );
  if (deTransmissao.length < 2 || !temOficial) {
    return { fatos, descartados: 0 };
  }

  const mantidos = fatos.filter(
    (fato) =>
      !fatoFalaDeTransmissao(fato) ||
      fato.fontes.some((fonte) => dominioPrimario(fonte.url)),
  );
  return { fatos: mantidos, descartados: fatos.length - mantidos.length };
}

export interface AptidaoServico {
  ok: boolean;
  motivo?: string;
}

/**
 * `onde_assistir` sem canal/plataforma não cumpre o formato. Diferente de
 * `pre_jogo`, em que a transmissão é desejável mas não define a matéria, aqui
 * o serviço é o próprio assunto: melhor parar do que publicar sem ele.
 */
export function validarServicoDoDossie(
  formato: FormatoMateria,
  fatos: Fato[],
): AptidaoServico {
  if (!FORMATOS_COM_TRANSMISSAO.has(formato)) return { ok: true };

  const temTransmissao = fatos.some(fatoDeTransmissao);
  if (temTransmissao) return { ok: true };

  return {
    ok: false,
    motivo:
      `O formato ${formato} exige a informação de transmissão (TV/streaming), ` +
      'mas o dossiê não traz nenhum fato confirmado com canal ou plataforma. ' +
      'Sem o serviço, a matéria não cumpre o formato: é preciso apurar a grade ' +
      'de TV/streaming ou reclassificar a pauta.',
  };
}
