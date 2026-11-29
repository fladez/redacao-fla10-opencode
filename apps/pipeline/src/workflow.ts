import { defineSignal, proxyActivities, setHandler } from '@temporalio/workflow';
import type * as activities from './activities';
import type { PacotePublicacao } from '@newsroom/types';
import {
  rebaixarFatosFuturosDesatualizados,
  validarAptidaoTemporal,
} from './lib/datas';
import { validarServicoDoDossie } from './lib/servico';
import { descartarFatosQueContradizemBriefing } from './lib/checagens';

const approvePautaSignal = defineSignal<[boolean]>('approvePauta');
const approveDraftSignal = defineSignal<[boolean]>('approveDraft');

const {
  editorPlanejar,
  pesquisar1,
  conferir,
  pesquisar2,
  apurar,
  escrever,
  revisar,
  registrarPauta,
  registrarPublicacao,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: '15 minutes',
  retry: {
    maximumAttempts: 3,
    initialInterval: '30 seconds',
    backoffCoefficient: 2,
  },
});

export interface NewsroomResult {
  status:
    | 'pauta_rejeitada'
    | 'sem_pauta'
    | 'dados_insuficientes'
    | 'draft_rejeitado'
    | 'pronto_para_publicacao';
  pacote?: PacotePublicacao;
}

export async function newsroomWorkflow(briefing: string): Promise<NewsroomResult> {
  // ① Editor — define a pauta a partir do briefing
  const pautaEditor = await editorPlanejar(briefing);

  // ② Pesquisador 1 — prospecção
  const pauta = await pesquisar1(pautaEditor);

  // ③ Conferidor — triagem
  const pautaTriada = await conferir(pauta);
  if (!pautaTriada) return { status: 'sem_pauta' };

  // Gate 1 — Editor aprova a pauta
  const pautaAprovada = new Promise<boolean>((resolve) =>
    setHandler(approvePautaSignal, resolve),
  );
  if (!(await pautaAprovada)) {
    await registrarPauta({
      id: pautaTriada.id,
      titulo: pautaTriada.tituloProvisorio,
      angulo: pautaTriada.angulo,
      formato: pautaTriada.formato,
      estado: 'rejeitada',
      motivo: 'Rejeitada pelo editor no Gate 1.',
    });
    return { status: 'pauta_rejeitada' };
  }

  // ④ Pesquisador 2 — pesquisa profunda
  const dossie = await pesquisar2(pautaTriada);

  // ⑤ Apurador — checagem
  const referencia = pautaTriada.dataAlvo ?? pautaTriada.dataCriacao;
  const dossieApurado = await apurar(dossie, referencia, {
    formato: pautaTriada.formato,
    inicioEvento: pautaTriada.dataAlvo,
  });
  const { fatos: fatosTemporais } = rebaixarFatosFuturosDesatualizados(
    dossieApurado.fatos,
    referencia,
  );
  const { fatos: fatosCoerentes } = descartarFatosQueContradizemBriefing(
    pautaTriada,
    fatosTemporais,
  );
  const dossieFinal = { ...dossieApurado, fatos: fatosCoerentes };
  const haFatoUtil = dossieFinal.fatos.some(
    (f) =>
      f.categoria === 'confirmada' ||
      f.categoria === 'contexto' ||
      f.categoria === 'atribuida',
  );
  if (!haFatoUtil) return { status: 'dados_insuficientes' };
  const aptidao = validarAptidaoTemporal(pautaTriada.formato, dossieFinal.fatos, referencia);
  if (!aptidao.ok) {
    await registrarPauta({
      id: pautaTriada.id,
      titulo: pautaTriada.tituloProvisorio,
      angulo: pautaTriada.angulo,
      formato: pautaTriada.formato,
      estado: 'rejeitada',
      motivo: `Dados insuficientes: ${aptidao.motivo ?? 'dossiê sem evento futuro para o formato.'}`,
    });
    return { status: 'dados_insuficientes' };
  }

  const aptidaoServico = validarServicoDoDossie(pautaTriada.formato, dossieFinal.fatos);
  if (!aptidaoServico.ok) {
    await registrarPauta({
      id: pautaTriada.id,
      titulo: pautaTriada.tituloProvisorio,
      angulo: pautaTriada.angulo,
      formato: pautaTriada.formato,
      estado: 'rejeitada',
      motivo: `Dados insuficientes: ${aptidaoServico.motivo ?? 'dossiê sem informação de transmissão.'}`,
    });
    return { status: 'dados_insuficientes' };
  }

  // ⑥ Jornalista — redação
  const draft = await escrever(pautaTriada, dossieFinal);

  // ⑦ Revisor — revisão final
  const relatorio = await revisar(draft, dossieFinal);
  if (relatorio.veredito === 'reprovado') {
    return { status: 'draft_rejeitado', pacote: relatorio.pacote };
  }

  // Gate 2 — humano aprova o texto final
  const draftAprovado = new Promise<boolean>((resolve) =>
    setHandler(approveDraftSignal, resolve),
  );
  if (!(await draftAprovado)) {
    await registrarPauta({
      id: pautaTriada.id,
      titulo: pautaTriada.tituloProvisorio,
      angulo: pautaTriada.angulo,
      formato: pautaTriada.formato,
      estado: 'rejeitada',
      motivo: 'Texto rejeitado pelo editor no Gate 2.',
    });
    return { status: 'draft_rejeitado', pacote: relatorio.pacote };
  }

  await registrarPublicacao({
    pautaId: relatorio.pacote.pautaId,
    titulo: relatorio.pacote.titulo,
    subtitulo: relatorio.pacote.subtitulo,
    angulo: pautaTriada.angulo,
    formato: relatorio.pacote.formato,
    slug: relatorio.pacote.slug,
    resumo: relatorio.pacote.resumoParaIa,
    corpo: relatorio.pacote.corpo,
  });
  await registrarPauta({
    id: pautaTriada.id,
    titulo: pautaTriada.tituloProvisorio,
    angulo: pautaTriada.angulo,
    formato: pautaTriada.formato,
    estado: 'publicada',
    motivo: 'Aprovada nos dois gates.',
  });

  return { status: 'pronto_para_publicacao', pacote: relatorio.pacote };
}
