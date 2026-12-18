/* ==========================================================
   Gerador de PDF real em JavaScript puro (PDF 1.4 / A4)
   - Zero bibliotecas externas, funciona offline e no celular
   - Codificação WinAnsi (acentuação PT-BR + offsets de byte exatos)
   ========================================================== */
(function () {
  'use strict';

  const WIN1252_EXTRA = {
    0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85,
    0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A,
    0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92,
    0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
    0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C,
    0x017E: 0x9E, 0x0178: 0x9F,
  };

  function paraBytesWinAnsi(str) {
    const s = String(str ?? '');
    const out = [];
    for (let i = 0; i < s.length; i += 1) {
      const code = s.charCodeAt(i);
      if (code >= 0x20 && code <= 0xFF) {
        out.push(code);
      } else if (WIN1252_EXTRA[code] !== undefined) {
        out.push(WIN1252_EXTRA[code]);
      } else if (code === 0x0A || code === 0x0D || code === 0x09) {
        out.push(0x20);
      } else {
        out.push(0x3F); // '?'
      }
    }
    return out;
  }

  function hexPdf(str) {
    const bytes = paraBytesWinAnsi(str);
    return '<' + bytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('') + '>';
  }

  function quebrarLinhas(texto, maxChars = 76) {
    const limpo = String(texto ?? '').replace(/\r/g, '').trim();
    if (!limpo) return ['—'];
    const linhas = [];
    limpo.split('\n').forEach((parag) => {
      const palavras = parag.trim().split(/\s+/).filter(Boolean);
      if (!palavras.length) return;
      let atual = '';
      palavras.forEach((pal) => {
        if (!atual) {
          atual = pal;
        } else if ((atual + ' ' + pal).length <= maxChars) {
          atual += ' ' + pal;
        } else {
          linhas.push(atual);
          atual = pal;
        }
      });
      if (atual) linhas.push(atual);
    });
    return linhas.length ? linhas : ['—'];
  }

  function montarPdfBinario(opsStream) {
    const objs = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
      `6 0 obj\n<< /Length ${opsStream.length} >>\nstream\n${opsStream}\nendstream\nendobj\n`,
    ];

    const partes = ['%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'];
    const offsets = [0];
    let pos = partes[0].length;

    objs.forEach((obj) => {
      offsets.push(pos);
      partes.push(obj);
      pos += obj.length;
    });

    const xrefPos = pos;
    let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i += 1) {
      xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    const trailer = `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    partes.push(xref, trailer);

    const textoBruto = partes.join('');
    const bytes = new Uint8Array(textoBruto.length);
    for (let i = 0; i < textoBruto.length; i += 1) {
      bytes[i] = textoBruto.charCodeAt(i) & 0xFF;
    }
    return new Blob([bytes], { type: 'application/pdf' });
  }

  function gerarComprovantePDF(c, opcoes = {}) {
    const empresa = (window.Ex && Ex.obterNomeEmpresa ? Ex.obterNomeEmpresa() : '') || 'Extinsul Extintores Ltda';
    const motorista = opcoes.motoristaNome || (window.Ex && Ex.sessao && Ex.sessao()?.nome) || 'Motorista';
    const dataFmt = (window.Ex && Ex.fmtData ? Ex.fmtData(c.data) : c.data) || '—';
    const horaFmt = c.hora || '';
    const codigo = c.numero || c.numero_pedido || (c.numero_reserva ? `RES-${c.numero_reserva}` : `#${c.id || ''}`);
    const documento = [c.cpf ? `CPF: ${c.cpf}` : '', c.cnpj ? `CNPJ: ${c.cnpj}` : '', !c.cpf && !c.cnpj && c.documento ? `Doc: ${c.documento}` : '']
      .filter(Boolean)
      .join('  |  ') || 'Não informado';
    const prazoFmt = c.prazo_devolucao && window.Ex && Ex.fmtData ? Ex.fmtData(c.prazo_devolucao) : (c.prazo_devolucao || '');

    const ops = [];
    const corTexto = (r, g, b) => ops.push(`${r} ${g} ${b} rg`);
    const corTraco = (r, g, b) => ops.push(`${r} ${g} ${b} RG`);
    const texto = (x, y, txt, fonte = 'F1', tam = 11) => {
      ops.push(`BT /${fonte} ${tam} Tf 1 0 0 1 ${x} ${y} Tm ${hexPdf(txt)} Tj ET`);
    };

    // Cabeçalho vermelho institucional
    corTexto(0.776, 0.165, 0.122);
    ops.push('42 745 511 58 re f');
    corTexto(1, 1, 1);
    texto(58, 780, empresa, 'F2', 16);
    texto(58, 760, 'COMPROVANTE DE ATENDIMENTO / ENTREGA', 'F1', 11);
    texto(410, 774, `Ref.: ${codigo}`, 'F2', 11);
    texto(410, 758, `${dataFmt}${horaFmt ? ' ' + horaFmt : ''}`, 'F1', 10);

    // Caixa principal de dados
    corTraco(0.82, 0.85, 0.89);
    ops.push('1 w 42 290 511 435 re S');

    let y = 696;
    const linhaCampo = (rotulo, valor) => {
      corTexto(0.39, 0.45, 0.53);
      texto(58, y, rotulo.toUpperCase(), 'F2', 9);
      y -= 15;
      corTexto(0.09, 0.13, 0.20);
      quebrarLinhas(valor, 74).slice(0, 3).forEach((ln) => {
        texto(58, y, ln, 'F1', 11.5);
        y -= 16;
      });
      corTraco(0.92, 0.94, 0.96);
      ops.push(`56 ${y + 6} m 538 ${y + 6} l S`);
      y -= 14;
    };

    linhaCampo('Cliente', c.cliente || c.cliente_nome || '—');
    linhaCampo('Serviço / Tipo', c.servico || c.tipo || '—');
    linhaCampo('Endereço do atendimento', c.endereco_texto || 'Conforme cadastro');
    if (c.numero_reserva) {
      linhaCampo('Reserva emprestada / vinculada', `Reserva Nº ${c.numero_reserva}${prazoFmt ? `  ·  Prazo de devolução: ${prazoFmt}` : ''}`);
    }
    linhaCampo('Recebido por', c.recebedor || '—');
    linhaCampo('CPF / CNPJ / Documento', documento);
    linhaCampo('Motorista responsável', motorista);
    linhaCampo('Observações', c.observacao || 'Sem observações adicionais.');

    // Assinaturas
    corTraco(0.25, 0.30, 0.38);
    ops.push('1 w 58 175 m 270 175 l S');
    ops.push('1 w 325 175 m 537 175 l S');
    corTexto(0.25, 0.30, 0.38);
    texto(90, 160, 'Assinatura de quem recebeu', 'F1', 10);
    texto(375, 160, 'Assinatura do motorista', 'F1', 10);

    // Rodapé
    corTexto(0.45, 0.50, 0.58);
    texto(58, 95, `${empresa} — Documento gerado eletronicamente em ${dataFmt}${horaFmt ? ' às ' + horaFmt : ''}.`, 'F1', 9);

    const blob = montarPdfBinario(ops.join('\n'));
    const nomeLimpo = String(codigo || 'comprovante').replace(/[^a-zA-Z0-9_-]/g, '-');
    const filename = `comprovante-${nomeLimpo}.pdf`;
    const file = typeof File === 'function' ? new File([blob], filename, { type: 'application/pdf' }) : blob;

    function baixar() {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    }

    async function compartilhar() {
      const textoResumo = `Comprovante ${codigo} · Cliente: ${c.cliente || c.cliente_nome || ''} · Recebido por: ${c.recebedor || ''}`;
      if (navigator.share) {
        try {
          if (typeof File === 'function' && navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: `Comprovante ${codigo}`,
              text: textoResumo,
            });
            return true;
          }
          await navigator.share({ title: `Comprovante ${codigo}`, text: textoResumo });
          baixar();
          return true;
        } catch (err) {
          if (err && err.name === 'AbortError') return false;
        }
      }
      baixar();
      if (window.Ex && Ex.toast) {
        Ex.toast('PDF baixado no aparelho. Compartilhe o arquivo pelo seu gerenciador ou WhatsApp.');
      }
      return true;
    }

    return { blob, file, filename, baixar, compartilhar };
  }

  if (window.Ex) {
    window.Ex.gerarComprovantePDF = gerarComprovantePDF;
  }
  window.ExPdf = { gerarComprovantePDF };
})();
