'use client';

import { formatarCid, normalizarCid } from '@omnisaude/shared';
import { useEffect, useState } from 'react';
import { Field, Input } from '@/components/ui/input';

/**
 * O campo do CID-10 com a busca por nome (Fase 1, entrega 3). Contrato entre as etapas (docs/ATENDIMENTO.md, §Telas):
 * a etapa TELAS-ATENDIMENTO faz a busca (GET /atendimento/cid: o código ou as palavras, sem acento, sem os códigos do
 * outro sexo) e a usa no registro clínico; a TELAS-FLUXOS a usa no Encaminhar. Até lá, aceita o código digitado
 * (normalizarCid), com a mensagem no próprio campo.
 */
export interface CidBuscaProps {
  /** id do campo: o rótulo e a mensagem ficam ligados a ele (aria-describedby). */
  id: string;
  rotulo?: string;
  /** O CID sem ponto (J189) ou null. */
  value: string | null;
  /** O CID válido sem ponto, ou null enquanto o que foi digitado não é um CID. */
  onChange: (cid: string | null) => void;
  /** Sexo da pessoa: a busca tira os códigos restritos ao outro sexo. */
  sexo?: 'M' | 'F';
  obrigatorio?: boolean;
  disabled?: boolean;
  /** O erro de fora (o da API, por campo). */
  erro?: string | null;
}

export function CidBusca({ id, rotulo = 'CID-10', value, onChange, obrigatorio, disabled, erro }: CidBuscaProps) {
  const [texto, setTexto] = useState(value ? formatarCid(value) : '');
  // O valor que vem de fora (o CID pré-preenchido) troca o texto; o que a própria digitação devolveu não.
  useEffect(() => setTexto((t) => (normalizarCid(t) === value ? t : value ? formatarCid(value) : '')), [value]);
  const invalido = texto.trim() !== '' && !normalizarCid(texto);
  return (
    <Field label={rotulo} htmlFor={id} required={obrigatorio} error={erro ?? (invalido ? 'CID inválido (letra e 2 ou 3 números, como J18 ou J18.9)' : null)} hint="Digite o código, como J18.9">
      <Input
        id={id}
        value={texto}
        disabled={disabled}
        autoComplete="off"
        onChange={(e) => {
          setTexto(e.target.value);
          onChange(normalizarCid(e.target.value));
        }}
      />
    </Field>
  );
}
