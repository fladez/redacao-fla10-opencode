// PostgreSQL local para a memória editorial.
//
// Usa os binários portáteis do pacote `embedded-postgres` (sem Homebrew, sem
// Docker). Os dados ficam em `.pgdata/`, fora do node_modules, e sobrevivem
// entre execuções.
//
// Uso:
//   pnpm db:init     # cria o cluster e o banco (idempotente)
//   pnpm db:start    # sobe o servidor em segundo plano
//   pnpm db:stop     # derruba o servidor
//   pnpm db:status   # mostra se está rodando
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

const raiz = dirname(dirname(fileURLToPath(import.meta.url)));
const envFile = join(raiz, '.env');
if (existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch {
    // .env inválido — segue com as variáveis do ambiente
  }
}

const dataDir = process.env.PGDATA_DIR ?? join(raiz, '.pgdata');
const conexao = new URL(process.env.DATABASE_URL ?? 'postgresql://redacao:redacao@localhost:5432/redacao');
const porta = conexao.port || '5432';
const usuario = decodeURIComponent(conexao.username) || 'redacao';
const banco = conexao.pathname.replace(/^\//, '') || 'redacao';
const log = join(dataDir, 'server.log');

async function binarios(): Promise<{ initdb: string; pg_ctl: string }> {
  const require = createRequire(import.meta.url);
  const entradaEmbedded = require.resolve('embedded-postgres');
  const plataforma = `${process.platform}-${process.arch}`;
  const entradaPlataforma = createRequire(entradaEmbedded).resolve(
    `@embedded-postgres/${plataforma}`,
  );
  return import(pathToFileURL(entradaPlataforma).href);
}

function rodando(pgCtl: string): boolean {
  try {
    execFileSync(pgCtl, ['-D', dataDir, 'status'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function iniciar(pgCtl: string): Promise<void> {
  if (rodando(pgCtl)) {
    console.log(`PostgreSQL já está rodando (porta ${porta}).`);
    return;
  }
  execFileSync(
    pgCtl,
    ['-D', dataDir, '-l', log, '-o', `-p ${porta}`, '-w', 'start'],
    { stdio: 'inherit' },
  );
  console.log(`PostgreSQL iniciado na porta ${porta} (log: ${log}).`);
}

async function criarBanco(): Promise<void> {
  const client = new pg.Client({
    host: conexao.hostname,
    port: Number(porta),
    user: usuario,
    password: decodeURIComponent(conexao.password),
    database: 'postgres',
  });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [banco]);
    if (!rowCount) {
      await client.query(`CREATE DATABASE "${banco.replace(/"/g, '""')}"`);
      console.log(`Banco "${banco}" criado.`);
    } else {
      console.log(`Banco "${banco}" já existe.`);
    }
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const comando = process.argv[2] ?? 'status';
  const { initdb, pg_ctl } = await binarios();

  switch (comando) {
    case 'init': {
      if (!existsSync(join(dataDir, 'PG_VERSION'))) {
        execFileSync(
          initdb,
          [
            '-D', dataDir,
            '-U', usuario,
            '--auth=trust',
            '--encoding=UTF8',
            '--locale=C',
          ],
          { stdio: 'inherit' },
        );
        console.log(`Cluster criado em ${dataDir}.`);
      } else {
        console.log(`Cluster já inicializado em ${dataDir}.`);
      }
      await iniciar(pg_ctl);
      await criarBanco();
      break;
    }
    case 'start':
      if (!existsSync(join(dataDir, 'PG_VERSION'))) {
        console.error('Cluster não inicializado. Rode `pnpm db:init` primeiro.');
        process.exit(1);
      }
      await iniciar(pg_ctl);
      break;
    case 'stop':
      if (!rodando(pg_ctl)) {
        console.log('PostgreSQL não está rodando.');
        return;
      }
      execFileSync(pg_ctl, ['-D', dataDir, '-m', 'fast', 'stop'], { stdio: 'inherit' });
      console.log('PostgreSQL parado.');
      break;
    case 'status':
      console.log(rodando(pg_ctl) ? `PostgreSQL rodando (porta ${porta}).` : 'PostgreSQL parado.');
      break;
    default:
      console.error(`Comando desconhecido: ${comando}. Use init, start, stop ou status.`);
      process.exit(1);
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
