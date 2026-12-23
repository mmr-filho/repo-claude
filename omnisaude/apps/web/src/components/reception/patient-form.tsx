'use client';

import {
  ESCOLARIDADE,
  RACA_COR,
  SISTEMA_LEGADO,
  SITUACAO_TRABALHO,
  UFS,
  VINCULO_RESPONSAVEL,
  codeIn,
  mascaraCep,
  mascaraCns,
  mascaraCpf,
  mascaraNis,
  mascaraTelefone,
  NACIONALIDADE_BRASILEIRA,
  onlyDigits,
} from '@omnisaude/shared';
import { Camera, FileText, IdCard, ScanSearch, Upload } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PersonStatusBadges } from '@/components/patients/patient-search';
import {
  conferirAoDigitar,
  conflitoDeDuplicidade,
  criterioDeDuplicidade,
  EMPTY_PATIENT,
  errosDaApi,
  errosDeDuplicidade,
  idDoCampo,
  menorDeIdade,
  ORDEM_CAMPOS,
  toPatientPayload,
  validarPessoa,
  type CampoPessoa,
  type Duplicate,
  type ErrosPessoa,
  type PatientFormValues,
} from '@/components/patients/pessoa-regras';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, ApiError, errorMessage } from '@/lib/api';
import { fmtDate, formatCns, todayIso } from '@/lib/format';
import { fileToPhoto, isNative, takeNativePhoto, type Photo } from '@/lib/native';
import type { PatientSummary } from '@/lib/types';
import { WebcamDialog } from './camera-capture';

export { EMPTY_PATIENT, toPatientPayload, type PatientFormValues };

interface Citizen {
  cpf?: string;
  cns: string[];
  name: string;
  socialName?: string;
  motherName?: string;
  fatherName?: string;
  birthDate?: string;
  sex?: 'M' | 'F' | 'I';
  phones: string[];
  email?: string;
  address?: { line?: string; district?: string; city?: string; ibgeCode?: string; state?: string; postalCode?: string };
}

interface OcrResult {
  source: 'IA' | 'TEXTO';
  extracted: {
    docType: string;
    fullName: string | null;
    motherName: string | null;
    fatherName: string | null;
    birthDate: string | null;
    cpf: string | null;
    cns: string | null;
    rg: string | null;
    sex: 'M' | 'F' | null;
    confidence: number;
  };
  issues: { field: string; severity: 'erro' | 'aviso'; message: string }[];
  valid: boolean;
  cadsus: { found: true; citizen: Citizen; localMatches: Duplicate[] } | { found: false } | { error: string } | null;
  localMatches: Duplicate[];
  divergences: string[];
}

const DOC_LABEL: Record<string, string> = { RG: 'RG', CNH: 'CNH', CERTIDAO_NASCIMENTO: 'Certidão de nascimento', CARTAO_SUS: 'Cartão SUS', OUTRO: 'Documento' };

/** Rótulo de cada campo no resumo de erros do formulário. */
const ROTULO: Partial<Record<CampoPessoa, string>> = {
  name: 'Nome completo',
  socialName: 'Nome social',
  birthDate: 'Data de nascimento',
  sex: 'Sexo',
  etnia: 'Etnia',
  nationality: 'Nacionalidade',
  cpf: 'CPF',
  cns: 'CNS',
  motherName: 'Nome da mãe',
  fatherName: 'Nome do pai',
  phone: 'Telefone celular',
  landlinePhone: 'Telefone fixo',
  messagePhone: 'Telefone de recado',
  messageContact: 'Falar com',
  email: 'E-mail',
  guardianName: 'Nome do responsável',
  guardianCpf: 'CPF do responsável',
  guardianRelationship: 'Vínculo do responsável',
  nis: 'NIS / PIS',
  birthIbgeCode: 'Município de nascimento',
  occupationCbo: 'Ocupação (CBO)',
  cep: 'CEP',
  ibgeCode: 'Código IBGE do município',
  referencePoint: 'Ponto de referência',
  legacyCode: 'Código no sistema anterior',
};

/** Conferência de duplicidade enquanto digita (POST /patients/duplicates), com espera curta entre as teclas. */
function useDuplicidade(values: PatientFormValues, excludeId?: string) {
  const criterio = criterioDeDuplicidade(values);
  const chave = criterio?.chave ?? null;
  const [estado, setEstado] = useState<{ chave: string | null; lista: Duplicate[]; conferindo: boolean }>({ chave: null, lista: [], conferindo: false });
  useEffect(() => {
    if (!chave) return;
    const ctrl = new AbortController();
    setEstado((e) => ({ ...e, conferindo: true }));
    const t = setTimeout(async () => {
      try {
        const lista = await api.post<Duplicate[]>('/patients/duplicates', { ...JSON.parse(chave), ...(excludeId ? { excludeId } : {}) }, { signal: ctrl.signal });
        setEstado({ chave, lista, conferindo: false });
      } catch {
        // Conferência de apoio: se falhar, o salvar confere de novo.
        if (!ctrl.signal.aborted) setEstado((e) => ({ ...e, conferindo: false }));
      }
    }, 500);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [chave, excludeId]);
  return { lista: chave && estado.chave === chave ? estado.lista : [], conferindo: !!chave && estado.conferindo };
}

export type PatientForm = ReturnType<typeof usePatientForm>;

/**
 * Estado do formulário da pessoa: valores, erros no próprio campo (ao sair do campo, enquanto digita o documento
 * completo e ao salvar), erros devolvidos pela API (valem até o campo mudar), a duplicidade conferida enquanto digita e
 * o foco levado ao primeiro campo com erro.
 */
export function usePatientForm(initial: PatientFormValues, opts: { excludeId?: string; prefixo?: string } = {}) {
  const prefixo = opts.prefixo ?? 'pf';
  const [values, setValues] = useState<PatientFormValues>(initial);
  const [tocados, setTocados] = useState<ReadonlySet<CampoPessoa>>(new Set());
  const [enviado, setEnviado] = useState(false);
  const [doServidor, setDoServidor] = useState<{ erros: ErrosPessoa; valores: PatientFormValues } | null>(null);
  const [geral, setGeral] = useState<string | null>(null);
  const hoje = todayIso();
  const locais = useMemo(() => validarPessoa(values, hoje), [values, hoje]);
  const duplicidade = useDuplicidade(values, opts.excludeId);
  const deDuplicidade = useMemo(() => errosDeDuplicidade(duplicidade.lista), [duplicidade.lista]);

  const erros = useMemo(() => {
    const e: ErrosPessoa = {};
    for (const c of ORDEM_CAMPOS) {
      // O erro da API vale enquanto o campo continua com o valor que foi enviado.
      const servidor = doServidor && doServidor.valores[c] === values[c] ? doServidor.erros[c] : undefined;
      const local = enviado || tocados.has(c) || conferirAoDigitar(c, values) ? locais[c] : undefined;
      const msg = servidor ?? local ?? deDuplicidade[c];
      if (msg) e[c] = msg;
    }
    return e;
  }, [doServidor, values, enviado, tocados, locais, deDuplicidade]);

  const focar = (c: CampoPessoa) => document.getElementById(idDoCampo(c, prefixo))?.focus();

  return {
    prefixo,
    values,
    erros,
    geral,
    duplicidade,
    set: setValues,
    tocar: (c: CampoPessoa) => setTocados((s) => (s.has(c) ? s : new Set(s).add(c))),
    focar,
    /** Antes de enviar: mostra todos os erros e leva o foco ao primeiro. */
    validarTudo(): boolean {
      setEnviado(true);
      setGeral(null);
      const primeiro = ORDEM_CAMPOS.find((c) => locais[c] || deDuplicidade[c]);
      if (primeiro) {
        focar(primeiro);
        return false;
      }
      return true;
    },
    /** Erro da API no campo certo (ou na mensagem geral); o foco vai ao primeiro campo com erro. */
    aplicarErro(err: unknown) {
      const { campos, geral: msg } = errosDaApi(err);
      setDoServidor({ erros: campos, valores: values });
      setGeral(msg);
      const primeiro = ORDEM_CAMPOS.find((c) => campos[c]);
      if (primeiro) focar(primeiro);
    },
    setGeral,
    reset(v: PatientFormValues = EMPTY_PATIENT) {
      setValues(v);
      setTocados(new Set());
      setEnviado(false);
      setDoServidor(null);
      setGeral(null);
    },
  };
}

/** Resumo dos erros no alto do formulário, com atalho para cada campo (anunciado ao leitor de tela). */
function ResumoDeErros({ form }: { form: PatientForm }) {
  const campos = ORDEM_CAMPOS.filter((c) => form.erros[c]);
  if (!form.geral && campos.length === 0) return null;
  return (
    <Alert tone="error" title={campos.length ? `Confira ${campos.length === 1 ? 'o campo destacado' : `os ${campos.length} campos destacados`}` : 'Não foi possível salvar'}>
      {form.geral && <p>{form.geral}</p>}
      {campos.length > 0 && (
        <ul className="mt-1 list-inside list-disc">
          {campos.map((c) => (
            <li key={c}>
              <button type="button" className="min-h-6 text-left underline underline-offset-2" onClick={() => form.focar(c)}>
                {ROTULO[c] ?? c}: {form.erros[c]}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Alert>
  );
}

interface CepResult {
  cep: string;
  street: string | null;
  district: string | null;
  city: string | null;
  uf: string | null;
  ibgeCode: string | null;
}

function Secao({ titulo, descricao, children }: { titulo: string; descricao?: React.ReactNode; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm font-semibold text-slate-800">{titulo}</legend>
      {descricao && <div className="mb-3 text-xs text-slate-600">{descricao}</div>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </fieldset>
  );
}

/**
 * Campos do cadastro da pessoa (novo cadastro e edição), com máscara, mensagem no campo e obrigatórios marcados.
 * `aviso` aparece logo depois da identificação, perto de onde se digita o nome, o nascimento e os documentos.
 */
export function PatientFields({ form, aviso }: { form: PatientForm; aviso?: React.ReactNode }) {
  const { values, erros, prefixo } = form;
  const id = (c: CampoPessoa) => idDoCampo(c, prefixo);
  const set = <K extends keyof PatientFormValues>(k: K, val: PatientFormValues[K]) => form.set((v) => ({ ...v, [k]: val }));
  // Texto com máscara: o campo guarda o que aparece; o envio tira a máscara.
  const texto = (c: CampoPessoa, mascara?: (s: string) => string) => ({
    id: id(c),
    value: values[c] as string,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(c, (mascara ? mascara(e.target.value) : e.target.value) as never),
    onBlur: () => form.tocar(c),
  });
  const [cepStatus, setCepStatus] = useState<string | null>(null);
  const lastCep = useRef('');
  // Busca o endereço quando o CEP fica completo (ViaCEP via API); número e complemento continuam com o usuário.
  const cepDigits = onlyDigits(values.cep);
  useEffect(() => {
    if (cepDigits.length !== 8 || cepDigits === lastCep.current) return;
    lastCep.current = cepDigits;
    let cancelled = false;
    setCepStatus('Buscando endereço…');
    api
      .get<CepResult>(`/patients/cep/${cepDigits}`)
      .then((r) => {
        if (cancelled) return;
        form.set((v) => ({ ...v, street: r.street ?? v.street, district: r.district ?? v.district, city: r.city ?? v.city, uf: r.uf ?? v.uf, ibgeCode: r.ibgeCode ?? v.ibgeCode }));
        setCepStatus(`Endereço de ${`${r.city ?? ''}${r.uf ? `/${r.uf}` : ''}`.trim() || 'CEP encontrado'} preenchido`);
      })
      .catch((err) => {
        if (!cancelled) setCepStatus(err instanceof ApiError && err.status === 404 ? 'CEP não encontrado: preencha o endereço' : 'Sem consulta de CEP agora: preencha o endereço');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cepDigits]);
  const estrangeira = values.nationality !== NACIONALIDADE_BRASILEIRA;
  const menor = menorDeIdade(values.birthDate);

  return (
    <div className="grid gap-6">
      <RequiredLegend />
      <Secao titulo="Identificação">
        <Field label="Nome completo (civil)" htmlFor={id('name')} className="sm:col-span-2" required error={erros.name}>
          <Input {...texto('name')} autoComplete="off" maxLength={150} />
        </Field>
        <Field label="Nome social" htmlFor={id('socialName')} hint="Usado no atendimento e no painel" error={erros.socialName}>
          <Input {...texto('socialName')} autoComplete="off" maxLength={150} />
        </Field>
        <Field label="Data de nascimento" htmlFor={id('birthDate')} required error={erros.birthDate}>
          <Input {...texto('birthDate')} type="date" max={todayIso()} />
        </Field>
        <Field label="Sexo" htmlFor={id('sex')} required error={erros.sex}>
          <Select id={id('sex')} value={values.sex} onChange={(e) => set('sex', e.target.value as PatientFormValues['sex'])} onBlur={() => form.tocar('sex')}>
            <option value="">Selecione</option>
            <option value="F">Feminino</option>
            <option value="M">Masculino</option>
          </Select>
        </Field>
        <Field label="Raça/cor" htmlFor={id('racaCor')}>
          <Select id={id('racaCor')} value={values.racaCor} onChange={(e) => set('racaCor', e.target.value)}>
            {Object.entries(RACA_COR).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        {values.racaCor === '05' && (
          <Field label="Etnia (código)" htmlFor={id('etnia')} hint="4 dígitos da tabela de etnias indígenas do SUS" error={erros.etnia}>
            <Input {...texto('etnia', (s) => onlyDigits(s).slice(0, 4))} inputMode="numeric" placeholder="0000" />
          </Field>
        )}
        <Field label="Nacionalidade" htmlFor={`${id('nationality')}-tipo`}>
          <Select id={`${id('nationality')}-tipo`} value={estrangeira ? 'OUTRA' : NACIONALIDADE_BRASILEIRA} onChange={(e) => set('nationality', e.target.value === 'OUTRA' ? '' : NACIONALIDADE_BRASILEIRA)}>
            <option value={NACIONALIDADE_BRASILEIRA}>Brasileira</option>
            <option value="OUTRA">Estrangeira</option>
          </Select>
        </Field>
        {estrangeira && (
          <Field label="Código da nacionalidade" htmlFor={id('nationality')} hint="3 dígitos da tabela de nacionalidades do SUS (BPA)" required error={erros.nationality}>
            <Input {...texto('nationality', (s) => onlyDigits(s).slice(0, 3))} inputMode="numeric" placeholder="000" />
          </Field>
        )}
        <Field label="CPF" htmlFor={id('cpf')} error={erros.cpf}>
          <Input {...texto('cpf', mascaraCpf)} inputMode="numeric" placeholder="000.000.000-00" autoComplete="off" />
        </Field>
        <Field label="CNS (Cartão SUS)" htmlFor={id('cns')} error={erros.cns}>
          <Input {...texto('cns', mascaraCns)} inputMode="numeric" placeholder="000 0000 0000 0000" autoComplete="off" />
        </Field>
        <Field label="Nome da mãe" htmlFor={id('motherName')} error={erros.motherName}>
          <Input {...texto('motherName')} autoComplete="off" maxLength={150} />
        </Field>
        <Field label="Nome do pai" htmlFor={id('fatherName')} error={erros.fatherName}>
          <Input {...texto('fatherName')} autoComplete="off" maxLength={150} />
        </Field>
      </Secao>
      {aviso}

      <Secao titulo="Contato">
        <Field label="Telefone celular" htmlFor={id('phone')} error={erros.phone}>
          <Input {...texto('phone', mascaraTelefone)} type="tel" inputMode="tel" placeholder="(00) 00000-0000" autoComplete="off" />
        </Field>
        <Field label="Telefone fixo" htmlFor={id('landlinePhone')} error={erros.landlinePhone}>
          <Input {...texto('landlinePhone', mascaraTelefone)} type="tel" inputMode="tel" placeholder="(00) 0000-0000" autoComplete="off" />
        </Field>
        <Field label="E-mail" htmlFor={id('email')} error={erros.email}>
          <Input {...texto('email')} type="email" autoComplete="off" />
        </Field>
        <Field label="Telefone de recado" htmlFor={id('messagePhone')} error={erros.messagePhone}>
          <Input {...texto('messagePhone', mascaraTelefone)} type="tel" inputMode="tel" placeholder="(00) 00000-0000" autoComplete="off" />
        </Field>
        <Field label="Falar com (recado)" htmlFor={id('messageContact')} hint="Quem atende o telefone de recado" error={erros.messageContact}>
          <Input {...texto('messageContact')} autoComplete="off" maxLength={80} />
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2 lg:col-span-3">
          <input type="checkbox" className="h-5 w-5" checked={values.whatsappOptIn} onChange={(e) => set('whatsappOptIn', e.target.checked)} />
          Aceita receber confirmações de consulta e lembretes de medicação pelo WhatsApp (no celular)
        </label>
      </Secao>

      <Secao
        titulo="Responsável legal"
        descricao={
          menor ? (
            <Alert tone="info" className="py-2">
              Pessoa menor de 18 anos: informe o responsável legal.
            </Alert>
          ) : (
            'Para menor de idade ou pessoa incapaz. Ao começar a preencher, o nome e o vínculo passam a ser pedidos.'
          )
        }
      >
        <Field label="Nome do responsável" htmlFor={id('guardianName')} required={!!(values.guardianName || values.guardianCpf || values.guardianRelationship)} error={erros.guardianName}>
          <Input {...texto('guardianName')} autoComplete="off" maxLength={150} />
        </Field>
        <Field label="CPF do responsável" htmlFor={id('guardianCpf')} error={erros.guardianCpf}>
          <Input {...texto('guardianCpf', mascaraCpf)} inputMode="numeric" placeholder="000.000.000-00" autoComplete="off" />
        </Field>
        <Field label="Vínculo com a pessoa" htmlFor={id('guardianRelationship')} required={!!(values.guardianName || values.guardianCpf || values.guardianRelationship)} error={erros.guardianRelationship}>
          <Select id={id('guardianRelationship')} value={values.guardianRelationship} onChange={(e) => set('guardianRelationship', e.target.value)} onBlur={() => form.tocar('guardianRelationship')}>
            <option value="">Selecione</option>
            {Object.entries(VINCULO_RESPONSAVEL).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
      </Secao>

      <Secao titulo="Documentos">
        <Field label="RG" htmlFor={id('rg')} error={erros.rg}>
          <Input {...texto('rg')} maxLength={20} />
        </Field>
        <Field label="Órgão emissor" htmlFor={id('rgIssuer')} error={erros.rgIssuer}>
          <Input {...texto('rgIssuer')} placeholder="SSP" maxLength={20} />
        </Field>
        <Field label="UF do RG" htmlFor={id('rgUf')}>
          <Select id={id('rgUf')} value={values.rgUf} onChange={(e) => set('rgUf', e.target.value)}>
            <option value="">—</option>
            {UFS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="NIS / PIS" htmlFor={id('nis')} hint="11 dígitos (Bolsa Família e benefícios)" error={erros.nis}>
          <Input {...texto('nis', mascaraNis)} inputMode="numeric" placeholder="000.00000.00-0" />
        </Field>
        <Field label="Município de nascimento (IBGE)" htmlFor={id('birthIbgeCode')} hint="Código de 7 dígitos" error={erros.birthIbgeCode}>
          <Input {...texto('birthIbgeCode', (s) => onlyDigits(s).slice(0, 7))} inputMode="numeric" />
        </Field>
      </Secao>

      <Secao titulo="Dados sociais">
        <Field label="Escolaridade" htmlFor={id('education')}>
          <Select id={id('education')} value={values.education} onChange={(e) => set('education', e.target.value)}>
            <option value="">Não informada</option>
            {codeIn(ESCOLARIDADE).map((k) => (
              <option key={k} value={k}>
                {ESCOLARIDADE[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Situação no mercado de trabalho" htmlFor={id('workSituation')}>
          <Select id={id('workSituation')} value={values.workSituation} onChange={(e) => set('workSituation', e.target.value)}>
            <option value="">Não informada</option>
            {codeIn(SITUACAO_TRABALHO).map((k) => (
              <option key={k} value={k}>
                {SITUACAO_TRABALHO[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Ocupação (CBO)" htmlFor={id('occupationCbo')} hint="6 dígitos" error={erros.occupationCbo}>
          <Input {...texto('occupationCbo', (s) => onlyDigits(s).slice(0, 6))} inputMode="numeric" />
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2 lg:col-span-3">
          <input type="checkbox" className="h-5 w-5" checked={values.homeless} onChange={(e) => set('homeless', e.target.checked)} />
          Pessoa em situação de rua
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2 lg:col-span-3">
          <input type="checkbox" className="h-5 w-5" checked={values.bolsaFamilia} onChange={(e) => set('bolsaFamilia', e.target.checked)} />
          Família beneficiária do Bolsa Família (condicionalidades de saúde)
        </label>
      </Secao>

      <Secao titulo="Endereço">
        <Field label="CEP" htmlFor={id('cep')} hint={cepStatus ?? 'Preenche o endereço automaticamente'} error={erros.cep}>
          <Input {...texto('cep', mascaraCep)} inputMode="numeric" placeholder="00000-000" autoComplete="off" />
        </Field>
        <p className="sr-only" role="status">
          {cepStatus ?? ''}
        </p>
        <Field label="Logradouro" htmlFor={id('street')} className="lg:col-span-2" error={erros.street}>
          <Input {...texto('street')} maxLength={150} />
        </Field>
        <Field label="Número" htmlFor={id('number')} error={erros.number}>
          <Input {...texto('number')} maxLength={20} />
        </Field>
        <Field label="Complemento" htmlFor={id('complement')} error={erros.complement}>
          <Input {...texto('complement')} maxLength={100} />
        </Field>
        <Field label="Bairro" htmlFor={id('district')} error={erros.district}>
          <Input {...texto('district')} maxLength={100} />
        </Field>
        <Field label="Município" htmlFor={id('city')} error={erros.city}>
          <Input {...texto('city')} maxLength={100} />
        </Field>
        <Field label="UF" htmlFor={id('uf')}>
          <Select id={id('uf')} value={values.uf} onChange={(e) => set('uf', e.target.value)}>
            <option value="">—</option>
            {UFS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Código IBGE do município" htmlFor={id('ibgeCode')} error={erros.ibgeCode}>
          <Input {...texto('ibgeCode', (s) => onlyDigits(s).slice(0, 7))} inputMode="numeric" />
        </Field>
        <Field label="Ponto de referência" htmlFor={id('referencePoint')} className="sm:col-span-2 lg:col-span-3" hint="Como chegar: perto de quê, cor da casa" error={erros.referencePoint}>
          <Input {...texto('referencePoint')} maxLength={200} />
        </Field>
      </Secao>

      <Secao titulo="Sistema anterior" descricao="Código da pessoa no sistema usado antes (o número do cadastro ou do prontuário antigo): a busca acha por ele, e a migração dos dados não duplica o cadastro.">
        <Field label="Código no sistema anterior" htmlFor={id('legacyCode')} error={erros.legacyCode}>
          <Input {...texto('legacyCode')} maxLength={40} autoComplete="off" />
        </Field>
        <Field label="Sistema" htmlFor={id('legacySource')}>
          <Select id={id('legacySource')} value={values.legacySource} onChange={(e) => set('legacySource', e.target.value)}>
            {Object.entries(SISTEMA_LEGADO).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
      </Secao>
    </div>
  );
}

/** Aviso de cadastro parecido enquanto digita, com atalho para o cadastro existente. */
function AvisoDuplicidade({ lista, onPick, pickLabel }: { lista: Duplicate[]; onPick?: (p: Duplicate) => void; pickLabel?: string }) {
  const documento = lista.some((d) => d.reason !== 'NOME_NASCIMENTO');
  // A região anunciada fica sempre na página (o leitor de tela só lê o que muda numa região que já existia); vazia,
  // sai do fluxo e não abre espaço no formulário.
  return (
    <div role="status" className={lista.length ? undefined : 'sr-only'}>
      {lista.length > 0 && (
        <Alert tone={documento ? 'error' : 'warn'} title={documento ? 'Este documento já está em outro cadastro' : 'Já existe cadastro com o mesmo nome e data de nascimento'}>
          <DuplicateList list={lista} onPick={onPick} pickLabel={pickLabel} />
        </Alert>
      )}
    </div>
  );
}

/** Novo cadastro com leitura de documento (OCR/IA), conferência no CADSUS e checagem de duplicidade. */
export function NewPatientForm({ onCreated, submitLabel = 'Cadastrar pessoa' }: { onCreated: (p: PatientSummary) => void; submitLabel?: string }) {
  const toast = useToast();
  const form = usePatientForm(EMPTY_PATIENT);
  const [ocr, setOcr] = useState<OcrResult | null>(null);
  const [reading, setReading] = useState(false);
  const [webcam, setWebcam] = useState(false);
  const [ocrText, setOcrText] = useState('');
  const [textOpen, setTextOpen] = useState(false);
  const [cadsus, setCadsus] = useState<Citizen | null>(null);
  const [cadsusMsg, setCadsusMsg] = useState<string | null>(null);
  const [cadsusValidated, setCadsusValidated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dupes, setDupes] = useState<{ list: Duplicate[]; needsConfirmation: boolean } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const values = form.values;

  function applyExtraction(r: OcrResult) {
    const x = r.extracted;
    form.set((v) => ({
      ...v,
      name: x.fullName ?? v.name,
      motherName: x.motherName ?? v.motherName,
      fatherName: x.fatherName ?? v.fatherName,
      birthDate: x.birthDate ?? v.birthDate,
      cpf: x.cpf ? mascaraCpf(x.cpf) : v.cpf,
      cns: x.cns ? mascaraCns(x.cns) : v.cns,
      sex: x.sex ?? v.sex,
    }));
    if (r.cadsus && 'found' in r.cadsus && r.cadsus.found) setCadsus(r.cadsus.citizen);
  }

  async function readDocument(body: { image?: string; mediaType?: string; text?: string }) {
    setReading(true);
    try {
      const r = await api.post<OcrResult>('/integrations/ocr', body);
      setOcr(r);
      applyExtraction(r);
      toast.success(`${DOC_LABEL[r.extracted.docType] ?? 'Documento'} lido: confira os campos preenchidos.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setReading(false);
    }
  }

  const sendPhoto = (p: Photo) => readDocument({ image: p.base64, mediaType: p.mediaType });

  async function photoButton() {
    if (isNative()) {
      try {
        const p = await takeNativePhoto();
        if (p) await sendPhoto(p);
      } catch (err) {
        toast.error(errorMessage(err));
      }
    } else setWebcam(true);
  }

  async function lookupCadsus() {
    const cpf = onlyDigits(values.cpf);
    const cns = onlyDigits(values.cns);
    const q = cpf ? `cpf=${cpf}` : cns ? `cns=${cns}` : null;
    if (!q) {
      setCadsusMsg('Informe CPF ou CNS para consultar o CADSUS.');
      return;
    }
    setCadsusMsg(null);
    try {
      const r = await api.get<{ found: boolean; citizen?: Citizen; localMatches?: Duplicate[] }>(`/integrations/cadsus?${q}`);
      if (!r.found) setCadsusMsg('Cidadão não encontrado no CADSUS.');
      else {
        setCadsus(r.citizen!);
        if (r.localMatches?.length) setDupes({ list: r.localMatches, needsConfirmation: false });
      }
    } catch (err) {
      setCadsusMsg(errorMessage(err));
    }
  }

  function fillFromCadsus(c: Citizen) {
    form.set((v) => ({
      ...v,
      name: c.name ?? v.name,
      socialName: c.socialName ?? v.socialName,
      motherName: c.motherName ?? v.motherName,
      fatherName: c.fatherName ?? v.fatherName,
      birthDate: c.birthDate ?? v.birthDate,
      sex: c.sex === 'M' || c.sex === 'F' ? c.sex : v.sex,
      cpf: c.cpf ? mascaraCpf(c.cpf) : v.cpf,
      cns: c.cns[0] ? mascaraCns(c.cns[0]) : v.cns,
      phone: c.phones[0] ? mascaraTelefone(c.phones[0].replace(/^\+?55(?=\d{10,11}$)/, '')) : v.phone,
      email: c.email ?? v.email,
      cep: c.address?.postalCode ? mascaraCep(c.address.postalCode) : v.cep,
      street: c.address?.line ?? v.street,
      district: c.address?.district ?? v.district,
      ibgeCode: c.address?.ibgeCode ?? v.ibgeCode,
    }));
    setCadsusValidated(true);
    toast.info('Dados do CADSUS aplicados ao formulário.');
  }

  async function save(confirmNotDuplicate = false) {
    if (!form.validarTudo()) return;
    setSaving(true);
    try {
      const created = await api.post<PatientSummary>('/patients', { ...toPatientPayload(values), confirmNotDuplicate, cadsusValidated });
      toast.success(`${created.name}: cadastro criado.`);
      form.reset();
      setOcr(null);
      setCadsus(null);
      setDupes(null);
      setCadsusValidated(false);
      onCreated(created);
    } catch (err) {
      const dup = conflitoDeDuplicidade(err);
      if (dup) setDupes(dup);
      else form.aplicarErro(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader
          title="Leitura de documento"
          description="RG, CNH, certidão de nascimento ou Cartão SUS: os campos são preenchidos automaticamente e conferidos com o CADSUS."
          actions={
            <>
              <Button variant="secondary" onClick={photoButton} loading={reading}>
                <Camera className="h-4 w-4" /> {isNative() ? 'Fotografar' : 'Webcam'}
              </Button>
              <Button variant="secondary" onClick={() => file.current?.click()} disabled={reading}>
                <Upload className="h-4 w-4" /> Enviar foto
              </Button>
              <Button variant="ghost" onClick={() => setTextOpen(true)} disabled={reading}>
                <FileText className="h-4 w-4" /> Colar texto
              </Button>
            </>
          }
        />
        <input
          ref={file}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          aria-label="Foto do documento"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) await sendPhoto(await fileToPhoto(f));
          }}
        />
        {ocr && (
          <CardBody className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <IdCard className="h-4 w-4 text-brand-600" aria-hidden />
              <span className="font-medium">{DOC_LABEL[ocr.extracted.docType] ?? 'Documento'}</span>
              <Badge tone={ocr.source === 'IA' ? 'violet' : 'slate'}>{ocr.source === 'IA' ? 'Leitura por IA' : 'Texto do OCR'}</Badge>
              <Badge tone={ocr.valid ? 'green' : 'amber'}>{ocr.valid ? 'Dígitos conferidos' : 'Revisar campos'}</Badge>
              <span className="text-slate-600">Confiança {(ocr.extracted.confidence * 100).toFixed(0)}%</span>
            </div>
            {ocr.issues.length > 0 && (
              <Alert tone={ocr.issues.some((i) => i.severity === 'erro') ? 'error' : 'warn'} title="Pontos de atenção">
                <ul className="list-inside list-disc">
                  {ocr.issues.map((i, idx) => (
                    <li key={idx}>{i.message}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {ocr.divergences.length > 0 && (
              <Alert tone="warn" title="Divergências com o CADSUS">
                {ocr.divergences.join('; ')}
              </Alert>
            )}
            {ocr.cadsus && 'error' in ocr.cadsus && <Alert tone="warn">CADSUS indisponível: {ocr.cadsus.error}</Alert>}
          </CardBody>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Dados da pessoa"
          actions={
            <Button variant="secondary" onClick={lookupCadsus}>
              <ScanSearch className="h-4 w-4" /> Consultar CADSUS
            </Button>
          }
        />
        <CardBody className="flex flex-col gap-4">
          {cadsusMsg && <Alert tone="info">{cadsusMsg}</Alert>}
          {cadsus && (
            <Alert tone="success" title="Cidadão encontrado no CADSUS">
              <p>
                {cadsus.name} · nasc. {fmtDate(cadsus.birthDate)} · CNS {cadsus.cns.map((c) => formatCns(c)).join(', ')}
                {cadsus.motherName ? ` · mãe ${cadsus.motherName}` : ''}
              </p>
              <Button size="sm" className="mt-2" onClick={() => fillFromCadsus(cadsus)}>
                Usar dados do CADSUS
              </Button>
            </Alert>
          )}
          {ocr && ocr.localMatches.length > 0 && <DuplicateList list={ocr.localMatches} title="Já existe cadastro parecido na rede" onPick={onCreated} />}
          <ResumoDeErros form={form} />
          <PatientFields form={form} aviso={<AvisoDuplicidade lista={form.duplicidade.lista} onPick={onCreated} />} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                form.reset();
                setOcr(null);
                setCadsus(null);
                setCadsusValidated(false);
              }}
            >
              Limpar
            </Button>
            <Button onClick={() => save(false)} loading={saving}>
              {submitLabel}
            </Button>
          </div>
        </CardBody>
      </Card>

      <WebcamDialog open={webcam} onOpenChange={setWebcam} onPhoto={sendPhoto} />
      <Dialog
        open={textOpen}
        onOpenChange={setTextOpen}
        title="Texto lido do documento"
        description="Cole o texto reconhecido pelo leitor/OCR do aparelho."
        footer={
          <Button
            onClick={async () => {
              setTextOpen(false);
              await readDocument({ text: ocrText });
            }}
            disabled={ocrText.trim().length < 10}
          >
            Interpretar
          </Button>
        }
      >
        <Textarea value={ocrText} onChange={(e) => setOcrText(e.target.value)} rows={8} aria-label="Texto do documento" />
      </Dialog>
      <Dialog
        open={!!dupes}
        onOpenChange={(o) => !o && setDupes(null)}
        title={dupes?.needsConfirmation ? 'Possível duplicidade' : 'Cadastro já existente'}
        description={dupes?.needsConfirmation ? 'Há cadastro com o mesmo nome e data de nascimento. Confirme que é outra pessoa.' : 'Use o cadastro existente em vez de criar outro.'}
        footer={
          dupes?.needsConfirmation ? (
            <Button
              variant="danger"
              onClick={async () => {
                setDupes(null);
                await save(true);
              }}
            >
              É outra pessoa: cadastrar
            </Button>
          ) : undefined
        }
      >
        {dupes && (
          <DuplicateList
            list={dupes.list}
            onPick={(p) => {
              setDupes(null);
              onCreated(p);
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

/**
 * Edição do cadastro (na ficha): os mesmos campos, mensagens e máscaras do novo cadastro; a duplicidade é conferida sem
 * contar o próprio cadastro.
 */
export function EditPatientDialog({ open, onOpenChange, patientId, initial, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; patientId: string; initial: PatientFormValues; onSaved: () => void }) {
  // O formulário nasce a cada abertura (com os dados atuais da ficha) e some ao fechar.
  return open ? <EditPatientOpen onOpenChange={onOpenChange} patientId={patientId} initial={initial} onSaved={onSaved} /> : null;
}

function EditPatientOpen({ onOpenChange, patientId, initial, onSaved }: { onOpenChange: (o: boolean) => void; patientId: string; initial: PatientFormValues; onSaved: () => void }) {
  const toast = useToast();
  const form = usePatientForm(initial, { excludeId: patientId, prefixo: 'pe' });
  const [saving, setSaving] = useState(false);
  const [conflito, setConflito] = useState<Duplicate[] | null>(null);
  async function salvar() {
    if (!form.validarTudo()) return;
    setSaving(true);
    setConflito(null);
    try {
      await api.patch(`/patients/${patientId}`, toPatientPayload(form.values));
      toast.success('Cadastro atualizado');
      onSaved();
    } catch (err) {
      const dup = conflitoDeDuplicidade(err);
      if (dup) setConflito(dup.list);
      else form.aplicarErro(err);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title="Editar cadastro"
      size="xl"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={salvar} loading={saving}>
            Salvar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <ResumoDeErros form={form} />
        {conflito && (
          <Alert tone="error" title="O CPF ou o CNS já pertence a outro cadastro">
            <DuplicateList list={conflito} />
            <p className="mt-2">Se for a mesma pessoa, unifique os cadastros em Pessoas › Possíveis duplicidades.</p>
          </Alert>
        )}
        <PatientFields form={form} aviso={<AvisoDuplicidade lista={form.duplicidade.lista} />} />
      </div>
    </Dialog>
  );
}

/** Cadastros parecidos: com `onPick`, o botão de usar o cadastro existente; sem ele, o atalho para a ficha. */
function DuplicateList({ list, title, onPick, pickLabel = 'Usar este cadastro' }: { list: Duplicate[]; title?: string; onPick?: (p: Duplicate) => void; pickLabel?: string }) {
  const reason = { CPF: 'mesmo CPF', CNS: 'mesmo CNS', NOME_NASCIMENTO: 'mesmo nome e nascimento' };
  return (
    <div className="flex flex-col gap-2">
      {title && <p className="text-sm font-medium text-amber-900">{title}</p>}
      <ul className="flex flex-col gap-2">
        {list.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-slate-900">
            <span className="flex flex-wrap items-center gap-1.5">
              <b>{d.name}</b> · {fmtDate(d.birthDate)} {d.motherName ? `· mãe ${d.motherName} ` : ''}
              <Badge tone="amber">{reason[d.reason]}</Badge>
              <PersonStatusBadges person={d} />
            </span>
            {onPick ? (
              <Button size="sm" variant="secondary" onClick={() => onPick(d)}>
                {pickLabel}
              </Button>
            ) : (
              <Link href={`/paciente?id=${d.id}`} className="text-sm font-medium text-brand-700 underline underline-offset-2">
                Abrir cadastro
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
