export const CSS = `
:root {
  color-scheme: dark;
  --bg: #0d0f13;
  --panel: #151922;
  --panel-2: #1b202b;
  --linha: #282f3d;
  --texto: #e9e7e3;
  --suave: #9aa3b2;
  --vermelho: #e11d2e;
  --vermelho-2: #ff4d5e;
  --verde: #2fbf71;
  --ambar: #f0a72b;
  --azul: #4f8cff;
  --serif: Georgia, 'Times New Roman', serif;
}

* { box-sizing: border-box; }

body {
  margin: 0;
  background: radial-gradient(1200px 500px at 70% -10%, #1c0c10 0%, var(--bg) 55%);
  color: var(--texto);
  font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  line-height: 1.5;
}

a { color: var(--vermelho-2); text-decoration: none; }
a:hover { text-decoration: underline; }

.topo {
  border-bottom: 1px solid var(--linha);
  background: rgba(13, 15, 19, 0.85);
  backdrop-filter: blur(8px);
  position: sticky;
  top: 0;
  z-index: 10;
}

.topo-interno {
  max-width: 1080px;
  margin: 0 auto;
  padding: 14px 22px;
  display: flex;
  align-items: center;
  gap: 22px;
}

.marca { display: flex; align-items: baseline; gap: 10px; }
.marca strong {
  font-size: 20px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.marca span { color: var(--suave); font-size: 13px; }
.marca .ponto { color: var(--vermelho); }

nav { display: flex; gap: 6px; margin-left: auto; }
nav a {
  color: var(--suave);
  padding: 7px 12px;
  border-radius: 999px;
  font-size: 14px;
}
nav a:hover { background: var(--panel-2); text-decoration: none; }
nav a.ativo { background: var(--panel-2); color: var(--texto); }

main { max-width: 1080px; margin: 0 auto; padding: 28px 22px 60px; }

h1 { font-size: 26px; margin: 0 0 6px; letter-spacing: -0.01em; }
h2 { font-size: 17px; margin: 30px 0 12px; letter-spacing: 0.02em; text-transform: uppercase; color: var(--suave); }
h3 { font-size: 16px; margin: 18px 0 8px; }

.sub { color: var(--suave); font-size: 14px; margin: 0; }

.stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 22px 0 6px; }
.stat {
  background: var(--panel);
  border: 1px solid var(--linha);
  border-radius: 12px;
  padding: 14px 16px;
}
.stat b { display: block; font-size: 24px; line-height: 1.15; }
.stat span { color: var(--suave); font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; }

.cartao {
  background: var(--panel);
  border: 1px solid var(--linha);
  border-radius: 14px;
  padding: 18px 20px;
  margin-bottom: 12px;
}

.fila-card { display: flex; gap: 16px; align-items: flex-start; }
.fila-card .principal { flex: 1; min-width: 0; }
.fila-card h3 { margin: 0 0 4px; font-size: 17px; }
.fila-card p { margin: 0; color: var(--suave); font-size: 14px; }

.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  border: 1px solid transparent;
  white-space: nowrap;
}
.badge::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.badge.ok { color: var(--verde); border-color: rgba(47,191,113,0.35); background: rgba(47,191,113,0.08); }
.badge.ruim { color: var(--vermelho-2); border-color: rgba(225,29,46,0.4); background: rgba(225,29,46,0.09); }
.badge.atencao { color: var(--ambar); border-color: rgba(240,167,43,0.4); background: rgba(240,167,43,0.08); }
.badge.ativo { color: var(--azul); border-color: rgba(79,140,255,0.4); background: rgba(79,140,255,0.08); }
.badge.neutro { color: var(--suave); border-color: var(--linha); background: var(--panel-2); }

.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.linha-info { display: flex; justify-content: space-between; gap: 12px; padding: 6px 0; border-bottom: 1px dashed var(--linha); font-size: 14px; }
.linha-info:last-child { border-bottom: 0; }
.linha-info span:first-child { color: var(--suave); }
.linha-info span:last-child { text-align: right; }

.timeline { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 4px; }
.etapa {
  font-size: 11px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--suave);
  border: 1px solid var(--linha);
  border-radius: 999px;
  padding: 4px 9px;
  background: var(--panel);
}
.etapa.feita { color: var(--verde); border-color: rgba(47,191,113,0.3); }
.etapa.atual { color: var(--ambar); border-color: rgba(240,167,43,0.5); background: rgba(240,167,43,0.08); }
.etapa.erro { color: var(--vermelho-2); border-color: rgba(225,29,46,0.5); }

.decisao {
  background: linear-gradient(180deg, rgba(225,29,46,0.10), rgba(225,29,46,0.02));
  border: 1px solid rgba(225,29,46,0.35);
  border-radius: 14px;
  padding: 18px 20px;
  margin: 20px 0;
}
.decisao h2 { margin: 0 0 4px; color: var(--texto); font-size: 16px; }
.decisao p { margin: 0 0 12px; color: var(--suave); font-size: 13px; }
.decisao textarea {
  width: 100%;
  min-height: 70px;
  resize: vertical;
  background: var(--bg);
  color: var(--texto);
  border: 1px solid var(--linha);
  border-radius: 10px;
  padding: 10px 12px;
  font: inherit;
  font-size: 14px;
}
.decisao textarea.invalido { border-color: var(--vermelho); box-shadow: 0 0 0 2px rgba(225,29,46,0.2); }
.acoes { display: flex; gap: 10px; margin-top: 10px; flex-wrap: wrap; }
.btn {
  border: 1px solid var(--linha);
  background: var(--panel-2);
  color: var(--texto);
  border-radius: 10px;
  padding: 10px 16px;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.btn:hover { border-color: var(--suave); }
.btn.ok { background: var(--verde); border-color: var(--verde); color: #06130b; }
.btn.ok:hover { filter: brightness(1.08); }
.btn.no { background: transparent; border-color: rgba(225,29,46,0.6); color: var(--vermelho-2); }
.btn.no:hover { background: rgba(225,29,46,0.12); }
.btn.pequeno { padding: 7px 12px; font-size: 13px; }

.nova { display: flex; gap: 10px; margin-top: 10px; }
.nova input {
  flex: 1;
  background: var(--bg);
  color: var(--texto);
  border: 1px solid var(--linha);
  border-radius: 10px;
  padding: 11px 13px;
  font: inherit;
  font-size: 14px;
}
.nova input:focus, .decisao textarea:focus { outline: none; border-color: var(--vermelho); }

table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--linha); vertical-align: top; }
th { color: var(--suave); font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 600; }
tbody tr:hover { background: rgba(255,255,255,0.02); }
td .suave, .suave { color: var(--suave); }

.materia { font-family: var(--serif); font-size: 18px; line-height: 1.72; }
.materia h3 { font-family: ui-sans-serif, system-ui, sans-serif; font-size: 18px; margin: 30px 0 10px; color: #fff; }
.materia p { margin: 0 0 14px; }
.materia b, .materia strong { color: #fff; }

.resumo {
  background: var(--panel-2);
  border-left: 3px solid var(--vermelho);
  border-radius: 0 10px 10px 0;
  padding: 12px 16px;
  font-size: 14px;
  color: #d8d6d2;
  white-space: pre-wrap;
}

.seo-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 18px; font-size: 14px; }
.seo-grid b { color: var(--suave); font-weight: 500; }

.problema { border-left: 3px solid var(--ambar); background: var(--panel); border-radius: 0 10px 10px 0; padding: 10px 14px; margin-bottom: 8px; }
.problema.pendente { border-left-color: var(--vermelho); }
.problema .tipo { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ambar); font-weight: 700; }
.problema.pendente .tipo { color: var(--vermelho-2); }
.problema p { margin: 4px 0 2px; font-size: 14px; }
.problema .sugestao { color: var(--suave); font-size: 13px; }

.fato { border: 1px solid var(--linha); border-radius: 10px; padding: 10px 14px; margin-bottom: 8px; background: var(--panel); }
.fato summary { cursor: pointer; font-size: 14px; }
.fato summary::-webkit-details-marker { color: var(--suave); }
.fato .descricao { margin: 8px 0; font-size: 14px; }
.fato ul { margin: 6px 0; padding-left: 18px; font-size: 13px; color: var(--suave); }
.fato blockquote { margin: 8px 0; padding: 8px 12px; border-left: 2px solid var(--linha); color: #cfcdc8; font-size: 13px; font-style: italic; }
.tag { display: inline-block; font-size: 10px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; padding: 2px 7px; border-radius: 4px; background: var(--panel-2); color: var(--suave); border: 1px solid var(--linha); }
.tag.confirmada { color: var(--verde); border-color: rgba(47,191,113,0.4); }
.tag.contexto, .tag.atribuida { color: var(--azul); border-color: rgba(79,140,255,0.4); }
.tag.nao_confirmada, .tag.hipotese { color: var(--vermelho-2); border-color: rgba(225,29,46,0.4); }
.tag.analise { color: var(--ambar); border-color: rgba(240,167,43,0.4); }

.banner { border-radius: 12px; padding: 14px 18px; margin: 16px 0; font-size: 14px; border: 1px solid var(--linha); background: var(--panel); }
.banner.ok { border-color: rgba(47,191,113,0.4); background: rgba(47,191,113,0.07); }
.banner.ruim { border-color: rgba(225,29,46,0.4); background: rgba(225,29,46,0.07); }
.banner.atencao { border-color: rgba(240,167,43,0.4); background: rgba(240,167,43,0.07); }

.vazio { color: var(--suave); font-size: 14px; padding: 18px; text-align: center; border: 1px dashed var(--linha); border-radius: 12px; }

footer { margin-top: 40px; color: var(--suave); font-size: 12px; text-align: center; }

@media (max-width: 760px) {
  .stats { grid-template-columns: repeat(2, 1fr); }
  .grid, .seo-grid { grid-template-columns: 1fr; }
  .topo-interno { flex-wrap: wrap; gap: 10px; }
  nav { margin-left: 0; }
  .fila-card { flex-direction: column; }
}
`;
