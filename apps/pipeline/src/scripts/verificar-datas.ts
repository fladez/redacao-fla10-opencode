// Verificação determinística da validade temporal do dossiê.
// Uso: pnpm exec tsx src/scripts/verificar-datas.ts
import {
  datasNoTexto,
  datasRelativasNoTexto,
  eventoFuturoNoFato,
  mencionaEventoFuturo,
  rebaixarFatosFuturosDesatualizados,
  validarAptidaoTemporal,
} from '../lib/datas';
import type { Fato } from '@newsroom/types';

const ref = new Date(2026, 10, 16, 12, 0, 0); // 16/11/2026
let falhas = 0;

function ok(condicao: boolean, descricao: string): void {
  if (condicao) {
    console.log(`   ✓ ${descricao}`);
  } else {
    falhas += 1;
    console.error(`   ✗ ${descricao}`);
  }
}

function isodata(data: Date): string {
  return [
    data.getFullYear(),
    String(data.getMonth() + 1).padStart(2, '0'),
    String(data.getDate()).padStart(2, '0'),
  ].join('-');
}

function fato(
  descricao: string,
  categoria: Fato['categoria'] = 'confirmada',
  quote?: string,
  data?: string,
): Fato {
  return {
    descricao,
    categoria,
    fontes: quote ? [{ url: 'https://exemplo.test', titulo: 'Fonte', hierarquia: 'jornalistica', quote, data }] : [],
    score: 0.9,
    divergencias: [],
  };
}

console.log('1) Extração de datas');
ok(
  isodata(datasNoTexto('A próxima partida será em 1º de novembro.', ref)[0]) === '2026-11-01',
  '"1º de novembro" → 2026-11-01',
);
ok(
  isodata(datasNoTexto('A partida acontece em 20 de novembro de 2026.', ref)[0]) === '2026-11-20',
  '"20 de novembro de 2026" → 2026-11-20',
);
ok(
  isodata(datasNoTexto('O jogo foi em 30/10.', ref)[0]) === '2026-10-30',
  '"30/10" → 2026-10-30',
);
ok(
  isodata(datasNoTexto('Publicado em 2026-10-30.', ref)[0]) === '2026-10-30',
  'ISO → 2026-10-30',
);
ok(
  isodata(datasNoTexto('A meta vale até 1º de janeiro.', new Date(2026, 11, 20))[0]) === '2027-01-01',
  '"1º de janeiro" em dezembro → ano seguinte',
);
ok(datasNoTexto('A temporada 2028/29 começa depois.', ref).length === 0, '"2028/29" não vira data');
ok(datasNoTexto('O clube receberá R$ 10 milhões.', ref).length === 0, 'valor em reais não vira data');

console.log('\n1b) Datas relativas');
const baseFonte = new Date(2026, 10, 6); // 06/11/2026, sexta-feira
ok(
  isodata(datasRelativasNoTexto('A partida está marcada para a próxima quarta-feira (18), no Maracanã.', baseFonte)[0]) === '2026-11-18',
  '"próxima quarta-feira (18)" em 06/11 → 18/11',
);
ok(
  isodata(datasRelativasNoTexto('O próximo jogo será contra o Brasília, na quarta-feira, às 20h15.', new Date(2026, 10, 1))[0]) === '2026-11-04',
  '"na quarta-feira" em 01/11 (domingo) → 04/11',
);
ok(
  isodata(datasRelativasNoTexto('A partida acontece amanhã.', ref)[0]) === '2026-11-17',
  '"amanhã" em 16/11 → 17/11',
);
ok(
  isodata(datasRelativasNoTexto('O jogo é nesta quarta.', ref)[0]) === '2026-11-18',
  '"nesta quarta" em 16/11 (segunda) → 18/11',
);

console.log('\n2) Evento futuro');
ok(
  !mencionaEventoFuturo('A próxima partida será contra o União Corinthians no dia 1º de novembro.', ref),
  'jogo de 1º/11 em 16/11 não é futuro',
);
ok(
  mencionaEventoFuturo('O Flamengo enfrenta o União Corinthians em 20 de novembro.', ref),
  'jogo de 20/11 é futuro',
);
ok(
  mencionaEventoFuturo('A partida acontece amanhã, no Maracanãzinho.', ref),
  '"amanhã" é futuro',
);
ok(
  !mencionaEventoFuturo('O Flamengo venceu o Caxias por 77 a 59 em 30 de outubro.', ref),
  'resultado passado não é evento futuro',
);
ok(
  mencionaEventoFuturo('A partida está marcada para a próxima quarta-feira (18), no Maracanã.', ref),
  'quote com "próxima quarta-feira (18)" é futuro',
);

console.log('\n2b) Evento futuro na quote');
const quoteFutura = fato(
  'Leonardo Jardim espera contar com jogadores em recuperação para o jogo contra o Athletico-PR.',
  'confirmada',
  'A partida está marcada para a próxima quarta-feira (18), no Maracanã, e o técnico espera contar com os atletas.',
  'Fri, 06 Nov 2026 00:00:00 GMT',
);
const quoteVencida = fato(
  'O Flamengo venceu o União Corinthians e subiu na tabela.',
  'confirmada',
  'O próximo jogo do Flamengo será contra o Brasília, na quarta-feira, às 20h15 (de Brasília).',
  'Sun, 01 Nov 2026 00:00:00 GMT',
);
ok(eventoFuturoNoFato(quoteFutura, ref), 'quote de 06/11 com jogo em 18/11 sustenta evento futuro');
ok(!eventoFuturoNoFato(quoteVencida, ref), 'quote de 01/11 com jogo em 04/11 não sustenta evento futuro');

console.log('\n3) Rebaixamento de fato vencido');
const vencido = fato('A próxima partida do Flamengo será contra o União Corinthians no dia 1º de novembro.');
const futuro = fato('O Flamengo enfrenta o União Corinthians em 20 de novembro.');
const passado = fato('O Flamengo venceu o Caxias do Sul por 77 a 59 em 30 de outubro.');
const { fatos, rebaixados } = rebaixarFatosFuturosDesatualizados([vencido, futuro, passado], ref);
ok(rebaixados.length === 1, 'apenas o fato vencido é rebaixado');
ok(fatos[0].categoria === 'nao_confirmada', 'fato vencido vira nao_confirmada');
ok(fatos[1].categoria === 'confirmada', 'fato futuro permanece confirmado');
ok(fatos[2].categoria === 'confirmada', 'resultado passado permanece confirmado');

console.log('\n4) Aptidão do formato');
const semFuturo = [passado, fato('O Flamengo ocupa a sétima colocação no NBB.'), quoteVencida];
const comFuturo = [...semFuturo, futuro];
const comFuturoNaQuote = [passado, quoteFutura];
ok(!validarAptidaoTemporal('pre_jogo', semFuturo, ref).ok, 'pre_jogo sem data futura é bloqueado');
ok(!validarAptidaoTemporal('onde_assistir', semFuturo, ref).ok, 'onde_assistir sem data futura é bloqueado');
ok(validarAptidaoTemporal('pre_jogo', comFuturo, ref).ok, 'pre_jogo com data futura passa');
ok(
  validarAptidaoTemporal('pre_jogo', comFuturoNaQuote, ref).ok,
  'pre_jogo com data futura só na quote passa',
);
ok(validarAptidaoTemporal('pos_jogo', semFuturo, ref).ok, 'pos_jogo não exige evento futuro');
ok(validarAptidaoTemporal('reportagem', semFuturo, ref).ok, 'reportagem não exige evento futuro');

if (falhas > 0) {
  console.error(`\n${falhas} verificação(ões) falharam.`);
  process.exit(1);
}
console.log('\nTodas as verificações passaram.');
