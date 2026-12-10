'use client';

import { formatarCid, normalizarCid, type ItemCid, type RespostaCid } from '@omnisaude/shared';
import { useEffect, useRef, useState } from 'react';
import { Field } from '@/components/ui/input';
import { ComboBusca, useBuscaDaApi } from './busca';
import { anuncioDaBuscaDeCodigo, caminhoDaBuscaCid } from './regras';

/**
 * O campo do CID-10 com a busca por nome (Fase 1, entrega 3). Contrato entre as etapas (docs/ATENDIMENTO.md, §Telas):
 * a etapa TELAS-ATENDIMENTO faz a busca (GET /atendimento/cid: o código ou as palavras, sem acento, sem os códigos do
 * outro sexo) e a usa no registro clínico; a TELAS-FLUXOS a usa no Encaminhar. Sem a tabela carregada, aceita o código
 * digitado (normalizarCid) e avisa, com a mensagem no próprio campo.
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

/**
 * A busca da CID-10 para o texto do campo: as opções (só as da busca deste texto), se a tabela está carregada (null:
 * ainda não se sabe) e o anúncio para o leitor de tela.
 */
export function useBuscaCid(texto: string, sexo?: 'M' | 'F' | null) {
  const caminho = caminhoDaBuscaCid(texto, sexo);
  const b = useBuscaDaApi<RespostaCid>(caminho);
  const valida = !!caminho && b.de === caminho && !b.carregando;
  const itens = valida ? (b.resposta?.itens ?? []) : [];
  const tabelaCarregada = valida && b.resposta ? b.resposta.tabelaCarregada : null;
  const anuncio = anuncioDaBuscaDeCodigo({ qual: 'CID', texto, pode: !!caminho, carregando: b.carregando, erro: b.erro, total: itens.length, tabelaCarregada });
  return { caminho, itens, valida, carregando: b.carregando, erro: b.erro, tabelaCarregada, anuncio };
}

/** A opção da lista: o código com ponto e a descrição. */
export function OpcaoDoCid({ item }: { item: ItemCid }) {
  return (
    <span className="flex flex-col">
      <span>
        <span className="font-mono font-semibold text-slate-900">{item.exibicao}</span> <span className="text-slate-800">{item.descricao}</span>
      </span>
      {item.categoria && <span className="text-xs text-slate-600">Categoria (sem a subdivisão)</span>}
    </span>
  );
}

export function CidBusca({ id, rotulo = 'CID-10', value, onChange, sexo, obrigatorio, disabled, erro }: CidBuscaProps) {
  const [texto, setTexto] = useState(value ? formatarCid(value) : '');
  const [escolhido, setEscolhido] = useState<ItemCid | null>(null);
  const [tocado, setTocado] = useState(false);
  // O último valor que a própria digitação devolveu: o eco dele não troca o texto; o valor de fora (o CID
  // pré-preenchido, o formulário limpo) troca.
  const proprio = useRef<string | null | undefined>(undefined);
  const busca = useBuscaCid(texto, sexo);
  const codigo = normalizarCid(texto);

  const emitir = (cid: string | null) => {
    proprio.current = cid;
    if (cid !== value) onChange(cid);
  };

  useEffect(() => {
    if (value === proprio.current) return;
    proprio.current = undefined;
    setTexto(value ? formatarCid(value) : '');
    setEscolhido(null);
  }, [value]);

  // O código digitado vale quando a busca o acha; sem a tabela carregada (ou sem conseguir buscar), aceita e avisa.
  const achado = codigo && busca.valida ? (busca.itens.find((i) => i.codigo === codigo) ?? null) : null;
  const semConferir = busca.valida && (busca.tabelaCarregada === false || !!busca.erro);
  useEffect(() => {
    if (escolhido) return;
    if (!codigo) return void emitir(null);
    if (!busca.valida) return;
    if (achado) setEscolhido(achado);
    emitir(achado || semConferir ? codigo : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codigo, busca.valida, achado, semConferir, escolhido]);

  const atual = escolhido && escolhido.codigo === codigo ? escolhido : null;
  let local: string | null = null;
  let dica = 'Digite o código (J18.9) ou palavras da descrição';
  if (atual) dica = `${atual.exibicao} · ${atual.descricao}`;
  else if (!texto.trim()) {
    if (obrigatorio && tocado) local = 'Informe o CID';
  } else if (codigo) {
    if (busca.valida && busca.erro) dica = `Não foi possível conferir o código (${busca.erro}): confira o código digitado`;
    else if (semConferir) dica = 'Tabela CID-10 não carregada: confira o código digitado';
    else if (busca.valida && !achado) local = 'Código não encontrado na CID-10';
    else if (!busca.valida) dica = 'Conferindo o código…';
  } else if (tocado) local = 'Escolha um CID da lista (ou digite o código, como J18.9)';

  return (
    <Field label={rotulo} htmlFor={id} required={obrigatorio} error={disabled ? null : (erro ?? local)} hint={dica}>
      <ComboBusca
        id={id}
        texto={texto}
        disabled={disabled}
        onTexto={(t) => {
          setTexto(t);
          setEscolhido(null);
          setTocado(false);
        }}
        opcoes={busca.itens.map((i) => ({ chave: i.codigo, conteudo: <OpcaoDoCid item={i} /> }))}
        valida={busca.valida}
        carregando={busca.carregando}
        anuncio={busca.anuncio}
        instrucoes="Digite o código ou palavras da descrição, sem acento. Use as setas para escolher e Enter para confirmar."
        vazio={busca.tabelaCarregada === false ? null : 'Nenhum CID encontrado.'}
        rotuloDaLista={`Resultados: ${rotulo}`}
        onEscolher={(i) => {
          const item = busca.itens[i];
          if (!item) return;
          setEscolhido(item);
          setTexto(item.exibicao);
          emitir(item.codigo);
        }}
        onBlur={() => setTocado(true)}
      />
    </Field>
  );
}
