import type { Fato, FormatoMateria } from '@newsroom/types';

/**
 * Datas e validade temporal do dossiê.
 *
 * O problema que este módulo resolve: um fato publicado em 31/10 dizia "a
 * próxima partida será em 1º/11". A quote foi verificada e o Apurador marcou o
 * fato como `confirmada`, mas a data já tinha passado quando a matéria foi
 * escrita. Sem checar a data contra o dia da execução, o Jornalista repete a
 * informação como se ainda fosse futura.
 */

const MESES: Record<string, number> = {
  janeiro: 0,
  fevereiro: 1,
  março: 2,
  marco: 2,
  abril: 3,
  maio: 4,
  junho: 5,
  julho: 6,
  agosto: 7,
  setembro: 8,
  outubro: 9,
  novembro: 10,
  dezembro: 11,
};

const RE_ISO = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g;
const RE_BARRA = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;
const RE_EXTENSO = /\b(\d{1,2})\s*[ºo°]?\s+de\s+([a-zçãéêíóôú]+)(?:\s+de\s+(\d{4}))?\b/gi;

/** Marcas de que o fato fala de um evento ainda por vir. */
const MARCADOR_FUTURO =
  /\b(pr[óo]xim[ao]s?|ser[áa]|ser[ãa]o|vai|v[ãa]o|ir[áa]|ir[ãa]o|acontecer[áa]|acontece|marcad[ao]s?|marca(?:da)?\s+para|enfrenta|recebe)\b/i;

/** Futuro relativo, sem data numérica: amanhã, neste sábado, hoje à noite. */
const DIAS_SEMANA: Record<string, number> = {
  domingo: 0,
  segunda: 1,
  terca: 2,
  quarta: 3,
  quinta: 4,
  sexta: 5,
  sabado: 6,
};

const RE_DIA_SEMANA =
  /\b(pr[óo]xim[ao]|nest[ae])?\s*(domingo|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado)(?:-feira)?(?:\s*\((\d{1,2})\))?/gi;

const FORMATOS_COM_EVENTO_FUTURO: ReadonlySet<FormatoMateria> = new Set([
  'pre_jogo',
  'onde_assistir',
]);

function inicioDoDia(data: Date): number {
  return new Date(data.getFullYear(), data.getMonth(), data.getDate()).getTime();
}

function dataValida(ano: number, mes: number, dia: number): Date | null {
  if (mes < 0 || mes > 11 || dia < 1 || dia > 31) return null;
  const data = new Date(ano, mes, dia);
  // new Date rola datas impossíveis (31/02 vira 03/03): descarta.
  if (data.getFullYear() !== ano || data.getMonth() !== mes || data.getDate() !== dia) {
    return null;
  }
  return data;
}

/**
 * Sem ano, escolhe o mais próximo da referência. Assim "1º de janeiro" em
 * dezembro aponta para o ano seguinte, e "1º de novembro" em novembro aponta
 * para o ano corrente.
 */
function comAnoInferido(dia: number, mes: number, referencia: Date): Date | null {
  const ano = referencia.getFullYear();
  const candidatos = [ano - 1, ano, ano + 1]
    .map((a) => dataValida(a, mes, dia))
    .filter((d): d is Date => d !== null);
  if (candidatos.length === 0) return null;
  return candidatos.reduce((melhor, atual) =>
    Math.abs(atual.getTime() - referencia.getTime()) <
    Math.abs(melhor.getTime() - referencia.getTime())
      ? atual
      : melhor,
  );
}

function normalizarAno(ano: string | undefined): number | null {
  if (!ano) return null;
  if (ano.length === 2) return 2000 + Number(ano);
  if (ano.length === 4) return Number(ano);
  return null;
}

/** Todas as datas explícitas de um texto, já com ano resolvido. */
export function datasNoTexto(texto: string, referencia: Date): Date[] {
  const achadas: Date[] = [];

  for (const m of texto.matchAll(RE_ISO)) {
    const data = dataValida(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (data) achadas.push(data);
  }

  for (const m of texto.matchAll(RE_BARRA)) {
    const primeiro = Number(m[1]);
    const segundo = Number(m[2]);
    // Formato brasileiro: dia/mês. Se o primeiro não cabe como mês, é o dia.
    const dia = primeiro;
    const mes = segundo - 1;
    const ano = normalizarAno(m[3]);
    const data = ano ? dataValida(ano, mes, dia) : comAnoInferido(dia, mes, referencia);
    if (data) achadas.push(data);
  }

  for (const m of texto.matchAll(RE_EXTENSO)) {
    const dia = Number(m[1]);
    const mes = MESES[m[2].toLowerCase()];
    if (mes === undefined) continue;
    const ano = normalizarAno(m[3]);
    const data = ano ? dataValida(ano, mes, dia) : comAnoInferido(dia, mes, referencia);
    if (data) achadas.push(data);
  }

  const vistos = new Set<number>();
  return achadas.filter((d) => {
    const chave = inicioDoDia(d);
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
}

function semAcento(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function adicionarDias(base: Date, dias: number): Date {
  const data = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  data.setDate(data.getDate() + dias);
  return data;
}

/** Próxima ocorrência do dia da semana, sempre à frente (hoje não conta). */
function proximaOcorrencia(diaSemana: number, base: Date): Date {
  const data = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  let delta = (diaSemana - data.getDay() + 7) % 7;
  if (delta === 0) delta = 7;
  data.setDate(data.getDate() + delta);
  return data;
}

/** Ocorrência dentro da semana corrente, incluindo hoje. */
function ocorrenciaNaSemana(diaSemana: number, base: Date): Date {
  const data = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const delta = (diaSemana - data.getDay() + 7) % 7;
  data.setDate(data.getDate() + delta);
  return data;
}

/**
 * Resolve "quarta-feira (18)" escolhendo o dia 18 mais próximo da base —
 * de preferência no dia da semana citado. Sem isso, "próxima quarta (18)"
 * publicado em 06/11 viraria 11/11 em vez de 18/11.
 */
function dataComDiaProximo(
  dia: number,
  diaSemana: number | undefined,
  base: Date,
): Date | null {
  const candidatos: Date[] = [];
  for (const deslocamento of [-1, 0, 1]) {
    const data = new Date(base.getFullYear(), base.getMonth() + deslocamento, dia);
    if (data.getDate() !== dia) continue;
    candidatos.push(data);
  }
  if (candidatos.length === 0) return null;

  const comSemana =
    diaSemana === undefined
      ? candidatos
      : candidatos.filter((d) => d.getDay() === diaSemana);
  const opcoes = comSemana.length > 0 ? comSemana : candidatos;
  return opcoes.reduce((melhor, atual) =>
    Math.abs(atual.getTime() - base.getTime()) < Math.abs(melhor.getTime() - base.getTime())
      ? atual
      : melhor,
  );
}

/**
 * Datas relativas: amanhã, hoje, nesta quarta, próxima quarta-feira (18).
 * A base importa: "próxima quarta" de uma fonte de 01/11 aponta para 04/11,
 * não para a próxima quarta do dia da execução.
 */
export function datasRelativasNoTexto(texto: string, base: Date): Date[] {
  const achadas: Date[] = [];
  const inicio = new Date(base.getFullYear(), base.getMonth(), base.getDate());

  if (/\bdepois de amanh[ãa]/i.test(texto)) achadas.push(adicionarDias(base, 2));
  if (/\bamanh[ãa]/i.test(texto)) achadas.push(adicionarDias(base, 1));
  if (/\bhoje (à|a) noite\b|\bhoje mais tarde\b|\bnesta noite\b/i.test(texto)) {
    achadas.push(inicio);
  }

  for (const m of texto.matchAll(RE_DIA_SEMANA)) {
    const relativo = m[1] ? semAcento(m[1]) : '';
    const diaSemana = DIAS_SEMANA[semAcento(m[2])];
    if (diaSemana === undefined) continue;

    const diaCitado = m[3] ? Number(m[3]) : null;
    if (diaCitado !== null && diaCitado >= 1 && diaCitado <= 31) {
      const data = dataComDiaProximo(diaCitado, diaSemana, base);
      if (data) achadas.push(data);
      continue;
    }
    if (relativo) {
      achadas.push(
        relativo.startsWith('pr')
          ? proximaOcorrencia(diaSemana, base)
          : ocorrenciaNaSemana(diaSemana, base),
      );
      continue;
    }
    // Sem "próxima/nesta" e sem dia entre parênteses, só conta se o texto
    // anuncia algo por vir ("o jogo será na quarta-feira").
    if (MARCADOR_FUTURO.test(texto)) {
      achadas.push(proximaOcorrencia(diaSemana, base));
    }
  }

  const vistos = new Set<number>();
  return achadas.filter((d) => {
    const chave = inicioDoDia(d);
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
}

function dataDaFonte(data: string | undefined): Date | null {
  if (!data) return null;
  const parsed = new Date(data);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** O texto fala de um evento futuro, com data explícita ou relativa. */
export function mencionaEventoFuturo(texto: string, referencia: Date): boolean {
  const hoje = inicioDoDia(referencia);
  return (
    datasNoTexto(texto, referencia).some((d) => inicioDoDia(d) >= hoje) ||
    datasRelativasNoTexto(texto, referencia).some((d) => inicioDoDia(d) >= hoje)
  );
}

/**
 * O fato sustenta um evento futuro? Olha a descrição e as quotes, porque a
 * data muitas vezes só aparece no trecho da fonte. A quote é resolvida contra
 * a data de publicação da fonte, não contra hoje.
 */
export function eventoFuturoNoFato(fato: Fato, referencia: Date): boolean {
  const hoje = inicioDoDia(referencia);
  const futura = (data: Date) => inicioDoDia(data) >= hoje;

  if (datasNoTexto(fato.descricao, referencia).some(futura)) return true;
  if (datasRelativasNoTexto(fato.descricao, referencia).some(futura)) return true;

  return fato.fontes.some((fonte) => {
    if (!fonte.quote) return false;
    // Resolve "próxima quarta" contra a data da fonte, mas compara com hoje:
    // o jogo de 04/11 anunciado em 01/11 já passou.
    const base = dataDaFonte(fonte.data) ?? referencia;
    return (
      datasNoTexto(fonte.quote, base).some(futura) ||
      datasRelativasNoTexto(fonte.quote, base).some(futura)
    );
  });
}

function fatoUtilizavel(fato: Fato): boolean {
  return (
    fato.categoria === 'confirmada' ||
    fato.categoria === 'contexto' ||
    fato.categoria === 'atribuida'
  );
}

export interface RebaixamentoTemporal {
  fatos: Fato[];
  rebaixados: Fato[];
}

/**
 * Rebaixa fatos que anunciam um evento futuro cuja data já passou.
 * A quote continua verdadeira em relação à fonte; o que mudou é o mundo.
 */
export function rebaixarFatosFuturosDesatualizados(
  fatos: Fato[],
  referencia: Date = new Date(),
): RebaixamentoTemporal {
  const hoje = inicioDoDia(referencia);
  const rebaixados: Fato[] = [];

  const ajustados = fatos.map((fato) => {
    if (!fatoUtilizavel(fato) || !MARCADOR_FUTURO.test(fato.descricao)) return fato;

    const datas = [
      ...datasNoTexto(fato.descricao, referencia),
      ...datasRelativasNoTexto(fato.descricao, referencia),
    ];
    if (datas.length === 0) return fato;
    // Se qualquer data ainda é hoje ou futura, o fato segue válido.
    if (datas.some((d) => inicioDoDia(d) >= hoje)) return fato;

    const rebaixado: Fato = {
      ...fato,
      categoria: 'nao_confirmada',
      score: Math.min(fato.score, 0.3),
    };
    rebaixados.push(rebaixado);
    return rebaixado;
  });

  return { fatos: ajustados, rebaixados };
}

export interface AptidaoTemporal {
  ok: boolean;
  motivo?: string;
}

/**
 * `pre_jogo` e `onde_assistir` só fazem sentido com um evento ainda por vir.
 * Sem nenhum fato que sustente uma data futura, o dossiê não permite escrever
 * o formato pedido — melhor parar antes do Jornalista.
 */
export function validarAptidaoTemporal(
  formato: FormatoMateria,
  fatos: Fato[],
  referencia: Date = new Date(),
): AptidaoTemporal {
  if (!FORMATOS_COM_EVENTO_FUTURO.has(formato)) return { ok: true };

  const utilizaveis = fatos.filter(fatoUtilizavel);
  const comEventoFuturo = utilizaveis.some((fato) =>
    eventoFuturoNoFato(fato, referencia),
  );

  if (comEventoFuturo) return { ok: true };

  return {
    ok: false,
    motivo:
      `O formato ${formato} exige um evento futuro confirmado, mas o dossiê ` +
      'não traz nenhuma data futura utilizável. O material apurado descreve ' +
      'apenas eventos já encerrados; seria preciso reclassificar a pauta ' +
      '(por exemplo, como pós-jogo) ou apurar a próxima partida antes de escrever.',
  };
}
