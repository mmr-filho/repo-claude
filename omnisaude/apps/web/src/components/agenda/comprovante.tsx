'use client';

import { MODOS_AGENDA, mascaraTelefone, type ComprovanteAgendamento } from '@omnisaude/shared';
import { FileDown, Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { PrintPortal, printSoon } from '@/components/patients/print-portal';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage, saveBlob } from '@/lib/api';
import { fmtDateTimeTz, formatCns } from '@/lib/format';
import { fmtData, fmtDiaLongo } from './agenda-regras';
import { instrucaoDoHorario } from './agendamentos-regras';

/**
 * O comprovante do agendamento para imprimir (GET /agenda/agendamentos/:id/comprovante): a unidade com o endereço e o
 * telefone, o número, a data, o horário como a pessoa lê (na ficha, "chegar a partir de" o começo do turno e a ficha),
 * o tipo, o profissional com o conselho, a pessoa (nome, CNS, nascimento e prontuário; sem CPF nem telefone: o papel
 * sai da unidade com ela) e as orientações da agenda.
 */
export function ComprovanteImpresso({ c, fuso }: { c: ComprovanteAgendamento; fuso: string }) {
  const profissional = [c.profissional.nome, c.profissional.ocupacao, c.profissional.conselho].filter(Boolean).join(' · ');
  const linha = (rotulo: string, valor: React.ReactNode, destaque = false) => (
    <div className="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-3 border-b border-slate-300 py-1">
      <dt className="font-semibold">{rotulo}</dt>
      <dd className={destaque ? 'text-lg font-bold' : undefined}>{valor}</dd>
    </div>
  );
  return (
    <article className="mx-auto max-w-[180mm] font-sans text-sm text-black">
      <header className="border-b-2 border-black pb-2">
        <p>{c.instituicao}</p>
        <p className="text-base font-semibold">{c.unidade.nome}</p>
        <p>
          CNES {c.unidade.cnes}
          {c.unidade.endereco ? ` · ${c.unidade.endereco}` : ''}
          {c.unidade.telefone ? ` · Telefone ${mascaraTelefone(c.unidade.telefone)}` : ''}
        </p>
      </header>
      <h1 className="mb-2 mt-3 text-xl font-bold">Comprovante de agendamento nº {c.codigo}</h1>
      <dl>
        {linha('Pessoa', c.paciente.nome)}
        {linha('CNS', c.paciente.cns ? formatCns(c.paciente.cns) : 'Não informado')}
        {linha('Nascimento', fmtData(c.paciente.nascimento))}
        {c.paciente.prontuario && linha('Prontuário', c.paciente.prontuario)}
        {linha('Data', fmtDiaLongo(c.data), true)}
        {linha(c.modo === 'ORDEM_CHEGADA' ? 'Chegada' : 'Horário', instrucaoDoHorario(c, fuso), true)}
        {linha('Atendimento', `${c.tipo}${c.encaixe ? ' (encaixe)' : ''} · ${MODOS_AGENDA[c.modo]}`)}
        {linha('Profissional', profissional)}
        {linha('Agenda', `${c.agenda.codigo} · ${c.agenda.nome}`)}
      </dl>
      {c.orientacoes && (
        <section className="mt-3">
          <h2 className="font-semibold">Orientações</h2>
          <p className="whitespace-pre-wrap">{c.orientacoes}</p>
        </section>
      )}
      <p className="mt-4 text-xs">
        Emitido em {fmtDateTimeTz(c.emitidoEm, fuso)} por {c.emitidoPor}.
      </p>
    </article>
  );
}

/**
 * O comprovante: imprimir (busca os dados, monta a área de impressão e chama a impressão do navegador; depois de imprimir,
 * a área sai da página, assim nunca há duas) ou baixar o PDF feito no servidor (?formato=pdf, para guardar ou mandar à
 * pessoa). Cada emissão vai para a trilha de auditoria, por isso só no clique. Devolve as duas funções, o agendamento
 * sendo buscado e a área para pôr na tela.
 */
export function useComprovante() {
  const toast = useToast();
  const fuso = useFuso();
  const [dados, setDados] = useState<ComprovanteAgendamento | null>(null);
  const [carregando, setCarregando] = useState<string | null>(null);
  useEffect(() => {
    if (!dados) return;
    printSoon();
    const limpar = () => setDados(null);
    window.addEventListener('afterprint', limpar, { once: true });
    return () => window.removeEventListener('afterprint', limpar);
  }, [dados]);
  const caminho = (agendamentoId: string) => `/agenda/agendamentos/${encodeURIComponent(agendamentoId)}/comprovante`;
  async function imprimir(agendamentoId: string) {
    setCarregando(agendamentoId);
    try {
      setDados(await api.get<ComprovanteAgendamento>(caminho(agendamentoId)));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCarregando(null);
    }
  }
  async function baixar(agendamentoId: string, codigo?: number) {
    setCarregando(agendamentoId);
    try {
      const { blob, fileName } = await api.download(`${caminho(agendamentoId)}?formato=pdf`);
      saveBlob(blob, fileName ?? `comprovante-agendamento${codigo ? `-${codigo}` : ''}.pdf`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCarregando(null);
    }
  }
  const portal = dados ? (
    <PrintPortal>
      <ComprovanteImpresso c={dados} fuso={fuso} />
    </PrintPortal>
  ) : null;
  return { imprimir, baixar, carregando, portal };
}

/** Os botões do comprovante depois de marcar, remarcar ou encaixar: imprimir agora ou baixar o PDF. */
export function BotoesDoComprovante({ agendamentoId, codigo, comprovante }: { agendamentoId: string; codigo?: number; comprovante: ReturnType<typeof useComprovante> }) {
  const ocupado = comprovante.carregando === agendamentoId;
  return (
    <>
      <Button variant="secondary" disabled={ocupado} onClick={() => void comprovante.baixar(agendamentoId, codigo)}>
        <FileDown className="h-4 w-4" aria-hidden /> Baixar PDF
      </Button>
      <Button variant="secondary" loading={ocupado} onClick={() => void comprovante.imprimir(agendamentoId)}>
        <Printer className="h-4 w-4" aria-hidden /> Imprimir comprovante
      </Button>
    </>
  );
}
