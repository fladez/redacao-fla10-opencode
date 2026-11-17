// Verificação determinística da checagem de quote na página da fonte.
// Uso: pnpm exec tsx src/scripts/verificar-verificacao.ts
import { quoteContidoNaPagina } from '../lib/verificacao';

let falhas = 0;

function ok(condicao: boolean, descricao: string): void {
  if (condicao) {
    console.log(`   ✓ ${descricao}`);
  } else {
    falhas += 1;
    console.error(`   ✗ ${descricao}`);
  }
}

const paginaCbf = `
  Campeonato Brasileiro - Série A 2026
  16:30 Sábado, 21 de novembro de 2026
  Nubank Parque - São Paulo - SP
  Fase Única Rodada 36 Jogo: 354
  GE TV, Globo, Premiere
  Palmeiras X Flamengo
`;

console.log('1) Células concatenadas pela extração');

ok(
  quoteContidoNaPagina(
    'Campeonato Brasileiro - Série A 2026 16:30Sábado, 21 de novembro de 2026Nubank Parque - Sao Paulo - SP',
    paginaCbf,
  ),
  'quote sem espaços entre células encontra a página',
);

ok(
  quoteContidoNaPagina('GE TV, Globo, Premiere Palmeiras X Flamengo', paginaCbf),
  'transmissão entre células também é encontrada',
);

console.log('2) Variações de acento, caixa e pontuação');

ok(
  quoteContidoNaPagina('nubank parque - sao paulo - sp', paginaCbf),
  'acento e caixa não impedem o match',
);

ok(
  quoteContidoNaPagina('16:30 sábado, 21 de novembro de 2026', paginaCbf),
  'espaço simples continua funcionando',
);

console.log('3) Trecho com migalha de navegação');

ok(
  quoteContidoNaPagina(
    'Início › Futebol › Brasileirão GE TV, Globo, Premiere Palmeiras X Flamengo',
    paginaCbf,
  ),
  'prefixo de navegação não invalida a frase que está na página',
);

console.log('4) Ausência real não passa');

ok(
  !quoteContidoNaPagina(
    'A partida será transmitida pelo Sportv e pelo Disney Plus.',
    paginaCbf,
  ),
  'quote que não está na página é recusado',
);

ok(
  !quoteContidoNaPagina('Flamengo venceu o Palmeiras por 3 a 1.', paginaCbf),
  'resultado inventado é recusado',
);

ok(!quoteContidoNaPagina('', paginaCbf), 'quote vazio é recusado');
ok(!quoteContidoNaPagina('GE TV, Globo, Premiere', ''), 'página vazia é recusada');

console.log('5) Quote curto não gera falso positivo');

ok(
  !quoteContidoNaPagina('Globo', paginaCbf),
  'palavra isolada não confirma sozinha',
);

if (falhas > 0) {
  console.error(`\n${falhas} verificação(ões) falharam.`);
  process.exit(1);
}
console.log('\nTodas as verificações de quote passaram.');
