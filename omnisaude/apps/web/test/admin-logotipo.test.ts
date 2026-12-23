import { LOGOTIPO_RELATORIOS, MENSAGENS_LOGOTIPO, type LogotipoInstituicao, type RespostaLogotipo } from '@omnisaude/shared/relatorios';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fmtDateTimeTz } from '../src/lib/format';

/*
 * Administração > Instituição (PENDENCIAS-116; docs/RELATORIOS.md, decisão 104): o logotipo dos PDFs dos relatórios,
 * com a prévia, o envio e a remoção. A tela é renderizada no servidor, com a resposta da API, a sessão e o diálogo
 * simulados; a conferência do arquivo antes do envio é a mesma da API (as mensagens vêm do shared). Dados inventados.
 */

const simulado = vi.hoisted(() => ({ resposta: null as unknown, pedidos: [] as string[] }));

vi.mock('@/lib/hooks', () => ({
  useApi: (path: string | null) => {
    if (path) simulado.pedidos.push(path);
    return { data: simulado.resposta, error: null, loading: false, reload: async () => {}, setData: () => {} };
  },
}));

vi.mock('@/lib/session', () => ({
  useSession: () => ({ me: { tenant: { id: 't1', slug: 'inventada', name: 'Prefeitura Inventada', timeZone: 'America/Sao_Paulo' } }, can: () => true }),
}));

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, title, description, children, footer }: { open: boolean; title: string; description?: string; children: ReactNode; footer?: ReactNode }) =>
    open ? createElement('section', { 'aria-label': title }, description ? createElement('p', null, description) : null, children, footer) : null,
}));

const { AJUDA_DO_LOGOTIPO, base64DosBytes, LogotipoAdmin, lerArquivoDoLogotipo, SEM_ARQUIVO, SEM_LOGOTIPO } = await import('../src/components/admin/logotipo-admin');

const html = () => renderToStaticMarkup(createElement(LogotipoAdmin)).replace(/<!-- -->/g, '');
/** A tag de abertura do elemento que contém o marcador (um atributo). */
const abertura = (h: string, marcador: string) => {
  const i = h.indexOf(marcador);
  return i < 0 ? '' : h.slice(h.lastIndexOf('<', i), h.indexOf('>', i) + 1);
};
const botoes = (h: string) => [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, '').trim());

const ASSINATURA_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const arquivo = (bytes: number[] | Uint8Array, nome: string) => new File([new Uint8Array(bytes)], nome);

const LOGO: LogotipoInstituicao = {
  tipo: 'image/png',
  largura: 480,
  altura: 160,
  bytes: 43_008,
  sha256: 'a'.repeat(64),
  atualizadoEm: '2026-12-18T13:32:00.000Z',
  atualizadoPor: { id: 'u-gestor', nome: 'Gil Inventado' },
  conteudoBase64: 'iVBORw0KGgoAAAANSUhEUg==',
};

describe('Administração > Instituição: o logotipo dos relatórios', () => {
  beforeEach(() => {
    simulado.pedidos = [];
  });

  it('sem logotipo: o aviso, o campo do arquivo (PNG ou JPEG) com a ajuda ligada, "Enviar logotipo" e nada de remover', () => {
    simulado.resposta = { logotipo: null } satisfies RespostaLogotipo;
    const h = html();
    expect(simulado.pedidos).toEqual(['/admin/logo']);
    expect(h).toContain('Logotipo dos relatórios');
    expect(h).toContain('Sai no canto esquerdo do cabeçalho de todas as páginas dos PDFs dos relatórios (os prontos e os personalizados).');
    expect(h).toContain(SEM_LOGOTIPO);
    expect(h).not.toContain('<img');
    const campo = abertura(h, 'type="file"');
    expect(campo).toContain('accept="image/png,image/jpeg"');
    const dica = /aria-describedby="([^"]+)"/.exec(campo)?.[1];
    expect(dica).toMatch(/-arquivo-dica$/);
    expect(AJUDA_DO_LOGOTIPO).toBe('PNG ou JPEG, até 300 KB e até 600 pixels no lado maior. Prefira o PNG com fundo transparente, mais largo que alto.');
    expect(h).toContain(`id="${dica}" class="text-xs text-slate-500">${AJUDA_DO_LOGOTIPO}</p>`);
    expect(botoes(h)).toEqual(['Enviar logotipo']);
  });

  it('com logotipo: a prévia no quadro do PDF (110 × 32 pt, em dobro, sem girar pelo EXIF) com o texto alternativo, o resumo com quando (no fuso da instituição) e quem, "Trocar logotipo" e "Remover"', () => {
    simulado.resposta = { logotipo: LOGO } satisfies RespostaLogotipo;
    const h = html();
    expect(h).not.toContain(SEM_LOGOTIPO);
    const imagem = abertura(h, '<img');
    expect(imagem).toContain(`src="data:image/png;base64,${LOGO.conteudoBase64}"`);
    expect(imagem).toContain('alt="Logotipo atual da instituição"');
    expect(imagem).toContain('object-contain object-left-top');
    // O navegador gira a imagem pela orientação do EXIF (o padrão da CSS); o PDF a desenha como veio.
    expect(imagem).toContain('style="image-orientation:none"');
    expect(h).toContain('h-16 w-[220px]');
    // 13:32 UTC são 10:32 em São Paulo.
    const quando = fmtDateTimeTz(LOGO.atualizadoEm, 'America/Sao_Paulo');
    expect(quando).toMatch(/^18\/12\/2026,? 10:32$/);
    expect(h).toContain(`PNG · 480 × 160 pixels · 42 KB · enviado em ${quando} por Gil Inventado`);
    expect(botoes(h)).toEqual(['Trocar logotipo', 'Remover']);
    // A confirmação só abre no Remover.
    expect(h).not.toContain('Remover o logotipo?');
  });

  it('a conferência antes de enviar, com as mensagens da API: sem arquivo, o GIF e o de 301 KB; o tipo pela assinatura, não pelo nome', async () => {
    expect(await lerArquivoDoLogotipo(null)).toEqual({ ok: false, erro: SEM_ARQUIVO });
    expect(await lerArquivoDoLogotipo(arquivo([...Buffer.from('GIF89a')], 'logo.png'))).toEqual({ ok: false, erro: MENSAGENS_LOGOTIPO.tipo });
    const grande = new Uint8Array(LOGOTIPO_RELATORIOS.bytes + 1);
    grande.set(ASSINATURA_PNG);
    expect(await lerArquivoDoLogotipo(arquivo(grande, 'logo.png'))).toEqual({ ok: false, erro: 'O arquivo tem 301 KB; o limite é 300 KB.' });
    // O JPEG com o nome .png vai como JPEG (a API confere o mesmo).
    const jpeg = await lerArquivoDoLogotipo(arquivo([0xff, 0xd8, 0xff, 0xe0, 0, 0], 'logo.png'));
    expect(jpeg).toMatchObject({ ok: true, tipo: 'image/jpeg' });
    expect(await lerArquivoDoLogotipo(arquivo(ASSINATURA_PNG, 'logo.jpg'))).toMatchObject({ ok: true, tipo: 'image/png' });
  });

  it('o base64 do arquivo, em pedaços: igual ao do Buffer até o limite (300 KB, que de uma vez passaria do limite de argumentos)', () => {
    const bytes = new Uint8Array(LOGOTIPO_RELATORIOS.bytes).map((_, i) => (i * 31 + 7) % 256);
    expect(() => String.fromCharCode(...bytes)).toThrow(RangeError);
    expect(base64DosBytes(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    expect(base64DosBytes(new Uint8Array(0))).toBe('');
  });
});
