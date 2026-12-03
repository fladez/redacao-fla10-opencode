// Verificação da rotina de consulta obrigatória das diretrizes.
// Uso: pnpm exec tsx src/scripts/verificar-diretrizes.ts
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotNome } from '../lib/diretrizes';

let falhas = 0;

function ok(condicao: boolean, descricao: string): void {
  if (condicao) {
    console.log(`   ✓ ${descricao}`);
  } else {
    falhas += 1;
    console.error(`   ✗ ${descricao}`);
  }
}

async function main(): Promise<void> {
  const pasta = await mkdtemp(join(tmpdir(), 'diretrizes-'));
  process.env.DIRETRIZES_AUDITORIA = join(pasta, 'auditoria.jsonl');

  // O import precisa vir depois do env: a auditoria lê o caminho na carga.
  const { consultarDiretrizes } = await import('../lib/diretrizes');

  const BOTS: BotNome[] = [
    'editor',
    'pesquisador1',
    'conferidor',
    'pesquisador2',
    'apurador',
    'jornalista',
    'revisor',
  ];

  console.log('1) Todo bot consulta arquivos reais e não vazios');
  for (const bot of BOTS) {
    const consulta = await consultarDiretrizes(bot, { completo: true });
    ok(consulta.arquivos.length > 0, `${bot} consulta ao menos um arquivo`);
    ok(
      consulta.arquivos.every((arquivo) => arquivo.chars > 200),
      `${bot} não recebe arquivo vazio`,
    );
    ok(consulta.texto.includes('###'), `${bot} recebe o texto das regras`);
    ok(consulta.checklist.length > 0, `${bot} recebe checklist`);
  }

  console.log('\n2) O Jornalista recebe o manual do formato escolhido');
  const posJogo = await consultarDiretrizes('jornalista', {
    formato: 'pos_jogo',
    completo: true,
  });
  ok(
    posJogo.arquivos.some((arquivo) => arquivo.caminho === 'formatos/pos-jogo.md'),
    'jornalista/pos_jogo consulta formatos/pos-jogo.md',
  );
  const reportagem = await consultarDiretrizes('jornalista', {
    formato: 'reportagem',
    completo: true,
  });
  ok(
    reportagem.arquivos.some(
      (arquivo) => arquivo.caminho === 'formatos/reportagens-fla10.md',
    ),
    'jornalista/reportagem consulta o manual de reportagem',
  );
  ok(
    posJogo.hash !== reportagem.hash,
    'formatos diferentes geram consultas diferentes',
  );
  ok(
    posJogo.texto.toLowerCase().includes('pós-jogo'),
    'o texto do formato entra no prompt',
  );

  console.log('\n3) A consulta fica auditada');
  const linhas = (await readFile(process.env.DIRETRIZES_AUDITORIA as string, 'utf8'))
    .trim()
    .split('\n')
    .map((linha) => JSON.parse(linha) as { bot: string; hash: string; arquivos: unknown[] });
  ok(linhas.length >= BOTS.length + 2, 'cada consulta gera um registro');
  ok(
    BOTS.every((bot) => linhas.some((linha) => linha.bot === bot)),
    'todos os bots aparecem na auditoria',
  );
  ok(
    linhas.every((linha) => linha.hash.length === 16 && linha.arquivos.length > 0),
    'registro guarda hash e arquivos consultados',
  );

  console.log('\n4) Arquivo obrigatório ausente bloqueia a execução');
  const vazia = await mkdtemp(join(tmpdir(), 'diretrizes-vazia-'));
  try {
    let bloqueou = false;
    try {
      await consultarDiretrizes('jornalista', {
        formato: 'pos_jogo',
        completo: true,
        baseDir: vazia,
      });
    } catch {
      bloqueou = true;
    }
    ok(bloqueou, 'sem os arquivos de regra, o Jornalista não executa');
  } finally {
    await rm(vazia, { recursive: true, force: true });
  }

  await rm(pasta, { recursive: true, force: true });
}

main()
  .then(() => {
    if (falhas > 0) {
      console.error(`\n${falhas} verificação(ões) falharam.`);
      process.exit(1);
    }
    console.log('\nTodas as verificações de diretrizes passaram.');
  })
  .catch((erro) => {
    console.error(erro);
    process.exit(1);
  });
