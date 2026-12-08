'use client';

import { SlidersHorizontal, UserPlus, Users } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Duplicates } from '@/components/patients/duplicates';
import { PersonStatusBadges } from '@/components/patients/patient-search';
import { ATALHOS, consultaDaLista, errosDosFiltros, faixaDaPagina, FILTROS_INICIAIS, filtrosAvancadosEmUso, mascaraData, type FiltrosPessoas } from '@/components/patients/pessoas-lista';
import { Button, buttonClass } from '@/components/ui/button';
import { Card, CardBody, EmptyState, PageHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { cn } from '@/lib/cn';
import { fmtDate, formatCns, formatCpf } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import type { PatientSummary } from '@/lib/types';
import { mascaraTelefone } from '@omnisaude/shared';

interface PessoaItem extends PatientSummary {
  phone: string | null;
  legacyCode: string | null;
  legacySource: string | null;
  statusReason: string | null;
}
interface ListaPessoas {
  total: number;
  pagina: number;
  porPagina: number;
  itens: PessoaItem[];
}

/** Espera o usuário parar de digitar para buscar (a lista não pisca a cada tecla). */
function useAtrasado(valor: string, ms = 350): string {
  const [atrasado, setAtrasado] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setAtrasado(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return atrasado;
}

function Lista({ buscaInicial, podeCadastrar }: { buscaInicial: string; podeCadastrar: boolean }) {
  const [f, setF] = useState<FiltrosPessoas>({ ...FILTROS_INICIAIS, busca: buscaInicial });
  const [avancada, setAvancada] = useState(false);
  // Os textos esperam a digitação parar; atalhos, ordem e página valem na hora.
  const textos = useAtrasado(JSON.stringify([f.busca, f.nascimento, f.mae, f.telefone, f.codigoLegado]));
  const [busca, nascimento, mae, telefone, codigoLegado] = JSON.parse(textos) as string[];
  const consulta = consultaDaLista({ ...f, busca: busca!, nascimento: nascimento!, mae: mae!, telefone: telefone!, codigoLegado: codigoLegado! });
  const lista = useApi<ListaPessoas>(`/patients/lista?${consulta}`);
  const erros = errosDosFiltros(f);
  const emUso = filtrosAvancadosEmUso(f);
  // Filtro novo volta à primeira página.
  const mudar = (parcial: Partial<FiltrosPessoas>) => setF((v) => ({ ...v, ...parcial, pagina: 'pagina' in parcial ? parcial.pagina! : 1 }));
  const dados = lista.data;
  const faixa = dados ? faixaDaPagina(dados.total, dados.pagina, dados.porPagina) : null;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardBody className="flex flex-col gap-4">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <Field label="Buscar pessoas" htmlFor="pessoas-busca" hint="Nome (sem acento, em qualquer ordem), CPF, CNS, nascimento (dd/mm/aaaa), telefone ou código do sistema anterior">
              <Input id="pessoas-busca" type="search" value={f.busca} onChange={(e) => mudar({ busca: e.target.value })} placeholder="Ex.: maria silva, 01/02/1990, (63) 99999-0000" autoComplete="off" autoFocus />
            </Field>
            <Field label="Ordem" htmlFor="pessoas-ordem">
              <Select id="pessoas-ordem" value={f.ordem} onChange={(e) => mudar({ ordem: e.target.value as FiltrosPessoas['ordem'] })}>
                <option value="nome">Nome (A a Z)</option>
                <option value="recentes">Cadastrados por último</option>
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Situação do cadastro" className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
              {ATALHOS.map((a) => (
                <button
                  key={a.valor}
                  type="button"
                  aria-pressed={f.atalho === a.valor}
                  onClick={() => mudar({ atalho: a.valor })}
                  className={cn('min-h-10 rounded-md px-3 text-sm font-medium', f.atalho === a.valor ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-700 hover:bg-white/60')}
                >
                  {a.rotulo}
                </button>
              ))}
            </div>
            <Button variant="ghost" aria-expanded={avancada} aria-controls="pessoas-avancada" onClick={() => setAvancada((v) => !v)}>
              <SlidersHorizontal className="h-4 w-4" /> Busca avançada{emUso ? ` (${emUso})` : ''}
            </Button>
            {(emUso > 0 || f.busca || f.atalho !== 'ATIVOS') && (
              <Button variant="link" onClick={() => setF({ ...FILTROS_INICIAIS })}>
                Limpar filtros
              </Button>
            )}
          </div>
          <div id="pessoas-avancada" hidden={!avancada} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Data de nascimento" htmlFor="pessoas-nascimento" hint="dd/mm/aaaa" error={erros.nascimento}>
              <Input id="pessoas-nascimento" value={f.nascimento} inputMode="numeric" placeholder="dd/mm/aaaa" onChange={(e) => mudar({ nascimento: mascaraData(e.target.value) })} />
            </Field>
            <Field label="Nome da mãe" htmlFor="pessoas-mae">
              <Input id="pessoas-mae" value={f.mae} onChange={(e) => mudar({ mae: e.target.value })} autoComplete="off" />
            </Field>
            <Field label="Telefone" htmlFor="pessoas-telefone" hint="Celular, fixo ou recado" error={erros.telefone}>
              <Input id="pessoas-telefone" type="tel" inputMode="tel" value={f.telefone} onChange={(e) => mudar({ telefone: mascaraTelefone(e.target.value) })} autoComplete="off" />
            </Field>
            <Field label="Código no sistema anterior" htmlFor="pessoas-codigo">
              <Input id="pessoas-codigo" value={f.codigoLegado} onChange={(e) => mudar({ codigoLegado: e.target.value })} autoComplete="off" maxLength={40} />
            </Field>
          </div>
        </CardBody>
      </Card>

      <p className="text-sm text-slate-700" role="status" aria-live="polite">
        {lista.loading && !dados ? 'Buscando…' : faixa ? faixa.texto : ''}
      </p>
      {lista.error && <Alert tone="error">{lista.error}</Alert>}
      {lista.loading && !dados ? (
        <Spinner />
      ) : dados && dados.itens.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Users className="h-8 w-8" />}
            title="Nenhuma pessoa encontrada"
            description={f.atalho !== 'TODOS' ? 'Confira a busca ou veja "Todos" (inclui inativos e falecidos).' : 'Confira a grafia, o documento ou a data.'}
          />
          {podeCadastrar && (
            <div className="flex justify-center pb-6">
              <Link href="/pessoas/nova" className={buttonClass()}>
                <UserPlus className="h-4 w-4" aria-hidden /> Nova pessoa
              </Link>
            </div>
          )}
        </Card>
      ) : dados ? (
        <>
          {/* Celular: cartões; tablet e computador: tabela. */}
          <ul className="flex flex-col gap-2 md:hidden" aria-label="Pessoas encontradas">
            {dados.itens.map((p) => (
              <li key={p.id}>
                <Link href={`/paciente?id=${p.id}`} className="block rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:bg-slate-50">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-brand-800">{p.name}</span>
                    <PersonStatusBadges person={p} />
                  </span>
                  <span className="mt-1 block text-sm text-slate-700">
                    {fmtDate(p.birthDate)} · {p.age} anos{p.cpf ? ` · CPF ${formatCpf(p.cpf)}` : p.cns ? ` · CNS ${formatCns(p.cns)}` : ''}
                  </span>
                  {p.motherName && <span className="block text-sm text-slate-600">Mãe: {p.motherName}</span>}
                  {p.phone && <span className="block text-sm text-slate-600">Tel.: {mascaraTelefone(p.phone)}</span>}
                </Link>
              </li>
            ))}
          </ul>
          <Card className="hidden md:block">
            <Table>
              <caption className="sr-only">Pessoas encontradas</caption>
              <THead>
                <tr>
                  <TH scope="col">Nome</TH>
                  <TH scope="col">Nascimento</TH>
                  <TH scope="col">CPF / CNS</TH>
                  <TH scope="col">Mãe</TH>
                  <TH scope="col">Telefone</TH>
                  <TH scope="col">Situação</TH>
                </tr>
              </THead>
              <TBody>
                {dados.itens.map((p) => (
                  <TR key={p.id}>
                    <TD>
                      <Link href={`/paciente?id=${p.id}`} className="font-medium text-brand-800 underline-offset-2 hover:underline">
                        {p.name}
                      </Link>
                      {p.name !== p.civilName && <span className="block text-xs text-slate-600">Nome civil: {p.civilName}</span>}
                      {p.legacyCode && <span className="block text-xs text-slate-600">Código anterior: {p.legacyCode}</span>}
                    </TD>
                    <TD className="whitespace-nowrap">
                      {fmtDate(p.birthDate)}
                      <span className="block text-xs text-slate-600">{p.age} anos</span>
                    </TD>
                    <TD className="whitespace-nowrap">
                      {p.cpf ? formatCpf(p.cpf) : '—'}
                      {p.cns && <span className="block text-xs text-slate-600">{formatCns(p.cns)}</span>}
                    </TD>
                    <TD>{p.motherName ?? '—'}</TD>
                    <TD className="whitespace-nowrap">{p.phone ? mascaraTelefone(p.phone) : '—'}</TD>
                    <TD>
                      {p.deceasedAt || p.status === 'INATIVO' ? <PersonStatusBadges person={p} /> : <span className="text-slate-700">Ativo</span>}
                      {p.statusReason && <span className="block text-xs text-slate-600">{p.statusReason}</span>}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
          {faixa && faixa.paginas > 1 && (
            <nav className="flex flex-wrap items-center justify-between gap-2" aria-label="Páginas da lista">
              <Button variant="secondary" disabled={dados.pagina <= 1} onClick={() => mudar({ pagina: dados.pagina - 1 })}>
                Anterior
              </Button>
              <span className="text-sm text-slate-700">
                Página {dados.pagina} de {faixa.paginas}
              </span>
              <Button variant="secondary" disabled={dados.pagina >= faixa.paginas} onClick={() => mudar({ pagina: dados.pagina + 1 })}>
                Próxima
              </Button>
            </nav>
          )}
        </>
      ) : null}
    </div>
  );
}

function Pessoas() {
  const session = useSession();
  const params = useSearchParams();
  const [tab, setTab] = useState('lista');
  const canMerge = session.can('paciente.unificar');
  const podeCadastrar = session.can('paciente.cadastrar');
  return (
    <>
      <PageHeader
        title="Pessoas"
        description="Cadastro único da pessoa em toda a rede. Busque, filtre e abra a ficha; o prontuário só aparece para quem tem acesso a ele."
        actions={
          podeCadastrar && (
            <Link href="/pessoas/nova" className={buttonClass()}>
              <UserPlus className="h-4 w-4" aria-hidden /> Nova pessoa
            </Link>
          )
        }
      />
      <Tabs value={tab} onValueChange={setTab} aria-label="Seções de Pessoas" tabs={[{ value: 'lista', label: 'Lista' }, ...(canMerge ? [{ value: 'duplicidades', label: 'Possíveis duplicidades' }] : [])]}>
        <TabPanel value="lista">
          <Lista buscaInicial={params.get('busca') ?? ''} podeCadastrar={podeCadastrar} />
        </TabPanel>
        {canMerge && (
          <TabPanel value="duplicidades">
            <Duplicates />
          </TabPanel>
        )}
      </Tabs>
    </>
  );
}

export default function PessoasPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Pessoas />
    </Suspense>
  );
}
