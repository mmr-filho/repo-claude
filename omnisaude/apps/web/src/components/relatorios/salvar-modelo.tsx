'use client';

import { LIMITES_RELATORIO, type EspecificacaoRelatorio, type ModeloRelatorio } from '@omnisaude/shared/relatorios';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { erroDoRelatorio } from './relatorios-regras';

/** Erro do nome do modelo na hora (o contrato pede de 1 a 120 caracteres). */
export function erroDoNomeDoModelo(nome: string): string | null {
  const t = nome.trim();
  if (!t) return 'Informe o nome do modelo.';
  if (t.length > LIMITES_RELATORIO.nomeModelo) return `O nome vai até ${LIMITES_RELATORIO.nomeModelo} caracteres.`;
  return null;
}

export function erroDaDescricaoDoModelo(descricao: string): string | null {
  return descricao.trim().length > LIMITES_RELATORIO.descricaoModelo ? `A descrição vai até ${LIMITES_RELATORIO.descricaoModelo} caracteres.` : null;
}

/**
 * Salvar o relatório do construtor como modelo (novo) ou por cima do modelo aberto (com a versão lida: se outra pessoa
 * ou outra aba alterou no meio, a API recusa e a tela avisa). O nome repetido aparece no próprio campo.
 */
export function DialogoSalvarModelo({
  aberto,
  modo,
  modelo,
  nomeInicial,
  podeCompartilhar,
  especificacao,
  onFechar,
  onSalvo,
}: {
  aberto: boolean;
  modo: 'novo' | 'alterar';
  modelo: Pick<ModeloRelatorio, 'id' | 'nome' | 'descricao' | 'versao'> | null;
  nomeInicial: string;
  podeCompartilhar: boolean;
  especificacao: EspecificacaoRelatorio | null;
  onFechar: () => void;
  onSalvo: (m: ModeloRelatorio) => void;
}) {
  const [nome, setNome] = useState('');
  const [descricao, setDescricao] = useState('');
  const [compartilhado, setCompartilhado] = useState(false);
  const [tocado, setTocado] = useState(false);
  const [erroNome, setErroNome] = useState<string | null>(null);
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const alterar = modo === 'alterar' && !!modelo;

  useEffect(() => {
    if (!aberto) return;
    setNome(alterar ? modelo.nome : modo === 'novo' && modelo ? `${modelo.nome} (cópia)` : nomeInicial);
    setDescricao(modelo?.descricao ?? '');
    setCompartilhado(false);
    setTocado(false);
    setErroNome(null);
    setErroGeral(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  const erroLocalNome = erroDoNomeDoModelo(nome);
  const erroDescricao = erroDaDescricaoDoModelo(descricao);
  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setTocado(true);
    if (erroLocalNome || erroDescricao || !especificacao) return;
    setSalvando(true);
    setErroGeral(null);
    try {
      const corpo = { nome: nome.trim(), descricao: descricao.trim() || null, especificacao };
      const salvo = alterar
        ? await api.patch<ModeloRelatorio>(`/relatorios/modelos/${encodeURIComponent(modelo.id)}`, { ...corpo, versao: modelo.versao })
        : await api.post<ModeloRelatorio>('/relatorios/modelos', { ...corpo, compartilhado: podeCompartilhar && compartilhado });
      onSalvo(salvo);
    } catch (err) {
      const erro = erroDoRelatorio(err);
      if (erro.codigo === 'MODELO_NOME_DUPLICADO') setErroNome(erro.mensagem);
      else if (erro.codigo === 'MODELO_ALTERADO') setErroGeral(`${erro.mensagem} Para não perder o que fez, use "Salvar como novo".`);
      else setErroGeral(erro.mensagem);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Dialog
      open={aberto}
      onOpenChange={(v) => !v && onFechar()}
      title={alterar ? 'Salvar alterações no modelo' : 'Salvar como modelo'}
      description={
        alterar ? 'O modelo passa a usar o relatório como está no construtor.' : 'O modelo guarda a fonte, as colunas, os filtros, os grupos e os totais. Períodos como "Mês passado" valem a cada vez que o modelo roda.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onFechar}>
            Cancelar
          </Button>
          <Button type="submit" form="form-salvar-modelo" loading={salvando}>
            Salvar
          </Button>
        </>
      }
    >
      <form id="form-salvar-modelo" className="flex flex-col gap-4" onSubmit={enviar} noValidate>
        <RequiredLegend />
        {erroGeral && <Alert tone="error">{erroGeral}</Alert>}
        <Field label="Nome do modelo" htmlFor="modelo-nome" required error={erroNome ?? (tocado ? erroLocalNome : null)}>
          <Input
            id="modelo-nome"
            value={nome}
            maxLength={LIMITES_RELATORIO.nomeModelo + 20}
            autoComplete="off"
            onChange={(e) => {
              setNome(e.target.value);
              setErroNome(null);
              setTocado(true);
            }}
          />
        </Field>
        <Field label="Descrição" htmlFor="modelo-descricao" hint="Opcional: para que serve, quem usa." error={erroDescricao}>
          <Textarea id="modelo-descricao" value={descricao} maxLength={LIMITES_RELATORIO.descricaoModelo + 50} onChange={(e) => setDescricao(e.target.value)} />
        </Field>
        {!alterar && podeCompartilhar && (
          <label className="flex items-start gap-2 text-sm text-slate-800">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={compartilhado} onChange={(e) => setCompartilhado(e.target.checked)} />
            <span>
              Compartilhar com a instituição
              <span className="block text-xs text-slate-600">Quem pode ver relatórios passa a rodar o modelo, cada um com o próprio acesso (a unidade e os campos do papel de cada um).</span>
            </span>
          </label>
        )}
      </form>
    </Dialog>
  );
}
