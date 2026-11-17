// Executa o pipeline em segundo plano, uma pauta por vez.
//
// O gate abre uma promessa que fica em memória; o POST do navegador resolve a
// promessa. Se o servidor reiniciar, a execução é marcada como interrompida.
import {
  executarPipeline,
  type DecisaoGate,
  type Progresso,
  type ResultadoExecucao,
} from '@newsroom/pipeline';
import {
  atualizarExecucao,
  obterExecucao,
  type Decisao,
  type EstadoExecucao,
} from './db';

const esperas = new Map<string, (decisao: DecisaoGate) => void>();
const pendentes: string[] = [];
let processando = false;

export function tamanhoFila(): number {
  return pendentes.length + (processando ? 1 : 0);
}

export function enfileirar(id: string): void {
  pendentes.push(id);
  void processarFila();
}

async function processarFila(): Promise<void> {
  if (processando) return;
  processando = true;
  try {
    while (pendentes.length > 0) {
      const id = pendentes.shift()!;
      await executar(id);
    }
  } finally {
    processando = false;
  }
}

function novaEspera(id: string): Promise<DecisaoGate> {
  return new Promise((resolve) => {
    esperas.set(id, resolve);
  });
}

/** Resolve o gate aberto. Retorna false quando não há espera (ex.: servidor reiniciado). */
export async function decidir(
  id: string,
  gate: 'gate1' | 'gate2',
  decisao: { aprovada: boolean; motivo?: string },
): Promise<boolean> {
  const execucao = await obterExecucao(id);
  const aguardando =
    execucao?.estado === `aguardando_${gate}` && esperas.has(id);
  if (!execucao || !aguardando) return false;

  const agora = new Date().toISOString();
  const decisaoGravada: Decisao = {
    aprovada: decisao.aprovada,
    motivo: decisao.motivo?.trim() || '',
    em: agora,
  };

  await atualizarExecucao(id, {
    [`decisao_${gate}`]: decisaoGravada,
    estado: decisao.aprovada ? 'executando' : 'rejeitada',
    etapa: gate,
    mensagem: decisao.aprovada
      ? 'Aprovado pelo editor. Retomando o pipeline.'
      : 'Rejeitado pelo editor.',
    motivo: decisao.aprovada
      ? null
      : decisao.motivo?.trim() || 'Rejeitado pelo editor.',
  });

  const resolver = esperas.get(id)!;
  esperas.delete(id);
  resolver(decisao);
  console.log(
    `[dashboard] ${gate} de ${id.slice(0, 8)}: ${
      decisao.aprovada ? 'aprovado' : `rejeitado (${decisao.motivo ?? 'sem motivo'})`
    }`,
  );
  return true;
}

function camposProgresso(p: Progresso): Record<string, unknown> {
  return {
    etapa: p.etapa,
    mensagem: p.mensagem,
    ...(p.pauta ? { pauta: p.pauta, pauta_id: p.pauta.id } : {}),
    ...(p.dossie ? { dossie: p.dossie } : {}),
    ...(p.draft ? { draft: p.draft } : {}),
    ...(p.relatorio ? { relatorio: p.relatorio, pacote: p.relatorio.pacote } : {}),
  };
}

function finalDaExecucao(resultado: ResultadoExecucao): {
  estado: EstadoExecucao;
  mensagem: string;
  motivo: string | null;
  pauta?: unknown;
  dossie?: unknown;
  draft?: unknown;
  relatorio?: unknown;
  pacote?: unknown;
} {
  const dados = {
    ...(resultado.pauta ? { pauta: resultado.pauta } : {}),
    ...(resultado.dossie ? { dossie: resultado.dossie } : {}),
    ...(resultado.draft ? { draft: resultado.draft } : {}),
    ...(resultado.relatorio
      ? { relatorio: resultado.relatorio, pacote: resultado.relatorio.pacote }
      : {}),
  };

  switch (resultado.status) {
    case 'publicada':
      return {
        estado: 'publicada',
        mensagem: 'Matéria aprovada e registrada na memória.',
        motivo: null,
        ...dados,
      };
    case 'dados_insuficientes':
      return {
        estado: 'sem_dados',
        mensagem: 'Nenhum fato utilizável após a apuração.',
        motivo: resultado.motivo ?? null,
        ...dados,
      };
    default:
      return {
        estado: 'rejeitada',
        mensagem: 'Execução encerrada sem publicação.',
        motivo: resultado.motivo ?? 'Rejeitada pelo editor.',
        ...dados,
      };
  }
}

async function executar(id: string): Promise<void> {
  const execucao = await obterExecucao(id);
  if (!execucao) return;

  await atualizarExecucao(id, {
    estado: 'executando',
    etapa: 'inicio',
    mensagem: 'Iniciando o pipeline.',
    erro: null,
  });
  console.log(`[dashboard] iniciando ${id.slice(0, 8)}: ${execucao.tema}`);

  try {
    const resultado = await executarPipeline(execucao.tema, {
      onProgresso: async (progresso) => {
        // Os gates são tratados pelos hooks abaixo, com estado próprio.
        if (progresso.etapa === 'gate1' || progresso.etapa === 'gate2') return;
        await atualizarExecucao(id, camposProgresso(progresso));
      },
      gate1: async (pauta) => {
        const decisao = novaEspera(id);
        await atualizarExecucao(id, {
          estado: 'aguardando_gate1',
          etapa: 'gate1',
          mensagem: 'Aguardando aprovação da pauta.',
          pauta,
          pauta_id: pauta.id,
        });
        console.log(`[dashboard] Gate 1 aberto: ${pauta.tituloProvisorio}`);
        return decisao;
      },
      gate2: async ({ pauta, dossie, relatorio }) => {
        const decisao = novaEspera(id);
        await atualizarExecucao(id, {
          estado: 'aguardando_gate2',
          etapa: 'gate2',
          mensagem: 'Aguardando aprovação do texto final.',
          pauta,
          pauta_id: pauta.id,
          dossie,
          relatorio,
          pacote: relatorio.pacote,
        });
        console.log(`[dashboard] Gate 2 aberto: ${relatorio.pacote.titulo}`);
        return decisao;
      },
    });

    await atualizarExecucao(id, finalDaExecucao(resultado));
    console.log(`[dashboard] ${id.slice(0, 8)} concluída: ${resultado.status}`);
  } catch (err) {
    const mensagem = (err as Error).message || String(err);
    console.error(`[dashboard] ${id.slice(0, 8)} falhou:`, mensagem);
    await atualizarExecucao(id, {
      estado: 'erro',
      mensagem: 'A execução falhou.',
      erro: mensagem,
    });
  }
}
