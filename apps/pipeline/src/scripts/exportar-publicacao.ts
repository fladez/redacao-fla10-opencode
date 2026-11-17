// Exporta uma execução publicada no contrato de distribuição.
//
// O destino recebe JSON (payload idempotente) e HTML autônomo. O pipeline não
// envia nada sozinho: a aprovação humana no Gate 2 é o pré-requisito.
//
// Uso:
//   pnpm publicar:export -- --execucao <uuid>
//   pnpm publicar:export -- --execucao <uuid> --destino ./saida
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderizarHtmlPublicacao } from '@newsroom/types';
import {
  PublicacaoIndisponivel,
  carregarPayloadPublicacao,
} from '../lib/publicacao';

const DESTINO_PADRAO = fileURLToPath(new URL('../../publicacoes', import.meta.url));

function argumento(nome: string): string | undefined {
  const indice = process.argv.indexOf(`--${nome}`);
  return indice >= 0 ? process.argv[indice + 1] : undefined;
}

async function escreverAtomico(caminho: string, conteudo: string): Promise<void> {
  const temporario = `${caminho}.${process.pid}.tmp`;
  await writeFile(temporario, conteudo, 'utf8');
  await rename(temporario, caminho);
}

async function main(): Promise<void> {
  const execucaoId = argumento('execucao') ?? argumento('id');
  if (!execucaoId) {
    console.error('Uso: pnpm publicar:export -- --execucao <uuid> [--destino <dir>] [--imagem <url>] [--sem-imagem]');
    process.exitCode = 1;
    return;
  }

  const payload = await carregarPayloadPublicacao(execucaoId, {
    imagemUrl: argumento('imagem') ?? null,
    imagemCredito: argumento('credito-imagem') ?? null,
    buscarImagem: !process.argv.includes('--sem-imagem'),
  });

  const destino = resolve(argumento('destino') ?? DESTINO_PADRAO);
  await mkdir(destino, { recursive: true });

  const base = join(destino, payload.slug);
  await escreverAtomico(`${base}.json`, `${JSON.stringify(payload, null, 2)}\n`);
  await escreverAtomico(`${base}.html`, renderizarHtmlPublicacao(payload));

  console.log(`Publicação exportada: ${payload.titulo}`);
  console.log(`  JSON: ${base}.json`);
  console.log(`  HTML: ${base}.html`);
  console.log(`  checksum: ${payload.checksum}`);
}

main().catch((err: unknown) => {
  if (err instanceof PublicacaoIndisponivel) {
    console.error(err.message);
  } else {
    console.error('[publicar:export] falhou:', err instanceof Error ? err.message : String(err));
  }
  process.exitCode = 1;
});
