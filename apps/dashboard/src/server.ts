import './env';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  atualizarExecucao,
  contarExecucoes,
  contarMemoria,
  criarExecucao,
  dataPublicacao,
  encerrarPool,
  listarExecucoes,
  obterExecucao,
  prepararBanco,
  marcarInterrompidas,
  liberarPautasEncerradas,
  type EstadoExecucao,
} from './db';
import { decidir, enfileirar, tamanhoFila } from './fila';
import { custoDaExecucao } from './custos';
import { paginaDetalhe, paginaErro, paginaHistorico, paginaPainel } from './ui';
import { payloadDaExecucao, enviarParaSite } from './publicacao';
import { renderizarHtmlPublicacao } from '@newsroom/types';

const app = express();
app.disable('x-powered-by');
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

const PORTA = Number(process.env.DASHBOARD_PORT ?? 4321);
const HOST = process.env.DASHBOARD_HOST ?? '127.0.0.1';

type Handler = (req: Request, res: Response) => Promise<void>;

function rota(handler: Handler) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };
}

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim() : '';
}

function lerDecisao(req: Request): { aprovada: boolean; motivo: string } | null {
  const temBooleano = typeof req.body?.aprovada === 'boolean';
  const decisao = texto(req.body?.decisao);
  if (!temBooleano && decisao !== 'aprovar' && decisao !== 'rejeitar') return null;

  const aprovada = temBooleano ? req.body.aprovada : decisao === 'aprovar';
  const motivo = texto(req.body?.motivo);
  return {
    aprovada,
    motivo: motivo || (aprovada ? '' : 'Rejeitado pelo editor.'),
  };
}

function querJson(req: Request): boolean {
  return req.is('application/json') === 'application/json';
}

// ── Páginas ───────────────────────────────────────────────────

app.get(
  '/',
  rota(async (_req, res) => {
    const [execucoes, contagens, memoria] = await Promise.all([
      listarExecucoes(60),
      contarExecucoes(),
      contarMemoria(),
    ]);
    res.type('html').send(paginaPainel(execucoes, contagens, memoria));
  }),
);

app.get(
  '/historico',
  rota(async (_req, res) => {
    const execucoes = await listarExecucoes(200);
    res.type('html').send(paginaHistorico(execucoes));
  }),
);

app.get(
  '/execucoes/:id',
  rota(async (req, res) => {
    const execucao = await obterExecucao(req.params.id);
    if (!execucao) {
      res.status(404).type('html').send(paginaErro('Execução não encontrada.', 404));
      return;
    }
    const envio =
      req.query.envio === 'ok' || req.query.envio === 'erro'
        ? {
            ok: req.query.envio === 'ok',
            mensagem: texto(req.query.msg) || 'Sem detalhe.',
            url: /^https?:\/\//.test(texto(req.query.url))
              ? texto(req.query.url)
              : undefined,
          }
        : null;

    res
      .type('html')
      .send(
        paginaDetalhe(
          execucao,
          custoDaExecucao(execucao.pauta_id, execucao.tema, execucao.criado_em),
          envio,
        ),
      );
  }),
);

app.post(
  '/execucoes/:id/enviar',
  rota(async (req, res) => {
    const execucao = await obterExecucao(req.params.id);
    if (!execucao) {
      if (querJson(req)) {
        res.status(404).json({ erro: 'Execução não encontrada.' });
        return;
      }
      res.status(404).type('html').send(paginaErro('Execução não encontrada.', 404));
      return;
    }

    const payload = await payloadDaExecucao(
      execucao,
      await dataPublicacao(execucao.pauta_id),
    );
    if (!payload) {
      const mensagem = 'Só execuções aprovadas no Gate 2 podem ser enviadas ao site.';
      if (querJson(req)) {
        res.status(409).json({ ok: false, erro: mensagem });
        return;
      }
      res.redirect(
        303,
        `/execucoes/${execucao.id}?envio=erro&msg=${encodeURIComponent(mensagem)}`,
      );
      return;
    }

    const resultado = await enviarParaSite(payload);
    if (querJson(req)) {
      res.status(resultado.ok ? 200 : 502).json(resultado);
      return;
    }

    const params = new URLSearchParams({
      envio: resultado.ok ? 'ok' : 'erro',
      msg: resultado.mensagem,
    });
    if (resultado.url) params.set('url', resultado.url);
    res.redirect(303, `/execucoes/${execucao.id}?${params.toString()}`);
  }),
);

app.post(
  '/execucoes',
  rota(async (req, res) => {
    const tema = texto(req.body?.tema);
    if (tema.length < 3) {
      res.status(400).type('html').send(paginaErro('Informe um tema com pelo menos 3 caracteres.', 400));
      return;
    }

    const id = await criarExecucao(tema);
    enfileirar(id);

    if (querJson(req)) {
      res.status(201).json({ id, url: `/execucoes/${id}` });
      return;
    }
    res.redirect(303, `/execucoes/${id}`);
  }),
);

async function responderDecisao(
  req: Request,
  res: Response,
  gate: 'gate1' | 'gate2',
): Promise<void> {
  const decisao = lerDecisao(req);
  if (!decisao) {
    if (querJson(req)) {
      res.status(400).json({ erro: 'Informe "aprovada" (booleano) ou "decisao" (aprovar/rejeitar).' });
      return;
    }
    res.status(400).type('html').send(paginaErro('Decisão inválida.', 400));
    return;
  }

  const ok = await decidir(req.params.id, gate, decisao);
  if (!ok) {
    if (querJson(req)) {
      res.status(409).json({ erro: 'Esta execução não está aguardando esta decisão.' });
      return;
    }
    res.status(409).type('html').send(
      paginaErro('Esta execução não está mais aguardando essa decisão.', 409),
    );
    return;
  }

  if (querJson(req)) {
    res.json({ ok: true, aprovada: decisao.aprovada });
    return;
  }
  res.redirect(303, `/execucoes/${req.params.id}`);
}

app.post(
  '/execucoes/:id/gate1',
  rota((req, res) => responderDecisao(req, res, 'gate1')),
);
app.post(
  '/execucoes/:id/gate2',
  rota((req, res) => responderDecisao(req, res, 'gate2')),
);

// ── API JSON ──────────────────────────────────────────────────

app.get(
  '/api/execucoes',
  rota(async (req, res) => {
    const limite = Math.min(Number(req.query.limite ?? 30) || 30, 200);
    const estados = texto(req.query.estado)
      .split(',')
      .map((e) => e.trim())
      .filter(Boolean) as EstadoExecucao[];
    const execucoes = await listarExecucoes(limite, estados.length ? estados : undefined);
    res.json({ execucoes, fila: tamanhoFila() });
  }),
);

app.get(
  '/api/execucoes/:id',
  rota(async (req, res) => {
    const execucao = await obterExecucao(req.params.id);
    if (!execucao) {
      res.status(404).json({ erro: 'Execução não encontrada.' });
      return;
    }
    res.json({
      execucao,
      custo: custoDaExecucao(execucao.pauta_id, execucao.tema, execucao.criado_em),
      fila: tamanhoFila(),
    });
  }),
);

app.get(
  '/api/execucoes/:id/publicacao',
  rota(async (req, res) => {
    const execucao = await obterExecucao(req.params.id);
    if (!execucao) {
      res.status(404).json({ erro: 'Execução não encontrada.' });
      return;
    }
    const payload = await payloadDaExecucao(
      execucao,
      await dataPublicacao(execucao.pauta_id),
    );
    if (!payload) {
      res.status(409).json({
        erro: 'Só execuções aprovadas no Gate 2 têm pacote de distribuição.',
      });
      return;
    }
    res.json(payload);
  }),
);

app.get(
  '/api/execucoes/:id/publicacao.html',
  rota(async (req, res) => {
    const execucao = await obterExecucao(req.params.id);
    if (!execucao) {
      res.status(404).type('html').send(paginaErro('Execução não encontrada.', 404));
      return;
    }
    const payload = await payloadDaExecucao(
      execucao,
      await dataPublicacao(execucao.pauta_id),
    );
    if (!payload) {
      res
        .status(409)
        .type('html')
        .send(paginaErro('Só execuções aprovadas no Gate 2 têm pacote de distribuição.', 409));
      return;
    }
    res
      .type('html')
      .set('Content-Disposition', `attachment; filename="${payload.slug}.html"`)
      .send(renderizarHtmlPublicacao(payload));
  }),
);

app.post(
  '/api/execucoes',
  rota(async (req, res) => {
    const tema = texto(req.body?.tema);
    if (tema.length < 3) {
      res.status(400).json({ erro: 'Informe um tema com pelo menos 3 caracteres.' });
      return;
    }
    const id = await criarExecucao(tema);
    enfileirar(id);
    res.status(201).json({ id, url: `/execucoes/${id}` });
  }),
);

app.post(
  '/api/execucoes/:id/gate1',
  rota((req, res) => responderDecisao(req, res, 'gate1')),
);
app.post(
  '/api/execucoes/:id/gate2',
  rota((req, res) => responderDecisao(req, res, 'gate2')),
);

app.get(
  '/api/saude',
  rota(async (_req, res) => {
    await prepararBanco();
    res.json({ ok: true, fila: tamanhoFila(), porta: PORTA });
  }),
);

// ── Erros ─────────────────────────────────────────────────────

app.use((_req, res) => {
  res.status(404).type('html').send(paginaErro('Página não encontrada.', 404));
});

app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  console.error('[dashboard] erro na requisição:', err);
  if (querJson(req)) {
    res.status(500).json({ erro: err.message });
    return;
  }
  res.status(500).type('html').send(paginaErro('Erro interno no painel.', 500));
});

// ── Inicialização ─────────────────────────────────────────────

async function iniciar(): Promise<void> {
  if (!process.env.LLM_API_KEY && !process.env.OPENAI_API_KEY) {
    console.error('❌ Defina LLM_API_KEY (ou OPENAI_API_KEY) no .env.');
    process.exit(1);
  }

  await prepararBanco();
  const interrompidas = await marcarInterrompidas();
  if (interrompidas > 0) {
    console.log(`[dashboard] ${interrompidas} execução(ões) marcada(s) como interrompida(s).`);
  }
  const liberadas = await liberarPautasEncerradas();
  if (liberadas > 0) {
    console.log(`[dashboard] ${liberadas} pauta(s) de execução encerrada liberada(s).`);
  }

  const servidor = app.listen(PORTA, HOST, () => {
    console.log(`[dashboard] painel em http://${HOST}:${PORTA}`);
  });

  const encerrar = async () => {
    console.log('\n[dashboard] encerrando...');
    servidor.close();
    await encerrarPool();
    process.exit(0);
  };
  process.on('SIGINT', encerrar);
  process.on('SIGTERM', encerrar);
}

iniciar().catch(async (err) => {
  console.error('[dashboard] falha ao iniciar:', err);
  await encerrarPool();
  process.exit(1);
});
