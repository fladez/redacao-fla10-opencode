// Verificação determinística da classificação de problemas de consistência.
// Uso: pnpm exec tsx src/scripts/verificar-consistencia.ts
import {
  classificarConsistencia,
  descreverSemTrecho,
  trechoPresente,
  type PacoteTextual,
} from '../lib/consistencia';
import { discursoMetaNoTexto, type Problema } from '../lib/checagens';

let falhas = 0;

function ok(condicao: boolean, descricao: string): void {
  if (condicao) {
    console.log(`   ✓ ${descricao}`);
  } else {
    falhas += 1;
    console.error(`   ✗ ${descricao}`);
  }
}

const citacao = 'O time ainda sonha com a reta final do Brasileirão';
const corpoOriginal =
  '<p>O Flamengo venceu o Athletico-PR por 3 a 1.</p><p>O time ainda sonha com a reta final do Brasileirão.</p>';

function pacote(overrides: Partial<PacoteTextual>): PacoteTextual {
  return {
    titulo: 'Flamengo vence o Athletico-PR',
    subtitulo: 'Rubro-negro soma três pontos no Maracanã',
    corpo: corpoOriginal,
    resumoParaIa: 'O Flamengo venceu o Athletico-PR por 3 a 1 no Maracanã.',
    metaDescription:
      'O Flamengo venceu o Athletico-PR por 3 a 1 no Maracanã e segue na briga pelo título do Brasileirão.',
    tituloSeo: 'Flamengo vence o Athletico-PR',
    ...overrides,
  };
}

function problema(tipo: Problema['tipo'], trecho: string): Problema {
  return { tipo, trecho, sugestao: 'Revisar o trecho.' };
}

console.log('1) Trecho citado que saiu do pacote final');
{
  const resultado = classificarConsistencia(
    [problema('consistencia_fato', citacao)],
    pacote({}),
    pacote({
      corpo: '<p>O Flamengo venceu o Athletico-PR por 3 a 1.</p>',
      metaDescription: 'O Flamengo venceu o Athletico-PR por 3 a 1 no Maracanã.',
    }),
  );
  ok(resultado.resolvidos.length === 1, 'problema marcado como resolvido');
  ok(resultado.ativos.length === 0, 'não sobra problema ativo');
}

console.log('2) Trecho que continua no corpo');
{
  const resultado = classificarConsistencia(
    [problema('consistencia_fato', citacao)],
    pacote({}),
    pacote({}),
  );
  ok(resultado.ativos.length === 1, 'problema permanece ativo');
  ok(resultado.resolvidos.length === 0, 'nada é dado como resolvido');
}

console.log('3) Paráfrase sem âncora literal continua ativa');
{
  const resultado = classificarConsistencia(
    [problema('consistencia_fato', 'título do Brasileirão já está definido')],
    pacote({}),
    pacote({ corpo: '<p>O Flamengo venceu.</p>' }),
  );
  ok(resultado.ativos.length === 1, 'trecho não verificável não é descartado');
}

console.log('4) Problema não factual não entra na classificação');
{
  const resultado = classificarConsistencia(
    [problema('gramatica', citacao)],
    pacote({}),
    pacote({ corpo: '<p>O Flamengo venceu.</p>' }),
  );
  ok(resultado.ativos.length === 1, 'problema de gramática segue no relatório');
}

console.log('5) Busca normalizada');
{
  ok(
    trechoPresente('reta final do Brasileirão', 'A RETA FINAL DO BRASILEIRAO começa agora'),
    'ignora acento e caixa',
  );
  ok(!trechoPresente('curto', 'texto com curto'), 'trecho curto não é verificável');
}

console.log('6) Descrição sem o trecho abandonado');
{
  const descricao = descreverSemTrecho(
    'Rubro-negro soma três pontos no Maracanã',
    `O Flamengo venceu o Athletico-PR por 3 a 1. ${citacao}. O time agora pensa na próxima rodada.`,
    [citacao],
  );
  ok(descricao.length > 40, 'descrição é gerada');
  ok(!trechoPresente(citacao, descricao), 'trecho abandonado não aparece');
  ok(descricao.length <= 160, 'descrição respeita o limite de 160 caracteres');
}

console.log('7) Descrição não corta frase no meio');
{
  const descricao = descreverSemTrecho(
    '',
    'Primeira frase completa com informação suficiente para o resumo. Segunda frase que não cabe no limite de tamanho.',
    [],
    70,
  );
  ok(descricao.endsWith('.'), 'termina em frase inteira quando há espaço');
}

console.log('8) Meta-discurso sobre o dossiê');
ok(
  discursoMetaNoTexto(
    '<p>O jogo será no Couto Pereira. Os dados disponíveis não detalham a escalação do Coritiba.</p>',
  ).length > 0,
  'detecta "os dados disponíveis"',
);
ok(
  discursoMetaNoTexto('<p>O material fornecido não informa o árbitro.</p>').length > 0,
  'detecta "o material fornecido"',
);
ok(
  discursoMetaNoTexto(
    '<p>O Coritiba não informa o árbitro. O clube não especifica a escalação. ' +
      'O Flamengo também não informa os relacionados.</p>',
  ).length > 0,
  'três menções fracas viram problema',
);
ok(
  discursoMetaNoTexto(
    '<p>O jogo será no Couto Pereira, às 16h. O Coritiba ainda não divulgou a escalação.</p>',
  ).length === 0,
  'informação não divulgada pelo clube não é meta-discurso',
);
ok(
  discursoMetaNoTexto('<p>O Flamengo lidera o Brasileirão com 76 pontos.</p>').length === 0,
  'texto factual não é meta-discurso',
);

if (falhas > 0) {
  console.error(`\n${falhas} verificação(ões) falharam.`);
  process.exit(1);
}
console.log('\nTodas as verificações de consistência passaram.');
