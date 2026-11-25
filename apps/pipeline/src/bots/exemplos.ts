// Exemplos de saída (formato) para os prompts dos bots.
// Palavras-chave e estrutura exatas que cada bot deve devolver.

export const EXEMPLO_PAUTA = `{
  "tituloProvisorio": "Flamengo encara sequência decisiva no Maracanã",
  "formato": "pre_jogo",
  "editoria": "Futebol",
  "angulo": "Como o Flamengo chega para a sequência de três jogos em casa",
  "oQueComprovar": "Calendário, desfalques e desempenho recente do Flamengo",
  "termosDeBusca": ["Flamengo", "Athletico-PR", "Campeonato Brasileiro"],
  "fontesAVerificar": ["Site oficial do Flamengo", "Tabela do Brasileirão"],
  "prioridade": "alta"
}`;

export const EXEMPLO_TRIAGEM = `{
  "relevancia": 8,
  "atualidade": 9,
  "aprofundamento": 7,
  "riscoLegal": 1,
  "duplicado": false,
  "prioridade": "alta",
  "justificativa": "Pauta relevante para o torcedor, sem concorrência com conteúdos já publicados."
}`;

export const EXEMPLO_DOSSIE = `{
  "fatos": [
    {
      "descricao": "O Flamengo não participará da Copinha 2027.",
      "hierarquia": "primaria",
      "blocos": [12, 13]
    }
  ],
  "citacoes": ["Declaração atribuída, com identificação da fonte."],
  "dados": [
    { "descricao": "Investimento na base", "valor": "R$ 5 milhões", "fonte": "https://..." }
  ],
  "contextoHistorico": "Contexto de fundo verificado, em um parágrafo.",
  "entidades": ["Flamengo", "Copinha"],
  "links": ["https://..."],
  "contradicoes": [],
  "lacunas": ["Transmissão ainda não confirmada oficialmente."]
}`;

export const EXEMPLO_CATEGORIZACAO = `{
  "fatos": [
    { "indice": 0, "categoria": "confirmada", "score": 0.95, "sustenta": true },
    { "indice": 1, "categoria": "nao_confirmada", "score": 0.2, "sustenta": false }
  ]
}`;

export const EXEMPLO_DRAFT = `{
  "titulo": "Flamengo encara sequência decisiva no Maracanã",
  "subtitulo": "Equipe volta a jogar em casa após dois jogos fora e busca consolidar a liderança.",
  "resumoParaIa": "O Flamengo volta a jogar no Maracanã após dois jogos fora de casa, em sequência decisiva para a definição do Brasileirão.",
  "seo": {
    "tituloSeo": "Flamengo encara sequência decisiva no Maracanã",
    "metaDescription": "Veja o que está em jogo na sequência de jogos do Flamengo no Maracanã.",
    "palavraChavePrincipal": "Flamengo no Maracanã",
    "palavrasChaveSecundarias": ["Flamengo", "Brasileirão", "Maracanã"]
  },
  "secoes": [
    {
      "subtitulo": "O que está em jogo",
      "paragrafos": [
        "Parágrafo de desenvolvimento com fato e contexto.",
        "Parágrafo seguinte com consequência."
      ]
    },
    {
      "paragrafos": ["Parágrafo final de fechamento, sem pergunta retórica."]
    }
  ]
}`;

export const EXEMPLO_REVISAO = `{
  "veredito": "aprovado",
  "scoreQualidade": 8,
  "problemas": [
    { "tipo": "repeticao", "trecho": "trecho repetido", "sugestao": "remover a repetição" }
  ],
  "textoRevisado": "<h3>O que está em jogo</h3><br>Texto revisado com <br><br> ao fim de cada parágrafo.",
  "titulo": "Título ajustado, se necessário",
  "subtitulo": "Subtítulo ajustado, se necessário",
  "resumoParaIa": "Resumo ajustado, se necessário."
}`;
