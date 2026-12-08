import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SoapEditor } from '../src/components/clinical/soap-editor';
import type { EncounterDetail } from '../src/components/clinical/types';
import { ditadoLigado, useDictation } from '../src/components/clinical/use-dictation';
import { VoiceCommandButton } from '../src/components/clinical/voice-command';

/*
 * Ditado clínico com chave própria da instituição (ditadoEnabled): o reconhecimento de voz do navegador envia o áudio
 * a terceiros. Sem a chave, nada de voz na tela: nem o botão do ditado, nem a dica de voz, nem o aviso de indisponível,
 * nem o comando de voz. Com a chave, a tela fica como antes. As telas são renderizadas no servidor (sem o
 * reconhecimento de voz do navegador); `suportado` simula o aparelho que tem o reconhecimento.
 */

const estado = vi.hoisted(() => ({ ditado: undefined as boolean | undefined, suportado: false }));

vi.mock('@/lib/session', () => ({
  useSession: () => ({
    me: { user: { id: 'u-1' }, context: { mfa: true }, features: { aiEnabled: true, whatsappEnabled: false, rndsEnabled: false, icpBrasilEnabled: false, ditadoEnabled: estado.ditado } },
    can: () => true,
  }),
}));
// O aparelho com reconhecimento de voz: a disponibilidade é lida num efeito, que não roda no servidor. O hook de verdade
// continua lendo a chave; com `suportado`, o aparelho tem o reconhecimento.
vi.mock('../src/components/clinical/use-dictation', async (original) => {
  const m = await original<typeof import('../src/components/clinical/use-dictation')>();
  return {
    ...m,
    useDictation: (onError: (msg: string) => void) => {
      const d = m.useDictation(onError);
      return estado.suportado ? { ...d, available: d.ligado } : d;
    },
  };
});

afterEach(() => {
  estado.ditado = undefined;
  estado.suportado = false;
});

const atendimento = { id: 'enc-1', status: 'EM_ATENDIMENTO', notes: [] } as unknown as EncounterDetail;
const editor = () => renderToStaticMarkup(createElement(SoapEditor, { encounter: atendimento, onChanged: () => {} }));
const comando = () => renderToStaticMarkup(createElement(VoiceCommandButton, { onCommand: () => {} }));
const VOZ = ['Ditado clínico', 'Parar ditado', 'Ditado indisponível neste navegador', 'Diga “subjetivo”', 'Comando de voz'];

describe('ditado clínico com a chave da instituição', () => {
  it('a chave vale só ligada de fato (a cópia guardada sem o campo fica sem ditado)', () => {
    expect(ditadoLigado({ features: { aiEnabled: true, whatsappEnabled: true, rndsEnabled: true, icpBrasilEnabled: true, ditadoEnabled: true } })).toBe(true);
    expect(ditadoLigado({ features: { aiEnabled: true, whatsappEnabled: true, rndsEnabled: true, icpBrasilEnabled: true, ditadoEnabled: false } })).toBe(false);
    expect(ditadoLigado({ features: { aiEnabled: true, whatsappEnabled: true, rndsEnabled: true, icpBrasilEnabled: true } })).toBe(false);
    expect(ditadoLigado(null)).toBe(false);
  });

  it('desligada (ou ausente): sem botão, sem dica de voz, sem aviso de indisponível e sem comando de voz', () => {
    for (const ditado of [false, undefined]) {
      estado.ditado = ditado;
      const html = editor() + comando();
      for (const texto of VOZ) expect(html).not.toContain(texto);
      // O resto do prontuário continua: os blocos SOAP.
      expect(html).toContain('soap-subjective');
    }
  });

  it('desligada, mesmo no aparelho com reconhecimento de voz: nada de voz', () => {
    estado.suportado = true;
    for (const ditado of [false, undefined]) {
      estado.ditado = ditado;
      const html = editor() + comando();
      for (const texto of VOZ) expect(html).not.toContain(texto);
    }
  });

  it('ligada: o botão do ditado, a dica de voz e o comando de voz, como antes', () => {
    estado.ditado = true;
    estado.suportado = true;
    const html = editor();
    expect(html).toContain('Ditado clínico');
    expect(html).toContain('Diga “subjetivo”, “objetivo”, “avaliação” ou “plano” para trocar de bloco.');
    expect(html).not.toContain('Ditado indisponível neste navegador');
    expect(comando()).toContain('Comando de voz');
  });

  it('ligada, no navegador sem reconhecimento de voz: o aviso de indisponível e a dica (como antes), sem comando de voz', () => {
    estado.ditado = true;
    const html = editor();
    expect(html).toContain('Ditado indisponível neste navegador');
    expect(html).toContain('Diga “subjetivo”, “objetivo”, “avaliação” ou “plano” para trocar de bloco.');
    expect(html).not.toContain('Ditado clínico</button>');
    expect(comando()).toBe('');
  });

  it('o hook do ditado junta a chave e o reconhecimento de voz do aparelho', () => {
    const leitura: { ligado?: boolean; available?: boolean }[] = [];
    const Sonda = () => {
      const d = useDictation(() => {});
      leitura.push({ ligado: d.ligado, available: d.available });
      return null;
    };
    for (const ditado of [true, false]) {
      estado.ditado = ditado;
      renderToStaticMarkup(createElement(Sonda));
    }
    // No servidor não há reconhecimento de voz: indisponível mesmo com a chave.
    expect(leitura).toEqual([
      { ligado: true, available: false },
      { ligado: false, available: false },
    ]);
  });
});
