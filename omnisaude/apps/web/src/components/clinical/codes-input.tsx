'use client';

import { formatarCid, normalizarCid } from '@omnisaude/shared';
import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { OpcaoDoCid, useBuscaCid } from '@/components/atendimento/cid-busca';
import { ComboBusca } from '@/components/atendimento/busca';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import type { CodeRef } from './types';

/** CIAP-2: a letra do capítulo e dois números (K86). */
const CIAP = /^[A-Za-z]\d{2}$/;

/** O código como a etiqueta mostra: o CID com ponto (J18.9); o CIAP-2 como está. */
export function rotuloDoCodigo(c: CodeRef): string {
  return `${c.system === 'CIAP2' ? 'CIAP-2' : 'CID-10'} ${c.system === 'CID10' ? formatarCid(c.code) : c.code}`;
}

/**
 * Códigos CID-10 / CIAP-2 do registro, como etiquetas. O CID-10 pela busca da tabela (o código ou palavras da descrição,
 * sem acento; o sexo da pessoa tira os códigos do outro); sem a tabela carregada, aceita o código digitado. O CIAP-2,
 * digitado.
 */
export function CodesInput({
  value,
  onChange,
  disabled,
  sexo,
  rotulo = 'Adicionar código',
  id,
  erro: erroDeFora,
}: {
  value: CodeRef[];
  onChange: (v: CodeRef[]) => void;
  disabled?: boolean;
  sexo?: 'M' | 'F';
  rotulo?: string;
  /** Base dos ids (o campo do código é `${id}-codigo`), para a tela levar o foco a ele. */
  id?: string;
  /** O erro da lista (ex.: nenhum código para assinar), no campo do código. */
  erro?: string | null;
}) {
  const gerado = useId();
  const base = id ?? gerado;
  const [system, setSystem] = useState<CodeRef['system']>('CID10');
  const [code, setCode] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const busca = useBuscaCid(system === 'CID10' ? code : '', sexo);

  function adicionar(c: CodeRef) {
    setErro(null);
    setCode('');
    if (value.some((v) => v.system === c.system && v.code === c.code)) return;
    onChange([...value, c]);
  }

  /** Enter (ou Adicionar) com o código digitado: o CIAP-2 pelo formato; o CID-10 achado na tabela (ou sem a tabela). */
  function adicionarDigitado() {
    if (system === 'CIAP2') {
      const c = code.trim().toUpperCase();
      if (!CIAP.test(c)) return setErro('Código CIAP-2 inválido (letra e 2 números, como K86)');
      return adicionar({ system: 'CIAP2', code: c });
    }
    const c = normalizarCid(code);
    if (!c) return setErro(code.trim() ? 'Escolha um CID da lista (ou digite o código, como J18.9)' : 'Digite o código ou palavras da descrição');
    if (!busca.valida) return setErro('Conferindo o código: tente de novo em instantes');
    const naTabela = busca.itens.some((i) => i.codigo === c);
    if (!naTabela && busca.tabelaCarregada !== false && !busca.erro) return setErro('Código não encontrado na CID-10');
    adicionar({ system: 'CID10', code: c });
  }

  const campo = `${base}-codigo`;
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-wrap gap-2" aria-label="Códigos do registro">
        {value.map((c) => (
          <li key={`${c.system}:${c.code}`} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-3 py-1 text-sm font-medium text-brand-800 ring-1 ring-brand-200">
            {rotuloDoCodigo(c)}
            {!disabled && (
              <button
                type="button"
                onClick={() => onChange(value.filter((x) => x !== c))}
                aria-label={`Remover ${rotuloDoCodigo(c)}`}
                className="rounded-full p-0.5 hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-brand-600"
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            )}
          </li>
        ))}
        {value.length === 0 && <li className="text-sm text-slate-600">Nenhum código informado</li>}
      </ul>
      {disabled && erroDeFora && <p className="text-xs font-medium text-red-700">{erroDeFora}</p>}
      {!disabled && (
        <div className="flex flex-wrap items-start gap-2">
          <Field label="Sistema" htmlFor={`${base}-sistema`} className="w-32">
            <Select
              id={`${base}-sistema`}
              value={system}
              onChange={(e) => {
                setSystem(e.target.value as CodeRef['system']);
                setErro(null);
              }}
            >
              <option value="CID10">CID-10</option>
              <option value="CIAP2">CIAP-2</option>
            </Select>
          </Field>
          <Field
            label={rotulo}
            htmlFor={campo}
            error={erro ?? erroDeFora}
            hint={system === 'CID10' ? (busca.valida && busca.tabelaCarregada === false ? 'Tabela CID-10 não carregada: digite o código completo' : 'O código (J18.9) ou palavras da descrição') : 'Ex.: K86'}
            className="min-w-0 flex-1 basis-56"
          >
            {system === 'CID10' ? (
              <ComboBusca
                id={campo}
                texto={code}
                onTexto={(t) => {
                  setCode(t);
                  setErro(null);
                }}
                opcoes={busca.itens.map((i) => ({ chave: i.codigo, conteudo: <OpcaoDoCid item={i} /> }))}
                valida={busca.valida}
                carregando={busca.carregando}
                anuncio={busca.anuncio}
                instrucoes="Digite o código ou palavras da descrição, sem acento. Use as setas para escolher e Enter para adicionar."
                vazio={busca.tabelaCarregada === false ? null : 'Nenhum CID encontrado.'}
                rotuloDaLista="CID-10 encontrados"
                onEscolher={(i) => {
                  const item = busca.itens[i];
                  if (item) adicionar({ system: 'CID10', code: item.codigo });
                }}
                onEnter={adicionarDigitado}
              />
            ) : (
              <Input
                id={campo}
                value={code}
                maxLength={3}
                autoComplete="off"
                onChange={(e) => {
                  setCode(e.target.value);
                  setErro(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    adicionarDigitado();
                  }
                }}
              />
            )}
          </Field>
          <Button variant="secondary" onClick={adicionarDigitado} disabled={!code.trim()} className="sm:mt-6">
            <Plus className="h-4 w-4" aria-hidden /> Adicionar
          </Button>
        </div>
      )}
    </div>
  );
}
