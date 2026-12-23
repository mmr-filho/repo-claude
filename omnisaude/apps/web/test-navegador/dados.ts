import { demoFixtures } from '@omnisaude/database';
import { cnsFromBase, completeCpf } from '@omnisaude/shared';
import { TenantsService } from '../../api/src/core/database';
import type { Ambiente, Papel } from './navegador';

/**
 * Os dados que a suíte mostra, criados por ela pela API (como os testes da API), sem depender da hora da carga de
 * demonstração: a agenda da clínica médica do dia todo, as pessoas, as vagas do dia marcadas com o relógio em hoje às
 * 06:00, a falta das 10:00 com o relógio em hoje às 13:00, a lista de espera com um item ofertado, a fila da Validação,
 * o encaminhamento e o modelo de relatório. Só dados sintéticos: os nomes terminam em "Navegador Teste" e os CPFs e
 * CNSs são gerados com dígitos válidos a partir de uma base fictícia.
 */

const CBO_CLINICA = '225125';
const ENDERECO = { cep: '77405070', street: 'Rua da Suíte do Navegador', number: '70', district: 'Setor Central', city: 'Gurupi', uf: 'TO', ibgeCode: '1709500' };
const COTAS_LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];
/** Os sete dias da semana, de 30 em 30 minutos (só o feriado nacional fecha o dia: subirAmbiente recusa rodar nele). */
const todoDia = (inicio: string, fim: string) =>
  [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, inicio, fim, modo: 'HORA_MARCADA', duracaoMin: 30, vagasPorHorario: 1, fichas: null, cotas: COTAS_LIVRES, reservas: [] }));
const SOAP = { kind: 'SOAP', subjective: 'Tosse produtiva há cinco dias', objective: 'Estertores em base direita', codes: [{ system: 'CID10', code: 'J18.9' }] };
const MOTIVO_ENCAMINHAMENTO = 'Dor torácica aos esforços há três meses, sem melhora com o manejo na unidade';

type Corpo = Record<string, unknown>;

/** Um pedido à API com o token do papel; falha com o corpo da resposta quando o estado não é o esperado. */
export async function pedir<T = Corpo>(amb: Ambiente, papel: Papel, metodo: 'get' | 'post' | 'patch' | 'delete', url: string, corpo?: object, esperado?: number): Promise<T> {
  const token = await amb.token(papel);
  const req = amb.t.http()[metodo](url).set('authorization', `Bearer ${token}`);
  const r = corpo === undefined ? await req : await req.send(corpo);
  const ok = esperado ?? (metodo === 'post' ? [200, 201] : [200]);
  if (!(Array.isArray(ok) ? ok : [ok]).includes(r.status)) throw new Error(`${metodo.toUpperCase()} ${url} (${papel}): ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as T;
}

export interface Pessoa {
  id: string;
  nome: string;
}
export interface Agendado {
  id: string;
  hora: string;
  pessoa: Pessoa;
}

export class Dados {
  private seq = 0;
  private usuarios = new Map<string, string>();
  constructor(
    readonly amb: Ambiente,
    /** O prefixo do arquivo nos documentos gerados (um dígito: os arquivos não repetem CPF entre si). */
    private readonly prefixo: number,
  ) {}

  /** O id do usuário da carga (o profissional da agenda, o preceptor). */
  async usuario(chave: string): Promise<string> {
    if (!this.usuarios.has(chave)) {
      const tenants = this.amb.t.app.get(TenantsService);
      const db = await tenants.client((await tenants.resolve(this.amb.t.slug)).id);
      const cpf = demoFixtures.STAFF.find((s) => s.key === chave)!.cpf;
      this.usuarios.set(chave, (await db.user.findUniqueOrThrow({ where: { cpf } })).id);
    }
    return this.usuarios.get(chave)!;
  }

  /** A agenda da clínica médica da médica na UBS Centro, das 07:00 às 18:00 em todos os dias, a partir de hoje. */
  async agenda(nome: string): Promise<{ id: string; nome: string }> {
    const profissionalId = await this.usuario('medica');
    const r = await pedir<{ id: string }>(this.amb, 'gestora', 'post', '/api/agenda/agendas', {
      profissionalId,
      cbo: CBO_CLINICA,
      nome,
      horizonteDias: 30,
      grade: { vigenciaDe: this.amb.hoje, vigenciaAte: null, turnos: todoDia('07:00', '18:00') },
    });
    return { id: r.id, nome };
  }

  /** Uma pessoa sintética: CPF e CNS de dígitos válidos (base fictícia 4797, o prefixo do arquivo e a sequência). */
  async pessoa(nome: string): Promise<Pessoa> {
    this.seq++;
    const n = `${this.prefixo}${String(this.seq).padStart(4, '0')}`;
    const r = await pedir<{ id: string }>(this.amb, 'recepcao', 'post', '/api/patients', {
      name: nome,
      birthDate: '1984-05-17',
      sex: this.seq % 2 ? 'F' : 'M',
      cpf: completeCpf(`4797${n}`),
      cns: cnsFromBase(`279700${n}`),
      motherName: 'Mae Navegador Teste',
      address: ENDERECO,
      confirmNotDuplicate: true,
    });
    return { id: r.id, nome };
  }

  /** Várias pessoas, uma depois da outra ("<nome> Navegador Teste"). */
  async pessoas(nomes: readonly string[]): Promise<Pessoa[]> {
    const out: Pessoa[] = [];
    for (const n of nomes) out.push(await this.pessoa(`${n} Navegador Teste`));
    return out;
  }

  /** Marca a vaga `hora` de hoje com o relógio da agenda em hoje às 06:00 (antes da 1ª vaga do dia, às 07:00). */
  async marcar(agendaId: string, pessoa: Pessoa, hora: string): Promise<Agendado> {
    const r = await this.amb.comRelogio(this.amb.em('06:00'), () =>
      pedir<{ id: string }>(this.amb, 'recepcao', 'post', '/api/agenda/agendamentos', { agendaId, pacienteId: pessoa.id, inicio: this.amb.em(hora).toISOString(), tipo: 'PRIMEIRA_CONSULTA' }),
    );
    return { id: r.id, hora, pessoa };
  }

  /** A falta lançada com o relógio fixo (hoje às 13:00, depois da vaga). */
  async falta(a: Agendado): Promise<void> {
    await pedir(this.amb, 'recepcao', 'post', `/api/agenda/agendamentos/${a.id}/falta`, {});
  }

  /** A chegada (abre o atendimento ligado ao agendamento); devolve o id do atendimento. */
  async chegada(a: Agendado): Promise<string> {
    const r = await pedir<{ atendimentoId: string }>(this.amb, 'recepcao', 'post', `/api/agenda/agendamentos/${a.id}/chegada`, {});
    return r.atendimentoId;
  }

  /** O cancelamento a pedido, por telefone; a vaga ainda futura é ofertada ao primeiro da lista de espera. */
  async cancelar(a: Agendado): Promise<{ ofertadaA: { id: string } | null }> {
    return pedir(this.amb, 'recepcao', 'post', `/api/agenda/agendamentos/${a.id}/cancelar`, { motivo: 'A pessoa pediu para desmarcar', canal: 'TELEFONE' });
  }

  async naEspera(pessoa: Pessoa, prioridade: number): Promise<string> {
    const r = await pedir<{ id: string }>(this.amb, 'recepcao', 'post', '/api/agenda/lista-espera', { pacienteId: pessoa.id, cbo: CBO_CLINICA, prioridade, motivo: 'Aguarda a primeira consulta' });
    return r.id;
  }

  /** O atendimento avulso aberto pela recepção (check-in sem agendamento). */
  async avulso(pessoa: Pessoa): Promise<string> {
    const r = await pedir<{ id: string }>(this.amb, 'recepcao', 'post', '/api/reception/check-in', { patientId: pessoa.id, kind: 'AMBULATORIAL', semAgendamento: true });
    return r.id;
  }

  /** A acadêmica assume o atendimento (a médica de preceptora), registra o SOAP e envia: entra na fila da Validação. */
  async paraValidacao(atendimentoId: string): Promise<string> {
    await pedir(this.amb, 'academica', 'post', `/api/atendimento/encounters/${atendimentoId}/academico`, { preceptorId: await this.usuario('medica') });
    const nota = await pedir<{ id: string }>(this.amb, 'academica', 'post', `/api/clinical/encounters/${atendimentoId}/notes`, SOAP);
    await pedir(this.amb, 'academica', 'patch', `/api/clinical/notes/${nota.id}`, { assessment: 'Pneumonia adquirida na comunidade' });
    await pedir(this.amb, 'academica', 'post', `/api/atendimento/notes/${nota.id}/enviar`, {});
    return nota.id;
  }

  /** Um destino externo (sem agenda): o encaminhamento fica aguardando vaga. */
  async destinoExterno(): Promise<string> {
    const r = await pedir<{ id: string }>(this.amb, 'gestora', 'post', '/api/encaminhamentos/destinos', { codigo: 'SERVICO_EXTERNO_NAVEGADOR', nome: 'Cardiologia externa da suíte', tipo: 'SERVICO', via: 'EXTERNO' });
    return r.id;
  }

  /** O encaminhamento da médica a partir do atendimento aberto; devolve o id e o protocolo. */
  async encaminhar(atendimentoId: string, destinoId: string): Promise<{ id: string; protocolo: string }> {
    const r = await pedir<{ encaminhamento: { id: string; protocolo: string } }>(this.amb, 'medica', 'post', '/api/encaminhamentos', { atendimentoId, destinoId, motivo: MOTIVO_ENCAMINHAMENTO, prioridade: 'VERDE' });
    return r.encaminhamento;
  }

  /** Um modelo de relatório da gestora (os agendamentos de hoje). */
  async modelo(nome: string): Promise<string> {
    const especificacao = {
      v: 1,
      fonte: 'agendamentos',
      periodo: { tipo: 'absoluto', de: this.amb.hoje, ate: this.amb.hoje },
      colunas: [{ campo: 'data_agendada' }, { campo: 'hora_inicial' }, { campo: 'paciente' }, { campo: 'situacao' }],
      ordenacao: [{ campo: 'data_hora_agendada' }],
    };
    const r = await pedir<{ id: string }>(this.amb, 'gestora', 'post', '/api/relatorios/modelos', { nome, especificacao });
    return r.id;
  }

  /** O AG02 de hoje rodado pela API: entra no histórico de quem rodou. */
  async ag02(papel: Papel): Promise<void> {
    await pedir(this.amb, papel, 'post', '/api/relatorios/fixos/AG02/executar', { valores: { periodo: { de: this.amb.hoje, ate: this.amb.hoje } } });
  }
}

/** O que a matriz de acessibilidade mostra. */
export interface DadosDaMatriz {
  agenda: { id: string; nome: string };
  /** A pessoa da busca em /pessoas e da ficha em /paciente. */
  ficha: Pessoa;
  /** O agendado futuro (14:00): Remarcar e Cancelar. */
  futuro: Agendado;
  /** O atendimento aberto pela chegada das 10:30 (painel da médica). */
  atendimentoId: string;
  encaminhamento: { id: string; protocolo: string };
}

/**
 * A matriz: as vagas de hoje às 10:00 (falta), 10:30 (chegou), 11:00 (a chegar) e 14:00 (futura); a lista de espera com
 * um item aguardando e outro ofertado (o cancelamento das 15:00); dois registros na fila da Validação; um
 * encaminhamento aguardando vaga; um modelo de relatório e o AG02 no histórico da gestora.
 */
export async function dadosDaMatriz(amb: Ambiente): Promise<DadosDaMatriz> {
  const d = new Dados(amb, 1);
  const agenda = await d.agenda('Clínica médica da suíte do navegador');
  const [ana, bento, celia, davi, elisa, fabio, gina, heitor, iris, jonas] = await d.pessoas(['Ana', 'Bento', 'Celia', 'Davi', 'Elisa', 'Fabio', 'Gina', 'Heitor', 'Iris', 'Jonas']);
  const dez = await d.marcar(agenda.id, ana!, '10:00');
  const dezEMeia = await d.marcar(agenda.id, bento!, '10:30');
  await d.marcar(agenda.id, celia!, '11:00');
  const futuro = await d.marcar(agenda.id, davi!, '14:00');
  const quinze = await d.marcar(agenda.id, elisa!, '15:00');
  await d.falta(dez);
  const atendimentoId = await d.chegada(dezEMeia);
  // A lista de espera: o de prioridade maior recebe a oferta da vaga das 15:00; o outro fica aguardando.
  await d.naEspera(fabio!, 8);
  await d.naEspera(gina!, 2);
  const oferta = await d.cancelar(quinze);
  if (!oferta.ofertadaA) throw new Error('O cancelamento das 15:00 não ofertou a vaga à lista de espera');
  // A fila da Validação da médica: dois registros da acadêmica.
  await d.paraValidacao(await d.avulso(heitor!));
  await d.paraValidacao(await d.avulso(iris!));
  const encaminhamento = await d.encaminhar(await d.avulso(jonas!), await d.destinoExterno());
  await d.modelo('Agendamentos de hoje da suíte');
  await d.ag02('gestora');
  return { agenda, ficha: ana!, futuro, atendimentoId, encaminhamento };
}
