// Reaproveita o histórico de bot-runs.jsonl como memória editorial.
//
// Cada execução aprovada do Revisor vira uma publicação. Como o arquivo guarda
// tentativas repetidas do mesmo tema, só a mais recente de cada grupo parecido
// é importada.
//
// Uso:
//   pnpm exec tsx src/scripts/backfill-memoria.ts --dry-run
//   pnpm exec tsx src/scripts/backfill-memoria.ts
import '../lib/env';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { pautasSimilares, registrarPauta, registrarPublicacao } from '../lib/memoria';

interface Run {
  bot: string;
  storyId: string;
  criadoEm: string;
  saida: {
    veredito?: string;
    pacote?: {
      titulo: string;
      subtitulo: string;
      formato: string;
      slug: string;
      resumoParaIa: string;
      corpo: string;
    };
  };
}

const dryRun = process.argv.includes('--dry-run');
// Mesmo caminho absoluto usado pelo logger, independentemente do cwd.
const arquivo = fileURLToPath(new URL('../../bot-runs.jsonl', import.meta.url));

function normalizar(texto: string): Set<string> {
  const palavras = texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((p) => p.length > 3);
  return new Set(palavras);
}

/**
 * Mesmo tema: pelo menos três palavras significativas em comum e metade do
 * título menor presente. Evita importar dez versões da mesma matéria sem
 * confundir assuntos que só compartilham o nome do clube.
 */
function mesmoTema(a: string, b: string): boolean {
  const A = normalizar(a);
  const B = normalizar(b);
  if (A.size === 0 || B.size === 0) return false;

  let comum = 0;
  for (const p of A) if (B.has(p)) comum++;
  return comum >= 3 && comum / Math.min(A.size, B.size) >= 0.5;
}

/**
 * Estados das execuções do painel por pauta. O log sozinho não sabe se o
 * editor humano aprovou o texto no Gate 2; a tabela `execucoes` sabe.
 */
async function estadosDasExecucoes(ids: string[]): Promise<Map<string, string>> {
  if (!process.env.DATABASE_URL || ids.length === 0) return new Map();

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { rows } = await pool.query<{ pauta_id: string; estado: string }>(
      `SELECT pauta_id::text, estado FROM execucoes WHERE pauta_id = ANY($1::uuid[])`,
      [ids],
    );
    return new Map(rows.map((r) => [r.pauta_id, r.estado]));
  } catch (err) {
    // Painel ainda não inicializado: cai no critério antigo pelo veredito.
    console.warn('[backfill] execuções indisponíveis:', (err as Error).message);
    return new Map();
  } finally {
    await pool.end();
  }
}

async function main() {
  const runs: Run[] = readFileSync(arquivo, 'utf8')
    .trim()
    .split('\n')
    .map((linha) => JSON.parse(linha) as Run);

  const candidatas = runs
    .filter((r) => r.bot === 'revisor' && r.saida.pacote)
    .sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));

  const estados = await estadosDasExecucoes([
    ...new Set(candidatas.map((r) => r.storyId)),
  ]);

  const aprovadas = candidatas.filter((r) => {
    const estado = estados.get(r.storyId);
    // Com execução no painel, vale a decisão humana do Gate 2.
    if (estado !== undefined) return estado === 'publicada';
    // Sem execução: histórico antigo, decide pelo veredito do Revisor.
    return r.saida.veredito !== 'reprovado';
  });

  const ignoradas = candidatas.length - aprovadas.length;
  if (ignoradas > 0) {
    console.log(`${ignoradas} run(s) de execuções não publicadas ignoradas.`);
  }

  const escolhidas: Run[] = [];
  const jaConhecidos: string[] = [];
  for (const run of aprovadas) {
    const titulo = run.saida.pacote!.titulo;
    if (jaConhecidos.some((t) => mesmoTema(t, titulo))) continue;

    const similares = await pautasSimilares(titulo, 1);
    if (similares[0]?.similaridade >= 0.7) {
      console.log(`→ já existe: ${titulo}`);
      jaConhecidos.push(titulo);
      continue;
    }
    escolhidas.push(run);
    jaConhecidos.push(titulo);
    console.log(`+ ${titulo} (${run.criadoEm.slice(0, 10)})`);
  }

  console.log(`\n${escolhidas.length} publicações a importar.`);
  if (dryRun) {
    console.log('[dry-run] nada foi gravado.');
    return;
  }

  for (const run of escolhidas) {
    const pacote = run.saida.pacote!;
    await registrarPauta({
      id: run.storyId,
      titulo: pacote.titulo,
      angulo: pacote.subtitulo,
      formato: pacote.formato,
      estado: 'publicada',
      motivo: 'Importada do histórico de execuções.',
    });
    await registrarPublicacao({
      pautaId: run.storyId,
      titulo: pacote.titulo,
      subtitulo: pacote.subtitulo,
      angulo: pacote.subtitulo,
      formato: pacote.formato,
      slug: pacote.slug,
      resumo: pacote.resumoParaIa,
      corpo: pacote.corpo,
    });
  }

  console.log(`\nMemória: ${escolhidas.length} publicações importadas.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
