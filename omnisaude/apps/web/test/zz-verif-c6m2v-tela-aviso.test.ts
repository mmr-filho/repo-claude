import { mascararPedido } from '@omnisaude/shared/relatorios';
import { describe, expect, it } from 'vitest';
import { avisoDaMascara, pedidoParaEnviar, textoDasMascaras } from '../src/components/relatorios/ia-regras';

/*
 * Verificação c6m2v, achado C6M2V-M6 (menor): o aviso da tela usa mascararPedido no texto cru da caixa, e a API mascara
 * pedidoParaEnviar(texto) (o caractere de controle vira espaço). Com o caractere de controle depois do ponto, da exclamação
 * ou da interrogação, a tela avisa que o telefone ou o CPF vai trocado e a API manda o número sem máscara ("63. 98765.
 * 4321": o ponto seguido de espaço é o fim da frase). O contrário também acontece (a API troca e a tela não avisa).
 * Dados sintéticos.
 */
const avisoDaApi = (texto: string) => {
  const quais = textoDasMascaras(mascararPedido(pedidoParaEnviar(texto)).mascaras);
  return quais ? `Antes de ir para a IA, serão trocados por marcadores: ${quais}.` : null;
};

describe('C6M2V-M6: o aviso da tela é o que a API vai trocar', () => {
  it.each([
    // Hoje a tela avisa "1 telefone" e a API manda "Agendamentos do telefone 63. 98765. 4321" sem marcador.
    'Agendamentos do telefone 63.\u000198765.\u00014321',
    // O mesmo com o caractere U+001F e com o CPF de dígito errado.
    'Agendamentos do celular 3212.\u001f3456',
    'Agendamentos do telefone 529.\u0001982.\u0001248.\u000126',
    // Hoje a tela não avisa nada e a API troca o CPF (o caractere de controle vira espaço e junta os grupos).
    'Agendamentos do paciente 529\u0001982\u0001248\u000126',
  ])('%j', (texto) => {
    expect(avisoDaMascara(texto)).toBe(avisoDaApi(texto));
  });
});
