'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { dictationAvailable, startDictation, type Dictation } from '@/lib/native';
import { useSession } from '@/lib/session';
import type { Me } from '@/lib/types';

/**
 * Ditado clínico e comando de voz só com a chave `ditadoEnabled` da instituição: o reconhecimento de voz do navegador
 * envia o áudio a terceiros (no Chrome, ao Google). Sem ela, nada de voz na tela: nem botão, nem dica, nem o aviso de
 * ditado indisponível.
 */
export function ditadoLigado(me: Pick<Me, 'features'> | null | undefined): boolean {
  return me?.features.ditadoEnabled === true;
}

/**
 * Estado do ditado: acumula frases finais e mostra o texto provisório enquanto a pessoa fala. `ligado` é a chave da
 * instituição; `available`, a chave ligada e o reconhecimento de voz no aparelho.
 */
export function useDictation(onError: (msg: string) => void) {
  const ligado = ditadoLigado(useSession().me);
  const [active, setActive] = useState(false);
  const [partial, setPartial] = useState('');
  const [text, setText] = useState('');
  const handle = useRef<Dictation | null>(null);
  const acc = useRef('');
  const [suportado, setSuportado] = useState(false);
  useEffect(() => setSuportado(dictationAvailable()), []);

  const start = useCallback(async () => {
    if (!ligado) return;
    acc.current = '';
    setText('');
    setPartial('');
    try {
      handle.current = await startDictation(
        (t) => {
          acc.current = `${acc.current} ${t}`.trim();
          setText(acc.current);
          setPartial('');
        },
        (p) => setPartial(p),
        onError,
      );
      setActive(true);
    } catch (err) {
      onError((err as Error).message);
    }
  }, [onError, ligado]);

  /** Para e devolve todo o texto ditado. */
  const stop = useCallback(async () => {
    await handle.current?.stop();
    handle.current = null;
    setActive(false);
    setPartial('');
    return acc.current;
  }, []);

  return { ligado, available: ligado && suportado, active, partial, text, start, stop };
}
