import type { Dossie, Fato, PacotePublicacao, Pauta, RelatorioRevisao } from '@newsroom/types';
import type { Contagem, EstadoExecucao, Execucao, MemoriaContagem } from './db';
import type { CustoExecucao } from './custos';
import { CSS } from './styles';

const ESTADOS: Record<EstadoExecucao, { rotulo: string; classe: string }> = {
  na_fila: { rotulo: 'Na fila', classe: 'neutro' },
  executando: { rotulo: 'Executando', classe: 'ativo' },
  aguardando_gate1: { rotulo: 'Gate 1 aberto', classe: 'atencao' },
  aguardando_gate2: { rotulo: 'Gate 2 aberto', classe: 'atencao' },
  publicada: { rotulo: 'Publicada', classe: 'ok' },
  rejeitada: { rotulo: 'Rejeitada', classe: 'ruim' },
  sem_dados: { rotulo: 'Sem dados', classe: 'ruim' },
  erro: { rotulo: 'Erro', classe: 'ruim' },
  interrompida: { rotulo: 'Interrompida', classe: 'neutro' },
};

const ETAPAS: Array<{ chave: string; rotulo: string }> = [
  { chave: 'editor', rotulo: 'Editor' },
  { chave: 'pesquisador1', rotulo: 'Pesquisa 1' },
  { chave: 'conferidor', rotulo: 'Triagem' },
  { chave: 'gate1', rotulo: 'Gate 1' },
  { chave: 'pesquisador2', rotulo: 'Pesquisa 2' },
  { chave: 'apurador', rotulo: 'Apuração' },
  { chave: 'jornalista', rotulo: 'Redação' },
  { chave: 'revisor', rotulo: 'Revisão' },
  { chave: 'gate2', rotulo: 'Gate 2' },
  { chave: 'publicacao', rotulo: 'Publicação' },
];

function esc(valor: unknown): string {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function urlSegura(valor: string): string {
  try {
    const url = new URL(valor);
    return url.protocol === 'http:' || url.protocol === 'https:' ? valor : '#';
  } catch {
    return '#';
  }
}

/** Deixa apenas as tags que o padrão Fla10 usa. Evita HTML arbitrário no painel. */
function corpoSeguro(html: string): string {
  const permitidas = new Set(['h3', 'b', 'i', 'br', 'strong', 'em']);
  return html
    .replace(/<(\/?)([a-z0-9]+)([^>]*)>/gi, (_todo, fecha: string, tag: string) => {
      const nome = tag.toLowerCase();
      if (!permitidas.has(nome)) return '';
      const equivalente = nome === 'strong' ? 'b' : nome === 'em' ? 'i' : nome;
      return `<${fecha}${equivalente}>`;
    })
    .replace(/<br\s*>/gi, '<br>');
}

function dataHora(valor: Date | string | null | undefined): string {
  if (!valor) return '—';
  const data = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(data.getTime())) return '—';
  return data.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function idade(valor: Date | string): string {
  const ms = Date.now() - new Date(valor).getTime();
  if (Number.isNaN(ms) || ms < 0) return 'agora';
  const minutos = Math.floor(ms / 60_000);
  if (minutos < 1) return 'agora';
  if (minutos < 60) return `há ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `há ${horas} h`;
  return `há ${Math.floor(horas / 24)} d`;
}

function dinheiro(valor: number): string {
  return `US$ ${valor.toFixed(4).replace('.', ',')}`;
}

function numero(valor: number): string {
  return valor.toLocaleString('pt-BR');
}

function duracao(ms: number): string {
  const segundos = Math.round(ms / 1000);
  if (segundos < 60) return `${segundos}s`;
  const minutos = Math.floor(segundos / 60);
  return `${minutos}min ${segundos % 60}s`;
}

function formato(valor: string): string {
  return valor.replace(/_/g, ' ');
}

function layout(
  titulo: string,
  conteudo: string,
  opcoes: { ativo?: 'painel' | 'historico'; refresh?: number } = {},
): string {
  const { ativo, refresh } = opcoes;
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)} · Painel Fla10</title>
${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}
<style>${CSS}</style>
</head>
<body>
<header class="topo">
  <div class="topo-interno">
    <div class="marca"><strong>Fla10<span class="ponto">.</span></strong><span>Painel de aprovação</span></div>
    <nav>
      <a href="/" class="${ativo === 'painel' ? 'ativo' : ''}">Painel</a>
      <a href="/historico" class="${ativo === 'historico' ? 'ativo' : ''}">Histórico</a>
    </nav>
  </div>
</header>
<main>${conteudo}</main>
<footer>Redação Virtual · banco local · 127.0.0.1</footer>
</body>
</html>`;
}

function badgeEstado(estado: EstadoExecucao, texto?: string): string {
  const meta = ESTADOS[estado];
  return `<span class="badge ${meta.classe}">${esc(texto ?? meta.rotulo)}</span>`;
}

function badgeVeredito(veredito: string): string {
  const classe =
    veredito === 'aprovado' ? 'ok' : veredito === 'reprovado' ? 'ruim' : 'atencao';
  return `<span class="badge ${classe}">${esc(veredito)}</span>`;
}

function timeline(execucao: Execucao): string {
  const indiceAtual = ETAPAS.findIndex((etapa) => etapa.chave === execucao.etapa);
  const finalizada = execucao.estado === 'publicada';
  const comFalha =
    execucao.estado === 'erro' ||
    execucao.estado === 'rejeitada' ||
    execucao.estado === 'sem_dados';

  return `<div class="timeline">${ETAPAS.map((etapa, i) => {
    const classes = ['etapa'];
    if (finalizada || i < indiceAtual) classes.push('feita');
    if (!finalizada && i === indiceAtual) {
      classes.push(comFalha ? 'erro' : 'atual');
    }
    return `<span class="${classes.join(' ')}">${esc(etapa.rotulo)}</span>`;
  }).join('')}</div>`;
}

function formDecisao(id: string, gate: 'gate1' | 'gate2'): string {
  const pauta = gate === 'gate1';
  return `<form class="decisao" method="post" action="/execucoes/${esc(id)}/${gate}">
  <h2>${pauta ? 'Decisão do Gate 1' : 'Decisão do Gate 2'}</h2>
  <p>${
    pauta
      ? 'Aprovar libera a pesquisa profunda, a apuração e a redação. Rejeitar encerra a execução e registra o motivo na memória.'
      : 'Aprovar grava a matéria na memória editorial. Rejeitar encerra a execução e registra o motivo.'
  }</p>
  <textarea name="motivo" placeholder="Motivo (obrigatório para rejeitar; opcional para aprovar)"></textarea>
  <div class="acoes">
    <button class="btn ok" name="decisao" value="aprovar">Aprovar ${pauta ? 'pauta' : 'texto final'}</button>
    <button class="btn no" name="decisao" value="rejeitar" onclick="return exigirMotivo(this)">Rejeitar</button>
  </div>
</form>
<script>
function exigirMotivo(botao) {
  var campo = botao.form.querySelector('textarea[name=motivo]');
  if (!campo.value.trim()) {
    campo.focus();
    campo.classList.add('invalido');
    return false;
  }
  return true;
}
</script>`;
}

function listaSimples(titulo: string, itens: string[] | undefined): string {
  if (!itens || itens.length === 0) return '';
  return `<h3>${esc(titulo)}</h3><ul>${itens.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`;
}

function blocoPauta(pauta: Pauta): string {
  return `<section class="cartao">
  <h2>Pauta</h2>
  <div class="grid">
    <div>
      <div class="linha-info"><span>Título provisório</span><span>${esc(pauta.tituloProvisorio)}</span></div>
      <div class="linha-info"><span>Formato</span><span>${esc(formato(pauta.formato))}</span></div>
      <div class="linha-info"><span>Editoria</span><span>${esc(pauta.editoria)}</span></div>
      <div class="linha-info"><span>Prioridade</span><span>${esc(pauta.prioridade)}</span></div>
    </div>
    <div>
      <div class="linha-info"><span>Score de triagem</span><span>${pauta.score ?? '—'}/10</span></div>
      <div class="linha-info"><span>Criada em</span><span>${dataHora(pauta.dataCriacao)}</span></div>
      <div class="linha-info"><span>Estado</span><span>${esc(pauta.estado)}</span></div>
    </div>
  </div>
  <h3>Ângulo</h3>
  <p>${esc(pauta.angulo)}</p>
  ${pauta.justificativa ? `<h3>Justificativa da triagem</h3><p>${esc(pauta.justificativa)}</p>` : ''}
  ${pauta.oQueComprovar ? `<h3>O que comprovar</h3><p>${esc(pauta.oQueComprovar)}</p>` : ''}
  ${listaSimples('Fontes a verificar', pauta.fontesAVerificar)}
  ${listaSimples('Relação com publicadas', pauta.relacaoComPublicadas)}
</section>`;
}

function blocoProblemas(relatorio: RelatorioRevisao): string {
  if (relatorio.problemas.length === 0) return '';
  return `<h3>Problemas apontados (${relatorio.problemas.length})</h3>
  ${relatorio.problemas
    .map((problema) => {
      const pendente = problema.sugestao.startsWith('PENDENTE');
      return `<div class="problema${pendente ? ' pendente' : ''}">
      <div class="tipo">${esc(problema.tipo)}${pendente ? ' · pendente' : ''}</div>
      <p>${esc(problema.trecho)}</p>
      <div class="sugestao">${esc(problema.sugestao.replace(/^PENDENTE — /, ''))}</div>
    </div>`;
    })
    .join('')}`;
}

function blocoRevisao(relatorio: RelatorioRevisao): string {
  return `<section class="cartao">
  <h2>Revisão</h2>
  <div class="linha-info"><span>Veredito</span><span>${badgeVeredito(relatorio.veredito)}</span></div>
  <div class="linha-info"><span>Qualidade</span><span>${relatorio.scoreQualidade}/10</span></div>
  ${blocoProblemas(relatorio)}
</section>`;
}

const ROTULOS_FICHA: Record<string, string> = {
  partida: 'Partida',
  data: 'Data',
  horario: 'Horário',
  estadio: 'Estádio',
  competicao: 'Competição',
  fase: 'Fase',
  transmissao: 'Transmissão',
  ingressos: 'Ingressos',
  arbitragem: 'Arbitragem',
};

function blocoPacote(pacote: PacotePublicacao): string {
  return `<section class="cartao">
  <h2>Texto final</h2>
  <h3 style="margin-top:0">${esc(pacote.titulo)}</h3>
  <p class="sub">${esc(pacote.subtitulo)}</p>
  <div class="linha-info"><span>Slug</span><span>${esc(pacote.slug)}</span></div>
  <div class="linha-info"><span>Formato</span><span>${esc(formato(pacote.formato))}</span></div>
  <div class="linha-info"><span>Versão</span><span>${pacote.versao}</span></div>
  <div class="linha-info"><span>Data da apuração</span><span>${dataHora(pacote.dataApuracao)}</span></div>

  <h3>Resumo para IA</h3>
  <div class="resumo">${esc(pacote.resumoParaIa)}</div>

  <h3>Corpo</h3>
  <article class="materia" id="corpo-html">${corpoSeguro(pacote.corpo)}</article>
  <div class="acoes"><button class="btn pequeno" onclick="navigator.clipboard.writeText(document.getElementById('corpo-html').innerHTML)">Copiar HTML</button></div>

  <h3>SEO</h3>
  <div class="seo-grid">
    <div><b>Título SEO</b><br>${esc(pacote.seo.tituloSeo)}</div>
    <div><b>Palavra-chave</b><br>${esc(pacote.seo.palavraChavePrincipal)}</div>
    <div><b>Meta description</b><br>${esc(pacote.seo.metaDescription)}</div>
    <div><b>Secundárias</b><br>${esc(pacote.seo.palavrasChaveSecundarias.join(', ') || '—')}</div>
  </div>

  ${
    pacote.fichaTecnica
      ? `<h3>Ficha técnica</h3>${Object.entries(pacote.fichaTecnica)
          .filter(([, valor]) => valor)
          .map(
            ([chave, valor]) =>
              `<div class="linha-info"><span>${esc(ROTULOS_FICHA[chave] ?? chave)}</span><span>${esc(valor)}</span></div>`,
          )
          .join('')}`
      : ''
  }
</section>`;
}

function fonteItem(fonte: Fato['fontes'][number]): string {
  const data = fonte.data ? ` · ${esc(fonte.data)}` : '';
  return `<li>
    <span class="tag">${esc(fonte.hierarquia)}</span>
    <a href="${esc(urlSegura(fonte.url))}" target="_blank" rel="noreferrer">${esc(fonte.titulo)}</a>${data}
    ${fonte.quote ? `<blockquote>${esc(fonte.quote)}</blockquote>` : ''}
  </li>`;
}

function blocoDossie(dossie: Dossie): string {
  const uteis = dossie.fatos.filter(
    (fato) =>
      fato.categoria === 'confirmada' ||
      fato.categoria === 'contexto' ||
      fato.categoria === 'atribuida',
  ).length;
  const divergencias = dossie.fatos.reduce((n, fato) => n + fato.divergencias.length, 0);

  const fatos = dossie.fatos
    .map((fato) => {
      const verificado =
        fato.quoteVerificado === true
          ? ' · citação verificada'
          : fato.quoteVerificado === false
            ? ' · citação não verificada'
            : '';
      return `<details class="fato">
      <summary>
        <span class="tag ${esc(fato.categoria)}">${esc(fato.categoria)}</span>
        ${fato.score.toFixed(2)}${verificado}
      </summary>
      <div class="descricao">${esc(fato.descricao)}</div>
      ${fato.fontes.length ? `<ul>${fato.fontes.map(fonteItem).join('')}</ul>` : ''}
      ${
        fato.divergencias.length
          ? `<div class="banner atencao">${fato.divergencias
              .map(
                (d) =>
                  `<div><b>${esc(d.versaoA)}</b> × <b>${esc(d.versaoB)}</b> → ${esc(d.resolucao)}</div>`,
              )
              .join('')}</div>`
          : ''
      }
    </details>`;
    })
    .join('');

  return `<section class="cartao">
  <h2>Apuração</h2>
  <div class="linha-info"><span>Fatos utilizáveis</span><span>${uteis} de ${dossie.fatos.length}</span></div>
  <div class="linha-info"><span>Divergências</span><span>${divergencias}</span></div>
  <div class="linha-info"><span>Citações</span><span>${dossie.citacoes.length}</span></div>
  ${listaSimples('Lacunas', dossie.lacunas)}
  ${listaSimples('Contradições', dossie.contradicoes)}
  <h3>Fatos</h3>
  ${fatos || '<div class="vazio">Nenhum fato registrado.</div>'}
</section>`;
}

function blocoCusto(custo: CustoExecucao | null): string {
  if (!custo) return '';
  return `<section class="cartao">
  <h2>Execução</h2>
  <div class="grid">
    <div>
      <div class="linha-info"><span>Chamadas de LLM</span><span>${custo.chamadas}</span></div>
      <div class="linha-info"><span>Tokens</span><span>${numero(custo.tokens)}</span></div>
    </div>
    <div>
      <div class="linha-info"><span>Custo</span><span>${dinheiro(custo.usd)}</span></div>
      <div class="linha-info"><span>Tempo em LLM</span><span>${duracao(custo.duracaoMs)}</span></div>
    </div>
  </div>
  <details>
    <summary class="suave">Chamadas por bot</summary>
    <table>
      <thead><tr><th>Bot</th><th>Modelo</th><th>Tokens</th><th>Custo</th><th>Tempo</th></tr></thead>
      <tbody>${custo.bots
        .map(
          (bot) =>
            `<tr><td>${esc(bot.bot)}</td><td class="suave">${esc(bot.modelo)}</td><td>${numero(bot.tokens)}</td><td>${dinheiro(bot.usd)}</td><td>${duracao(bot.duracaoMs)}</td></tr>`,
        )
        .join('')}</tbody>
    </table>
  </details>
</section>`;
}

function cartaoFila(execucao: Execucao): string {
  const gate = execucao.estado === 'aguardando_gate1' ? 'Gate 1' : 'Gate 2';
  const titulo =
    execucao.estado === 'aguardando_gate1'
      ? execucao.pauta?.tituloProvisorio
      : execucao.pacote?.titulo;
  const veredito =
    execucao.estado === 'aguardando_gate2' && execucao.relatorio
      ? ` ${badgeVeredito(execucao.relatorio.veredito)}`
      : '';
  const detalhe =
    execucao.estado === 'aguardando_gate1' && execucao.pauta
      ? `${formato(execucao.pauta.formato)} · score ${execucao.pauta.score ?? '—'}/10`
      : execucao.relatorio
        ? `qualidade ${execucao.relatorio.scoreQualidade}/10`
        : '';

  return `<div class="cartao fila-card">
    <div class="principal">
      <div>${badgeEstado(execucao.estado, gate)} <span class="suave">${idade(execucao.atualizado_em)}</span>${veredito}</div>
      <h3><a href="/execucoes/${esc(execucao.id)}">${esc(titulo ?? execucao.tema)}</a></h3>
      <p>${esc(execucao.tema)}${detalhe ? ` · ${esc(detalhe)}` : ''}</p>
    </div>
    <a class="btn pequeno" href="/execucoes/${esc(execucao.id)}">Decidir</a>
  </div>`;
}

function tabelaExecucoes(execucoes: Execucao[]): string {
  if (execucoes.length === 0) {
    return '<div class="vazio">Nenhuma execução ainda. Comece pela nova pauta.</div>';
  }
  return `<table>
    <thead>
      <tr><th>Tema</th><th>Estado</th><th>Atualizada</th><th></th></tr>
    </thead>
    <tbody>${execucoes
      .map(
        (execucao) => `<tr>
        <td><a href="/execucoes/${esc(execucao.id)}">${esc(execucao.pacote?.titulo ?? execucao.pauta?.tituloProvisorio ?? execucao.tema)}</a><br><span class="suave">${esc(execucao.tema)}</span></td>
        <td>${badgeEstado(execucao.estado)}</td>
        <td class="suave">${dataHora(execucao.atualizado_em)}</td>
        <td><a href="/execucoes/${esc(execucao.id)}">abrir</a></td>
      </tr>`,
      )
      .join('')}</tbody>
  </table>`;
}

export function paginaPainel(
  execucoes: Execucao[],
  contagens: Contagem,
  memoria: MemoriaContagem,
): string {
  const aguardando = execucoes.filter(
    (e) => e.estado === 'aguardando_gate1' || e.estado === 'aguardando_gate2',
  );
  const andamento = execucoes.filter(
    (e) => e.estado === 'na_fila' || e.estado === 'executando',
  );
  const recentes = execucoes.filter((e) => !aguardando.includes(e) && !andamento.includes(e)).slice(0, 8);

  return layout(
    'Painel',
    `<h1>Painel editorial</h1>
    <p class="sub">Aprove a pauta e o texto final. As execuções rodam uma por vez; o custo aparece em cada detalhe.</p>

    <div class="stats">
      <div class="stat"><b>${contagens.aguardando}</b><span>Aguardando você</span></div>
      <div class="stat"><b>${contagens.emAndamento}</b><span>Em andamento</span></div>
      <div class="stat"><b>${contagens.publicadas}</b><span>Publicadas</span></div>
      <div class="stat"><b>${contagens.rejeitadas}</b><span>Rejeitadas</span></div>
    </div>
    <p class="sub" style="margin:8px 0 0">Memória editorial: ${memoria.publicacoes} publicação(ões) e ${memoria.pautas} pauta(s), incluindo o histórico importado.</p>

    <section class="cartao">
      <h2 style="margin-top:0">Nova execução</h2>
      <p class="sub">Descreva o tema ou briefing. O Editor transforma isso em pauta e para no Gate 1.</p>
      <form class="nova" method="post" action="/execucoes">
        <input name="tema" placeholder="Ex.: Flamengo define planejamento da pré-temporada 2027" required maxlength="500">
        <button class="btn ok" type="submit">Iniciar</button>
      </form>
    </section>

    <h2>Aguardando decisão</h2>
    ${aguardando.length ? aguardando.map(cartaoFila).join('') : '<div class="vazio">Nada na sua mesa agora.</div>'}

    <h2>Em andamento</h2>
    ${andamento.length ? andamento.map(cartaoFila).join('') : '<div class="vazio">Nenhuma execução rodando.</div>'}

    <h2>Últimas execuções</h2>
    ${tabelaExecucoes(recentes)}`,
    { ativo: 'painel' },
  );
}

export interface AvisoEnvio {
  ok: boolean;
  mensagem: string;
  url?: string;
}

export function paginaDetalhe(
  execucao: Execucao,
  custo: CustoExecucao | null,
  envio?: AvisoEnvio | null,
): string {
  const estado = ESTADOS[execucao.estado];
  const titulo =
    execucao.pacote?.titulo ??
    execucao.pauta?.tituloProvisorio ??
    execucao.tema;
  const mostrarTexto =
    execucao.pacote &&
    (execucao.estado === 'aguardando_gate2' ||
      execucao.estado === 'publicada' ||
      execucao.estado === 'rejeitada');

  const partes: string[] = [];
  partes.push('<p class="sub"><a href="/">← Voltar ao painel</a></p>');
  partes.push(`<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:8px">
    <h1 style="margin:0">${esc(titulo)}</h1>
    ${badgeEstado(execucao.estado)}
  </div>`);
  partes.push(`<p class="sub">Tema: ${esc(execucao.tema)} · criada em ${dataHora(execucao.criado_em)} · atualizada ${idade(execucao.atualizado_em)}</p>`);
  partes.push(`<div class="cartao">${timeline(execucao)}<p class="sub" style="margin:8px 0 0">${esc(execucao.mensagem)}</p></div>`);

  if (execucao.estado === 'erro' && execucao.erro) {
    partes.push(`<div class="banner ruim"><b>Falha na execução.</b><br><code>${esc(execucao.erro)}</code></div>`);
  }
  if (execucao.estado === 'interrompida') {
    partes.push(`<div class="banner atencao">Servidor reiniciado antes da conclusão. Inicie outra execução.</div>`);
  }
  if (execucao.estado === 'rejeitada') {
    partes.push(`<div class="banner ruim"><b>Rejeitada.</b> ${esc(execucao.motivo ?? 'Sem motivo registrado.')}</div>`);
  }
  if (execucao.estado === 'sem_dados') {
    partes.push(`<div class="banner ruim"><b>Sem fatos utilizáveis.</b> ${esc(execucao.motivo ?? '')}</div>`);
  }
  if (execucao.estado === 'publicada') {
    partes.push(`<div class="banner ok">
      <b>Publicada na memória editorial.</b> O próximo Conferidor já considera este texto na checagem de duplicidade.
      <div class="acoes">
        <form method="post" action="/execucoes/${esc(execucao.id)}/enviar" onsubmit="return confirm('Enviar esta matéria para o site agora?');" style="display:inline">
          <button class="btn pequeno ok" type="submit">Enviar para o site</button>
        </form>
        <a class="btn pequeno" style="text-decoration:none" href="/api/execucoes/${esc(execucao.id)}/publicacao">Baixar JSON de publicação</a>
        <a class="btn pequeno" style="text-decoration:none" href="/api/execucoes/${esc(execucao.id)}/publicacao.html">Baixar HTML</a>
      </div>
    </div>`);
  }
  if (envio) {
    partes.push(`<div class="banner ${envio.ok ? 'ok' : 'ruim'}">
      <b>${envio.ok ? 'Envio ao site concluído.' : 'Envio ao site falhou.'}</b>
      ${esc(envio.mensagem)}
      ${envio.url ? ` <a href="${esc(envio.url)}" target="_blank" rel="noreferrer">Abrir matéria</a>` : ''}
    </div>`);
  }

  if (execucao.estado === 'aguardando_gate1') {
    partes.push(formDecisao(execucao.id, 'gate1'));
  }
  if (execucao.estado === 'aguardando_gate2') {
    if (execucao.relatorio?.veredito === 'reprovado') {
      partes.push(`<div class="banner ruim"><b>O Revisor reprovou esta matéria (${execucao.relatorio.scoreQualidade}/10).</b> Aprovar publica mesmo assim; a decisão é do editor.</div>`);
    }
    partes.push(formDecisao(execucao.id, 'gate2'));
  }

  if (execucao.relatorio) {
    partes.push(blocoRevisao(execucao.relatorio));
  }
  if (mostrarTexto) {
    partes.push(blocoPacote(execucao.pacote!));
  }
  if (execucao.pauta) {
    partes.push(blocoPauta(execucao.pauta));
  }
  if (execucao.dossie && ['aguardando_gate2', 'publicada', 'rejeitada'].includes(execucao.estado)) {
    partes.push(blocoDossie(execucao.dossie));
  }
  partes.push(blocoCusto(custo));

  partes.push(`<section class="cartao">
    <h2>Detalhes técnicos</h2>
    <div class="linha-info"><span>ID</span><span><code>${esc(execucao.id)}</code></span></div>
    <div class="linha-info"><span>Etapa</span><span>${esc(execucao.etapa)}</span></div>
    <div class="linha-info"><span>Pauta</span><span><code>${esc(execucao.pauta_id ?? '—')}</code></span></div>
    ${execucao.decisao_gate1 ? `<div class="linha-info"><span>Gate 1</span><span>${execucao.decisao_gate1.aprovada ? 'aprovado' : 'rejeitado'} em ${dataHora(execucao.decisao_gate1.em)}</span></div>` : ''}
    ${execucao.decisao_gate2 ? `<div class="linha-info"><span>Gate 2</span><span>${execucao.decisao_gate2.aprovada ? 'aprovado' : 'rejeitado'} em ${dataHora(execucao.decisao_gate2.em)}</span></div>` : ''}
  </section>`);

  const refresh =
    execucao.estado === 'executando' || execucao.estado === 'na_fila' ? 6 : undefined;

  return layout(titulo, partes.join('\n'), { refresh });
}

export function paginaHistorico(execucoes: Execucao[]): string {
  return layout(
    'Histórico',
    `<h1>Histórico</h1>
    <p class="sub">Todas as execuções, da mais recente para a mais antiga.</p>
    ${tabelaExecucoes(execucoes)}`,
    { ativo: 'historico' },
  );
}

export function paginaErro(mensagem: string, status: number): string {
  return layout(
    `Erro ${status}`,
    `<h1>Erro ${status}</h1>
    <div class="banner ruim">${esc(mensagem)}</div>
    <p><a href="/">Voltar ao painel</a></p>`,
  );
}
