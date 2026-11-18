// Verificação determinística da classificação de problemas de consistência.
// Uso: pnpm exec tsx src/scripts/verificar-consistencia.ts
import {
  classificarConsistencia,
  descreverSemTrecho,
  trechoPresente,
  type PacoteTextual,
} from '../lib/consistencia';
import {
  discursoMetaNoTexto,
  verificarRepeticoes,
  verificarRessalvas,
  type Problema,
} from '../lib/checagens';
import {
  dataDaAfirmacao,
  ehFatoDeProximoJogo,
  escolherVencedora,
  trechoTemData,
} from '../bots/apurador';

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
ok(
  discursoMetaNoTexto(
    '<p>O Flamengo soma 76 pontos e uma sequência de 11 jogos sem derrota, dado atribuído ao clube.</p>',
  ).length > 0,
  'detecta hesitação de apuração ("dado atribuído ao clube")',
);
ok(
  discursoMetaNoTexto(
    '<p>A informação confirmada é que os dois clubes concorrem pela liderança; ' +
      'não é necessário atribuir ao rival uma pontuação.</p>',
  ).length > 0,
  'detecta "a informação confirmada" e "não é necessário atribuir"',
);
ok(
  discursoMetaNoTexto(
    '<p>A condição confirmada é a necessidade de vencer e torcer por tropeços do rival.</p>',
  ).length > 0,
  'detecta "condição confirmada"',
);
ok(
  discursoMetaNoTexto(
    '<p>O confronto ainda não foi disputado; por isso, o resultado não pode ser tratado como garantia.</p>',
  ).length > 0,
  'detecta "não pode ser tratado como"',
);

console.log('9) Data afirmada e divergência entre fontes');
ok(
  ehFatoDeProximoJogo('O próximo jogo do Flamengo será contra o Athletico-PR em 18 de novembro.'),
  'reconhece fato de calendário ("próximo jogo")',
);
ok(
  ehFatoDeProximoJogo('O próximo adversário do Flamengo tem histórico positivo no confronto.'),
  'reconhece fato de calendário ("próximo adversário")',
);
ok(
  !ehFatoDeProximoJogo('O Flamengo venceu o Athletico-PR por 2 a 0 no Maracanã.'),
  'resultado de jogo não é fato de calendário',
);
ok(
  ehFatoDeProximoJogo('O Palmeiras enfrenta o Santos na próxima rodada, na quarta-feira, 28.'),
  'reconhece jogo da próxima rodada como fato de calendário',
);
ok(
  ehFatoDeProximoJogo('O Flamengo poderá recuperar a liderança na segunda-feira.'),
  'reconhece promessa de recuperar a liderança como fato de calendário',
);
ok(
  dataDaAfirmacao('O próximo jogo será contra o Athletico-PR em 18 de novembro.') ===
    '18 de novembro',
  'extrai a data por extenso da afirmação',
);
ok(
  trechoTemData('A partida será em 18 de novembro, no Maracanã.', '18 de novembro'),
  'data presente no trecho sustenta a afirmação',
);
ok(
  !trechoTemData(
    'O próximo compromisso será nesta segunda-feira, contra o Atlético-MG.',
    '18 de novembro',
  ),
  'data ausente do trecho não sustenta a afirmação',
);
ok(
  escolherVencedora(
    {
      descricao: 'O Flamengo está invicto há 11 jogos no Brasileirão.',
      categoria: 'confirmada',
      score: 0.8,
      divergencias: [],
      fontes: [
        {
          url: 'https://www.flamengo.com.br/noticia',
          titulo: 'Clube',
          hierarquia: 'primaria',
        },
      ],
    },
    {
      descricao: 'O Flamengo está invicto há 12 jogos no Brasileirão.',
      categoria: 'confirmada',
      score: 0.95,
      divergencias: [],
      fontes: [
        {
          url: 'https://ge.globo.com/noticia',
          titulo: 'ge',
          hierarquia: 'jornalistica',
        },
      ],
    },
  ) === 'a',
  'fonte primária vence notícia mesmo com score menor',
);
ok(
  escolherVencedora(
    {
      descricao: 'A',
      categoria: 'confirmada',
      score: 0.6,
      divergencias: [],
      fontes: [
        { url: 'https://ge.globo.com/a', titulo: 'ge', hierarquia: 'jornalistica' },
      ],
    },
    {
      descricao: 'B',
      categoria: 'confirmada',
      score: 0.9,
      divergencias: [],
      fontes: [
        { url: 'https://ge.globo.com/b', titulo: 'ge', hierarquia: 'jornalistica' },
      ],
    },
  ) === 'b',
  'mesma força: o score desempata',
);

console.log('10) Dado repetido em várias seções');
ok(
  verificarRepeticoes(
    [
      '<h3>Artilharia</h3><br><p>Viveros tem 21 gols e lidera.</p><br><br>',
      '<h3>Disputa</h3><br><p>Com 21 gols, o colombiano segue à frente.</p><br><br>',
      '<h3>Confronto</h3><br><p>Os 21 gols do atacante explicam a vantagem.</p><br><br>',
    ].join(''),
  ).some((p) => p.tipo === 'redundancia' && p.trecho.includes('21 gols')),
  'mesmo dado em três seções vira redundância',
);
ok(
  !verificarRepeticoes(
    [
      '<h3>Artilharia</h3><br><p>Viveros tem 21 gols e lidera.</p><br><br>',
      '<h3>Disputa</h3><br><p>Pedro soma 20 e aparece logo atrás.</p><br><br>',
      '<h3>Confronto</h3><br><p>O duelo entre os dois decide a ponta.</p><br><br>',
    ].join(''),
  ).some((p) => p.trecho.includes('21 gols')),
  'dado citado numa seção só não é redundância',
);

console.log('11) Ressalvas genéricas');
ok(
  verificarRessalvas(
    '<p>A produção recente é um recorte, sem garantir que o ritmo se repetirá. ' +
      'As participações diretas não substituem a classificação dos goleadores.</p>',
  ).length > 0,
  'duas ressalvas genéricas viram problema',
);
ok(
  verificarRessalvas(
    '<p>A produção recente é um recorte, sem garantir que o ritmo se repetirá. ' +
      'Pedro soma 20 gols, um a menos que Viveros.</p>',
  ).length === 0,
  'uma ressalva isolada não vira problema',
);

if (falhas > 0) {
  console.error(`\n${falhas} verificação(ões) falharam.`);
  process.exit(1);
}
console.log('\nTodas as verificações de consistência passaram.');
