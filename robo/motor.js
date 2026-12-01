/* LicitaHelp · Motor do robô de lances
 * Decide QUANDO e QUANTO lançar, a partir do estado da sala de disputa.
 * Não conversa com portal nenhum: quem lê a sala e clica é o "adaptador"
 * (o simulador hoje; a extensão do Chrome amanhã). Assim a mesma estratégia
 * testada aqui é a que vai para a disputa real.
 */
(function (raiz) {
  "use strict";
  const centavos = (v) => Math.round(v * 100) / 100;
  const baixo = (v) => Math.floor(v * 100 + 1e-6) / 100; // arredonda PARA BAIXO (lance nunca passa do limite calculado)

  /** Regras de validade de um lance (menor preço). Usadas pelo robô e pelo simulador. */
  const Regras = {
    intervalo(regras, base) {
      const iv = regras.intervalo || { tipo: "valor", valor: 0.01 };
      return iv.tipo === "pct" ? centavos(base * iv.valor / 100) : iv.valor;
    },
    /** Retorna null se válido, ou o motivo da recusa. */
    validar(valor, { meuUltimo, melhor, ultimoProprioEm, ultimoGeralEm }, regras, agora) {
      if (!(valor > 0)) return "valor inválido";
      if (meuUltimo != null) {
        if (valor >= meuUltimo) return "precisa ser menor que o seu último lance";
        if (centavos(meuUltimo - valor) < Regras.intervalo(regras, meuUltimo)) return "abaixo do intervalo mínimo em relação ao seu último lance";
      }
      if (melhor != null && valor < melhor && centavos(melhor - valor) < Regras.intervalo(regras, melhor)) return "não cobre o melhor lance pelo intervalo mínimo";
      if (ultimoProprioEm != null && agora - ultimoProprioEm < (regras.tempoProprioS ?? 20) * 1000) return "aguardando o tempo mínimo entre os seus lances";
      if (ultimoGeralEm != null && melhor != null && valor < melhor && agora - ultimoGeralEm < (regras.tempoCobrirS ?? 3) * 1000) return "aguardando o tempo mínimo para cobrir o melhor lance";
      return null;
    },
  };

  /**
   * Configuração de um item:
   *  { id, nome, proposta, minimo, meEpp }
   * Estratégias:
   *  "imediato" – cobre o melhor lance assim que as regras deixam;
   *  "final"    – só lança nos últimos `janelaFinalS` segundos (modo aberto) ou na etapa fechada;
   *  "posicao"  – no aberto-fechado, gasta o mínimo para ficar até 10% do melhor e guarda munição para o lance fechado.
   * Lance final fechado: "minimo" | "abaixo" (melhor − `abaixoPct`%, respeitando o mínimo).
   */
  class RoboLances {
    constructor({ regras, estrategia = "imediato", janelaFinalS = 25, lanceFechado = "abaixo", abaixoPct = 1, passos = 1, atrasoMs = [800, 2500], garantirColocacao = true } = {}) {
      this.regras = regras; this.estrategia = estrategia; this.janelaFinalS = janelaFinalS; this.garantirColocacao = garantirColocacao;
      this.lanceFechado = lanceFechado; this.abaixoPct = abaixoPct; this.passos = Math.max(1, passos); this.atrasoMs = atrasoMs;
    }

    /** Próximo valor que cobre o melhor lance por `passos` intervalos, sem passar do mínimo. */
    valorParaCobrir(item, sala) {
      const iv = Regras.intervalo(this.regras, sala.melhor);
      let v = baixo(sala.melhor - iv * this.passos);
      if (sala.meuUltimo != null) {
        const ivProprio = Regras.intervalo(this.regras, sala.meuUltimo);
        v = Math.min(v, baixo(sala.meuUltimo - ivProprio));
      }
      return v;
    }

    /**
     * sala = { fase: "aberta"|"aleatoria"|"fechada"|"encerrada"|"desempate",
     *          melhor, souMelhor, meuUltimo, ultimoProprioEm, ultimoGeralEm, restanteMs (pode ser null),
     *          elegivelFechado, desempateMeEpp }
     * Retorna { acao: "lance", valor, motivo } | { acao: "aguardar", motivo } | { acao: "parar", motivo }.
     */
    decidir(item, sala, agora) {
      const R = this.regras;
      if (sala.fase === "encerrada") return { acao: "parar", motivo: "disputa encerrada" };

      // Empate ficto ME/EPP (LC 123/2006): a ME/EPP até 5% acima pode cobrir o melhor
      if (sala.fase === "desempate") {
        if (!sala.desempateMeEpp) return { acao: "aguardar", motivo: "desempate de outra empresa" };
        const v = this.valorParaCobrir(item, sala);
        if (v < item.minimo) return { acao: "parar", motivo: `desempate ME/EPP: cobrir exigiria ${v.toFixed(2)}, abaixo do seu mínimo` };
        return { acao: "lance", valor: v, motivo: "empate ficto ME/EPP: cobrindo o melhor lance" };
      }

      // Etapa fechada (aberto-fechado): um único lance final
      if (sala.fase === "fechada") {
        if (!sala.elegivelFechado) return { acao: "parar", motivo: "fora dos 10% para o lance fechado" };
        if (sala.lanceFechadoEnviado) return { acao: "aguardar", motivo: "lance fechado já enviado" };
        let v = this.lanceFechado === "minimo" ? item.minimo : baixo(Math.min(sala.melhor, sala.meuUltimo ?? Infinity) * (1 - this.abaixoPct / 100));
        v = Math.max(v, item.minimo);
        if (sala.meuUltimo != null && v >= sala.meuUltimo) return { acao: "aguardar", motivo: "lance fechado não melhoraria o seu último lance" };
        return { acao: "lance", valor: centavos(v), motivo: this.lanceFechado === "minimo" ? "lance fechado no seu mínimo" : `lance fechado ${this.abaixoPct}% abaixo` };
      }

      // Etapa aberta (e tempo aleatório)
      if (sala.souMelhor) return { acao: "aguardar", motivo: "você está em 1º lugar" };
      if (sala.melhor <= item.minimo) {
        if (this.garantirColocacao && sala.meuUltimo != null && item.minimo < sala.meuUltimo) {
          const erro = Regras.validar(item.minimo, sala, R, agora);
          if (!erro) return { acao: "lance", valor: item.minimo, motivo: "o melhor já está abaixo do seu mínimo: indo ao mínimo para garantir a melhor colocação" };
          if (/tempo mínimo/.test(erro)) return { acao: "aguardar", motivo: erro };
        }
        return { acao: "parar", motivo: "o melhor lance já está no seu mínimo ou abaixo" };
      }

      if (this.estrategia === "final" && sala.fase === "aberta" && sala.restanteMs != null && sala.restanteMs > this.janelaFinalS * 1000)
        return { acao: "aguardar", motivo: `esperando os últimos ${this.janelaFinalS}s` };

      if (this.estrategia === "posicao" && R.modo === "aberto-fechado") {
        // só precisa estar até 10% do melhor para ir à etapa fechada
        const teto = baixo(sala.melhor * 1.10);
        if (sala.meuUltimo != null && sala.meuUltimo <= teto) return { acao: "aguardar", motivo: "dentro dos 10%: guardando o lance para a etapa fechada" };
        const ivProprio = sala.meuUltimo != null ? Regras.intervalo(R, sala.meuUltimo) : 0;
        let v = Math.min(teto, sala.meuUltimo != null ? baixo(sala.meuUltimo - ivProprio) : teto);
        if (v < item.minimo) return { acao: "parar", motivo: "não alcança os 10% sem passar do mínimo" };
        const erro = Regras.validar(v, sala, R, agora);
        if (erro) return { acao: "aguardar", motivo: erro };
        return { acao: "lance", valor: v, motivo: "entrando na faixa de 10% do melhor" };
      }

      let v = this.valorParaCobrir(item, sala);
      if (v < item.minimo) {
        const vm = item.minimo;
        const erroMin = Regras.validar(vm, sala, R, agora);
        // o mínimo ainda cobre o melhor pelo intervalo
        if (!erroMin && vm < sala.melhor) return { acao: "lance", valor: vm, motivo: "lance no seu mínimo" };
        // não dá para vencer: desce até o mínimo para garantir a melhor colocação
        // (vale se o 1º for desclassificado/inabilitado e no empate ficto ME/EPP)
        if (this.garantirColocacao && sala.meuUltimo != null && vm < sala.meuUltimo) {
          if (!erroMin) return { acao: "lance", valor: vm, motivo: "não dá para cobrir: indo ao mínimo para garantir a melhor colocação" };
          if (/tempo mínimo/.test(erroMin)) return { acao: "aguardar", motivo: erroMin };
        }
        return { acao: "parar", motivo: `cobrir exigiria ${v.toFixed(2)}, abaixo do seu mínimo` };
      }
      const erro = Regras.validar(v, sala, R, agora);
      if (erro) return { acao: "aguardar", motivo: erro };
      return { acao: "lance", valor: v, motivo: "cobrindo o melhor lance" };
    }
  }

  /* ---------- Chat da sala: leitura das mensagens do pregoeiro ---------- */
  const norm = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const soDigitos = (t) => (t || "").replace(/\D/g, "");
  const NUM = { uma: 1, um: 1, duas: 2, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, oito: 8, dez: 10, doze: 12, vinte: 20, trinta: 30 };
  const TIPOS = [
    ["convocacao", /\bconvoc|\bconvidad|solicito (o )?envio|encaminhe|enviar (a )?proposta|anexo/],
    ["diligencia", /dilig[eê]ncia|esclareciment|comprovar|apresentar (a )?(documenta|planilha|amostra)|amostra/],
    ["negociacao", /negocia|contraproposta|reduzir|melhor oferta|baixar (o )?valor|valor (mais )?vantajoso/],
    ["suspensao", /suspen|reabert|retomad|nova data|adiad/],
    ["recurso", /recurso|intencao de recorrer|manifestacao de recurso/],
    ["resultado", /aceit|habilitad|inabilitad|desclassific|arrematad|adjudic|homolog|recusad/],
  ];
  const Chat = {
    /** Analisa uma mensagem: cita a empresa? que tipo? tem prazo? */
    analisar(texto, { razao = "", cnpj = "" } = {}) {
      const n = norm(texto), dig = soDigitos(texto), c = soDigitos(cnpj);
      const nomeBase = norm(razao).replace(/\b(ltda|me|epp|eireli|s\.?a\.?|comercio|e)\b/g, " ").trim().split(/\s+/).filter((w) => w.length > 2);
      const citaCnpj = c.length >= 8 && (dig.includes(c) || dig.includes(c.slice(0, 8)));
      const citaNome = nomeBase.length > 0 && nomeBase.every((w) => n.includes(w));
      const tipos = TIPOS.filter(([, rx]) => rx.test(n)).map(([t]) => t);
      let prazoMin = null;
      const m = n.match(/prazo (?:de |maximo de )?(?:ate )?(\d+|uma|um|duas|dois|tres|quatro|cinco|seis|oito|dez|doze|vinte|trinta)(?:\s*\([^)]*\))?\s*(horas?|h\b|minutos?|min\b|dias? uteis|dias?)/);
      if (m) { const q = /\d/.test(m[1]) ? +m[1] : NUM[m[1]]; prazoMin = /min/.test(m[2]) ? q : /dia/.test(m[2]) ? q * 24 * 60 : q * 60; }
      const urgente = (citaCnpj || citaNome) && (tipos.includes("convocacao") || tipos.includes("diligencia") || tipos.includes("negociacao") || prazoMin != null);
      return { citaEmpresa: citaCnpj || citaNome, tipos, prazoMin, urgente };
    },
    /** Respostas prontas ({empresa}, {item}, {valor}, {horas} são preenchidos). */
    modelos: [
      ["Ciente da convocação", "Prezado(a) Pregoeiro(a), a empresa {empresa} está ciente da convocação referente ao item {item} e encaminhará a documentação dentro do prazo estabelecido."],
      ["Documentos enviados", "Prezado(a) Pregoeiro(a), informamos que a proposta ajustada e os documentos do item {item} foram anexados no sistema. Ficamos à disposição."],
      ["Pedido de prorrogação", "Prezado(a) Pregoeiro(a), solicitamos, respeitosamente, a prorrogação do prazo para envio dos documentos do item {item} por mais {horas} horas, para a correta emissão de toda a documentação."],
      ["Resposta à negociação", "Prezado(a) Pregoeiro(a), em atenção à negociação do item {item}, a empresa {empresa} informa que o valor de {valor} é o menor possível, considerando os custos e a exequibilidade da proposta."],
      ["Ratificar o lance", "Prezado(a) Pregoeiro(a), ratificamos nosso lance de {valor} para o item {item}, com todas as condições do edital."],
    ],
    preencher(modelo, dados) { return modelo.replace(/\{(\w+)\}/g, (_, k) => dados[k] ?? `{${k}}`); },
  };

  raiz.LicitaRobo = { RoboLances, Regras, centavos, baixo, Chat };
})(typeof window !== "undefined" ? window : globalThis);
