// Verificação determinística do serviço de transmissão no dossiê.
// Uso: pnpm exec tsx src/scripts/verificar-servico.ts
import {
  fatoDeTransmissao,
  mencionaTransmissao,
  preferirTransmissaoOficial,
  validarServicoDoDossie,
} from '../lib/servico';
import { formatoSugeridoPeloBriefing } from '../lib/formatos';
import { padroesConfrontoInvertido, resultadoDoConfrontoInvertido } from '../lib/confronto';
import type { Fato } from '@newsroom/types';

let falhas = 0;

function ok(condicao: boolean, descricao: string): void {
  if (condicao) {
    console.log(`   ✓ ${descricao}`);
  } else {
    falhas += 1;
    console.error(`   ✗ ${descricao}`);
  }
}

function fato(
  descricao: string,
  categoria: Fato['categoria'] = 'confirmada',
  quote?: string,
  url = 'https://exemplo.test',
): Fato {
  return {
    descricao,
    categoria,
    fontes: quote
      ? [{ url, titulo: 'Fonte', hierarquia: 'jornalistica', quote }]
      : [],
    score: 0.9,
    divergencias: [],
  };
}

console.log('1) Reconhecimento de transmissão');
ok(mencionaTransmissao('A transmissão será pela Globo e pelo Premiere.'), 'cita transmissão e canais');
ok(mencionaTransmissao('Onde assistir: Sportv e YouTube.'), 'cita onde assistir e plataformas');
ok(mencionaTransmissao('Jogo terá TV aberta e streaming.'), 'cita TV e streaming');
ok(!mencionaTransmissao('O Flamengo venceu por 3 a 1.'), 'não confunde resultado com transmissão');
ok(!mencionaTransmissao('O técnico falou sobre a preparação.'), 'não confunde entrevista com transmissão');
ok(!mencionaTransmissao(''), 'texto vazio não conta');

console.log('2) Fato de transmissão exige categoria utilizável');
ok(fatoDeTransmissao(fato('Transmissão pela ESPN.', 'confirmada')), 'fato confirmado conta');
ok(fatoDeTransmissao(fato('Jogo na TV.', 'contexto', 'Transmissão pela Globo.')), 'quote de contexto conta');
ok(!fatoDeTransmissao(fato('Transmissão pela ESPN.', 'nao_confirmada')), 'fato não confirmado não conta');
ok(!fatoDeTransmissao(fato('O time venceu por 3 a 1.', 'confirmada')), 'fato sem transmissão não conta');

console.log('3) Aptidão do formato');
{
  const comServico = validarServicoDoDossie('onde_assistir', [
    fato('Jogo às 16h30.', 'confirmada'),
    fato('Transmissão pela Globo e Premiere.', 'confirmada'),
  ]);
  ok(comServico.ok, 'onde_assistir com transmissão passa');

  const semServico = validarServicoDoDossie('onde_assistir', [
    fato('Jogo às 16h30, no Nubank Parque.', 'confirmada'),
  ]);
  ok(!semServico.ok, 'onde_assistir sem transmissão é recusado');
  ok(
    /transmissão/i.test(semServico.motivo ?? ''),
    'motivo explica a falta de transmissão',
  );

  const soNaoConfirmada = validarServicoDoDossie('onde_assistir', [
    fato('Transmissão pela ESPN.', 'nao_confirmada'),
  ]);
  ok(!soNaoConfirmada.ok, 'transmissão não confirmada não libera o formato');

  ok(
    validarServicoDoDossie('pre_jogo', [fato('Jogo às 16h30.', 'confirmada')]).ok,
    'pre_jogo sem transmissão continua aceito',
  );
  ok(
    validarServicoDoDossie('reportagem', [fato('O time venceu.', 'confirmada')]).ok,
    'reportagem não exige transmissão',
  );
}

console.log('4) Briefing que pede serviço vira onde_assistir');
ok(
  formatoSugeridoPeloBriefing(
    'Onde assistir Palmeiras x Flamengo ao vivo: TV, streaming, horário e escalações',
  ) === 'onde_assistir',
  'pedido explícito de "onde assistir"',
);
ok(
  formatoSugeridoPeloBriefing('Onde ver Flamengo x Vasco na TV e no streaming') ===
    'onde_assistir',
  '"onde ver" com TV/streaming',
);
ok(
  formatoSugeridoPeloBriefing('Onde acompanhar o jogo do Flamengo nesta quarta') ===
    'onde_assistir',
  '"onde acompanhar"',
);
ok(
  formatoSugeridoPeloBriefing('Onde passa Flamengo x Grêmio?') === 'onde_assistir',
  '"onde passa"',
);
ok(
  formatoSugeridoPeloBriefing('Flamengo x Palmeiras: onde será transmitido o jogo') ===
    'onde_assistir',
  '"onde será transmitido"',
);
ok(
  formatoSugeridoPeloBriefing('Flamengo busca consolidar liderança contra o Grêmio no Maracanã') ===
    null,
  'prévia comum não é forçada para onde_assistir',
);
ok(
  formatoSugeridoPeloBriefing('Flamengo vence o Vasco e assume a liderança') === null,
  'pós-jogo não é forçado para onde_assistir',
);

console.log('5) Confronto com mando invertido');
ok(
  padroesConfrontoInvertido('Onde assistir Palmeiras x Flamengo: TV, streaming')[0] ===
    'flamengo x palmeiras',
  'extrai o jogo de volta de "Palmeiras x Flamengo"',
);
ok(
  padroesConfrontoInvertido('Flamengo x Coritiba: onde assistir e horário')[0] ===
    'coritiba x flamengo',
  'extrai o jogo de volta de "Flamengo x Coritiba"',
);
ok(
  padroesConfrontoInvertido('Flamengo x Athletico-PR ao vivo').includes(
    'athletico pr x flamengo',
  ),
  'cobre adversário com sigla (Athletico-PR)',
);
ok(
  padroesConfrontoInvertido('Flamengo x Red Bull Bragantino no Maracanã').includes(
    'red bull bragantino x flamengo',
  ),
  'cobre adversário composto (Red Bull Bragantino)',
);
ok(
  padroesConfrontoInvertido('Flamengo encara o Palmeiras no Maracanã').length === 0,
  'título sem "x" não gera padrão',
);
{
  const padroes = padroesConfrontoInvertido('Palmeiras x Flamengo: onde assistir');
  ok(
    resultadoDoConfrontoInvertido(
      'Flamengo x Palmeiras: retrospecto, arbitragem e outras informações',
      'https://www.flamengo.com.br/noticias/futebol/flamengo-x-palmeiras--retrospecto',
      padroes,
    ),
    'página do jogo de ida é identificada',
  );
  ok(
    !resultadoDoConfrontoInvertido(
      'Palmeiras x Flamengo: informações sobre ingressos',
      'https://www.cbf.com.br/futebol-brasileiro/jogos/palmeiras-x-flamengo/832244',
      padroes,
    ),
    'página do jogo de volta não é descartada',
  );
  ok(
    !resultadoDoConfrontoInvertido('Flamengo e Palmeiras disputam liderança', 'https://x.test/a', padroes),
    'notícia sem mando explícito não é descartada',
  );
}

console.log('6) Transmissão oficial vence fonte secundária');
{
  const oficial = fato(
    'A transmissão será pela Globo e pelo Premiere.',
    'confirmada',
    'Transmissão pela Globo e Premiere.',
    'https://www.cbf.com.br/futebol-brasileiro/jogos/campeonato-brasileiro/serie-a/2026/x/832258',
  );
  const secundaria = fato(
    'A transmissão será pela Globo, Premiere, Globoplay e CazéTV.',
    'confirmada',
    'A transmissão será pela Globo, Premiere, Globoplay e CazéTV.',
    'https://www.futverdao.com.br/jogo/palmeiras-x-flamengo',
  );
  const local = fato('O jogo será no Nubank Parque.', 'confirmada', 'No Nubank Parque.');

  const divergente = preferirTransmissaoOficial([oficial, secundaria, local]);
  ok(divergente.descartados === 1, 'descarta a transmissão da fonte secundária');
  ok(
    divergente.fatos.includes(oficial) && !divergente.fatos.includes(secundaria),
    'mantém a transmissão oficial',
  );
  ok(divergente.fatos.includes(local), 'fatos que não são de transmissão permanecem');

  const semOficial = preferirTransmissaoOficial([secundaria, local]);
  ok(semOficial.descartados === 0, 'sem fonte oficial, nenhuma transmissão é descartada');

  const unica = preferirTransmissaoOficial([oficial, local]);
  ok(unica.descartados === 0, 'transmissão única não é mexida');

  const duasOficiais = preferirTransmissaoOficial([
    oficial,
    fato(
      'A transmissão será também no Globoplay.',
      'confirmada',
      'Também no Globoplay.',
      'https://www.flamengo.com.br/noticias/ingressos/palmeiras-x-flamengo',
    ),
  ]);
  ok(duasOficiais.descartados === 0, 'duas fontes oficiais não se descartam');
}

if (falhas > 0) {
  console.error(`\n${falhas} verificação(ões) falharam.`);
  process.exit(1);
}
console.log('\nTodas as verificações de serviço passaram.');
