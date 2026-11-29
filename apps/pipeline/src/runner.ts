// Orquestra o pipeline em sequência, sem Temporal.
//
// Os gates são injetados pelo chamador: o CLI pergunta no terminal e o
// dashboard espera a decisão no navegador. A memória editorial é gravada aqui,
// para que as duas entradas tenham o mesmo comportamento.
import { editorPlanejar } from './bots/editor';
import { pesquisar1 } from './bots/pesquisador1';
import { conferir } from './bots/conferidor';
import { pesquisar2 } from './bots/pesquisador2';
import { apurar } from './bots/apurador';
import { escrever } from './bots/jornalista';
import { revisar } from './bots/revisor';
import { registrarPauta, registrarPublicacao } from './lib/memoria';
import {
  rebaixarFatosFuturosDesatualizados,
  validarAptidaoTemporal,
} from './lib/datas';
import { validarServicoDoDossie } from './lib/servico';
import { descartarFatosQueContradizemBriefing } from './lib/checagens';
import type {
  Dossie,
  Draft,
  Pauta,
  RelatorioRevisao,
} from '@newsroom/types';

export type Etapa =
  | 'editor'
  | 'pesquisador1'
  | 'conferidor'
  | 'gate1'
  | 'pesquisador2'
  | 'apurador'
  | 'jornalista'
  | 'revisor'
  | 'gate2'
  | 'publicacao';

export interface Progresso {
  etapa: Etapa;
  mensagem: string;
  pauta?: Pauta;
  dossie?: Dossie;
  draft?: Draft;
  relatorio?: RelatorioRevisao;
}

export interface DecisaoGate {
  aprovada: boolean;
  motivo?: string;
}

export interface EntradaGate2 {
  pauta: Pauta;
  dossie: Dossie;
  relatorio: RelatorioRevisao;
}

export interface RunnerHooks {
  onProgresso?: (progresso: Progresso) => void | Promise<void>;
  gate1: (pauta: Pauta) => Promise<DecisaoGate>;
  gate2: (entrada: EntradaGate2) => Promise<DecisaoGate>;
}

export type StatusExecucao =
  | 'publicada'
  | 'rejeitada_triagem'
  | 'rejeitada_gate1'
  | 'rejeitada_gate2'
  | 'dados_insuficientes';

export interface ResultadoExecucao {
  status: StatusExecucao;
  motivo?: string;
  pauta?: Pauta;
  dossie?: Dossie;
  draft?: Draft;
  relatorio?: RelatorioRevisao;
}

function fatoUtil(fato: Dossie['fatos'][number]): boolean {
  return (
    fato.categoria === 'confirmada' ||
    fato.categoria === 'contexto' ||
    fato.categoria === 'atribuida'
  );
}

export async function executarPipeline(
  tema: string,
  hooks: RunnerHooks,
): Promise<ResultadoExecucao> {
  const emitir = async (progresso: Progresso) => {
    await hooks.onProgresso?.(progresso);
  };

  // ① Editor
  const pautaEditor = await editorPlanejar(tema);
  await emitir({
    etapa: 'editor',
    mensagem: `Pauta definida: ${pautaEditor.tituloProvisorio}`,
    pauta: pautaEditor,
  });

  // ② Pesquisador 1
  const pauta = await pesquisar1(pautaEditor);
  await emitir({
    etapa: 'pesquisador1',
    mensagem: `Pauta proposta: ${pauta.tituloProvisorio} (${pauta.formato})`,
    pauta,
  });

  // ③ Conferidor
  const pautaTriada = await conferir(pauta);
  if (!pautaTriada) {
    return {
      status: 'rejeitada_triagem',
      motivo: 'Pauta rejeitada na triagem do Conferidor.',
      pauta,
    };
  }
  await emitir({
    etapa: 'conferidor',
    mensagem: `Aprovada com score ${pautaTriada.score ?? '-'}.`,
    pauta: pautaTriada,
  });

  // Gate 1
  await emitir({
    etapa: 'gate1',
    mensagem: 'Aguardando aprovação da pauta.',
    pauta: pautaTriada,
  });
  const decisao1 = await hooks.gate1(pautaTriada);
  if (!decisao1.aprovada) {
    const motivo = decisao1.motivo?.trim() || 'Rejeitada pelo editor no Gate 1.';
    await registrarPauta({
      id: pautaTriada.id,
      titulo: pautaTriada.tituloProvisorio,
      angulo: pautaTriada.angulo,
      formato: pautaTriada.formato,
      estado: 'rejeitada',
      motivo,
    });
    return { status: 'rejeitada_gate1', motivo, pauta: pautaTriada };
  }

  // ④ Pesquisador 2
  const dossie = await pesquisar2(pautaTriada);
  await emitir({
    etapa: 'pesquisador2',
    mensagem: `Dossiê: ${dossie.fatos.length} fatos, ${dossie.citacoes.length} citações.`,
    pauta: pautaTriada,
    dossie,
  });

  // ⑤ Apurador
  const referencia = new Date();
  const dossieApurado = await apurar(dossie, pautaTriada.dataAlvo ?? pautaTriada.dataCriacao, {
    formato: pautaTriada.formato,
    inicioEvento: pautaTriada.dataAlvo,
  });
  const { fatos: fatosTemporais, rebaixados } = rebaixarFatosFuturosDesatualizados(
    dossieApurado.fatos,
    referencia,
  );
  if (rebaixados.length > 0) {
    console.log(
      `[apurador] fatos com data futura já vencida rebaixados: ${rebaixados.length}`,
    );
  }
  const { fatos: fatosCoerentes, descartados } =
    descartarFatosQueContradizemBriefing(pautaTriada, fatosTemporais);
  if (descartados.length > 0) {
    console.log(
      `[apurador] ${descartados.length} fato(s) com número que contradiz o briefing ` +
        `descartado(s): ${descartados.map((d) => d.slice(0, 70)).join(' | ')}`,
    );
  }
  const dossieFinal = { ...dossieApurado, fatos: fatosCoerentes };
  const uteis = dossieFinal.fatos.filter(fatoUtil);
  const divergencias = dossieFinal.fatos.reduce((n, f) => n + f.divergencias.length, 0);
  const fontesUteis = [
    ...new Set(uteis.flatMap((f) => f.fontes.map((fonte) => fonte.url)).filter(Boolean)),
  ];
  const temFontePrimaria = uteis.some((f) =>
    f.fontes.some((fonte) => fonte.hierarquia === 'primaria'),
  );
  await emitir({
    etapa: 'apurador',
    mensagem:
      `${uteis.length} fatos confirmados/contexto de ${dossieFinal.fatos.length}. ` +
      `Divergências: ${divergencias}. Fontes distintas: ${fontesUteis.length}.`,
    pauta: pautaTriada,
    dossie: dossieFinal,
  });

  if (uteis.length === 0) {
    const motivo = 'Nenhum fato utilizável após a apuração.';
    await registrarPauta({
      id: pautaTriada.id,
      titulo: pautaTriada.tituloProvisorio,
      angulo: pautaTriada.angulo,
      formato: pautaTriada.formato,
      estado: 'rejeitada',
      motivo: `Dados insuficientes: ${motivo}`,
    });
    return {
      status: 'dados_insuficientes',
      motivo,
      pauta: pautaTriada,
      dossie: dossieFinal,
    };
  }

  // Uma única fonte não oficial não sustenta uma reportagem: melhor parar
  // antes de o Jornalista preencher o texto com discurso sobre o dossiê.
  if (fontesUteis.length < 2 && !temFontePrimaria) {
    const motivo =
      `Apenas ${fontesUteis.length} fonte não oficial após a apuração. ` +
      'Sem uma fonte primária ou duas independentes, não há base para escrever a matéria.';
    await registrarPauta({
      id: pautaTriada.id,
      titulo: pautaTriada.tituloProvisorio,
      angulo: pautaTriada.angulo,
      formato: pautaTriada.formato,
      estado: 'rejeitada',
      motivo: `Dados insuficientes: ${motivo}`,
    });
    return {
      status: 'dados_insuficientes',
      motivo,
      pauta: pautaTriada,
      dossie: dossieFinal,
    };
  }

  // Prévia e serviço dependem do evento ainda por vir: se o dossiê só tem
  // datas passadas, o texto sairia como pós-jogo disfarçado de pre_jogo.
  const aptidao = validarAptidaoTemporal(pautaTriada.formato, dossieFinal.fatos, referencia);
  if (!aptidao.ok) {
    const motivo = aptidao.motivo ?? 'Dossiê sem evento futuro para o formato pedido.';
    await registrarPauta({
      id: pautaTriada.id,
      titulo: pautaTriada.tituloProvisorio,
      angulo: pautaTriada.angulo,
      formato: pautaTriada.formato,
      estado: 'rejeitada',
      motivo: `Dados insuficientes: ${motivo}`,
    });
    return {
      status: 'dados_insuficientes',
      motivo,
      pauta: pautaTriada,
      dossie: dossieFinal,
    };
  }

  // Serviço é o assunto de `onde_assistir`: sem canal/plataforma confirmado,
  // o texto sairia como prévia genérica e não cumpriria o formato.
  const aptidaoServico = validarServicoDoDossie(pautaTriada.formato, dossieFinal.fatos);
  if (!aptidaoServico.ok) {
    const motivo = aptidaoServico.motivo ?? 'Dossiê sem informação de transmissão.';
    await registrarPauta({
      id: pautaTriada.id,
      titulo: pautaTriada.tituloProvisorio,
      angulo: pautaTriada.angulo,
      formato: pautaTriada.formato,
      estado: 'rejeitada',
      motivo: `Dados insuficientes: ${motivo}`,
    });
    return {
      status: 'dados_insuficientes',
      motivo,
      pauta: pautaTriada,
      dossie: dossieFinal,
    };
  }

  // ⑥ Jornalista
  const draft = await escrever(pautaTriada, dossieFinal);
  await emitir({
    etapa: 'jornalista',
    mensagem: `Matéria: ${draft.titulo}`,
    pauta: pautaTriada,
    dossie: dossieFinal,
    draft,
  });

  // ⑦ Revisor
  const relatorio = await revisar(draft, dossieFinal);
  await emitir({
    etapa: 'revisor',
    mensagem: `Veredito: ${relatorio.veredito} (qualidade ${relatorio.scoreQualidade}/10).`,
    pauta: pautaTriada,
    dossie: dossieFinal,
    draft,
    relatorio,
  });

  // Gate 2 — o editor humano decide mesmo quando o Revisor reprova.
  await emitir({
    etapa: 'gate2',
    mensagem: 'Aguardando aprovação do texto final.',
    pauta: pautaTriada,
    dossie: dossieFinal,
    relatorio,
  });
  const decisao2 = await hooks.gate2({
    pauta: pautaTriada,
    dossie: dossieFinal,
    relatorio,
  });
  if (!decisao2.aprovada) {
    const motivo = decisao2.motivo?.trim() || 'Texto rejeitado pelo editor no Gate 2.';
    await registrarPauta({
      id: pautaTriada.id,
      titulo: pautaTriada.tituloProvisorio,
      angulo: pautaTriada.angulo,
      formato: pautaTriada.formato,
      estado: 'rejeitada',
      motivo,
    });
    return {
      status: 'rejeitada_gate2',
      motivo,
      pauta: pautaTriada,
      dossie: dossieFinal,
      draft,
      relatorio,
    };
  }

  const pacote = relatorio.pacote;
  await registrarPublicacao({
    pautaId: pacote.pautaId,
    titulo: pacote.titulo,
    subtitulo: pacote.subtitulo,
    angulo: pautaTriada.angulo,
    formato: pacote.formato,
    slug: pacote.slug,
    resumo: pacote.resumoParaIa,
    corpo: pacote.corpo,
  });
  await registrarPauta({
    id: pautaTriada.id,
    titulo: pautaTriada.tituloProvisorio,
    angulo: pautaTriada.angulo,
    formato: pautaTriada.formato,
    estado: 'publicada',
    motivo: 'Aprovada nos dois gates.',
  });

  await emitir({
    etapa: 'publicacao',
    mensagem: 'Matéria aprovada e registrada na memória.',
    pauta: pautaTriada,
    dossie: dossieFinal,
    draft,
    relatorio,
  });

  return {
    status: 'publicada',
    pauta: pautaTriada,
    dossie: dossieFinal,
    draft,
    relatorio,
  };
}
