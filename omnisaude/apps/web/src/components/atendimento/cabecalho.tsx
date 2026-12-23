'use client';

import { DESFECHOS_ATENDIMENTO, SITUACOES_EXIBIDAS_ATENDIMENTO, type PainelAtendimento, type RiskColor } from '@omnisaude/shared';
import { AlertTriangle, Ban, ChevronDown, MoreHorizontal } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { forwardRef, useRef } from 'react';
import { Badge, RiskBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatCns } from '@/lib/format';
import { linhaDoResponsavel, marcasDoPainel, rotuloDoAgendamento, rotuloDoTipo, TOM_DA_SITUACAO } from './regras';

/** O sexo como a tela escreve. */
export const rotuloDoSexo = (sexo: string | null | undefined) => (sexo === 'F' ? 'feminino' : sexo === 'M' ? 'masculino' : (sexo ?? ''));

/** A situação exibida como texto no selo (a cor nunca sozinha). */
export function SeloDoAtendimento({ exibida }: { exibida: PainelAtendimento['exibida'] }) {
  return <Badge tone={TOM_DA_SITUACAO[exibida]}>{SITUACOES_EXIBIDAS_ATENDIMENTO[exibida] ?? exibida}</Badge>;
}

/**
 * O cabeçalho do atendimento (PainelAtendimento): a pessoa, o número, o tipo, a situação, o agendamento, o responsável
 * (com acadêmico, o acadêmico e o preceptor), as marcas (registrado depois, importado, chegada desfeita, preceptor
 * trocado) com a dica escrita ao lado e, no cancelado, a faixa com quando, quem e o motivo. O conteúdo clínico (alergias, condições, a
 * classificação) entra quando a tela o tem (o acadêmico que ainda não assumiu vê só isto).
 */
export function CabecalhoDoAtendimento({
  painel,
  dataHora,
  classificacao,
  alergias,
  condicoes,
  triagem,
  semDocumentos,
}: {
  painel: PainelAtendimento;
  dataHora: (v: string | null | undefined) => string;
  classificacao?: RiskColor | null;
  alergias?: { id: string; substance: string }[];
  condicoes?: { id: string; code: string; description: string }[];
  /** A linha da triagem (queixa e sinais), já escrita. */
  triagem?: string | null;
  /** O acadêmico não vê CNS. */
  semDocumentos?: boolean;
}) {
  const marcas = marcasDoPainel(painel, dataHora);
  const agendamento = rotuloDoAgendamento(painel.agendamento);
  const p = painel.paciente;
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold text-slate-900">{p.nome}</h1>
        {classificacao && <RiskBadge color={classificacao} />}
        <SeloDoAtendimento exibida={painel.exibida} />
      </div>
      <p className="text-sm text-slate-700">
        {[`${p.idade} anos`, rotuloDoSexo(p.sexo), !semDocumentos && p.cns ? `CNS ${formatCns(p.cns)}` : null, p.falecidoEm ? 'óbito registrado' : null].filter(Boolean).join(' · ')}
      </p>
      <p className="mt-1 text-sm text-slate-800">
        <span className="font-medium">Atendimento nº {painel.codigo}</span> · {rotuloDoTipo(painel.tipo)} · {painel.unidade.nome} · {dataHora(painel.inicio)}
      </p>
      {agendamento && <p className="text-sm text-slate-700">Agendamento: {agendamento}</p>}
      <p className="text-sm text-slate-700">{linhaDoResponsavel(painel)}</p>
      {painel.encerradoEm && (
        <p className="text-sm text-slate-700">
          Encerrado em {dataHora(painel.encerradoEm)}
          {painel.encerradoPor ? ` por ${painel.encerradoPor.nome}` : ''}
          {painel.desfecho ? ` · ${DESFECHOS_ATENDIMENTO[painel.desfecho]}` : ''}
          {painel.realizadoEm ? ` · realizado em ${dataHora(painel.realizadoEm)}` : ''}
        </p>
      )}
      {marcas.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1" aria-label="Marcas do atendimento">
          {marcas.map((m, i) => (
            // O rótulo com a posição: o mesmo atendimento pode ter duas marcas "Preceptor trocado".
            <li key={`${m.rotulo}-${i}`} className="flex flex-wrap items-baseline gap-2 text-xs text-slate-700">
              <Badge tone={m.tom}>{m.rotulo}</Badge>
              {m.dica && <span>{m.dica}</span>}
            </li>
          ))}
        </ul>
      )}
      {painel.cancelamento && (
        <div role="note" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          <Ban className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>
            <b>Atendimento cancelado</b> em {dataHora(painel.cancelamento.em)}
            {painel.cancelamento.por ? ` por ${painel.cancelamento.por.nome}` : ''}. Motivo: {painel.cancelamento.motivo}
          </p>
        </div>
      )}
      {(alergias?.length ?? 0) + (condicoes?.length ?? 0) > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {alergias?.map((a) => (
            <Badge key={a.id} tone="red">
              <AlertTriangle className="h-3 w-3" aria-hidden /> Alergia: {a.substance}
            </Badge>
          ))}
          {condicoes?.map((c) => (
            <Badge key={c.id} tone="violet">
              {c.code} · {c.description}
            </Badge>
          ))}
        </div>
      )}
      {triagem && (
        <p className="mt-2 text-sm text-slate-800">
          <b>Triagem:</b> {triagem}
        </p>
      )}
    </div>
  );
}

export interface ItemDoMenuMais {
  chave: string;
  rotulo: string;
  /** Por que não vale agora: o item fica no menu, marcado como indisponível, com o motivo escrito. */
  motivo?: string | null;
  onSelect: () => void;
}

const ITEM =
  'flex cursor-pointer select-none flex-col items-start gap-0.5 rounded-md px-3 py-2 text-sm text-slate-800 outline-none data-[highlighted]:bg-brand-50 data-[highlighted]:text-brand-900 data-[highlighted]:ring-2 data-[highlighted]:ring-inset data-[highlighted]:ring-brand-600 aria-disabled:cursor-not-allowed';

/**
 * O menu Mais do atendimento (cancelar, desfazer a chegada, trocar o preceptor). O item que não vale continua no menu,
 * com o motivo (o leitor de tela o lê com o item, marcado como indisponível), em vez de sumir. Teclado: Enter ou espaço
 * abre, as setas andam, Esc fecha e devolve o foco ao botão.
 */
export const MenuMais = forwardRef<HTMLButtonElement, { itens: readonly ItemDoMenuMais[] }>(function MenuMais({ itens }, ref) {
  const abrindo = useRef(false);
  if (!itens.length) return null;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button ref={ref} variant="secondary">
          <MoreHorizontal className="h-4 w-4" aria-hidden /> Mais <ChevronDown className="h-4 w-4" aria-hidden />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="z-30 max-w-[min(22rem,calc(100vw-2rem))] min-w-[14rem] rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
          onCloseAutoFocus={(e) => {
            // O diálogo que abriu leva o foco; ao fechar, ele volta para o botão Mais.
            if (abrindo.current) e.preventDefault();
            abrindo.current = false;
          }}
        >
          {itens.map((i) => (
            <DropdownMenu.Item
              key={i.chave}
              className={ITEM}
              aria-disabled={i.motivo ? true : undefined}
              onSelect={(e) => {
                if (i.motivo) {
                  e.preventDefault();
                  return;
                }
                abrindo.current = true;
                i.onSelect();
              }}
            >
              <span className={i.motivo ? 'font-medium text-slate-600' : 'font-medium'}>{i.rotulo}</span>
              {i.motivo && <span className="text-xs text-slate-700">Não disponível: {i.motivo}</span>}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
});
