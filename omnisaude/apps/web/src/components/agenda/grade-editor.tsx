'use client';

import {
  cboLabel,
  localDateString,
  MODOS_AGENDA,
  NOMES_DIAS_SEMANA,
  somarDias,
  validarGrade,
  type AgendamentoAfetado,
  type DetalheAgenda,
  type ErroDeCampo,
  type NovaAgenda,
  type NovaVersao,
  type PedidoPrevia,
  type RespostaPrevia,
  type ResultadoNovaVersao,
  type TipoVagaDto,
  type UnidadeSolicitanteDto,
  type VersaoDetalhe,
} from '@omnisaude/shared';
import { ArrowLeft, Copy, Plus, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, PageHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import {
  ATALHO_SALVAR,
  DIAS_DA_GRADE,
  OPCOES_DIA,
  OPCOES_MODO,
  completarHorario,
  errosDoPedido,
  errosPorCampo,
  fmtData,
  gradeDoFormulario,
  gradeVazia,
  idDoCampo,
  inteiro,
  listaDeDias,
  mascaraHorario,
  montarPrevia,
  nomePadraoDaAgenda,
  ordemDosCamposDaGrade,
  periodoPadraoDaPrevia,
  planoEmTexto,
  primeiroCampoComErro,
  repetirTurno,
  rotuloPeriodo,
  semanaSeguinte,
  soDigitos,
  tiposPadrao,
  turnoSeguinte,
  turnosDoFormulario,
  vagasDaLinha,
  vagasPorSemana,
  validarMotivo,
  validarParametros,
  versoesComANova,
  type GradeForm,
  type ParametrosForm,
  type TurnoForm,
  type VersaoGravada,
} from './agenda-regras';
import { useFechamentosDoPeriodo, useProfissionaisDaUnidade, useTiposVaga, useUnidadesSolicitantes } from './dados';
import { useAtalhos, useDepoisDe, useFolgaDoRodape, useTelaLarga } from './hooks';
import { Previa } from './previa';

/** O que o editor abre: a agenda nova (do zero ou com a grade de outra) ou a versão nova da grade de uma agenda. */
export type ModoEditor = { tipo: 'nova'; copiaDe?: string | null } | { tipo: 'versao'; agendaId: string };

/** Quantos dias de agendados afetados a prévia procura (o máximo da prévia na API). */
const DIAS_DOS_AFETADOS = 92;

/** A versão que serve de base: a em vigor hoje, senão a próxima, senão a mais recente que não foi descartada. */
function versaoBase(d: DetalheAgenda): VersaoDetalhe | null {
  const id = d.vigente?.versaoId ?? d.proxima?.versaoId;
  return d.versoes.find((v) => v.id === id) ?? d.versoes.find((v) => !v.descartadaEm) ?? null;
}

function versoesGravadas(d: DetalheAgenda): VersaoGravada[] {
  return d.versoes.map((v) => ({ id: v.id, numero: v.numero, vigenciaDe: v.vigenciaDe, vigenciaAte: v.vigenciaAte, descartadaEm: v.descartadaEm, turnos: v.turnos }));
}

/** Mensagem do campo da tabela de turnos: o erro (vermelho) ou o aviso, ligado ao controle por aria-describedby. */
function Mensagem({ campo, erros, avisos }: { campo: string; erros: Record<string, string>; avisos: Record<string, string> }) {
  const id = idDoCampo(campo);
  if (erros[campo])
    return (
      <p id={`${id}-erro`} className="mt-1 text-xs font-medium text-red-700">
        {erros[campo]}
      </p>
    );
  if (avisos[campo])
    return (
      <p id={`${id}-aviso`} className="mt-1 text-xs text-amber-800">
        {avisos[campo]}
      </p>
    );
  return null;
}

/** id, aria-invalid e aria-describedby do controle do campo. */
function a11y(campo: string, erros: Record<string, string>, avisos: Record<string, string>) {
  const id = idDoCampo(campo);
  return {
    id,
    'aria-invalid': erros[campo] ? (true as const) : undefined,
    'aria-describedby': erros[campo] ? `${id}-erro` : avisos[campo] ? `${id}-aviso` : undefined,
  };
}

interface PropsDoTurno {
  t: TurnoForm;
  i: number;
  erros: Record<string, string>;
  avisos: Record<string, string>;
  tipos: TipoVagaDto[];
  rotulos: Record<string, string>;
  unidades: UnidadeSolicitanteDto[];
  mudar: (patch: Partial<TurnoForm>) => void;
  remover: () => void;
  repetir: () => void;
}

/** Os tipos de vaga do turno (marcar o tipo e a cota) e as reservas por unidade solicitante. */
function CotasEReservas({ t, i, erros, avisos, tipos, rotulos, unidades, mudar }: Omit<PropsDoTurno, 'remover' | 'repetir'>) {
  const n = i + 1;
  const p = `turnos.${i}`;
  const ativos = new Set(tipos.filter((x) => x.ativo).map((x) => x.codigo));
  const fora = t.cotas.map((c, j) => ({ c, j })).filter(({ c }) => !ativos.has(c.tipo));
  const marcar = (codigo: string, sim: boolean) => mudar({ cotas: sim ? [...t.cotas, { tipo: codigo, cota: '' }] : t.cotas.filter((c) => c.tipo !== codigo) });
  const cotaDescrita = erros[`${p}.cotas`] ? `${idDoCampo(`${p}.cotas`)}-erro` : avisos[`${p}.cotas`] ? `${idDoCampo(`${p}.cotas`)}-aviso` : undefined;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <fieldset aria-describedby={cotaDescrita} className="min-w-0">
        <legend className="text-xs font-semibold text-slate-700">Tipos de vaga e cota do turno {n}</legend>
        <p className="mb-1 text-xs text-slate-600">Só os tipos marcados se marcam no turno. Cota vazia: sem teto além das vagas.</p>
        <div className="flex flex-col gap-1.5">
          {tipos
            .filter((x) => x.ativo)
            .map((x, k) => {
              const j = t.cotas.findIndex((c) => c.tipo === x.codigo);
              const c = t.cotas[j];
              return (
                <div key={x.codigo} className="flex flex-wrap items-center gap-2">
                  <label className="flex min-w-40 items-center gap-2 text-sm text-slate-800">
                    <input type="checkbox" id={k === 0 ? idDoCampo(`${p}.cotas`) : undefined} className="h-4 w-4" checked={j >= 0} onChange={(e) => marcar(x.codigo, e.target.checked)} />
                    {x.rotulo}
                  </label>
                  {c && (
                    <div>
                      <Input
                        {...a11y(`${p}.cotas.${j}.cota`, erros, avisos)}
                        aria-label={`Cota de ${x.rotulo} no turno ${n}`}
                        inputMode="numeric"
                        autoComplete="off"
                        placeholder="sem teto"
                        className="h-8 w-24"
                        value={c.cota}
                        onChange={(e) => mudar({ cotas: t.cotas.map((y, m) => (m === j ? { ...y, cota: soDigitos(e.target.value, 3) } : y)) })}
                      />
                      <Mensagem campo={`${p}.cotas.${j}.cota`} erros={erros} avisos={avisos} />
                    </div>
                  )}
                </div>
              );
            })}
          {fora.map(({ c, j }) => (
            <div key={c.tipo} className="flex flex-wrap items-center gap-2">
              <Badge tone="red">{rotulos[c.tipo] ?? c.tipo} (desativado)</Badge>
              <Button
                variant="link"
                size="sm"
                id={idDoCampo(`${p}.cotas.${j}.tipo`)}
                aria-describedby={erros[`${p}.cotas.${j}.tipo`] ? `${idDoCampo(`${p}.cotas.${j}.tipo`)}-erro` : undefined}
                onClick={() => mudar({ cotas: t.cotas.filter((_, m) => m !== j) })}
              >
                Tirar do turno<span className="sr-only"> o tipo {rotulos[c.tipo] ?? c.tipo}</span>
              </Button>
              <Mensagem campo={`${p}.cotas.${j}.tipo`} erros={erros} avisos={avisos} />
            </div>
          ))}
        </div>
        <Mensagem campo={`${p}.cotas`} erros={erros} avisos={avisos} />
      </fieldset>

      <fieldset className="min-w-0" aria-describedby={erros[`${p}.reservas`] ? `${idDoCampo(`${p}.reservas`)}-erro` : undefined}>
        <legend className="text-xs font-semibold text-slate-700">Reservas do turno {n} por unidade solicitante</legend>
        <p className="mb-1 text-xs text-slate-600">{t.reservas.length ? 'As vagas que sobram ficam abertas a todas as unidades.' : 'Nenhuma: todas as vagas abertas a qualquer unidade.'}</p>
        <div className="flex flex-col gap-2">
          {t.reservas.map((r, j) => (
            <div key={j} className="flex flex-wrap items-start gap-2">
              {/* No celular a unidade numa linha e, embaixo, as vagas com o tirar ao lado; do sm em diante, os três numa linha
                  (a unidade fica com o espaço que sobra): o × não cai sozinho na linha de baixo. */}
              <div className="min-w-0 flex-1 basis-full sm:basis-0">
                <Select
                  {...a11y(`${p}.reservas.${j}.unidadeId`, erros, avisos)}
                  aria-label={`Unidade da reserva ${j + 1} do turno ${n}`}
                  className="h-9"
                  value={r.unidadeId}
                  onChange={(e) => mudar({ reservas: t.reservas.map((y, m) => (m === j ? { ...y, unidadeId: e.target.value } : y)) })}
                >
                  <option value="">Escolha a unidade</option>
                  {/* As ativas; a desativada só aparece na reserva que já a tinha (o erro do campo pede outra). */}
                  {unidades
                    .filter((u) => u.ativa || u.id === r.unidadeId)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.nome}
                        {u.externa ? ' (externa)' : ''}
                        {u.ativa ? '' : ' (desativada)'}
                      </option>
                    ))}
                </Select>
                <Mensagem campo={`${p}.reservas.${j}.unidadeId`} erros={erros} avisos={avisos} />
              </div>
              <div>
                <Input
                  {...a11y(`${p}.reservas.${j}.vagas`, erros, avisos)}
                  aria-label={`Vagas reservadas na reserva ${j + 1} do turno ${n}`}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="vagas"
                  className="h-9 w-20"
                  value={r.vagas}
                  onChange={(e) => mudar({ reservas: t.reservas.map((y, m) => (m === j ? { ...y, vagas: soDigitos(e.target.value, 3) } : y)) })}
                />
                <Mensagem campo={`${p}.reservas.${j}.vagas`} erros={erros} avisos={avisos} />
              </div>
              <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Tirar a reserva ${j + 1} do turno ${n}`} onClick={() => mudar({ reservas: t.reservas.filter((_, m) => m !== j) })}>
                <X className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          ))}
          <div>
            <Button variant="link" size="sm" id={idDoCampo(`${p}.reservas`)} onClick={() => mudar({ reservas: [...t.reservas, { unidadeId: '', vagas: '' }] })}>
              <Plus className="h-4 w-4" aria-hidden />
              {/* Um item só no botão (flex com gap): o trecho para o leitor de tela no meio não abre um vão no texto. */}
              <span>
                Reservar vagas<span className="sr-only"> do turno {n}</span> para uma unidade
              </span>
            </Button>
          </div>
        </div>
        <Mensagem campo={`${p}.reservas`} erros={erros} avisos={avisos} />
      </fieldset>
    </div>
  );
}

/** Os campos do modo do turno: duração e vagas por horário (hora marcada) ou o número de fichas (ordem de chegada). */
function CamposDoModo({ t, i, erros, avisos, mudar, comRotulo }: Pick<PropsDoTurno, 't' | 'i' | 'erros' | 'avisos' | 'mudar'> & { comRotulo: boolean }) {
  const n = i + 1;
  const p = `turnos.${i}`;
  const rotulo = (texto: string, campo: string) =>
    comRotulo ? (
      <label htmlFor={idDoCampo(campo)} className="text-xs font-medium text-slate-700">
        {texto}
      </label>
    ) : null;
  if (t.modo === 'ORDEM_CHEGADA')
    return (
      <div className="flex flex-col">
        {rotulo('Fichas', `${p}.fichas`)}
        <Input
          {...a11y(`${p}.fichas`, erros, avisos)}
          aria-label={comRotulo ? undefined : `Fichas do turno ${n}`}
          inputMode="numeric"
          autoComplete="off"
          className={comRotulo ? 'h-9 w-24' : 'h-9 w-20'}
          value={t.fichas}
          onChange={(e) => mudar({ fichas: soDigitos(e.target.value, 3) })}
        />
        <Mensagem campo={`${p}.fichas`} erros={erros} avisos={avisos} />
      </div>
    );
  return (
    <div className={cn('flex flex-wrap', comRotulo ? 'gap-3' : 'gap-2')}>
      <div className="flex flex-col">
        {rotulo('Duração (min)', `${p}.duracaoMin`)}
        <Input
          {...a11y(`${p}.duracaoMin`, erros, avisos)}
          aria-label={comRotulo ? undefined : `Duração do horário do turno ${n}, em minutos`}
          inputMode="numeric"
          autoComplete="off"
          className={comRotulo ? 'h-9 w-20' : 'h-9 w-16'}
          value={t.duracaoMin}
          onChange={(e) => mudar({ duracaoMin: soDigitos(e.target.value, 3) })}
        />
        <Mensagem campo={`${p}.duracaoMin`} erros={erros} avisos={avisos} />
      </div>
      <div className="flex flex-col">
        {rotulo('Vagas por horário', `${p}.vagasPorHorario`)}
        <Input
          {...a11y(`${p}.vagasPorHorario`, erros, avisos)}
          aria-label={comRotulo ? undefined : `Vagas por horário do turno ${n}`}
          inputMode="numeric"
          autoComplete="off"
          className={comRotulo ? 'h-9 w-20' : 'h-9 w-16'}
          value={t.vagasPorHorario}
          onChange={(e) => mudar({ vagasPorHorario: soDigitos(e.target.value, 2) })}
        />
        <Mensagem campo={`${p}.vagasPorHorario`} erros={erros} avisos={avisos} />
      </div>
    </div>
  );
}

/** Um controle de horário da linha (início ou fim), em texto com máscara: o fim pode ser 24:00. */
function CampoHorario({
  campo,
  rotulo,
  valor,
  onValor,
  erros,
  avisos,
  comRotulo,
}: {
  campo: string;
  rotulo: string;
  valor: string;
  onValor: (v: string) => void;
  erros: Record<string, string>;
  avisos: Record<string, string>;
  comRotulo: boolean;
}) {
  return (
    <div className="flex flex-col">
      {comRotulo && (
        <label htmlFor={idDoCampo(campo)} className="text-xs font-medium text-slate-700">
          {rotulo.split(' do turno')[0]}
        </label>
      )}
      <Input
        {...a11y(campo, erros, avisos)}
        aria-label={comRotulo ? undefined : rotulo}
        inputMode="numeric"
        autoComplete="off"
        placeholder="HH:MM"
        maxLength={5}
        className="h-9 w-20"
        value={valor}
        onChange={(e) => onValor(mascaraHorario(e.target.value))}
        onBlur={(e) => onValor(completarHorario(e.target.value))}
      />
      <Mensagem campo={campo} erros={erros} avisos={avisos} />
    </div>
  );
}

/** A tabela de turnos no computador: o cabeçalho de cada coluna e o rótulo de cada campo da linha ("Início do turno 2"). */
function TabelaDeTurnos({
  turnos,
  ...props
}: { turnos: TurnoForm[] } & Omit<PropsDoTurno, 't' | 'i' | 'mudar' | 'remover' | 'repetir'> & { mudar: (i: number, patch: Partial<TurnoForm>) => void; remover: (i: number) => void; repetir: (i: number) => void }) {
  const { erros, avisos } = props;
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">Turnos da grade, um por linha</caption>
      <thead className="bg-slate-50 text-left text-xs text-slate-600">
        <tr>
          <th scope="col" className="px-2 py-2 font-medium">
            Turno
          </th>
          <th scope="col" className="px-2 py-2 font-medium">
            Dia
          </th>
          <th scope="col" className="px-2 py-2 font-medium">
            Início
          </th>
          <th scope="col" className="px-2 py-2 font-medium">
            Fim
          </th>
          <th scope="col" className="px-2 py-2 font-medium">
            Modo
          </th>
          <th scope="col" className="px-2 py-2 font-medium">
            Duração e vagas por horário, ou fichas
          </th>
          <th scope="col" className="px-2 py-2 text-right font-medium">
            Vagas
          </th>
          <th scope="col" className="px-2 py-2 font-medium">
            <span className="sr-only">Ações</span>
          </th>
        </tr>
      </thead>
      {turnos.map((t, i) => {
        const n = i + 1;
        const p = `turnos.${i}`;
        const mudar = (patch: Partial<TurnoForm>) => props.mudar(i, patch);
        return (
          <tbody key={t.chave} className="border-b border-slate-200">
            <tr className="align-top">
              <th scope="row" className="px-2 py-2 text-left font-medium text-slate-700">
                {n}
              </th>
              <td className="px-2 py-2">
                <Select {...a11y(`${p}.diaSemana`, erros, avisos)} aria-label={`Dia do turno ${n}`} className="h-9 w-36" value={t.diaSemana} onChange={(e) => mudar({ diaSemana: Number(e.target.value) })}>
                  {OPCOES_DIA.map(([d, nome]) => (
                    <option key={d} value={d}>
                      {nome}
                    </option>
                  ))}
                </Select>
                <Mensagem campo={`${p}.diaSemana`} erros={erros} avisos={avisos} />
              </td>
              <td className="px-2 py-2">
                <CampoHorario campo={`${p}.inicio`} rotulo={`Início do turno ${n}`} valor={t.inicio} onValor={(v) => mudar({ inicio: v })} erros={erros} avisos={avisos} comRotulo={false} />
              </td>
              <td className="px-2 py-2">
                <CampoHorario campo={`${p}.fim`} rotulo={`Fim do turno ${n}`} valor={t.fim} onValor={(v) => mudar({ fim: v })} erros={erros} avisos={avisos} comRotulo={false} />
              </td>
              <td className="px-2 py-2">
                <Select {...a11y(`${p}.modo`, erros, avisos)} aria-label={`Modo do turno ${n}`} className="h-9 w-60" value={t.modo} onChange={(e) => mudar({ modo: e.target.value as TurnoForm['modo'] })}>
                  {OPCOES_MODO.map(([m, nome]) => (
                    <option key={m} value={m}>
                      {nome}
                    </option>
                  ))}
                </Select>
                <Mensagem campo={`${p}.modo`} erros={erros} avisos={avisos} />
              </td>
              <td className="px-2 py-2">
                <CamposDoModo t={t} i={i} erros={erros} avisos={avisos} mudar={mudar} comRotulo={false} />
              </td>
              <td className="px-2 py-2 text-right font-semibold tabular-nums text-slate-900">{vagasDaLinha(t)}</td>
              <td className="px-2 py-2">
                <div className="flex justify-end gap-1">
                  <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => props.repetir(i)} aria-label={`Repetir o turno ${n} em outros dias`} title="Repetir nos dias">
                    <Copy className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-red-700" onClick={() => props.remover(i)} aria-label={`Remover o turno ${n}`} title="Remover o turno">
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              </td>
            </tr>
            <tr>
              <td />
              <td colSpan={7} className="px-2 pb-3">
                <CotasEReservas t={t} i={i} erros={erros} avisos={avisos} tipos={props.tipos} rotulos={props.rotulos} unidades={props.unidades} mudar={mudar} />
              </td>
            </tr>
          </tbody>
        );
      })}
    </table>
  );
}

/** Os turnos no celular e no tablet: um bloco por turno, os campos com rótulo visível, sem rolagem lateral. */
function BlocosDeTurnos({
  turnos,
  ...props
}: { turnos: TurnoForm[] } & Omit<PropsDoTurno, 't' | 'i' | 'mudar' | 'remover' | 'repetir'> & { mudar: (i: number, patch: Partial<TurnoForm>) => void; remover: (i: number) => void; repetir: (i: number) => void }) {
  const { erros, avisos } = props;
  return (
    <div className="flex flex-col gap-3">
      {turnos.map((t, i) => {
        const n = i + 1;
        const p = `turnos.${i}`;
        const mudar = (patch: Partial<TurnoForm>) => props.mudar(i, patch);
        return (
          <fieldset key={t.chave} className="min-w-0 rounded-lg border border-slate-200 p-3">
            <legend className="px-1 text-sm font-semibold text-slate-900">
              Turno {n}
              <span className="font-normal text-slate-600">
                {' '}
                · {vagasDaLinha(t)} {vagasDaLinha(t) === 1 ? 'vaga' : 'vagas'}
              </span>
            </legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="col-span-2 flex flex-col sm:col-span-2">
                <label htmlFor={idDoCampo(`${p}.diaSemana`)} className="text-xs font-medium text-slate-700">
                  Dia
                </label>
                <Select {...a11y(`${p}.diaSemana`, erros, avisos)} className="h-9" value={t.diaSemana} onChange={(e) => mudar({ diaSemana: Number(e.target.value) })}>
                  {OPCOES_DIA.map(([d, nome]) => (
                    <option key={d} value={d}>
                      {nome}
                    </option>
                  ))}
                </Select>
                <Mensagem campo={`${p}.diaSemana`} erros={erros} avisos={avisos} />
              </div>
              <div className="col-span-2 flex flex-col">
                <label htmlFor={idDoCampo(`${p}.modo`)} className="text-xs font-medium text-slate-700">
                  Modo
                </label>
                <Select {...a11y(`${p}.modo`, erros, avisos)} className="h-9" value={t.modo} onChange={(e) => mudar({ modo: e.target.value as TurnoForm['modo'] })}>
                  {OPCOES_MODO.map(([m, nome]) => (
                    <option key={m} value={m}>
                      {nome}
                    </option>
                  ))}
                </Select>
                <Mensagem campo={`${p}.modo`} erros={erros} avisos={avisos} />
              </div>
              <CampoHorario campo={`${p}.inicio`} rotulo={`Início do turno ${n}`} valor={t.inicio} onValor={(v) => mudar({ inicio: v })} erros={erros} avisos={avisos} comRotulo />
              <CampoHorario campo={`${p}.fim`} rotulo={`Fim do turno ${n}`} valor={t.fim} onValor={(v) => mudar({ fim: v })} erros={erros} avisos={avisos} comRotulo />
              <div className="col-span-2">
                <CamposDoModo t={t} i={i} erros={erros} avisos={avisos} mudar={mudar} comRotulo />
              </div>
            </div>
            <div className="mt-3 border-t border-slate-100 pt-3">
              <CotasEReservas t={t} i={i} erros={erros} avisos={avisos} tipos={props.tipos} rotulos={props.rotulos} unidades={props.unidades} mudar={mudar} />
            </div>
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => props.repetir(i)}>
                <Copy className="h-4 w-4" aria-hidden /> Repetir nos dias<span className="sr-only"> (turno {n})</span>
              </Button>
              <Button variant="ghost" size="sm" className="text-red-700" onClick={() => props.remover(i)}>
                <Trash2 className="h-4 w-4" aria-hidden /> Remover<span className="sr-only"> o turno {n}</span>
              </Button>
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

/**
 * O editor da grade (Gerar agenda): a agenda nova (do zero ou com a grade de outra) e a versão nova da grade de uma
 * agenda. Os parâmetros da agenda, a vigência, a tabela de turnos (o modo de cada turno, as vagas, os tipos com a cota
 * e as reservas por unidade solicitante), a validação de validarGrade enquanto se digita (o erro no campo, os avisos
 * abaixo; gravar fica desabilitado com erro), o plano da versão nova, a prévia das vagas e, depois de gravar a versão,
 * o que mudou nas versões e os agendados afetados.
 */
export function GradeEditor({ modo, onSair }: { modo: ModoEditor; onSair: (recarregar: boolean) => void }) {
  const session = useSession();
  const toast = useToast();
  const fuso = useFuso();
  const hoje = useMemo(() => localDateString(new Date(), fuso), [fuso]);
  const unidadeId = session.me?.context.unitId ?? '';
  const versao = modo.tipo === 'versao';
  const origemId = modo.tipo === 'versao' ? modo.agendaId : (modo.copiaDe ?? null);
  const detalhe = useApi<DetalheAgenda>(origemId ? `/agenda/agendas/${encodeURIComponent(origemId)}` : null);
  const tipos = useTiposVaga();
  const unidades = useUnidadesSolicitantes();
  const profissionais = useProfissionaisDaUnidade(versao ? null : unidadeId);
  const larga = useTelaLarga(1280);

  const [params, setParams] = useState<ParametrosForm>({ profissionalId: '', cbo: '', nome: '', horizonteDias: '90', encaixesPorDia: '', orientacoes: '' });
  const [grade, setGrade] = useState<GradeForm | null>(null);
  const [motivo, setMotivo] = useState('');
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const [mostrarTodos, setMostrarTodos] = useState(false);
  const [errosServidor, setErrosServidor] = useState<Record<string, string>>({});
  const [geral, setGeral] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoNovaVersao | null>(null);
  const [repetindo, setRepetindo] = useState<number | null>(null);
  const [diasRepetir, setDiasRepetir] = useState<number[]>([]);
  const [periodo, setPeriodo] = useState<{ de: string; ate: string } | null>(null);
  const [focar, setFocar] = useState<string | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const resultadoRef = useRef<HTMLHeadingElement>(null);
  const folgaDoRodape = useFolgaDoRodape();

  // O formulário começa quando o catálogo de tipos (e a agenda de origem) chegou.
  useEffect(() => {
    if (grade || !tipos.lista.length || (origemId && !detalhe.data)) return;
    const padrao = tiposPadrao(tipos.lista);
    if (modo.tipo === 'versao' && detalhe.data) {
      const base = versaoBase(detalhe.data);
      const de = somarDias(hoje, 1);
      setGrade({ vigenciaDe: de, vigenciaAte: '', turnos: base ? turnosDoFormulario(base.turnos) : gradeVazia(de, padrao).turnos });
      setPeriodo(periodoPadraoDaPrevia(hoje, de));
    } else if (detalhe.data) {
      const base = versaoBase(detalhe.data);
      setGrade({ vigenciaDe: hoje, vigenciaAte: '', turnos: base ? turnosDoFormulario(base.turnos) : gradeVazia(hoje, padrao).turnos });
      setParams((p) => ({
        ...p,
        horizonteDias: String(detalhe.data!.horizonteDias),
        encaixesPorDia: detalhe.data!.encaixesPorDia === null ? '' : String(detalhe.data!.encaixesPorDia),
        orientacoes: detalhe.data!.orientacoes ?? '',
      }));
      setPeriodo(periodoPadraoDaPrevia(hoje, hoje));
    } else {
      setGrade(gradeVazia(hoje, padrao));
      setPeriodo(periodoPadraoDaPrevia(hoje, hoje));
    }
  }, [grade, tipos.lista, detalhe.data, origemId, modo.tipo, hoje]);

  // O título recebe o foco ao abrir o editor (o leitor de tela anuncia a tela nova); o resultado, ao gravar.
  useEffect(() => titulo.current?.focus(), []);
  useEffect(() => {
    if (resultado) resultadoRef.current?.focus();
  }, [resultado]);
  useEffect(() => {
    if (!focar) return;
    document.getElementById(focar)?.focus();
    setFocar(null);
  }, [focar]);

  const entrada = useMemo(() => (grade ? gradeDoFormulario(grade) : null), [grade]);
  const tiposAtivos = useMemo(() => tipos.ativos.map((t) => t.codigo), [tipos.ativos]);
  // As reservas só para as unidades ativas (a API confere igual: "inexistente ou desativada").
  const idsUnidades = useMemo(() => (unidades.carregado ? unidades.lista.filter((u) => u.ativa).map((u) => u.id) : undefined), [unidades.carregado, unidades.lista]);
  const validacao = useMemo(() => (entrada ? validarGrade(entrada, { hoje, tiposAtivos, unidadesSolicitantes: idsUnidades }) : { erros: [], avisos: [] }), [entrada, hoje, tiposAtivos, idsUnidades]);
  const errosGrade = useMemo(() => {
    const extra: ErroDeCampo[] = [];
    grade?.turnos.forEach((t, i) => t.reservas.forEach((r, j) => !r.unidadeId && extra.push({ campo: `turnos.${i}.reservas.${j}.unidadeId`, mensagem: 'Escolha a unidade solicitante' })));
    return errosPorCampo([...extra, ...validacao.erros]);
  }, [grade, validacao.erros]);
  const avisosGrade = useMemo(() => errosPorCampo(validacao.avisos), [validacao.avisos]);
  const errosParams = validarParametros(params, { agendaNova: !versao });
  const erroMotivo = versao ? validarMotivo(motivo) : null;
  const errosLocais: Record<string, string> = { ...errosParams, ...errosGrade, ...(erroMotivo ? { motivo: erroMotivo } : {}) };
  const temErro = Object.keys(errosLocais).length > 0;
  // A grade mostra o erro enquanto se digita; os parâmetros e o motivo, depois de tocados (ou do "ir para o erro").
  const visivel = (campo: string) => mostrarTodos || tocados.has(campo) || campo.startsWith('turnos') || campo.startsWith('vigencia');
  const erros: Record<string, string> = { ...Object.fromEntries(Object.entries(errosLocais).filter(([c]) => visivel(c))), ...errosServidor };
  const tocar = (campo: string) => setTocados((s) => (s.has(campo) ? s : new Set(s).add(campo)));

  // Prévia na tela (as regras da API) e, na versão nova, os agendados afetados (POST /agenda/previa, sem gravar).
  const periodoAtual = periodo ?? periodoPadraoDaPrevia(hoje, hoje);
  const fechamentos = useFechamentosDoPeriodo(periodoAtual.de, periodoAtual.ate);
  const vigenciaOk = !!entrada && !errosGrade.vigenciaDe && !errosGrade.vigenciaAte;
  const versoesDaPrevia = useMemo(() => {
    if (!entrada || !vigenciaOk) return [];
    if (versao) return detalhe.data ? versoesComANova(versoesGravadas(detalhe.data), entrada) : [];
    return [{ numero: 1, vigenciaDe: entrada.vigenciaDe, vigenciaAte: entrada.vigenciaAte, turnos: entrada.turnos }];
  }, [entrada, vigenciaOk, versao, detalhe.data]);
  const profissionalId = versao ? (detalhe.data?.profissional.id ?? '') : params.profissionalId;
  const dias = useMemo(
    () =>
      versoesDaPrevia.length
        ? montarPrevia({
            de: periodoAtual.de,
            ate: periodoAtual.ate,
            fuso,
            versoes: versoesDaPrevia,
            agenda: { id: versao ? modo.agendaId : null, profissionalId, unidadeId: versao ? (detalhe.data?.unidade.id ?? unidadeId) : unidadeId },
            profissionalAtivo: versao ? (detalhe.data?.profissional.ativo ?? true) : true,
            feriados: fechamentos.feriados,
            bloqueios: fechamentos.bloqueios,
          })
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [versoesDaPrevia, periodoAtual.de, periodoAtual.ate, fuso, profissionalId, unidadeId, fechamentos.feriados, fechamentos.bloqueios, detalhe.data],
  );

  const deAfetados = entrada && entrada.vigenciaDe > hoje ? entrada.vigenciaDe : hoje;
  const limiteAfetados = somarDias(deAfetados, DIAS_DOS_AFETADOS - 1);
  const ateAfetados = entrada?.vigenciaAte && entrada.vigenciaAte < limiteAfetados ? entrada.vigenciaAte : limiteAfetados;
  const errosNaGrade = Object.keys(errosGrade).length > 0;
  const pedidoAfetados = versao && entrada && !errosNaGrade ? JSON.stringify({ agendaId: modo.agendaId, grade: entrada, de: deAfetados, ate: ateAfetados } satisfies PedidoPrevia) : null;
  const pedidoAtrasado = useDepoisDe(pedidoAfetados, 800);
  const [afetados, setAfetados] = useState<{ lista: AgendamentoAfetado[]; ate: string } | null>(null);
  const [afetadosErro, setAfetadosErro] = useState<string | null>(null);
  const [afetadosCarregando, setAfetadosCarregando] = useState(false);
  useEffect(() => {
    if (!pedidoAtrasado) return;
    const controle = new AbortController();
    const pedido = JSON.parse(pedidoAtrasado) as PedidoPrevia;
    setAfetadosCarregando(true);
    api
      .post<RespostaPrevia>('/agenda/previa', pedido as unknown as Record<string, unknown>, { signal: controle.signal })
      .then((r) => {
        setAfetados({ lista: r.afetados, ate: pedido.ate });
        setAfetadosErro(null);
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setAfetadosErro(errosDoPedido(err).geral ?? 'A prévia dos afetados não respondeu: confira os campos marcados.');
      })
      .finally(() => {
        if (!controle.signal.aborted) setAfetadosCarregando(false);
      });
    return () => controle.abort();
  }, [pedidoAtrasado]);

  // O resumo dos erros e das vagas por semana, para o leitor de tela, quando a grade para de mudar.
  const totalSemana = grade ? vagasPorSemana(gradeDoFormulario(grade).turnos) : 0;
  const nErros = Object.keys(errosLocais).length;
  const anuncio = useDepoisDe(grade ? `${totalSemana} vagas por semana. ${nErros ? `${nErros} ${nErros === 1 ? 'campo a corrigir' : 'campos a corrigir'} para gravar.` : 'Pronto para gravar.'}` : '', 1000);

  const plano = useMemo(
    () => (versao && detalhe.data && entrada ? planoEmTexto(versoesGravadas(detalhe.data), { vigenciaDe: entrada.vigenciaDe, vigenciaAte: entrada.vigenciaAte }) : []),
    [versao, detalhe.data, entrada],
  );

  function mudarGrade(patch: Partial<GradeForm>) {
    setGrade((g) => (g ? { ...g, ...patch } : g));
    setErrosServidor({});
  }
  function mudarTurno(i: number, patch: Partial<TurnoForm>) {
    setGrade((g) => (g ? { ...g, turnos: g.turnos.map((t, k) => (k === i ? { ...t, ...patch } : t)) } : g));
    setErrosServidor({});
  }
  function adicionarTurno() {
    if (!grade) return;
    const novo = turnoSeguinte(grade.turnos, tiposPadrao(tipos.lista));
    mudarGrade({ turnos: [...grade.turnos, novo] });
    setFocar(idDoCampo(`turnos.${grade.turnos.length}.diaSemana`));
  }
  function removerTurno(i: number) {
    if (!grade) return;
    const t = grade.turnos[i]!;
    mudarGrade({ turnos: grade.turnos.filter((_, k) => k !== i) });
    toast.info(`Turno ${i + 1} removido (${NOMES_DIAS_SEMANA[t.diaSemana]}, ${t.inicio}–${t.fim}).`);
    setFocar(grade.turnos.length > 1 ? idDoCampo(`turnos.${Math.max(0, i - 1)}.diaSemana`) : idDoCampo('turnos'));
  }
  function abrirRepetir(i: number) {
    setRepetindo(i);
    setDiasRepetir([]);
  }
  function confirmarRepetir() {
    if (!grade || repetindo === null || !diasRepetir.length) return;
    const r = repetirTurno(grade.turnos, repetindo, diasRepetir);
    mudarGrade({ turnos: r.turnos });
    const feitos = diasRepetir.filter((d) => !r.pulados.includes(d));
    if (feitos.length) toast.success(`Turno repetido em ${listaDeDias(feitos)}.`);
    if (r.pulados.length) toast.info(`${listaDeDias(r.pulados)} já ${r.pulados.length === 1 ? 'tinha' : 'tinham'} turno nesse horário: ficou de fora.`);
    setRepetindo(null);
  }
  function irParaOPrimeiroErro(lista: Record<string, string> = errosLocais) {
    setMostrarTodos(true);
    const campo = grade ? primeiroCampoComErro(lista, ordemDosCamposDaGrade(grade)) : null;
    if (campo) setFocar(campo.startsWith('turnos') || campo.startsWith('vigencia') ? idDoCampo(campo) : `editor-${campo}`);
  }

  async function gravar() {
    if (!entrada || salvando) return;
    if (temErro) {
      irParaOPrimeiroErro();
      return;
    }
    setSalvando(true);
    setGeral(null);
    setErrosServidor({});
    const codigos = { PROFISSIONAL_INVALIDO: 'profissionalId', UNIDADE_EXTERNA: 'profissionalId', TIPO_VAGA_INATIVO: 'turnos', DIA_PASSADO: 'vigenciaDe' };
    try {
      if (modo.tipo === 'nova') {
        const corpo: NovaAgenda = {
          profissionalId: params.profissionalId,
          cbo: params.cbo,
          nome: params.nome.trim() || null,
          horizonteDias: inteiro(params.horizonteDias) ?? 90,
          encaixesPorDia: params.encaixesPorDia.trim() === '' ? null : inteiro(params.encaixesPorDia),
          orientacoes: params.orientacoes.trim() || null,
          grade: entrada,
        };
        const r = await api.post<DetalheAgenda>('/agenda/agendas', corpo as unknown as Record<string, unknown>);
        toast.success(`Agenda ${r.codigo} criada: ${r.nome}.`);
        onSair(true);
      } else {
        const corpo: NovaVersao = { ...entrada, motivo: motivo.trim() };
        const r = await api.post<ResultadoNovaVersao>(`/agenda/agendas/${encodeURIComponent(modo.agendaId)}/versoes`, corpo as unknown as Record<string, unknown>);
        toast.success(`Versão ${r.versao.numero} da grade gravada.`);
        setResultado(r);
      }
    } catch (err) {
      const e = errosDoPedido(err, codigos);
      setErrosServidor(e.campos);
      setGeral(e.geral);
      if (Object.keys(e.campos).length) irParaOPrimeiroErro(e.campos);
    } finally {
      setSalvando(false);
    }
  }

  useAtalhos({
    ANTERIOR: () => setPeriodo(semanaSeguinte(periodoAtual, -1)),
    SEGUINTE: () => setPeriodo(semanaSeguinte(periodoAtual, 1)),
    HOJE: () => setPeriodo(periodoPadraoDaPrevia(hoje, grade?.vigenciaDe ?? hoje)),
  });

  const nomeTela = versao ? 'Nova versão da grade' : origemId ? 'Nova agenda com a grade de outra' : 'Nova agenda';
  const voltar = (
    <Button variant="secondary" onClick={() => onSair(!!resultado)}>
      <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar para a lista
    </Button>
  );
  const cabecalho = (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 ref={titulo} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-slate-900 focus:outline-none">
          {nomeTela}
        </h1>
        <p className="mt-1 text-sm text-slate-600">{detalhe.data ? `${versao ? '' : 'Grade copiada de '}${detalhe.data.codigo} · ${detalhe.data.nome}` : session.me?.context.unitName}</p>
      </div>
      {voltar}
    </div>
  );

  if (detalhe.error || tipos.erro)
    return (
      <>
        {cabecalho}
        <Alert tone="error" title="Não foi possível abrir o editor">
          {detalhe.error ?? tipos.erro}
          <div className="mt-2">
            <Button variant="secondary" size="sm" onClick={() => (detalhe.error ? void detalhe.reload() : void tipos.recarregar())}>
              Tentar de novo
            </Button>
          </div>
        </Alert>
      </>
    );
  if (!grade || !periodo)
    return (
      <>
        {cabecalho}
        <Spinner label="Abrindo o editor da grade…" />
      </>
    );
  if (versao && detalhe.data?.situacao === 'ENCERRADA')
    return (
      <>
        {cabecalho}
        <Alert tone="warn" title="Agenda encerrada">
          A agenda encerrada não recebe grade nova. Reabra a agenda na lista e depois grave a versão nova.
        </Alert>
      </>
    );

  if (resultado) {
    const r = resultado;
    return (
      <>
        {cabecalho}
        <Card>
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 ref={resultadoRef} tabIndex={-1} className="text-base font-semibold text-slate-900 focus:outline-none">
              Versão {r.versao.numero} gravada, {rotuloPeriodo(r.versao.vigenciaDe, r.versao.vigenciaAte)}
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              {r.agenda.codigo} · {r.agenda.nome}
            </p>
          </div>
          <CardBody className="flex flex-col gap-3 text-sm">
            <ul className="flex list-disc flex-col gap-1 pl-5 text-slate-800">
              {r.encerradas.map((e) => (
                <li key={`e${e.numero}`}>
                  A versão {e.numero} passou a terminar em {fmtData(e.vigenciaAte)}.
                </li>
              ))}
              {r.descartadas.length > 0 && (
                <li>
                  {r.descartadas.length === 1 ? `A versão ${r.descartadas[0]}, que ainda não tinha começado, foi descartada.` : `As versões ${r.descartadas.join(', ')}, que ainda não tinham começado, foram descartadas.`}
                </li>
              )}
              {r.continuacao && (
                <li>
                  Depois do fim da nova, a grade anterior continua como versão {r.continuacao.numero}, {rotuloPeriodo(r.continuacao.vigenciaDe, r.continuacao.vigenciaAte)}.
                </li>
              )}
              {!r.encerradas.length && !r.descartadas.length && !r.continuacao && <li>As outras versões não mudaram.</li>}
            </ul>
            {r.avisos.length > 0 && (
              <Alert tone="warn" title="Avisos da grade">
                <ul className="list-disc pl-5">
                  {r.avisos.map((a) => (
                    <li key={`${a.campo}-${a.mensagem}`}>{a.mensagem}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {r.afetados.length > 0 ? (
              <Alert tone="warn" title={`${r.afetados.length} ${r.afetados.length === 1 ? 'agendado ficou' : 'agendados ficaram'} fora da grade nova`}>
                Remaneje ou cancele e avise as pessoas na Manutenção da agenda.
                <div className="mt-2">
                  <Link href={`/agenda/manutencao?aba=afetados&agenda=${encodeURIComponent(r.agenda.id)}`} className="font-medium text-brand-800 underline underline-offset-2">
                    Ver os agendados afetados
                  </Link>
                </div>
              </Alert>
            ) : (
              <Alert tone="success">Nenhum agendado ficou fora da grade nova.</Alert>
            )}
            <div>{voltar}</div>
          </CardBody>
        </Card>
      </>
    );
  }

  const prof = profissionais.lista.find((p) => p.id === params.profissionalId);
  const ocupacao = params.cbo ? (cboLabel(params.cbo) ?? null) : null;
  const props = { erros, avisos: avisosGrade, tipos: tipos.lista, rotulos: tipos.rotulos, unidades: unidades.lista, mudar: mudarTurno, remover: removerTurno, repetir: abrirRepetir };
  const turnoRepetido = repetindo !== null ? grade.turnos[repetindo] : null;
  const avisosAbaixo = Object.entries(avisosGrade).filter(([c]) => !erros[c]);

  return (
    <>
      <form
        noValidate
        onSubmit={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void gravar();
          }
        }}
        className="flex flex-col gap-4"
      >
        {cabecalho}
        <RequiredLegend />
        {geral && <Alert tone="error">{geral}</Alert>}

        {versao && detalhe.data ? (
          <Card>
            <CardHeader title="Agenda" />
            <CardBody>
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs font-medium text-slate-600">Profissional</dt>
                  <dd className="text-slate-900">
                    {detalhe.data.profissional.nome} {!detalhe.data.profissional.ativo && <Badge tone="red">inativo</Badge>}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-600">Especialidade</dt>
                  <dd className="text-slate-900">
                    {detalhe.data.ocupacao ?? 'Ocupação'} (CBO {detalhe.data.cbo})
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-600">Grade em vigor</dt>
                  <dd className="text-slate-900">{detalhe.data.vigente ? `Versão ${detalhe.data.vigente.numero}, ${rotuloPeriodo(detalhe.data.vigente.de, detalhe.data.vigente.ate)}` : 'Nenhuma'}</dd>
                </div>
              </dl>
            </CardBody>
          </Card>
        ) : (
          <Card>
            <CardHeader title="Agenda" description="O profissional e a ocupação (CBO) das lotações dele nesta unidade." />
            <CardBody className="grid gap-4 md:grid-cols-2">
              <Field label="Profissional" htmlFor="editor-profissionalId" required error={erros.profissionalId}>
                <Select
                  id="editor-profissionalId"
                  value={params.profissionalId}
                  onBlur={() => tocar('profissionalId')}
                  onChange={(e) => {
                    const p = profissionais.lista.find((x) => x.id === e.target.value);
                    setParams((s) => ({ ...s, profissionalId: e.target.value, cbo: p?.cbos.length === 1 ? p.cbos[0]!.cbo : '' }));
                    tocar('profissionalId');
                    setErrosServidor({});
                  }}
                >
                  <option value="">{profissionais.carregando ? 'Carregando…' : 'Escolha o profissional'}</option>
                  {profissionais.lista.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome} ({p.papeis.join(', ')})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Ocupação (CBO)" htmlFor="editor-cbo" required error={erros.cbo} hint={prof && !prof.cbos.length ? 'Sem CBO na lotação desta unidade' : undefined}>
                <Select
                  id="editor-cbo"
                  value={params.cbo}
                  disabled={!prof}
                  onBlur={() => tocar('cbo')}
                  onChange={(e) => {
                    setParams((s) => ({ ...s, cbo: e.target.value }));
                    tocar('cbo');
                    setErrosServidor({});
                  }}
                >
                  <option value="">{prof ? 'Escolha a ocupação' : 'Escolha antes o profissional'}</option>
                  {prof?.cbos.map((c) => (
                    <option key={c.cbo} value={c.cbo}>
                      {c.rotulo}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Nome da agenda" htmlFor="editor-nome" error={erros.nome} hint="Em branco: a ocupação e o nome do profissional.">
                <Input
                  id="editor-nome"
                  value={params.nome}
                  placeholder={nomePadraoDaAgenda(ocupacao, prof?.nome) || 'Ocupação - profissional'}
                  maxLength={120}
                  onBlur={() => tocar('nome')}
                  onChange={(e) => {
                    setParams((s) => ({ ...s, nome: e.target.value }));
                    setErrosServidor({});
                  }}
                />
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Horizonte (dias)" htmlFor="editor-horizonteDias" required error={erros.horizonteDias} hint="Até quantos dias à frente se marca.">
                  <Input
                    id="editor-horizonteDias"
                    inputMode="numeric"
                    autoComplete="off"
                    value={params.horizonteDias}
                    onBlur={() => tocar('horizonteDias')}
                    onChange={(e) => {
                      setParams((s) => ({ ...s, horizonteDias: soDigitos(e.target.value, 3) }));
                      tocar('horizonteDias');
                    }}
                  />
                </Field>
                <Field label="Encaixes por dia" htmlFor="editor-encaixesPorDia" error={erros.encaixesPorDia} hint="Vazio: sem limite. 0: sem encaixe.">
                  <Input
                    id="editor-encaixesPorDia"
                    inputMode="numeric"
                    autoComplete="off"
                    value={params.encaixesPorDia}
                    onBlur={() => tocar('encaixesPorDia')}
                    onChange={(e) => {
                      setParams((s) => ({ ...s, encaixesPorDia: soDigitos(e.target.value, 2) }));
                      tocar('encaixesPorDia');
                    }}
                  />
                </Field>
              </div>
              <Field label="Orientações ao paciente" htmlFor="editor-orientacoes" error={erros.orientacoes} hint="Saem no comprovante do agendamento (preparo, documentos)." className="md:col-span-2">
                <Textarea id="editor-orientacoes" value={params.orientacoes} maxLength={1000} onChange={(e) => setParams((s) => ({ ...s, orientacoes: e.target.value }))} />
              </Field>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Vigência" description={versao ? 'A grade nova vale a partir de hoje ou depois: o passado da agenda não muda.' : 'A grade vale a partir de hoje ou depois.'} />
          <CardBody className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="A partir de" htmlFor={idDoCampo('vigenciaDe')} required error={erros.vigenciaDe}>
                <Input id={idDoCampo('vigenciaDe')} type="date" min={hoje} value={grade.vigenciaDe} onChange={(e) => mudarGrade({ vigenciaDe: e.target.value })} />
              </Field>
              <Field label="Até" htmlFor={idDoCampo('vigenciaAte')} error={erros.vigenciaAte} hint="Vazio: sem fim.">
                <Input id={idDoCampo('vigenciaAte')} type="date" min={grade.vigenciaDe || hoje} value={grade.vigenciaAte} onChange={(e) => mudarGrade({ vigenciaAte: e.target.value })} />
              </Field>
            </div>
            {versao && (
              <Field label="Motivo da versão nova" htmlFor="editor-motivo" required error={erros.motivo} hint="Fica no histórico das versões (ex.: troca de turno do profissional).">
                <Textarea
                  id="editor-motivo"
                  value={motivo}
                  maxLength={500}
                  onBlur={() => tocar('motivo')}
                  onChange={(e) => {
                    setMotivo(e.target.value);
                    setErrosServidor({});
                  }}
                />
              </Field>
            )}
            {plano.length > 0 && (
              <Alert tone="info" title="O que muda nas versões ao gravar">
                <ul className="list-disc pl-5" aria-live="polite">
                  {plano.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </Alert>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Turnos"
            description={`O modo é de cada turno: ${MODOS_AGENDA.HORA_MARCADA.toLowerCase()} (horários com duração e vagas por horário) ou ${MODOS_AGENDA.ORDEM_CHEGADA.toLowerCase()}. O plantão que passa da meia-noite são dois turnos (até 24:00 e desde 00:00).`}
          />
          <CardBody className="flex flex-col gap-3">
            {grade.turnos.length === 0 ? (
              <p className="text-sm text-slate-700">Nenhum turno: adicione o primeiro.</p>
            ) : larga ? (
              <TabelaDeTurnos turnos={grade.turnos} {...props} />
            ) : (
              <BlocosDeTurnos turnos={grade.turnos} {...props} />
            )}
            {erros.turnos && (
              <p id={`${idDoCampo('turnos')}-erro`} className="text-xs font-medium text-red-700">
                {erros.turnos}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="secondary" id={idDoCampo('turnos')} onClick={adicionarTurno} aria-describedby={erros.turnos ? `${idDoCampo('turnos')}-erro` : undefined}>
                <Plus className="h-4 w-4" aria-hidden /> Adicionar turno
              </Button>
              <p className="text-sm text-slate-800">
                <span className="font-semibold tabular-nums">{totalSemana}</span> vagas por semana
              </p>
            </div>
            {avisosAbaixo.length > 0 && (
              <Alert tone="warn" title="Avisos (não impedem gravar)">
                <ul className="list-disc pl-5">
                  {avisosAbaixo.map(([campo, m]) => (
                    <li key={campo}>
                      {/^turnos\.(\d+)/.test(campo) ? `Turno ${Number(/^turnos\.(\d+)/.exec(campo)![1]) + 1}: ` : ''}
                      {m}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
          </CardBody>
        </Card>

        <Previa
          dias={dias}
          periodo={periodoAtual}
          onPeriodo={setPeriodo}
          onPasso={(passo) => setPeriodo(semanaSeguinte(periodoAtual, passo))}
          onInicio={() => setPeriodo(periodoPadraoDaPrevia(hoje, grade.vigenciaDe))}
          carregando={fechamentos.carregando}
          erro={fechamentos.erro}
          afetados={versao ? (afetados?.lista ?? []) : null}
          afetadosAte={afetados?.ate ?? null}
          afetadosCarregando={afetadosCarregando || (!!pedidoAfetados && pedidoAfetados !== pedidoAtrasado)}
          afetadosErro={errosNaGrade && versao ? 'Corrija a grade para ver os agendados que ficam fora.' : afetadosErro}
          podeCadastrarFeriado={session.can('agenda.gerir')}
        />
        {!vigenciaOk && <p className="text-sm text-slate-700">Informe a vigência para ver a prévia.</p>}

        <div ref={folgaDoRodape} className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-end gap-3 rounded-lg border border-slate-200 bg-white/95 px-3 py-3 shadow-sm">
          <p className="sr-only" aria-live="polite">
            {anuncio}
          </p>
          {temErro && (
            <p className="text-sm text-slate-800">
              {nErros} {nErros === 1 ? 'campo a corrigir' : 'campos a corrigir'} para gravar.{' '}
              <Button variant="link" size="sm" className={cn('h-auto')} onClick={() => irParaOPrimeiroErro()}>
                Ir para o primeiro
              </Button>
            </p>
          )}
          <Button variant="ghost" onClick={() => onSair(false)}>
            Cancelar
          </Button>
          <Button onClick={() => void gravar()} loading={salvando} disabled={temErro} title={`Gravar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            {versao ? 'Gravar a versão nova' : 'Criar a agenda'}
          </Button>
        </div>
      </form>

      <Dialog
        open={repetindo !== null}
        onOpenChange={(o) => !o && setRepetindo(null)}
        title={`Repetir o turno ${(repetindo ?? 0) + 1} em outros dias`}
        description={turnoRepetido ? `${NOMES_DIAS_SEMANA[turnoRepetido.diaSemana]}, ${turnoRepetido.inicio}–${turnoRepetido.fim}: a cópia leva o modo, as vagas, os tipos e as reservas.` : undefined}
        size="sm"
        onSubmitShortcut={confirmarRepetir}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRepetindo(null)}>
              Cancelar
            </Button>
            <Button onClick={confirmarRepetir} disabled={!diasRepetir.length} title={`Repetir (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              Repetir
            </Button>
          </>
        }
      >
        {turnoRepetido && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-slate-700">Dias da semana</legend>
            {DIAS_DA_GRADE.filter((d) => d !== turnoRepetido.diaSemana).map((d) => (
              <label key={d} className="flex items-center gap-2 text-sm text-slate-800">
                <input type="checkbox" className="h-4 w-4" checked={diasRepetir.includes(d)} onChange={(e) => setDiasRepetir((s) => (e.target.checked ? [...s, d] : s.filter((x) => x !== d)))} />
                {NOMES_DIAS_SEMANA[d]}
              </label>
            ))}
            <div className="mt-1 flex gap-2">
              <Button variant="link" size="sm" onClick={() => setDiasRepetir([1, 2, 3, 4, 5].filter((d) => d !== turnoRepetido.diaSemana))}>
                Dias úteis
              </Button>
              <Button variant="link" size="sm" onClick={() => setDiasRepetir([])}>
                Nenhum
              </Button>
            </div>
            <p className="text-xs text-slate-600">O dia que já tem turno nesse horário fica de fora.</p>
          </fieldset>
        )}
      </Dialog>
    </>
  );
}
