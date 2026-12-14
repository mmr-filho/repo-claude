import { describe, expect, it } from 'vitest';
import { isValidCpf } from '../src/documents';
import { catalogoPermitido, mascararPedido, recolocarValores, type EspecificacaoRelatorio } from '../src/relatorios';
import { ROLE_PERMISSIONS } from '../src/roles';

/**
 * Verificação 2 da máscara (c6m3v), achado C6M3V-G2 (grave pela regra "valor recolocado no filtro errado"; já existia
 * antes da correção 2): depois do rótulo do telefone, o celular de 11 dígitos colados (DDD + 9 dígitos) cujos dígitos
 * por acaso fecham um CPF válido (~1 em 100) vira [CPF_1]. O rótulo não desempata: o modelo recebe "celular [CPF_1]",
 * o valor só volta no filtro do CPF e, no filtro do celular, vira erro.
 */
describe('C6M3V-G2: depois do rótulo do telefone, o celular colado com o DDD é telefone mesmo quando os dígitos fecham um CPF', () => {
  const CELULAR = '97993521939';
  const ag = catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { chaves: { regulacao: true } }).find((f) => f.chave === 'agendamentos')!;
  const filtro = (campo: string, operador: string, marcador: string) =>
    ({ v: 1, fonte: 'agendamentos', colunas: [{ campo: 'paciente' }], filtros: [{ campo, operador, valores: [marcador] }] }) as unknown as EspecificacaoRelatorio;

  it('o número do caso fecha um CPF válido (é também um celular com o DDD 97)', () => {
    expect(isValidCpf(CELULAR)).toBe(true);
  });

  it.each(['Agendamentos do celular 97993521939', 'telefone 97993521939', 'whatsapp 97993521939', 'celular: 97993521939'])('%s', (texto) => {
    expect(mascararPedido(texto).substituicoes).toEqual([{ marcador: '[TELEFONE_1]', tipo: 'telefone', valor: CELULAR }]);
  });

  it('o valor volta no filtro do celular, e não no do CPF', () => {
    const m = mascararPedido('Agendamentos do celular 97993521939');
    const marcador = m.substituicoes[0]!.marcador;
    const noCelular = recolocarValores(filtro('paciente_telefone', 'contem', marcador), m.substituicoes, ag);
    const noCpf = recolocarValores(filtro('paciente_cpf', 'igual', marcador), m.substituicoes, ag);
    expect({ celular: noCelular.especificacao.filtros?.[0]?.valores, erros: noCelular.erros.map((e) => e.codigo) }).toEqual({ celular: [CELULAR], erros: [] });
    expect(noCpf.especificacao.filtros?.[0]?.valores).not.toEqual([CELULAR]);
  });
});
