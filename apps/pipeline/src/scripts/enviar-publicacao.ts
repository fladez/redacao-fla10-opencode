// Envia uma execução publicada para o site Fla10 (Next.js / Firestore).
//
// Pré-requisito: aprovação humana no Gate 2 (estado `publicada`). O destino é
// idempotente por `pautaId`: reenviar a mesma matéria atualiza o mesmo
// documento em vez de duplicar.
//
// Uso:
//   pnpm publicar:enviar -- --execucao <uuid>              # rascunho
//   pnpm publicar:enviar -- --execucao <uuid> --publicar   # aparece no site
//   pnpm publicar:enviar -- --execucao <uuid> --dry-run
//   pnpm publicar:enviar -- --execucao <uuid> --url https://fla10.news
//
// Variáveis de ambiente:
//   PUBLICACOES_URL    base do site (padrão: https://fla10.news)
//   PUBLICACOES_TOKEN  mesmo token configurado no App Hosting do site
import { setTimeout as esperar } from 'node:timers/promises';
import type { PayloadPublicacao } from '@newsroom/types';
import {
  PublicacaoIndisponivel,
  carregarPayloadPublicacao,
} from '../lib/publicacao';

const TENTATIVAS = 3;
const TIMEOUT_MS = 30_000;

function argumento(nome: string): string | undefined {
  const indice = process.argv.indexOf(`--${nome}`);
  return indice >= 0 ? process.argv[indice + 1] : undefined;
}

function temFlag(nome: string): boolean {
  return process.argv.includes(`--${nome}`);
}

interface RespostaDestino {
  ok?: boolean;
  acao?: 'criada' | 'atualizada' | 'inalterada';
  id?: string;
  slug?: string;
  url?: string;
  erro?: string;
}

class ErroEnvio extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly transitorio: boolean,
  ) {
    super(message);
  }
}

/** O destino pode devolver HTML (404 de rota inexistente); não despejar isso no operador. */
function descreverCorpo(texto: string): string {
  const limpo = texto.trim();
  if (!limpo) return 'resposta vazia';
  if (limpo.startsWith('<')) return 'resposta HTML (rota de publicação não encontrada?)';
  return limpo.slice(0, 300);
}

async function enviar(
  url: string,
  token: string,
  payload: PayloadPublicacao,
): Promise<{ status: number; corpo: RespostaDestino }> {
  const controlador = new AbortController();
  const limite = setTimeout(() => controlador.abort(), TIMEOUT_MS);
  try {
    const resposta = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        'x-pipeline-versao': String(payload.versao),
      },
      body: JSON.stringify(payload),
      signal: controlador.signal,
    });

    const texto = await resposta.text();
    let corpo: RespostaDestino = {};
    if (texto) {
      try {
        corpo = JSON.parse(texto) as RespostaDestino;
      } catch {
        corpo = { erro: descreverCorpo(texto) };
      }
    }

    if (resposta.ok) return { status: resposta.status, corpo };

    const transitorio =
      resposta.status === 408 ||
      resposta.status === 425 ||
      resposta.status === 429 ||
      resposta.status >= 500;
    throw new ErroEnvio(
      `Destino respondeu ${resposta.status}: ${corpo.erro ?? 'sem detalhe'}`,
      resposta.status,
      transitorio,
    );
  } catch (err) {
    if (err instanceof ErroEnvio) throw err;
    const motivo =
      err instanceof Error && err.name === 'AbortError'
        ? `tempo esgotado após ${TIMEOUT_MS / 1000}s`
        : err instanceof Error
          ? err.message
          : String(err);
    throw new ErroEnvio(`Falha de rede: ${motivo}`, null, true);
  } finally {
    clearTimeout(limite);
  }
}

function resumo(payload: PayloadPublicacao, url: string): void {
  console.log(`Destino: ${url}  ·  versão ${payload.versao}`);
  console.log(`  pautaId:  ${payload.pautaId}`);
  console.log(`  slug:     ${payload.slug}`);
  console.log(`  título:   ${payload.titulo}`);
  console.log(`  formato:  ${payload.formato}${payload.editoria ? ` · ${payload.editoria}` : ''}`);
  console.log(`  corpo:    ${payload.corpoHtml.length} caracteres de HTML`);
  console.log(`  imagem:   ${payload.imagemUrl ?? '(sem imagem)'}${payload.imagemCredito ? `  ·  ${payload.imagemCredito}` : ''}`);
  console.log(`  modo:     ${payload.publicar === false ? 'rascunho (não aparece no site)' : 'publicado'}`);
  console.log(`  checksum: ${payload.checksum}`);
}

async function main(): Promise<void> {
  const execucaoId = argumento('execucao') ?? argumento('id');
  if (!execucaoId) {
    console.error('Uso: pnpm publicar:enviar -- --execucao <uuid> [--publicar] [--dry-run] [--url <base>] [--sem-imagem]');
    process.exitCode = 1;
    return;
  }

  const payload = await carregarPayloadPublicacao(execucaoId, {
    imagemUrl: argumento('imagem') ?? null,
    imagemCredito: argumento('credito-imagem') ?? null,
    buscarImagem: !temFlag('sem-imagem'),
    publicar: temFlag('publicar'),
  });

  const base = (
    argumento('url') ??
    process.env.PUBLICACOES_URL ??
    'https://fla10.news'
  ).replace(/\/+$/, '');
  const destino = `${base}/api/publicacoes`;

  resumo(payload, destino);

  if (temFlag('dry-run')) {
    console.log('\n[dry-run] Nada foi enviado.');
    return;
  }

  const token = process.env.PUBLICACOES_TOKEN;
  if (!token) {
    console.error('\nPUBLICACOES_TOKEN não configurado no .env.');
    process.exitCode = 1;
    return;
  }

  for (let tentativa = 1; tentativa <= TENTATIVAS; tentativa++) {
    try {
      const { status, corpo } = await enviar(destino, token, payload);
      console.log(
        `\nOK (${status}) · ${corpo.acao ?? 'publicada'} · ${corpo.url ?? `${base}/${payload.slug}`}`,
      );
      return;
    } catch (err) {
      const falha = err as ErroEnvio;
      const ultima = tentativa === TENTATIVAS || !falha.transitorio;
      console.error(`\nTentativa ${tentativa}/${TENTATIVAS} falhou: ${falha.message}`);
      if (ultima) {
        console.error('Envio não concluído. A matéria continua apenas na memória local.');
        process.exitCode = 1;
        return;
      }
      const pausa = 2000 * tentativa;
      console.error(`Nova tentativa em ${pausa / 1000}s...`);
      await esperar(pausa);
    }
  }
}

main().catch((err: unknown) => {
  if (err instanceof PublicacaoIndisponivel) {
    console.error(err.message);
  } else {
    console.error('[publicar:enviar] falhou:', err instanceof Error ? err.message : String(err));
  }
  process.exitCode = 1;
});
