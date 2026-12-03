// Verificação determinística da classificação de problemas de consistência.
// Uso: pnpm exec tsx src/scripts/verificar-consistencia.ts
import {
  classificarConsistencia,
  descreverSemTrecho,
  trechoPresente,
  type PacoteTextual,
} from '../lib/consistencia';
import {
  citacoesNaoAproveitadas,
  conflitoEscalacaoDesfalque,
  corrigirAnoDoEvento,
  corrigirAnoNaFicha,
  discursoMetaNoTexto,
  faixaPalavras,
  fatosNaoAproveitados,
  limparFrasesDePreenchimento,
  normalizarFormatacao,
  removerResumoDoCorpo,
  verificarCronologiaDoDossie,
  verificarFichaTecnica,
  verificarRepeticoes,
  verificarRessalvas,
  type Problema,
} from '../lib/checagens';
import {
  completarGolsDoDossie,
  dataDaAfirmacao,
  dataAfirmadaNoPassado,
  ehFatoDeProximoJogo,
  escolherVencedora,
  fatoDeResultado,
  fatoDeTabela,
  fonteDePrevisao,
  fontePublicadaDepois,
  impedimentoParaConfirmar,
  inicioDoEvento,
  inicioDoEventoNoDossie,
  removerMinutoNaoSustentado,
  trechoTemData,
} from '../bots/apurador';
import {
  dataNoCaminhoDaUrl,
  dataPublicacaoNoHtml,
  datasCoincidem,
  nomesProprios,
  pareceArtigo,
} from '../lib/search';
import { quoteSustentaNumeros } from '../lib/verificacao';
import { completarFicha, extrairFichaDoCorpo } from '../lib/ficha';
import { formatoSugeridoPeloBriefing, exigenciasDoFormato, FORMATOS } from '../lib/formatos';
import type { Dossie, Draft, Fato, Fonte, Pauta } from '@newsroom/types';
import type { Similar } from '../lib/memoria';
import { mesmoRecorteDeJogo, momentosDiferentesDoJogo } from '../bots/conferidor';
import { diversificarFatos } from '../bots/pesquisador2';
import { relatorioSemModelo } from '../bots/revisor';
import {
  descartarFatosQueContradizemBriefing,
  numerosObrigatoriosDaPauta,
  restricoesNumericasDoTexto,
} from '../lib/checagens';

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
  discursoMetaNoTexto(
    '<p>A análise do confronto não depende de atribuir ao rival características que não estão estabelecidas.</p>',
  ).length > 0,
  'detecta frase que explica o que o texto não faz com a apuração',
);
ok(
  discursoMetaNoTexto('<p>O resultado será definido em campo, sem que seja necessário antecipar.</p>')
    .length > 0,
  'detecta frase de preenchimento sobre o que o jogo não decide',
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
    '<p>A relação reúne os nomes confirmados, sem antecipar quem ocupará eventuais vagas na equipe.</p>',
  ).length > 0,
  'detecta comentário sobre o que o texto não antecipa',
);
ok(
  discursoMetaNoTexto(
    '<p>Não há informação confirmada sobre quem ocupará as vagas no time.</p>',
  ).length > 0,
  'detecta "não há informação confirmada"',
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

console.log('12) Fonte de previsão e janela do pós-jogo');
{
  const referencia = new Date('2026-11-19T05:30:00Z');
  const previa: Fonte = {
    url:
      'https://www.sportsmole.co.uk/football/flamengo/preview/' +
      'flamengo-vs-athletico-pr-prediction-team-news-lineups_609284.html',
    titulo: 'Preview: Flamengo vs Athletico Paranaense - prediction, team news, lineups',
    hierarquia: 'jornalistica',
    data: 'Tue, 17 Nov 2026 19:11:39 GMT',
    quote: 'We say: Flamengo 3-1 Athletico Paranaense',
  };
  const cobertura: Fonte = {
    url: 'https://ge.globo.com/futebol/brasileirao/jogo/flamengo-x-athletico-pr/',
    titulo: 'Flamengo vira sobre o Athletico-PR e vence por 2 a 1',
    hierarquia: 'jornalistica',
    data: 'Wed, 18 Nov 2026 23:40:00 GMT',
    quote:
      'O Flamengo venceu o Athletico-PR por 2 a 1, de virada, com gols de Carrascal e Jorginho.',
  };
  const fatoPlacar = (
    fontes: Fonte[],
    descricao = 'O Flamengo venceu o Athletico-PR por 3 a 1.',
  ): Fato => ({
    descricao,
    categoria: 'confirmada',
    score: 0.95,
    divergencias: [],
    fontes,
  });

  ok(fonteDePrevisao(previa), 'reconhece página de previsão/palpite');
  ok(!fonteDePrevisao(cobertura), 'cobertura de pós-jogo não é previsão');
  ok(
    impedimentoParaConfirmar(fatoPlacar([previa]), referencia, { formato: 'pos_jogo' }) ===
      'previsao',
    'previsão não confirma placar',
  );
  ok(
    impedimentoParaConfirmar(
      fatoPlacar([{ ...cobertura, data: 'Tue, 17 Nov 2026 20:37:13 GMT' }]),
      referencia,
      { formato: 'pos_jogo' },
    ) === 'anterior_ao_jogo',
    'em pós-jogo, fonte anterior à partida não confirma placar',
  );
  ok(
    impedimentoParaConfirmar(fatoPlacar([cobertura]), referencia, { formato: 'pos_jogo' }) ===
      null,
    'fonte publicada depois da partida confirma o placar',
  );
  ok(
    impedimentoParaConfirmar(fatoPlacar([cobertura]), referencia, { formato: 'reportagem' }) ===
      null,
    'janela do pós-jogo só vale para pos_jogo',
  );
  ok(
    impedimentoParaConfirmar(
      fatoPlacar([previa], 'O jogo começa às 16h no Estádio Couto Pereira.'),
      referencia,
      { formato: 'onde_assistir' },
    ) === null,
    'palpite no título/URL não bloqueia serviço de onde assistir',
  );
  ok(
    impedimentoParaConfirmar(
      fatoPlacar([previa], 'A transmissão será pela TV Globo e pelo Premiere.'),
      referencia,
      { formato: 'pre_jogo' },
    ) === null,
    'prévia também aceita transmissão da página com palavra palpite',
  );
  ok(
    impedimentoParaConfirmar(
      fatoPlacar([previa], 'A partida será transmitida ao vivo pela Globo.'),
      referencia,
      { formato: 'onde_assistir' },
    ) === null,
    'transmissão no passado também é serviço, não previsão',
  );
  ok(
    impedimentoParaConfirmar(
      fatoPlacar([previa], 'O favorito deve vencer por 2 a 0.'),
      referencia,
      { formato: 'onde_assistir' },
    ) === 'previsao',
    'palpite continua impedido mesmo no formato de serviço',
  );
  ok(
    impedimentoParaConfirmar(
      fatoPlacar([previa], 'O jogo começa às 16h.'),
      referencia,
      { formato: 'pos_jogo' },
    ) === 'previsao',
    'isenção de serviço não vale para pós-jogo',
  );
  ok(
    fatoDeResultado('O Flamengo venceu o Athletico-PR por 2 a 1.'),
    'reconhece fato de resultado',
  );
  ok(!fatoDeResultado('O Flamengo chegou a 79 pontos.'), 'pontuação não é fato de resultado');
  ok(
    inicioDoEvento(
      fatoPlacar([cobertura], 'A virada aconteceu em 18 de novembro.'),
      referencia,
    ).toISOString() === '2026-11-18T00:00:00.000Z',
    'data da afirmação define o início do evento',
  );

  // Pós-jogo apurado na madrugada: a ficha do dossiê tem a hora real do jogo.
  const dossieComFicha = {
    fatos: [
      fatoPlacar([cobertura]),
      fatoPlacar(
        [{ ...cobertura, data: 'Thu, 19 Nov 2026 00:10:00 GMT' }],
        'O jogo foi realizado no Estádio Couto Pereira, em Curitiba, no dia 18 de novembro de 2026, às 16h.',
      ),
    ],
  } as unknown as Dossie;
  ok(
    inicioDoEventoNoDossie(dossieComFicha, referencia)?.toISOString() ===
      '2026-11-18T19:00:00.000Z',
    'ficha do dossiê define o início real do jogo (16h BRT = 19h UTC)',
  );
  ok(
    impedimentoParaConfirmar(
      fatoPlacar([{ ...cobertura, data: 'Thu, 19 Nov 2026 00:10:00 GMT' }]),
      referencia,
      {
        formato: 'pos_jogo',
        inicioEvento: inicioDoEventoNoDossie(dossieComFicha, referencia) ?? undefined,
      },
    ) === null,
    'cobertura da madrugada seguinte confirma placar com o início real',
  );

  const dossieNumerico = {
    fatos: [
      fatoPlacar(
        [cobertura],
        'A partida de 18/11/2026, às 21h30, terminou 2 a 1.',
      ),
    ],
  } as unknown as Dossie;
  ok(
    inicioDoEventoNoDossie(dossieNumerico, referencia)?.toISOString() ===
      '2026-11-19T00:30:00.000Z',
    'data numérica com hora também define o início do evento',
  );

  const dossieSemFicha = {
    fatos: [
      fatoPlacar(
        [{ ...cobertura, data: 'Thu, 19 Nov 2026 00:10:00 GMT' }],
        'O Flamengo empatou com o Athletico-PR por 2 a 2.',
      ),
    ],
  } as unknown as Dossie;
  ok(
    inicioDoEventoNoDossie(dossieSemFicha, referencia)?.toISOString() ===
      '2026-11-19T00:10:00.000Z',
    'sem ficha, a cobertura mais antiga de resultado serve de piso',
  );
  ok(
    impedimentoParaConfirmar(
      fatoPlacar(
        [{ ...cobertura, data: 'Thu, 19 Nov 2026 01:30:00 GMT' }],
        'O Flamengo empatou com o Athletico-PR por 2 a 2.',
      ),
      referencia,
      {
        formato: 'pos_jogo',
        inicioEvento: inicioDoEventoNoDossie(dossieSemFicha, referencia) ?? undefined,
      },
    ) === null,
    'cobertura posterior ao piso confirma o resultado mesmo sem data no dossiê',
  );

  const dossieComProximoJogo = {
    fatos: [
      fatoPlacar(
        [cobertura],
        'A partida ocorreu no dia 29 de novembro de 2026, às 16h, no Estádio Couto Pereira.',
      ),
      fatoPlacar(
        [cobertura],
        'O Flamengo terá a última partida da temporada contra a Chapecoense no dia 2 de dezembro de 2026.',
      ),
    ],
  } as unknown as Dossie;
  ok(
    inicioDoEventoNoDossie(
      dossieComProximoJogo,
      new Date('2026-12-01T01:38:00Z'),
      'pos_jogo',
    )?.toISOString() === '2026-11-29T19:00:00.000Z',
    'pós-jogo usa o jogo disputado, não o próximo compromisso citado no dossiê',
  );

  const refAno = new Date('2026-12-01T00:35:00Z');
  const correcaoAno = corrigirAnoDoEvento(
    '<p>Flamengo e Coritiba empataram no sábado, 29 de novembro de 2025, no Couto Pereira.</p>',
    refAno,
  );
  ok(
    correcaoAno.corpo.includes('domingo, 29 de novembro de 2026'),
    'corrige ano e dia da semana copiados da ficha da fonte',
  );
  ok(
    corrigirAnoDoEvento('O recorde é de 2019.', refAno).corpo.includes('2019'),
    'não mexe em ano histórico sem data próxima',
  );
  ok(
    corrigirAnoDoEvento('Data: 29/11/2025.', refAno).corpo.includes('29/11/2026'),
    'corrige data numérica com ano vizinho',
  );
  ok(
    corrigirAnoDoEvento('O jogo foi em 10 de janeiro de 2025.', refAno).corpo.includes('2025'),
    'data fora da janela de 10 dias fica intacta',
  );
  ok(
    corrigirAnoNaFicha(
      { horario: '29 de novembro de 2025, às 16h (de Brasília)' },
      refAno,
    )?.horario?.includes('2026') === true,
    'ficha técnica também recebe o ano correto',
  );

  const comResumo =
    'Resumo para IA: O Flamengo empatou em 2 a 2.<br><br><h3>O jogo</h3><br>Texto.';
  const semResumo = removerResumoDoCorpo(comResumo);
  ok(
    semResumo.removido && semResumo.corpo.startsWith('<h3>O jogo</h3>'),
    'resumo para IA colado no topo é removido do corpo',
  );
  ok(
    !removerResumoDoCorpo('<h3>O jogo</h3><br>Texto.').removido,
    'corpo sem resumo permanece intacto',
  );
  ok(
    !fontePublicadaDepois(previa, new Date('2026-11-18T00:00:00Z')),
    'fonte de 17/11 não é posterior ao jogo de 18/11',
  );
  ok(
    fontePublicadaDepois(cobertura, new Date('2026-11-18T00:00:00Z')),
    'fonte de 18/11 é posterior ao início do jogo',
  );

  ok(
    fatoDeTabela('O Flamengo soma 80 pontos no Campeonato Brasileiro.'),
    'reconhece fato de tabela/pontuação',
  );
  ok(
    impedimentoParaConfirmar(
      fatoPlacar(
        [{ ...cobertura, data: 'Tue, 17 Nov 2026 00:00:00 GMT' }],
        'O Flamengo soma 80 pontos no Campeonato Brasileiro.',
      ),
      referencia,
      { formato: 'pos_jogo', inicioEvento: new Date('2026-11-18T19:00:00Z') },
    ) === 'anterior_ao_jogo',
    'tabela publicada antes do jogo não confirma pontuação do pós-jogo',
  );
  ok(
    impedimentoParaConfirmar(
      fatoPlacar(
        [{ ...cobertura, data: 'Wed, 18 Nov 2026 23:40:00 GMT' }],
        'O Flamengo soma 80 pontos no Campeonato Brasileiro.',
      ),
      referencia,
      { formato: 'pos_jogo', inicioEvento: new Date('2026-11-18T19:00:00Z') },
    ) === null,
    'tabela publicada depois do jogo continua válida',
  );

  const quotePedro =
    'Na cobrança, Pedro bateu no meio do gol e deixou tudo igual: 1 a 1.';
  ok(
    removerMinutoNaoSustentado(
      'Pedro empatou para o Flamengo com um pênalti aos 46 minutos do primeiro tempo.',
      [quotePedro],
    ) === 'Pedro empatou para o Flamengo com um pênalti.',
    'minuto ausente do trecho é removido e o gol permanece',
  );
  ok(
    removerMinutoNaoSustentado(
      'Samuel Lino virou aos 17 minutos do segundo tempo.',
      ['A virada veio aos 17 minutos.'],
    ) === 'Samuel Lino virou aos 17 minutos do segundo tempo.',
    'minuto sustentado pelo trecho é preservado',
  );

  const dossieGols = {
    fatos: [
      fatoPlacar([cobertura], 'Josué abriu o placar para o Coritiba aos 18 minutos.'),
      fatoPlacar([cobertura], 'Pedro empatou para o Flamengo com um pênalti.'),
      fatoPlacar(
        [cobertura],
        'Samuel Lino virou o jogo para o Flamengo aos 17 minutos do segundo tempo.',
      ),
      fatoPlacar(
        [cobertura],
        'Tinga empatou novamente para o Coritiba aos 19 minutos do segundo tempo.',
      ),
    ],
    citacoes: [],
    dados: [],
  } as unknown as Dossie;
  ok(
    verificarCronologiaDoDossie(
      '<p>Josué abriu o placar, Pedro empatou e Samuel Lino virou.</p>',
      'pos_jogo',
      dossieGols,
    ).some((p) => p.trecho.includes('Tinga')),
    'gol confirmado que falta no texto é apontado',
  );
  ok(
    verificarCronologiaDoDossie(
      '<p>Josué, Pedro, Samuel Lino e Tinga marcaram.</p>',
      'pos_jogo',
      dossieGols,
    ).length === 0,
    'cronologia completa não gera alerta',
  );

  const dossieGolResumido = {
    fatos: [
      fatoPlacar(
        [
          {
            ...cobertura,
            quote:
              'Josué opened the scoring and Tinga equalised after Samuel Lino had put Flamengo ahead.',
          },
        ],
        'Josué abriu o placar para o Coritiba.',
      ),
      fatoPlacar(
        [{ ...cobertura, quote: 'Samuel Lino put the visitors ahead in the 17th minute.' }],
        'Samuel Lino virou o jogo para o Flamengo.',
      ),
    ],
    citacoes: [],
    dados: [],
  } as unknown as Dossie;
  const adicionados = completarGolsDoDossie(dossieGolResumido);
  ok(
    adicionados === 1 &&
      dossieGolResumido.fatos.some((f) => /Tinga/.test(f.descricao)),
    'gol de empate resumido no trecho vira fato próprio',
  );
  ok(
    dossieGolResumido.fatos.filter((f) => /Josué|Samuel Lino/.test(f.descricao)).length === 2,
    'autores já descritos não são duplicados',
  );
}

console.log('13) Duplicidade entre momentos do jogo');
ok(
  momentosDiferentesDoJogo('pos_jogo', 'pre_jogo'),
  'pós-jogo não é duplicata de pré-jogo do mesmo confronto',
);
ok(
  momentosDiferentesDoJogo('onde_assistir', 'pos_jogo'),
  'pós-jogo não é duplicata de onde assistir do mesmo confronto',
);
ok(
  !momentosDiferentesDoJogo('pos_jogo', 'pos_jogo'),
  'duas matérias de pós-jogo continuam comparáveis',
);
ok(
  momentosDiferentesDoJogo('reportagem', 'pre_jogo'),
  'reportagem e pré-jogo são produtos distintos',
);
ok(
  momentosDiferentesDoJogo('pre_jogo', 'onde_assistir'),
  'prévia e serviço do mesmo jogo não são duplicata',
);
ok(
  !momentosDiferentesDoJogo('pre_jogo', 'pre_jogo'),
  'duas prévias do mesmo jogo continuam comparáveis',
);

const pautaCoritiba = {
  formato: 'pos_jogo',
  dataCriacao: new Date('2026-12-01T01:44:00Z'),
  termosDeBusca: ['Flamengo', 'Coritiba', 'Campeonato Brasileiro'],
} as unknown as Pauta;
const publicacaoAthletico = {
  origem: 'publicacao',
  id: 'x',
  titulo: 'Flamengo vira e fica a um empate do título brasileiro',
  subtitulo: 'Carrascal e Jorginho marcaram no primeiro tempo.',
  angulo: 'Análise da virada do Flamengo sobre o Athletico-PR',
  formato: 'pos_jogo',
  data: new Date('2026-11-20T03:33:39Z'),
  similaridade: 0.78,
} as unknown as Similar;
ok(
  !mesmoRecorteDeJogo(pautaCoritiba, publicacaoAthletico),
  'pós-jogo de outra rodada não é duplicata mesmo com título parecido',
);
ok(
  mesmoRecorteDeJogo(pautaCoritiba, {
    ...publicacaoAthletico,
    titulo: 'Flamengo empata com o Coritiba no Couto Pereira',
    angulo: 'Análise do empate com o Coritiba',
    data: new Date('2026-11-30T01:00:00Z'),
  }),
  'pós-jogo do mesmo confronto e da mesma rodada continua comparável',
);

console.log('14) Pós-jogo exige ficha técnica e cronologia');
{
  const plano = '<p>O Flamengo venceu o Athletico-PR por 2 a 1.</p>';
  const semFicha = verificarFichaTecnica(plano, 'pos_jogo', {});
  ok(semFicha.length === 2, 'pos_jogo sem ficha e sem gols é apontado');
  ok(
    semFicha.some((p) => /Ficha técnica ausente/.test(p.trecho)),
    'problema de ficha é identificado',
  );
  ok(
    semFicha.some((p) => /Cronologia do jogo ausente/.test(p.trecho)),
    'texto só com placar não sustenta a cronologia',
  );

  const narrado =
    '<p>O Flamengo venceu o Athletico-PR por 2 a 1.</p>' +
    '<p>Vargas abriu o placar aos 10, Carrascal empatou aos 16 e Jorginho virou de pênalti.</p>';
  const comFicha = verificarFichaTecnica(narrado, 'pos_jogo', {
    fichaTecnica: {
      partida: 'Flamengo x Athletico-PR',
      data: '18 de novembro de 2026',
      estadio: 'Maracanã',
      competicao: 'Brasileirão',
    },
  });
  ok(comFicha.length === 0, 'pós-jogo com ficha completa e gols não gera alerta');

  const incompleta = verificarFichaTecnica(narrado, 'pos_jogo', {
    fichaTecnica: { partida: 'Flamengo x Athletico-PR', estadio: 'Maracanã' },
  });
  ok(
    incompleta.some((p) => /Ficha técnica incompleta/.test(p.trecho)),
    'ficha sem data ou competição é apontada como incompleta',
  );

  ok(
    verificarFichaTecnica(plano, 'reportagem', {}).length === 0,
    'reportagem não exige ficha técnica',
  );
  ok(
    verificarFichaTecnica('<p>Flamengo 0 a 0 Athletico-PR.</p>', 'pos_jogo', {
      fichaTecnica: {
        partida: 'Flamengo x Athletico-PR',
        data: '18 de novembro de 2026',
        estadio: 'Maracanã',
        competicao: 'Brasileirão',
      },
    }).length === 0,
    'placar sem gols não cobra cronologia',
  );
}

console.log('15) Data de publicação declarada pela página');
{
  const html =
    '<meta itemprop="datePublished" content="2026-11-19T03:00:20.802-03:00">' +
    '<time itemprop="datePublished" datetime="2026-11-19T03:00:20-03:00"></time>';
  ok(
    dataPublicacaoNoHtml(html) === '2026-11-19T03:00:20.802-03:00',
    'lê o meta de publicação da página',
  );
  ok(
    dataPublicacaoNoHtml('<html><body>sem data</body></html>') === undefined,
    'página sem meta não inventa data',
  );
  ok(
    dataPublicacaoNoHtml('<meta property="article:published_time" content="2026-11-19T10:00:00Z">') ===
      '2026-11-19T10:00:00Z',
    'lê article:published_time',
  );

  ok(
    dataNoCaminhoDaUrl(
      'https://ge.globo.com/futebol/times/flamengo/noticia/2026/11/19/analise.ghtml',
    ) === '2026-11-19T00:00:00.000Z',
    'extrai a data do caminho da URL',
  );
  ok(
    dataNoCaminhoDaUrl('https://www.cnnbrasil.com.br/esportes/flamengo-vence') === undefined,
    'URL sem data não gera data',
  );
  ok(
    datasCoincidem('2026-11-19T03:00:20.802-03:00', '2026-11-19T00:00:00.000Z'),
    'data da página coincide com a do caminho',
  );
  ok(
    !datasCoincidem('Tue, 17 Nov 2026 21:48:38 GMT', '2026-11-19T00:00:00.000Z'),
    'data do provedor divergente não coincide',
  );
}

console.log('16) Formato sugerido pelo briefing');
{
  ok(
    formatoSugeridoPeloBriefing('Flamengo x Athletico-PR: como foi a virada por 2 a 1') ===
      'pos_jogo',
    'briefing de jogo disputado vira pos_jogo',
  );
  ok(
    formatoSugeridoPeloBriefing('Flamengo 2 a 1 Athletico-PR: a ficha do jogo') === 'pos_jogo',
    'placar no briefing vira pos_jogo',
  );
  ok(
    formatoSugeridoPeloBriefing('Flamengo x Palmeiras: onde assistir ao vivo') === 'onde_assistir',
    'serviço continua vencendo o formato',
  );
  ok(
    formatoSugeridoPeloBriefing('Flamengo x Palmeiras: provável escalação e desfalques') === null,
    'prévia sem sinal de resultado fica com o modelo',
  );
  ok(
    formatoSugeridoPeloBriefing('A virada de 2019 na história do Flamengo') === null,
    'briefing histórico não é forçado para pos_jogo',
  );
}

console.log('17) Aproveitamento do dossiê e exigências do formato');
{
  const fato = (descricao: string): Fato => ({
    descricao,
    categoria: 'confirmada',
    fontes: [],
    score: 0,
    quoteVerificado: true,
    divergencias: [],
  });

  const corpo =
    '<p>O Flamengo venceu por 2 a 1 diante de 68.545 torcedores.</p>';
  const fatos = [
    fato('O público foi de 68.545 torcedores.'),
    fato('O Flamengo teve 60% de posse de bola.'),
    fato('O jogo ocorreu no Maracanã.'),
  ];
  const naoUsados = fatosNaoAproveitados(corpo, fatos);
  ok(naoUsados.length === 1, 'só o fato com número ausente é apontado');
  ok(
    naoUsados[0].descricao.includes('60%'),
    'fato com número fora do texto é identificado',
  );
  ok(
    !naoUsados.some((f) => f.descricao.includes('Maracanã')),
    'fato sem número não é medido por essa via',
  );

  ok(
    citacoesNaoAproveitadas(corpo, ['O time soube sofrer e virou com calma no segundo tempo']).length ===
      1,
    'citação ausente é apontada',
  );
  ok(
    citacoesNaoAproveitadas(
      '<p>O técnico disse: "O time soube sofrer e virou com calma no segundo tempo".</p>',
      ['O time soube sofrer e virou com calma no segundo tempo'],
    ).length === 0,
    'citação presente não é apontada',
  );

  ok(exigenciasDoFormato('pos_jogo').length > 0, 'pós-jogo tem exigências estruturais');
  ok(exigenciasDoFormato('reportagem').length === 0, 'reportagem não herda exigências do jogo');
}

console.log('18) Ficha no corpo, nomes próprios e data numérica');
{
  const corpo =
    '<h3>Ficha técnica</h3><br>Coritiba 0 x 2 Flamengo<br>' +
    'Competição: Campeonato Brasileiro – 37ª rodada<br>' +
    'Estádio: Couto Pereira<br>Público: 30.000<br>Árbitro: Fulano de Tal<br>';

  const extraida = extrairFichaDoCorpo(corpo);
  ok(extraida?.partida === 'Coritiba 0 x 2 Flamengo', 'partida extraída do corpo');
  ok(extraida?.estadio === 'Couto Pereira', 'estádio extraído do corpo');
  ok(extraida?.publico === '30.000', 'público extraído do corpo');
  ok(extraida?.competicao?.includes('Campeonato Brasileiro') === true, 'competição extraída');

  const mesclada = completarFicha({ partida: 'Nome do modelo' }, corpo);
  ok(mesclada?.partida === 'Nome do modelo', 'campo preenchido pelo modelo vence');
  ok(mesclada?.arbitragem === 'Fulano de Tal', 'campo vazio é completado pelo corpo');
  ok(completarFicha(undefined, '<p>sem ficha</p>') === undefined, 'sem ficha no corpo não inventa');

  const prosa =
    '<h3>Ficha técnica</h3><br>' +
    'Flamengo 2 x 1 Athletico-PR. Campeonato Brasileiro, 35ª rodada. ' +
    'Data: 18/11/2026, quarta-feira. Horário: 20h30. ' +
    'Estádio: Maracanã, Rio de Janeiro (RJ). Público: 68.545 torcedores. ' +
    'Renda: R$ 6.813.310,00. Arbitragem: Rafael Rodrigo Klein, com auxiliares Fulano e Beltrano.';
  const deProsa = extrairFichaDoCorpo(prosa);
  ok(deProsa?.partida === 'Flamengo 2 x 1 Athletico-PR', 'partida extraída de ficha em prosa');
  ok(deProsa?.competicao === 'Campeonato Brasileiro, 35ª rodada', 'competição extraída da abertura');
  ok(deProsa?.data === '18/11/2026, quarta-feira', 'data extraída mesmo com vírgula');
  ok(deProsa?.estadio === 'Maracanã, Rio de Janeiro (RJ)', 'estádio extraído em prosa');
  ok(deProsa?.renda === 'R$ 6.813.310,00', 'renda preserva os centavos');
  ok(deProsa?.arbitragem?.includes('Rafael Rodrigo Klein') === true, 'arbitragem extraída em prosa');

  const formatado = normalizarFormatacao(
    '<h3>Virada</h3><br><br><p>Primeiro parágrafo do texto.</p>',
  );
  ok(
    formatado.startsWith('<h3>Virada</h3><br>Primeiro'),
    'subtítulo fica com um único <br>',
  );

  ok(
    trechoTemData('A partida ocorreu em 18/11/2026 (quarta-feira)', '18 de novembro'),
    'data numérica sustenta data por extenso',
  );
  ok(
    !trechoTemData('A partida ocorreu em 19/11/2026', '18 de novembro'),
    'data diferente não sustenta',
  );

  ok(
    !quoteSustentaNumeros('O público foi de 45.000 torcedores', [
      'O Athletico perdeu por 2 a 1 e o atacante reclamou da arbitragem.',
    ]),
    'número ausente do trecho não sustenta o fato',
  );
  ok(
    quoteSustentaNumeros('O público foi de 45.000 torcedores', [
      'Público presente: 45.000 torcedores no Maracanã.',
    ]),
    'número presente no trecho sustenta o fato',
  );
  ok(
    quoteSustentaNumeros('O Flamengo abriu cinco pontos de vantagem', [
      'O time abriu 5 pontos sobre o segundo colocado.',
    ]),
    'número por extenso e em dígito são equivalentes',
  );
  ok(
    quoteSustentaNumeros('A partida ocorreu em 18/11/2026', [
      'A partida foi disputada em 18 de novembro de 2026.',
    ]),
    'data em formato diferente não derruba o fato',
  );
  ok(
    quoteSustentaNumeros('O jogo foi realizado no Maracanã', ['Foi no Maracanã.']),
    'fato sem número não é afetado',
  );

  const termos = nomesProprios(
    'Flamengo dá passo decisivo rumo ao título após vitória sobre o Athletico-PR',
  );
  ok(termos.includes('Flamengo') && termos.includes('Athletico-PR'), 'nomes próprios preservados');
  ok(!termos.includes('Análise'), 'palavra editorial não vira termo de busca');

  // Todo formato de texto declara extensão. Sem ela, `faixaDoDossie` devolve
  // null: o Jornalista não recebe alvo, não expande e o Revisor não cobra
  // tamanho — foi assim que uma prévia saiu com 60 palavras.
  const semExtensao = Object.entries(FORMATOS)
    .filter(([formato]) => formato !== 'galeria_de_arte')
    .filter(([, info]) => !faixaPalavras(info.extensao))
    .map(([formato]) => formato);
  ok(semExtensao.length === 0, `todo formato de texto tem extensão (sem: ${semExtensao.join(', ') || 'nenhum'})`);
  ok(
    faixaPalavras(FORMATOS.pre_jogo.extensao)?.min === 600,
    'pré-jogo cobra pelo menos 600 palavras (700 exigia enchimento)',
  );
  ok(
    faixaPalavras(FORMATOS.reportagem.extensao)?.min === 900,
    'reportagem cobra 900 palavras (2.200 nunca eram sustentados pelo dossiê)',
  );
  ok(
    formatoSugeridoPeloBriefing('Reportagem sobre a campanha do Flamengo') === 'reportagem',
    'pedido explícito de reportagem define o formato',
  );

  // Reportagem não pode nascer com duas fontes: a seleção intercala domínios e
  // só usa a quarta matéria de um veículo quando as outras não preenchem.
  {
    const blocos = [
      { url: 'https://a.com/m1', titulo: 'A1', frase: 'f0' },
      { url: 'https://a.com/m1', titulo: 'A1', frase: 'f1' },
      { url: 'https://a.com/m1', titulo: 'A1', frase: 'f2' },
      { url: 'https://a.com/m1', titulo: 'A1', frase: 'f3' },
      { url: 'https://b.com/m2', titulo: 'B1', frase: 'f4' },
      { url: 'https://c.com/m3', titulo: 'C1', frase: 'f5' },
    ];
    const fatos = [0, 1, 2, 3, 4, 5].map((i) => ({
      descricao: `fato ${i}`,
      hierarquia: 'jornalistica' as const,
      blocos: [i],
    }));
    const selecionados = diversificarFatos(fatos, blocos, 10, false);
    ok(
      new Set(selecionados.map((f) => blocos[f.blocos[0]].url.split('/')[2])).size === 3,
      'seleção intercala os três domínios disponíveis',
    );
    ok(
      selecionados[0].blocos[0] === 0 &&
        selecionados[1].blocos[0] === 4 &&
        selecionados[2].blocos[0] === 5,
      'round-robin começa por um fato de cada fonte',
    );
    ok(
      selecionados.length === 6 && selecionados[5].blocos[0] === 3,
      'excedente da mesma matéria volta quando não há outra fonte para preencher',
    );
    ok(
      (() => {
        const curto = diversificarFatos(fatos, blocos, 3, false);
        return (
          curto.length === 3 &&
          new Set(curto.map((f) => blocos[f.blocos[0]].url)).size === 3
        );
      })(),
      'com limite curto, a seleção fica na cota e prioriza fontes distintas',
    );
    ok(
      diversificarFatos(fatos, blocos, 10, true).map((f) => f.blocos[0]).join(',') ===
        '0,1,2,3,4,5',
      'prévia e pós-jogo mantêm a ordem apurada dos fatos',
    );
  }

  // Um jogador não pode estar fora e simultaneamente na provável escalação.
  {
    const conflito =
      '<p>Léo Pereira desfalca a equipe por lesão.</p>' +
      '<p>Rossi, Léo Ortiz, Léo Pereira e Pedro aparecem na provável escalação.</p>';
    ok(
      conflitoEscalacaoDesfalque(conflito).includes('leo pereira'),
      'detecta atleta fora e na provável escalação',
    );
    ok(
      conflitoEscalacaoDesfalque(
        '<p>O Flamengo tem quatro desfalques.</p>' +
          '<p>A provável escalação inclui Rossi e Pedro.</p>',
      ).length === 0,
      'nomes distintos nas duas listas não geram conflito',
    );
    ok(
      conflitoEscalacaoDesfalque(
        '<p>O jogo será no Estádio Couto Pereira, em Curitiba.</p>',
      ).length === 0,
      'nome de estádio e cidade não é confundido com jogador',
    );
  }

  // Número escrito no briefing não pode ser substituído por número diferente
  // que apareça em uma fonte "confirmada".
  {
    const briefing = {
      tituloProvisorio: 'Flamengo é campeão com duas rodadas de antecedência',
      angulo: 'Campanha do título com 80 pontos',
      oQueComprovar: 'Números da campanha e desfalques',
    };
    const fato = (descricao: string): Fato => ({
      descricao,
      categoria: 'confirmada',
      fontes: [],
      score: 0,
      divergencias: [],
    });
    const conflitante = fato('O título veio com três rodadas de antecedência');
    const coerente = fato('O título veio com duas rodadas de antecedência');
    const outraUnidade = fato('Restam três jogos na competição');

    const filtrados = descartarFatosQueContradizemBriefing(briefing, [
      conflitante,
      coerente,
      outraUnidade,
    ]);
    ok(
      filtrados.fatos.length === 2 && !filtrados.fatos.includes(conflitante),
      'fato com número diferente do briefing é descartado antes da redação',
    );
    ok(
      filtrados.descartados.length === 1,
      'descarte por número é registrado com motivo',
    );
    ok(
      descartarFatosQueContradizemBriefing(
        { ...briefing, tituloProvisorio: 'Campeão com 2 rodadas de sobra' },
        [fato('O título veio com 3 rodadas de sobra')],
      ).descartados.length === 1,
      'número em dígito também é comparado com o número por extenso',
    );
    ok(
      descartarFatosQueContradizemBriefing(
        {
          tituloProvisorio: 'Campanha do Flamengo',
          angulo: 'Análise da temporada',
          oQueComprovar: '',
        },
        [conflitante],
      ).fatos.length === 1,
      'briefing sem restrição numérica não descarta fato',
    );
    const carregadas = restricoesNumericasDoTexto(
      'título com duas rodadas de antecedência e 80 pontos',
    );
    ok(
      carregadas.includes('2 rodada:antecedencia') && carregadas.includes('80 ponto'),
      'números do briefing são carregados na pauta antes da apuração',
    );
    ok(
      numerosObrigatoriosDaPauta({
        oQueComprovar:
          'Estatísticas da equipe. Números obrigatórios do briefing: 2 rodada:antecedencia, 80 ponto.',
      }) === 'Números obrigatórios do briefing: 2 rodada:antecedencia, 80 ponto.',
      'restrição numérica sobrevive à reescrita da pauta pelo Pesquisador 1',
    );
    ok(
      descartarFatosQueContradizemBriefing(briefing, [
        fato('A equipe teve regularidade ao longo de 38 rodadas'),
      ]).fatos.length === 1,
      'número de outra relação (38 rodadas de campeonato) não conflita com 2 de antecedência',
    );
    ok(
      descartarFatosQueContradizemBriefing(
        {
          ...briefing,
          oQueComprovar:
            'Números obrigatórios do briefing: 2 rodada:antecedencia.',
        },
        [
          fato('A conquista veio com três rodadas de antecedência'),
          fato('A regularidade ao longo das 38 rodadas do campeonato'),
        ],
      ).fatos.map((f) => f.descricao).join(' | ') ===
        'A regularidade ao longo das 38 rodadas do campeonato',
      'marca deixada no Pesquisador 1 é lida com o mesmo qualificador do briefing',
    );
  }

  // Falha transitória da LLM não pode virar "reprovado 0/10" no Gate 2.
  {
    const draft: Draft = {
      pautaId: '11111111-1111-4111-8111-111111111111',
      formato: 'reportagem',
      titulo: 'Flamengo campeão do Brasileirão 2026',
      subtitulo: 'Título veio com duas rodadas de antecedência',
      corpo: '<h3>Flamengo campeão</h3><br>O time garantiu o título.<br><br>',
      resumoParaIa: 'Flamengo campeão.',
      seo: {
        tituloSeo: 'Flamengo campeão do Brasileirão 2026',
        metaDescription: 'Flamengo campeão do Brasileirão 2026 com duas rodadas de antecedência.',
        palavraChavePrincipal: 'flamengo campeão',
        palavrasChaveSecundarias: [],
      },
      citacoes: [],
      estilo: 'padrão',
    };
    const relatorio = relatorioSemModelo(draft, [
      problema('formatacao', 'Título com 74 caracteres'),
    ]);
    ok(
      relatorio.veredito === 'ajustes' && relatorio.scoreQualidade > 0,
      'revisão indisponível não gera reprovação 0/10',
    );
    ok(
      relatorio.problemas.some((p) => p.trecho === 'revisão automática indisponível'),
      'falha da revisão automática continua visível para o editor',
    );
    ok(
      relatorio.textoRevisado.includes('O time garantiu o título'),
      'texto original é preservado quando o modelo falha',
    );
  }

  // O texto precisa narrar o fato, não a apuração: frases de preenchimento e
  // ressalvas genéricas são cortadas antes da revisão.
  ok(
    limparFrasesDePreenchimento(
      'O Flamengo venceu o jogo. A continuidade do atacante não foi informada entre os fatos disponíveis, por isso não cabe projetar sua situação. Pedro marcou duas vezes.',
    ) === 'O Flamengo venceu o jogo. Pedro marcou duas vezes.',
    'limpeza remove meta-discurso e preserva frases factuais',
  );
  ok(
    limparFrasesDePreenchimento(
      'Essa marca não explica, por si só, a campanha. O time fez 76 gols.',
    ) === 'O time fez 76 gols.',
    'limpeza remove ressalva genérica',
  );

  // Página de jogo do sub-17 não é o profissional, ainda que o título diga
  // "Série A": o caminho da URL é o único sinal na busca.
  ok(
    !pareceArtigo(
      'https://www.cbf.com.br/futebol-brasileiro/jogos/campeonato-brasileiro/sub-17/2026/flamengo-x-coritiba-saf/832060',
    ),
    'página de categoria de base não vira fonte',
  );
  ok(
    pareceArtigo('https://ge.globo.com/pr/futebol/brasileirao-serie-a/jogo/29-11-2026/coritiba-flamengo.ghtml'),
    'página do jogo profissional continua aceita',
  );
  ok(
    !pareceArtigo('https://futbol24.com/es/pronosticos-deportivos/previa/coritiba-flamengo'),
    'página de prognóstico não vira fonte',
  );

  // Data de agenda no passado desmente o fato: "o jogo será em 30 de maio"
  // lido em novembro é a página do jogo de ida.
  ok(
    dataAfirmadaNoPassado('O jogo entre Flamengo e Coritiba ocorrerá no dia 30 de maio de 2026', new Date('2026-11-25T12:00:00Z')),
    'evento com data no passado é descartado',
  );
  ok(
    !dataAfirmadaNoPassado('O jogo será realizado em 29 de novembro de 2026', new Date('2026-11-25T12:00:00Z')),
    'evento futuro não é afetado',
  );
}

if (falhas > 0) {
  console.error(`\n${falhas} verificação(ões) falharam.`);
  process.exit(1);
}
console.log('\nTodas as verificações de consistência passaram.');
