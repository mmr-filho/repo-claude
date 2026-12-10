import 'reflect-metadata';
import { RequestMethod, type Type } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ROTAS_ALTERADAS, ROTAS_ATENDIMENTO, ROTAS_DA_SESSAO_DO_ACADEMICO } from '@omnisaude/shared';
import type { Socket } from 'socket.io';
import { describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { PERMITE_ACADEMICO_KEY } from '../src/core/academico';
import { PERMISSION_KEY } from '../src/core/context';
import { RealtimeGateway } from '../src/core/realtime.gateway';
import type { RealtimeService } from '../src/core/realtime.service';
import type { TokenService } from '../src/core/tokens';
import { AtendimentoController } from '../src/modules/atendimento/atendimento.controller';
import { PreceptoriaController } from '../src/modules/atendimento/preceptoria.controller';

/**
 * As rotas da etapa API-ATENDIMENTO (docs/ATENDIMENTO.md, seção 5): os controladores conferidos com o contrato
 * (ROTAS_ATENDIMENTO da etapa, ROTAS_ALTERADAS e ROTAS_DA_SESSAO_DO_ACADEMICO), o decorador @PermiteAcademico só nas
 * rotas do contrato, em toda a API, e o tempo real sem salas para o acadêmico. Sem banco.
 */

interface RotaDeclarada {
  controlador: string;
  metodo: string;
  caminho: string;
  permissoes: string[];
  status: number;
  academico: boolean;
}

const juntar = (...partes: string[]) => `/${partes.join('/')}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');

/** As rotas que um controlador declara: método, caminho depois de /api, permissões, status e o decorador do acadêmico. */
function rotasDoControlador(controlador: Type): RotaDeclarada[] {
  const base = String(Reflect.getMetadata(PATH_METADATA, controlador) ?? '');
  const proto = controlador.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).flatMap((nome) => {
    const fn = proto[nome];
    if (typeof fn !== 'function' || nome === 'constructor') return [];
    const caminho = Reflect.getMetadata(PATH_METADATA, fn) as string | string[] | undefined;
    const metodo = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod | undefined;
    if (caminho === undefined || metodo === undefined) return [];
    const status = (Reflect.getMetadata(HTTP_CODE_METADATA, fn) as number | undefined) ?? (metodo === RequestMethod.POST ? 201 : 200);
    const permissoes = [...((Reflect.getMetadata(PERMISSION_KEY, fn) as string[] | undefined) ?? (Reflect.getMetadata(PERMISSION_KEY, controlador) as string[] | undefined) ?? [])].sort();
    const academico = Reflect.getMetadata(PERMITE_ACADEMICO_KEY, fn) === true || Reflect.getMetadata(PERMITE_ACADEMICO_KEY, controlador) === true;
    return (Array.isArray(caminho) ? caminho : [caminho]).map((c) => ({ controlador: controlador.name, metodo: RequestMethod[metodo], caminho: juntar(base, c), permissoes, status, academico }));
  });
}

/** Todos os controladores da API (o AppModule e os módulos que ele importa, em profundidade). */
function controladoresDaApi(): Type[] {
  const vistos = new Set<unknown>();
  const controladores = new Set<Type>();
  const visitar = (m: unknown) => {
    const mod = (m && typeof m === 'object' && 'module' in m ? (m as { module: unknown }).module : m) as Type | undefined;
    if (!mod || vistos.has(mod)) return;
    vistos.add(mod);
    for (const c of (Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, mod) as Type[] | undefined) ?? []) controladores.add(c);
    for (const i of (Reflect.getMetadata(MODULE_METADATA.IMPORTS, mod) as unknown[] | undefined) ?? []) visitar(i);
  };
  visitar(AppModule);
  return [...controladores];
}

const chave = (r: { metodo: string; caminho: string }) => `${r.metodo} ${r.caminho}`;

describe('atendimento: as rotas da etapa API-ATENDIMENTO conferidas com o contrato', () => {
  const todas = controladoresDaApi().flatMap(rotasDoControlador);
  const porChave = new Map(todas.map((r) => [chave(r), r]));

  it('os dois controladores do atendimento declaram exatamente as 24 rotas da etapa: método, caminho, permissões, status e o acadêmico', () => {
    const daEtapa = ROTAS_ATENDIMENTO.filter((r) => r.etapa === 'API-ATENDIMENTO');
    expect(daEtapa).toHaveLength(24);
    const declaradas = [AtendimentoController, PreceptoriaController].flatMap(rotasDoControlador);
    const esperado = daEtapa.map((r) => ({ metodo: r.metodo, caminho: r.caminho, permissoes: [...r.permissoes].sort(), status: r.status, academico: r.academico }));
    const obtido = declaradas.map(({ metodo, caminho, permissoes, status, academico }) => ({ metodo, caminho, permissoes, status, academico }));
    const ordem = (a: { metodo: string; caminho: string }, b: { metodo: string; caminho: string }) => chave(a).localeCompare(chave(b));
    expect(obtido.sort(ordem)).toEqual(esperado.sort(ordem));
  });

  it('as rotas que já existem e mudam (ROTAS_ALTERADAS da etapa): as permissões novas e o acadêmico', () => {
    const daEtapa = ROTAS_ALTERADAS.filter((r) => r.etapa === 'API-ATENDIMENTO');
    expect(daEtapa.length).toBeGreaterThanOrEqual(15);
    for (const r of daEtapa) {
      const d = porChave.get(chave(r));
      expect(d, `${chave(r)} não existe na API`).toBeDefined();
      expect({ rota: chave(r), permissoes: d!.permissoes, academico: d!.academico }).toEqual({ rota: chave(r), permissoes: [...r.permissoes].sort(), academico: r.academico });
    }
  });

  it('@PermiteAcademico só nas rotas do contrato, em toda a API (as da sessão, os POPs e as do atendimento que ele conduz)', () => {
    const doContrato = new Set([
      ...ROTAS_ATENDIMENTO.filter((r) => r.academico).map(chave),
      ...ROTAS_ALTERADAS.filter((r) => r.academico).map(chave),
      ...ROTAS_DA_SESSAO_DO_ACADEMICO.map(chave),
    ]);
    const comDecorador = new Set(todas.filter((r) => r.academico).map(chave));
    // As da etapa API-FLUXOS ainda não existem nesta etapa; as que existem não têm o decorador fora do contrato.
    expect([...comDecorador].filter((k) => !doContrato.has(k))).toEqual([]);
    const daEtapa = [
      ...ROTAS_ATENDIMENTO.filter((r) => r.academico && r.etapa === 'API-ATENDIMENTO').map(chave),
      ...ROTAS_ALTERADAS.filter((r) => r.academico && r.etapa === 'API-ATENDIMENTO').map(chave),
      ...ROTAS_DA_SESSAO_DO_ACADEMICO.map(chave),
    ];
    expect(daEtapa.filter((k) => !comDecorador.has(k))).toEqual([]);
    // A assinatura do registro e o certificado digital ficam fechados para ele.
    for (const k of ['POST /clinical/notes/:id/sign', 'POST /clinical/encounters/:id/start', 'POST /clinical/encounters/:id/prescriptions', 'POST /clinical/encounters/:id/exams']) expect(comDecorador.has(k), k).toBe(false);
  });

  it('tempo real: o acadêmico conecta sem entrar na sala da unidade nem na do tenant; os outros papéis entram', async () => {
    const conectar = async (role: string) => {
      const claims = { stage: 'access', role, unit: 'unidade-1', tid: 'tenant-1', sub: 'usuario-1' };
      const gateway = new RealtimeGateway({} as RealtimeService, { verify: async () => claims } as unknown as TokenService);
      const cliente = { id: 'c1', handshake: { auth: { token: 'token' }, query: {} }, join: vi.fn(async () => undefined), emit: vi.fn(), disconnect: vi.fn() };
      await gateway.handleConnection(cliente as unknown as Socket);
      return cliente;
    };
    const academico = await conectar('ACADEMICO');
    expect(academico.join).not.toHaveBeenCalled();
    expect(academico.disconnect).not.toHaveBeenCalled();
    expect(academico.emit).toHaveBeenCalledWith('conectado', { unitId: 'unidade-1' });
    const medica = await conectar('MEDICO');
    expect(medica.join).toHaveBeenCalledTimes(2);
    expect(medica.emit).toHaveBeenCalledWith('conectado', { unitId: 'unidade-1' });
  });
});
